// The radar's data: the last result for a project, and a scan the page drives one step at a time
// (each step is one resolver call as the user).

import { Modal } from '@forge/bridge';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Radar, RadarHome, RadarScanView } from '../../../../../src/shared/defs';
import type { ModalContext } from '../../App';
import { invoke } from '../../api';
import { errorText } from '../handoffs/format';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useRadar() {
  const [home, setHome] = useState<RadarHome | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [radar, setRadar] = useState<Radar | null>(null);
  const [scan, setScan] = useState<RadarScanView | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const drive = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    try {
      for (let i = 0; i < 40 && alive.current; i++) {
        const r = await invoke('radarStep');
        if ('error' in r) throw new Error(r.error);
        if (!alive.current) return;
        setScan(r.scan);
        if (r.radar) setRadar(r.radar);
        if (r.scan.done) return;
        if (r.busy) await pause(1500);
      }
    } catch (e) {
      if (alive.current) setScanError(errorText(e));
    } finally {
      if (alive.current) setScanning(false);
    }
  }, []);

  const load = useCallback(
    async (projectId?: string) => {
      setLoadError(null);
      try {
        const r = await invoke('getRadar', projectId ? { projectId } : {});
        if ('error' in r) throw new Error(r.error);
        if (!alive.current) return null;
        setHome(r);
        setRadar(r.radar);
        if (r.scan) {
          setScan(r.scan);
          void drive();
        }
        return r;
      } catch (e) {
        if (alive.current) setLoadError(errorText(e));
        return null;
      }
    },
    [drive],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const start = useCallback(
    async (projectId: string, spaceId: string | null) => {
      setScanError(null);
      try {
        const r = await invoke('startRadarScan', { projectId, spaceId });
        if ('error' in r) throw new Error(r.error);
        setScan(r);
        await drive();
      } catch (e) {
        setScanError(errorText(e));
      }
    },
    [drive],
  );

  return {
    home,
    loadError,
    radar,
    setRadar,
    scan,
    scanning,
    scanError,
    load,
    start,
  };
}

export interface ShadowCreated {
  key: string;
  url?: string;
  assignee?: string;
  existing: boolean;
  notes: string[];
}

/** The "Plan a shadow" dialog: a Forge modal showing this app with `extension.modal`. */
export async function openPlanShadow(projectId: string, flagId: string, onCreated: (c: ShadowCreated) => void): Promise<void> {
  const modal = new Modal({
    size: 'large',
    context: { kind: 'plan-shadow', projectId, flagId } satisfies ModalContext,
    closeOnOverlayClick: false,
    onClose: (payload: unknown) => {
      const created = (payload as { created?: ShadowCreated } | undefined)?.created;
      if (created) onCreated(created);
    },
  });
  await modal.open();
}
