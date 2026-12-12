# Baton

**Context shouldn't leave when people do.**

Baton is an Atlassian Forge app (Codegeist 2026). It turns a departure, leave or team change into a reviewed, one-click handoff built from Teamwork Graph context, and flags single points of failure before anyone leaves.

> Work in progress. Install instructions will be in `docs/INSTALL.md`.

## Development

Requires Node `^22.23.4` (see `.nvmrc`). The Forge CLI is a project dev dependency.

```bash
source scripts/env.sh     # project-scoped Node 22 + local Forge CLI on PATH
npm install
(cd static/hello-world && npm install && npm run build)
forge lint
forge deploy
forge install --demo-site
```

Forge developer skills and the Forge MCP server for AI coding agents: `forge skills install --agent claude --scope project`.
