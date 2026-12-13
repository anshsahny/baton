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
- `src/core/`: pure logic (response classification, retry, pagination, normalisation, scope checks), unit-tested with vitest and free of Forge imports.
- `src/graph/`: the only code that calls the Teamwork Graph (`client.ts`), the curated queries Baton uses and their scopes.
- `src/jira/`, `src/confluence/`: REST helpers, always as the signed-in user.
- `src/resolvers/`, `src/actions/`, `src/queue/`: Custom UI resolvers, Rovo actions and background jobs.
- `static/baton-ui/`: the Custom UI (React, Vite, Atlassian Design System).
- `agent/`, `skills/`: the Rovo agent prompt and the handoff-planner skill.
- `test/fixtures/`: the recorded Teamwork Graph schema and scrubbed responses (see `docs/FINDINGS.md`, Phase 1, to refresh them).

Forge developer skills and the Forge MCP server for AI coding agents: `forge skills install --agent claude --scope project`.
