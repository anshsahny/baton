import { Modal, showFlag } from '@forge/bridge';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DecisionChange, HandoffView, ItemChange, Pack, Review } from '../../../../../src/shared/defs';
import { invoke } from '../../api';
import type { ModalContext } from '../../App';
import { applyReviewChanges, emptyReview } from '../../core';
import { errorText } from './format';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Loads a handoff and drives it: runs the gathering steps (each a resolver call), then polls while the
 * pack is analysed and while the AI part runs (the server gives up on that after 6 minutes, so this ends).
 * Once the handoff is confirmed it runs the hand-over steps the same way, one resolver call at a time.
 * `reload` starts again from the server's state (after the confirmation dialog, or a retry).
 */
export function useHandoff(id: string) {
  const [handoff, setHandoff] = useState<HandoffView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  const drive = useCallback(
    async (cancelled: () => boolean, first?: HandoffView) => {
      let cur: HandoffView | { error: string } = first ?? (await invoke('getHandoff', { id }));
      for (let i = 0; i < 400 && !cancelled(); i++) {
        if ('error' in cur) {
          setError(cur.error);
          return;
        }
        setHandoff(cur);
        setError(null);
        if (cur.status === 'gathering') cur = await invoke('handoffStep', { id });
        else if (cur.status === 'handing-over') {
          // `busy`: another tab (or a call that outlived its page) is running a step; let it finish.
          if ('busy' in cur && cur.busy) await sleep(2000);
          if (cancelled()) return;
          cur = await invoke('handOverStep', { id });
        } else if (cur.status === 'analysing' || (cur.status === 'ready' && cur.pack?.ai?.status === 'pending')) {
          await sleep(cur.status === 'analysing' ? 1500 : 2500);
          if (cancelled()) return;
          cur = await invoke('getHandoff', { id });
        } else return;
      }
    },
    [id],
  );

  const pending = useRef<HandoffView | undefined>(undefined);

  useEffect(() => {
    let stop = false;
    const first = pending.current;
    pending.current = undefined;
    drive(() => stop, first).catch((e: unknown) => !stop && setError(errorText(e)));
    return () => {
      stop = true;
    };
  }, [drive, round]);

  /** Drive again, from `next` if the caller already has the latest view. */
  const reload = useCallback((next?: HandoffView) => {
    pending.current = next;
    setRound((r) => r + 1);
  }, []);

  return { handoff, error, reload };
}

/**
 * Opens the confirmation dialog (a Forge modal showing this same app). It reports back only whether the
 * handoff was started; the page then reloads it from the server.
 */
export async function openConfirmHandoff(id: string, onStarted: () => void): Promise<void> {
  const modal = new Modal({
    size: 'large',
    context: { kind: 'confirm-handoff', id } satisfies ModalContext,
    closeOnOverlayClick: false,
    onClose: (payload: unknown) => {
      if ((payload as { started?: boolean } | undefined)?.started) onStarted();
    },
  });
  await modal.open();
}

/** Development check: every step again from scratch (nothing should be made twice). */
export async function replayHandOver(id: string): Promise<HandoffView> {
  const r = await invoke('replayHandOver', { id });
  if ('error' in r) throw new Error(r.error);
  return r;
}

/** Puts the failed steps back in the queue; the page then drives the run again. */
export async function retryHandOver(id: string): Promise<HandoffView> {
  const r = await invoke('retryHandOver', { id });
  if ('error' in r) throw new Error(r.error);
  return r;
}

export type SaveState = { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; message: string };

/**
 * The reviewer's choices. Changes show at once and save in order in the background; if a save fails,
 * the screen goes back to what the server last confirmed and says so.
 */
export function useReview(id: string, pack: Pack | undefined, initial: Review | undefined) {
  const [review, setReview] = useState<Review>(initial ?? emptyReview());
  const [save, setSave] = useState<SaveState>({ status: 'idle' });
  const latest = useRef<Review>(review);
  const confirmed = useRef<Review>(review);
  const loaded = useRef(initial !== undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inFlight = useRef(0);
  const failed = useRef<string | null>(null);

  // The review arrives with the first ready view; later polls (for the AI part) must not undo local edits.
  useEffect(() => {
    if (loaded.current || !initial) return;
    loaded.current = true;
    latest.current = confirmed.current = initial;
    setReview(initial);
  }, [initial]);

  const change = useCallback(
    (changes: { items?: ItemChange[]; decisions?: DecisionChange[] }) => {
      if (!pack) return;
      const local = applyReviewChanges(pack, latest.current, changes, new Date());
      if ('error' in local) {
        setSave({ status: 'error', message: local.error });
        return;
      }
      latest.current = local.review;
      setReview(local.review);
      setSave({ status: 'saving' });
      inFlight.current++;
      queue.current = queue.current.then(async () => {
        try {
          const r = await invoke('saveReview', { id, ...changes });
          if ('error' in r) throw new Error(r.error);
          confirmed.current = r.review;
        } catch (e) {
          failed.current = errorText(e);
        } finally {
          inFlight.current--;
          if (inFlight.current === 0) {
            if (failed.current) {
              setSave({ status: 'error', message: `Your last change wasn’t saved: ${failed.current}` });
              // The status line sits at the top of a long page; a flag reaches the reviewer wherever they are.
              showFlag({ id: `baton-save-${Date.now()}`, type: 'error', title: 'Your last change wasn’t saved', description: `${failed.current} The pack shows what is saved.`, isAutoDismiss: false });
              latest.current = confirmed.current;
              setReview(confirmed.current);
              failed.current = null;
            } else setSave({ status: 'saved' });
          }
        }
      });
    },
    [id, pack],
  );

  return { review, change, save };
}

/** Starts a handoff for the same person and reason (a fresh gather), returning the new id. */
export async function rebuild(h: HandoffView): Promise<string> {
  const r = await invoke('startHandoff', { accountId: h.subject.accountId, reason: h.reason, ...(h.lastDay ? { lastDay: h.lastDay } : {}) });
  if ('error' in r) throw new Error(r.error);
  return r.id;
}
