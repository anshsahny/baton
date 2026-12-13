// Diagnostics: turns raw check results into the statuses the Setup tab shows. Pure: no Forge
// imports. src/diagnostics/run.ts gathers the inputs as the signed-in user.

import { indexingProgress, type SeedState } from './seedPlan';
import type { ResultDiagnosis } from './scopeCheck';

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'pending' | 'info';

export interface CheckRow {
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface DiagnosticCheck {
  id: string;
  title: string;
  status: CheckStatus;
  summary: string;
  rows?: CheckRow[];
  /** Plain-language next step when the check isn't ok. */
  action?: string;
  ms?: number;
}

const RANK: Record<CheckStatus, number> = { fail: 4, warn: 3, pending: 2, info: 1, ok: 0 };

export function worst(statuses: readonly CheckStatus[]): CheckStatus {
  return statuses.reduce<CheckStatus>((w, s) => (RANK[s] > RANK[w] ? s : w), 'ok');
}

export function overall(checks: readonly DiagnosticCheck[]): { status: CheckStatus; counts: Record<CheckStatus, number> } {
  const counts: Record<CheckStatus, number> = { ok: 0, warn: 0, fail: 0, pending: 0, info: 0 };
  for (const c of checks) counts[c.status]++;
  return { status: worst(checks.map((c) => c.status)), counts };
}

/** Static: scopes the graph queries need that manifest.yml doesn't declare. */
export function scopesCheck(required: readonly string[], declared: readonly string[]): DiagnosticCheck {
  const have = new Set(declared);
  const missing = [...new Set(required)].filter((s) => !have.has(s)).sort();
  return missing.length
    ? { id: 'scopes', title: 'Teamwork Graph scopes', status: 'fail', summary: `${missing.length} scope(s) missing from the app: ${missing.join(', ')}`, action: 'Add the scopes to manifest.yml, deploy, and upgrade the installation.' }
    : { id: 'scopes', title: 'Teamwork Graph scopes', status: 'ok', summary: `All ${new Set(required).size} scopes the graph queries need are declared.` };
}

export interface QueryOutcome {
  label: string;
  ok: boolean;
  count: number;
  hasMore: boolean;
  diagnosis: ResultDiagnosis;
  missingScopes: string[];
  /** Items the graph links to but couldn't load (deleted, or no longer visible). */
  unavailable?: number;
  error?: string;
}

/** Empty is normal for data the user doesn't have (no Loom, no calendar); failures and missing scopes aren't. */
export function graphCheck(outcomes: readonly QueryOutcome[]): DiagnosticCheck {
  const rows: CheckRow[] = outcomes.map((o) => {
    if (o.diagnosis === 'failed') return { label: o.label, status: 'fail', detail: o.error ?? 'Query failed' };
    if (o.diagnosis === 'empty-missing-scope') return { label: o.label, status: 'fail', detail: `No results: missing ${o.missingScopes.join(', ')}` };
    if (o.diagnosis === 'empty') return { label: o.label, status: 'info', detail: 'No results (nothing to show, or no access)' };
    const gone = o.unavailable ? ` · ${o.unavailable} unavailable (deleted or no longer visible to you)` : '';
    return { label: o.label, status: 'ok', detail: `${o.count}${o.hasMore ? '+' : ''} result${o.count === 1 && !o.hasMore ? '' : 's'}${gone}` };
  });
  const failed = rows.filter((r) => r.status === 'fail').length;
  const withData = rows.filter((r) => r.status === 'ok').length;
  const status: CheckStatus = failed === rows.length ? 'fail' : failed ? 'warn' : withData === 0 ? 'warn' : 'ok';
  return {
    id: 'graph',
    title: 'Teamwork Graph queries',
    status,
    summary: `${withData} of ${rows.length} queries returned data${failed ? `, ${failed} failed` : ''}.`,
    rows,
    ...(status === 'ok' ? {} : { action: failed ? 'Check forge logs for the request ids of the failed queries. Rate limits can also look like failures; try again in a minute.' : 'Nothing came back for you yet. Create the demo workspace, then check again.' }),
  };
}

/** How much of the demo workspace the graph returns for the signed-in user. */
export function indexingCheck(state: SeedState | undefined, graphAris: Iterable<string>, queriesOk: boolean): DiagnosticCheck {
  const base = { id: 'indexing', title: 'Demo workspace in the graph' };
  if (!state) return { ...base, status: 'info', summary: 'No demo workspace yet.', action: 'Create it above to give Baton something to work with.' };
  if (state.status !== 'complete') return { ...base, status: 'pending', summary: 'The demo workspace is still being created.', action: 'Finish creating it, then check again.' };
  const p = indexingProgress(state, graphAris);
  if (!queriesOk) return { ...base, status: 'warn', summary: "Couldn't read the graph, so indexing is unknown.", action: 'See the graph query results below.' };
  if (p.total === 0) return { ...base, status: 'info', summary: 'The demo workspace has no items.' };
  if (p.indexed === p.total) return { ...base, status: 'ok', summary: `Graph has indexed ${p.indexed}/${p.total} demo items.` };
  return {
    ...base,
    status: 'pending',
    summary: `Graph has indexed ${p.indexed}/${p.total} demo items.`,
    rows: [{ label: 'Not returned yet', status: 'pending', detail: p.missing.slice(0, 12).join(', ') + (p.missing.length > 12 ? ` and ${p.missing.length - 12} more` : '') }],
    action: 'New items usually appear within a minute. Baton reads Jira and Confluence directly for anything the graph hasn\'t picked up yet.',
  };
}

export function llmCheck(r: { ok: boolean; model: string; ms: number; reply?: string; error?: string }): DiagnosticCheck {
  return r.ok
    ? { id: 'llm', title: 'Forge LLM', status: 'ok', summary: `${r.model} answered in ${r.ms} ms.`, ms: r.ms }
    : { id: 'llm', title: 'Forge LLM', status: 'fail', summary: `${r.model} didn't answer: ${r.error ?? 'no reply'}`, action: 'Forge LLMs are in Preview and may not be enabled on this site. Baton still shows context; summaries and decision extraction need the LLM.', ms: r.ms };
}

export function jiraAdminCheck(r: { ok: boolean; admin?: boolean; error?: string }): DiagnosticCheck {
  const base = { id: 'jira-admin', title: 'Jira project creation' };
  if (!r.ok) return { ...base, status: 'warn', summary: `Couldn't check your Jira permissions: ${r.error ?? ''}` };
  return r.admin
    ? { ...base, status: 'ok', summary: 'You can create and remove the demo project (Administer Jira).' }
    : { ...base, status: 'warn', summary: "You don't have the Administer Jira permission, so you can't create the demo project.", action: 'Ask a Jira admin to create the demo workspace, or use Baton on existing projects.' };
}

export type ConfluenceAccessState = 'ok' | 'not-connected' | 'forbidden' | 'error';

export function confluenceCheck(r: { access: ConfluenceAccessState; status: number; message?: string; space?: { key: string; canCreatePage: boolean; demo: boolean } }): DiagnosticCheck {
  const base = { id: 'confluence', title: 'Confluence' };
  if (r.access === 'not-connected')
    return { ...base, status: 'warn', summary: "Baton isn't connected to Confluence on this site.", action: 'A site admin needs to connect Baton to Confluence (it is installed in Jira first, then connected to Confluence). Until then the demo pages are skipped and Baton creates handoff packs as Jira work items.' };
  if (r.access !== 'ok') return { ...base, status: 'fail', summary: `Couldn't reach Confluence (${r.status}): ${r.message ?? ''}` };
  if (!r.space) return { ...base, status: 'info', summary: 'Connected. No space found to check page creation in.' };
  return r.space.canCreatePage
    ? { ...base, status: 'ok', summary: `Connected. You can create pages in ${r.space.demo ? 'the demo space' : 'space'} ${r.space.key}.` }
    : { ...base, status: 'warn', summary: `Connected, but you can't create pages in ${r.space.key}.`, action: 'Handoff packs need a space you can add pages to.' };
}

/** Rovo can't be probed from the app; these are the opt-ins found in Phase 0 (Spike F). */
export function rovoCheck(environment: string): DiagnosticCheck {
  return {
    id: 'rovo',
    title: 'Rovo',
    status: 'info',
    summary: `Open Rovo chat and pick the Baton${environment === 'PRODUCTION' ? '' : ` (${environment.toLowerCase()})`} agent.`,
    rows: [
      { label: 'Agent on work items', status: 'info', detail: 'Off by default. A Rovo admin turns it on: Studio → Agents → Baton → ⋯ → Edit agent → Surfaces → Work item.' },
      { label: 'Tools in other AI clients (MCP)', status: 'info', detail: 'Off by default. A site admin turns them on: admin.atlassian.com → Apps → Sites → this site → Connected apps → Baton → Tools.' },
    ],
  };
}
