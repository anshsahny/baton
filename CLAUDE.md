# Baton — project rules for Claude Code

Baton is an Atlassian Forge app for **Codegeist 2026** (deadline **Tue Dec 22, 2026, 12:00 PM PT = 3:00 PM ET**, internal target: submitted by 12:00 PM ET).
It turns a person's departure / leave / team change into a reviewed, one-click handoff using **Teamwork Graph** context, and flags single points of failure before anyone leaves.

The full phased plan is in `PLAN.md` (a local working file, not in the repo). **Work one phase at a time.** At the end of each phase: run the phase's tests, deploy, report results against the phase's "Done when" checklist, then STOP and wait for Ansh to verify before starting the next phase.

## Owner
- Ansh, solo developer. Apple Silicon Mac. Prefers precise, minimal, verified changes over sweeping rewrites. Concise, honest reporting.
- **Global Node must stay on v20 (Homebrew node@20) for his software engineering work.** Never change the global Node. Use a project-scoped Node via `.nvmrc` / `fnm` / `volta` (whatever is installed; ask before installing a version manager).

## Ground truth: never guess Forge APIs
Forge and Teamwork Graph (TWG) change fast and several modules are Preview. Before writing any manifest entry, scope, or SDK call:
1. Use the **Forge MCP server** and **Forge developer skills** (installed in Phase 0 via `forge skills install` or `npx skills add atlassian/forge-skills`) to look up current docs.
2. Run `forge lint` after every manifest change.
3. If docs and behaviour disagree, trust observed behaviour, write it down in `docs/FINDINGS.md`, and tell Ansh.

## Architecture rules
- **Runs on Atlassian**: no external egress, no outside servers, no third-party API keys. AI = Forge LLMs (`@forge/llm`, `llm` module, Claude family). Storage = Forge KVS / custom entities. This is a judging talking point — do not break it.
- **Teamwork Graph API**
  - Only user-context calls exist: `requestTeamworkGraph` from `@forge/bridge` (frontend) or `api.asUser().requestTeamworkGraph()` (backend). There is no asApp path.
  - Raw `cypherQuery` is unavailable to new apps. Use **curated queries** first; persisted Cypher only if a curated query can't do it.
  - Scopes are per object type: `read:graph:<object>:<product>`. A **missing scope returns empty results with no error** — every query must be paired with its scopes, and the Diagnostics page must check them.
  - Curated queries page at max **25** (`first` ≤ 25). Always loop on `pageInfo.hasNextPage`.
  - A bad/missing GraphQL **operation name returns HTTP 200 with an error and no data**. Always name operations with the validated prefix recorded in `docs/FINDINGS.md`. Treat a call as success only if `data` is present AND `errors` is empty.
  - Rate limits can look like empty results. Retry with backoff **only** on a matched rate-limit error; treat unknown `DataFetchingException` as non-retryable; log `request_id`. One approved exception (Phase 3): a **single** retry for the known intermittent `OperationNotSupported` "In evaluation not implemented yet" error (`isKnownTransientError`, see `docs/FINDINGS.md`).
  - All TWG access goes through ONE module: `src/graph/client.ts`. No ad-hoc calls elsewhere.
- **Rovo actions**: use `actionVerb: GET` for anything Rovo/MCP calls (non-GET is unreliable in chat). Keep each action **< 15 s** and output **< 500 KB**. Actions must be **stateless** (different entry points can run in different installations). Heavy work is precomputed by the app and cached; actions read the cache.
- **Writes (reassign, comment, create Confluence page)** happen only from the UI after explicit user approval. Never from an agent/MCP tool.
- **Permissions**: Baton only shows what the signed-in user can see (all graph calls are as-user). Never widen this. Log every executed handoff to an audit record.
- **LLM output is untrusted**: every extracted "decision" must carry a verbatim quote + source id, and the backend must verify the quote is a substring of the fetched source text before showing it. Drop anything that fails.

## Code conventions
- TypeScript everywhere. Frontend: Custom UI, React + Vite + Atlassian Design System (`@atlaskit/*`, design tokens, light/dark).
- Pure logic (scoring, parsing, decision verification, pagination) lives in `src/core/` with **vitest** unit tests and no Forge imports, so it runs locally.
- Fixtures for TWG responses in `test/fixtures/` (recorded from the real API in Phase 0/1, with personal data scrubbed).
- Small commits; one git tag per finished phase (`phase-0`, `phase-1`, …).
- **Commit messages: never add a `Co-Authored-By` trailer or any "Generated with Claude Code" line** — in commits or PR descriptions. Plain conventional messages only (e.g. `feat(graph): add paginated curated query client`). In Phase 0, also disable attribution in this project's `.claude/settings.json` using the setting your Claude Code version supports (e.g. `"includeCoAuthoredBy": false`), and confirm with Ansh.
- No secrets in the repo. `.env*` ignored.

## Commands (fill in exact ones in Phase 0)
- `forge lint` · `forge deploy` · `forge install --demo-site --upgrade` · `forge tunnel` · `forge logs`
- `npm test` (vitest) · `npm run build` (Custom UI)

## Definition of "working"
Something works only when it has been seen working **on the Forge demo site** (not just tunnel), with logs checked. Say exactly what was verified and what wasn't.
