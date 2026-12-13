// Background jobs (async events). Consumers have no user context (Spike C), so jobs only analyse
// data a resolver already gathered as the user and stored per viewer.

import { analyseHandoff } from '../handoff/build';

interface JobEvent {
  body?: { kind?: string; handoffId?: string; digest?: boolean };
}

export async function handler(event: JobEvent): Promise<void> {
  const body = event?.body ?? {};
  if (body.kind === 'analyse' && typeof body.handoffId === 'string') return analyseHandoff(body.handoffId, body.digest === true);
  console.warn(JSON.stringify({ event: 'job.unknown', kind: body.kind ?? 'unknown' }));
}
