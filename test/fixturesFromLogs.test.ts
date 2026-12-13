import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain ESM tooling script without type declarations
import { reassemble, scrub } from '../scripts/fixtures-from-logs.mjs';

describe('fixtures-from-logs', () => {
  it('reassembles the latest complete chunked dump per kind', () => {
    const payload = JSON.stringify({ a: 'hello world', b: [1, 2, 3] });
    const half = Math.ceil(payload.length / 2);
    const log = [
      `INFO 2026-12-13T00:00:01Z abc BATONDUMP schema 2026-12-13T00:00:00Z 1/2 ${payload.slice(0, half)}`,
      'INFO unrelated line',
      `INFO 2026-12-13T00:00:01Z abc BATONDUMP schema 2026-12-13T00:00:00Z 2/2 ${payload.slice(half)}`,
      `INFO 2026-12-13T00:05:00Z def BATONDUMP schema 2026-12-13T00:05:00Z 1/2 {"incomplete":`,
    ].join('\n');
    expect(reassemble(log)).toEqual({ schema: { runId: '2026-12-13T00:00:00Z', value: { a: 'hello world', b: [1, 2, 3] } } });
  });

  it('decodes gzip + base64 dumps', () => {
    const packed = gzipSync(Buffer.from(JSON.stringify({ types: ['JiraWorkItem'] }))).toString('base64');
    const cut = Math.ceil(packed.length / 2);
    const log = [`INFO x BATONDUMP schema.gz r1 1/2 ${packed.slice(0, cut)}`, `INFO x BATONDUMP schema.gz r1 2/2 ${packed.slice(cut)}`].join('\n');
    expect(reassemble(log)).toEqual({ schema: { runId: 'r1', value: { types: ['JiraWorkItem'] } } });
  });

  it('removes account ids, names, emails, the site host and the cloud id', () => {
    const accountId = '712020:0a1b2c3d-real-account';
    const cloudId = '11111111-2222-3333-4444-555555555555';
    const orgId = '66666666-7777-8888-9999-000000000000';
    const raw = [
      {
        queryId: 'userAssignedWorkItems',
        response: {
          status: 200,
          body: {
            data: {
              x: {
                edges: [
                  {
                    node: {
                      __typename: 'JiraWorkItem',
                      wi_id: `ari:cloud:jira:${cloudId}:issue/10001`,
                      wi_summary: 'Ask Jordan Real about the rollout',
                      wi_webUrl: 'https://real-site.atlassian.net/browse/PHX-1',
                      wi_assignee: { id: `ari:cloud:identity::user/${accountId}`, name: 'Jordan Real' },
                    },
                  },
                  { node: { __typename: 'AtlassianUser', us_id: `ari:cloud:identity::user/other-id`, us_accountId: 'other-id', us_name: 'Casey Other', email: 'casey@corp.com' } },
                  { node: { __typename: 'AtlassianTeam', tm_profileUrl: `https://home.atlassian.com/o/${orgId}/people/team/t-1` } },
                ],
              },
            },
          },
        },
      },
    ];
    const { value, replaced } = scrub(raw);
    const text = JSON.stringify(value);
    for (const secret of [accountId, 'other-id', 'Jordan Real', 'Casey Other', 'casey@corp.com', 'real-site', cloudId, orgId]) expect(text).not.toContain(secret);
    expect(text).toContain('https://home.atlassian.com/o/org-1/people/team/t-1');
    expect(text).toContain('ari:cloud:identity::user/account-1');
    expect(text).toContain('Ask Person 1 about the rollout');
    expect(text).toContain('ari:cloud:jira:site-1:issue/10001');
    expect(text).toContain('https://example.atlassian.net/browse/PHX-1');
    expect(replaced.names).toBeGreaterThanOrEqual(3);
  });
});
