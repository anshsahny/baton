// Background jobs (async events). Consumers have no user context (Spike C), so jobs only analyse
// data a resolver already gathered as the user and stored per viewer. Phase 1 stub.

interface JobEvent {
  body?: { kind?: string };
}

export async function handler(event: JobEvent): Promise<void> {
  console.log(JSON.stringify({ event: 'job.stub', kind: event?.body?.kind ?? 'unknown' }));
}
