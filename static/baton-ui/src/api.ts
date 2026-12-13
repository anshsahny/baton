import { makeInvoke } from '@forge/bridge';
import type { Defs } from '../../../src/shared/defs';

/** Typed resolver calls; the contract lives in src/shared/defs.ts. */
export const invoke = makeInvoke<Defs>();
