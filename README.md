# Baton

**Context shouldn't leave when people do.**

Baton is an Atlassian Forge app (Codegeist 2026). It turns a departure, leave or team change into a reviewed, one-click handoff built from Teamwork Graph context, and flags single points of failure before anyone leaves.

> Work in progress. Install instructions will be in `docs/INSTALL.md`.

## Development

Requires Node `^22.23.4` (see `.nvmrc`). The Forge CLI is a project dev dependency.

```bash
source scripts/env.sh     # project-scoped Node 22 + local Forge CLI on PATH
npm install
npm --prefix static/baton-ui install
npm run verify            # typecheck, unit tests, UI build, forge lint
forge deploy
forge install --demo-site
```

Layout:
- `src/core/`: pure logic (response classification, retry, pagination, normalisation, scope checks, seeding plan, diagnostics, handoff packs: successor scoring, risks and sections, text extraction, decision verification, summary grounding, the reviewer's choices, the hand-over plan and its comment, work item and page content, the bus-factor radar's ranking and shadow task, and the Rovo actions' answers in `rovo.ts`), unit-tested with vitest and free of Forge imports.
- `src/graph/`: the only code that calls the Teamwork Graph (`client.ts`), the curated queries Baton uses and their scopes.
- `src/jira/`, `src/confluence/`: REST helpers, always as the signed-in user. The one exception is `currentNames`, for the weekly privacy job.
- `src/resolvers/`, `src/queue/`: Custom UI resolvers and background jobs.
- `src/actions/`: the five Rovo actions, also served as the "Baton Context" MCP server. They only read, as the signed-in user, from a handoff the user built, the latest radar scan, or a live read that fits in about 12 s; every answer links back to Baton for any change.
- `src/ai/`: the LLM part of a pack: decision extraction and the grounded summary (`analyse.ts`, tested with a fake LLM), prompts in `prompts/`, and the Forge LLM client.
- `src/handoff/`: building a handoff (gathering as the signed-in user step by step, storage in the `handoff` custom entity plus KVS, and the background analysis) and running it (`execute.ts`): after the user confirms, it reassigns work, comments with context, creates the Handoff work item and the Confluence handover page, and records an audit log. Every step is safe to run again.
- `src/radar/`: the bus-factor radar: the scan (as the signed-in user, step by step, cached per user and project) and Plan a shadow, its only write.
- `src/seed/`: the demo workspace (Setup → Create demo workspace): `fixtures/phoenix.json` is the content, `demoWorkspace.ts` runs it step by step as the signed-in user.
- `src/privacy/`: the weekly job that reports the accounts whose names Baton stores, updates changed names and erases closed accounts (rules in `src/core/privacy.ts`). What is kept and for how long: `docs/TEST_REPORT.md`.
- `src/diagnostics/`: the Setup tab's Diagnostics checks (graph scopes and queries, demo indexing, Forge LLM, Confluence, Jira admin, Rovo).
- `static/baton-ui/`: the Custom UI (React, Vite, Atlassian Design System). `src/views/handoffs/` holds the handoff list, the new-handoff wizard, live progress, the pack review, the confirmation dialog and the run (results, retry, activity log); `src/views/radar/` holds the bus-factor radar and the Plan a shadow dialog; `src/views/IssuePanel.tsx` is the panel on a Handoff work item. `harness/` is a development-only preview with a mock `@forge/bridge`: `npm --prefix static/baton-ui run harness`, then open `http://localhost:5199/?scenario=review` (scenarios are listed in `harness/bridge.ts`). `npm --prefix static/baton-ui run screens` saves screenshots of each state to `docs/screens/`.
- `agent/`, `skills/`: the Rovo agent prompt and the handoff-planner skill.
- `test/fixtures/`: the recorded Teamwork Graph schema and scrubbed responses. The tools that recorded them were removed in Phase 9; they're in the `phase-8` tag.

Forge developer skills and the Forge MCP server for AI coding agents: `forge skills install --agent claude --scope project`.
