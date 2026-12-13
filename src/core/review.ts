// The reviewer's choices on a pack: which items to hand over and to whom, and which decisions to pass on.
// Only changes from the defaults are stored; Phase 6 executes the effective review. Pure: no Forge imports.

import type { Pack, PackItem, Person } from './handoff';
import { SECTIONS } from './handoff';
import { isAccountId } from './jiraParse';

export interface ItemChoice {
  include?: boolean;
  /** `null`: the reviewer cleared the suggestion and hasn't chosen anyone yet. */
  successor?: Person | null;
}

export interface Review {
  version: 1;
  items: Record<string, ItemChoice>;
  decisions: Record<string, boolean>;
  updatedAt?: string;
}

export const emptyReview = (): Review => ({ version: 1, items: {}, decisions: {} });

export interface EffectiveItem {
  include: boolean;
  successor: Person | null;
  /** The reviewer changed this item from Baton's default. */
  changed: boolean;
}

export interface ReviewTotals {
  /** Items that need a new owner. */
  items: number;
  included: number;
  /** Included items with a successor chosen. */
  ready: number;
  /** Included items still without a successor. */
  missingSuccessor: number;
  /** Distinct people taking over included items. */
  people: number;
  decisions: number;
  decisionsIncluded: number;
}

export interface ReviewState {
  items: Record<string, EffectiveItem>;
  decisions: Record<string, boolean>;
  totals: ReviewTotals;
}

/** Items that can be handed over (teams are context only). */
export function reviewableItems(pack: Pack): PackItem[] {
  return SECTIONS.flatMap((s) => pack.sections[s.id]).filter((i) => i.needsSuccessor);
}

const suggested = (item: PackItem): Person | null => (item.successors[0] ? { accountId: item.successors[0].accountId, name: item.successors[0].name } : null);

/** Defaults: hand over everything that needs an owner, to Baton's top suggestion; pass on every decision. */
export function effectiveReview(pack: Pack, review: Review = emptyReview()): ReviewState {
  const items: Record<string, EffectiveItem> = {};
  for (const item of reviewableItems(pack)) {
    const choice = review.items[item.id] ?? {};
    items[item.id] = {
      include: choice.include ?? true,
      successor: choice.successor !== undefined ? choice.successor : suggested(item),
      changed: choice.include !== undefined || choice.successor !== undefined,
    };
  }
  const decisions: Record<string, boolean> = {};
  for (const d of pack.ai?.decisions ?? []) decisions[d.id] = review.decisions[d.id] ?? true;

  const included = Object.values(items).filter((i) => i.include);
  return {
    items,
    decisions,
    totals: {
      items: Object.keys(items).length,
      included: included.length,
      ready: included.filter((i) => i.successor).length,
      missingSuccessor: included.filter((i) => !i.successor).length,
      people: new Set(included.flatMap((i) => (i.successor ? [i.successor.accountId] : []))).size,
      decisions: Object.keys(decisions).length,
      decisionsIncluded: Object.values(decisions).filter(Boolean).length,
    },
  };
}

export interface ItemChange {
  itemId: string;
  include?: boolean;
  successor?: Person | null;
}

export interface DecisionChange {
  decisionId: string;
  include: boolean;
}

export const MAX_CHANGES = 200;

/** Validates and applies changes (from the UI: untrusted). Returns the new review, or why nothing was saved. */
export function applyReviewChanges(
  pack: Pack,
  review: Review,
  changes: { items?: unknown; decisions?: unknown },
  now: Date,
): { review: Review } | { error: string } {
  const itemChanges = changes.items ?? [];
  const decisionChanges = changes.decisions ?? [];
  if (!Array.isArray(itemChanges) || !Array.isArray(decisionChanges)) return { error: 'Changes must be lists.' };
  if (itemChanges.length + decisionChanges.length > MAX_CHANGES) return { error: `At most ${MAX_CHANGES} changes at a time.` };
  const itemIds = new Set(reviewableItems(pack).map((i) => i.id));
  const decisionIds = new Set((pack.ai?.decisions ?? []).map((d) => d.id));
  const next: Review = { version: 1, items: { ...review.items }, decisions: { ...review.decisions } };

  for (const raw of itemChanges as unknown[]) {
    const c = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof c.itemId !== 'string' || !itemIds.has(c.itemId)) return { error: 'That item is not in this pack.' };
    const choice: ItemChoice = { ...next.items[c.itemId] };
    if (c.include !== undefined) {
      if (typeof c.include !== 'boolean') return { error: 'Include must be true or false.' };
      choice.include = c.include;
    }
    if (c.successor !== undefined) {
      if (c.successor === null) choice.successor = null;
      else {
        const s = (typeof c.successor === 'object' ? c.successor : {}) as Record<string, unknown>;
        if (typeof s.accountId !== 'string' || !isAccountId(s.accountId)) return { error: 'Choose a person from the list.' };
        if (typeof s.name !== 'string' || !s.name.trim() || s.name.length > 200) return { error: 'Choose a person from the list.' };
        if (s.accountId === pack.subject.accountId) return { error: `${pack.subject.name} is the one handing over: choose someone else.` };
        choice.successor = { accountId: s.accountId, name: s.name.trim() };
      }
    }
    next.items[c.itemId] = choice;
  }

  for (const raw of decisionChanges as unknown[]) {
    const c = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof c.decisionId !== 'string' || !decisionIds.has(c.decisionId)) return { error: 'That decision is not in this pack.' };
    if (typeof c.include !== 'boolean') return { error: 'Include must be true or false.' };
    next.decisions[c.decisionId] = c.include;
  }

  next.updatedAt = now.toISOString();
  return { review: next };
}
