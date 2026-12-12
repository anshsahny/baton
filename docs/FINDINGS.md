# Baton: platform findings

Observed behaviour and verified facts, newest phase last. When docs and behaviour disagree, this file records what we actually saw.

## Phase 0: Setup & feasibility spike

### Step 1: Toolchain (2026-12-12)

| Item | Result |
|---|---|
| Project Node | Homebrew keg-only `node@22` **22.24.0**, put on PATH only by `source scripts/env.sh`. Global `node` is still node@20 (v20.20.0). `.nvmrc` = `22`. |
| Forge CLI | **16.1.0**, installed as a project devDependency (`node_modules/.bin/forge`). The old global `@forge/cli@14.2.0` under `/opt/homebrew` is untouched and unused. |
| Forge skills | `forge skills install --agent claude --scope project` added 7 skills to `.claude/skills/` (forge-app-builder, forge-app-review, forge-connector, forge-cost-optimizer, forge-debugger, forge-onboarding, forge-security-review). |
| Forge MCP | Added to `.mcp.json`: `forge` → `https://mcp.atlassian.com/v1/forge/mcp`, `ads-mcp` → `https://mcp.atlassian.com/v1/ads/public/mcp`. A raw MCP `initialize` against the forge URL returns HTTP 200, `serverInfo: Forge MCP 1.0.0`. In Claude Code both show **Pending approval** until the user approves them in a new session. |
| Commit attribution | `.claude/settings.json` → `attribution: { commit: "", pr: "", sessionUrl: false }` (`includeCoAuthoredBy` is deprecated in Claude Code 2.1.x). |

### Surprises

- **Forge CLI ≥15.0.0 enforces `node ^22.23.4 || ^24.22.1 || >=26.12.1`** and refuses to run otherwise (`Error: Unsupported Node.js version`). 14.2.0 only needed `>=20.18.1`. Homebrew node@22 22.23.2 was too old by two patch releases.
- **`brew upgrade node@22` also bumps shared libraries that node@20 links against** (libuv 1.52→1.53, libnghttp2 1.70→1.71, icu4c@78 rebuild). node@20 is **disabled** in Homebrew (since 2026-10-28), so it can't be reinstalled if one of those ever breaks it. We upgraded on 2026-12-12 and smoke-tested node@20 before and after: version, npm, crypto, TLS, Intl/ICU, brotli and http2 were identical. The old library versions are still in the Cellar (cleanup was skipped). **Don't run `brew cleanup` on those libraries without re-testing node@20.**
- The Forge MCP server's own instructions say: read `app.id` from `manifest.yml` and pass it as `appId` on every tool call. Pass `appId: "none"` before the app is registered.
- The Forge MCP server works over plain HTTP JSON-RPC (initialize → `mcp-session-id` header → `tools/call`) with no auth. It has 14 tools, including `search-forge-docs`, `forge-app-manifest-guide`, `list-forge-modules`, `get-api-required-scopes` and `fetch-api-operation`. That means we can look up docs from a session before the MCP servers are approved.
- The CLI also knows the Forge runtimes `nodejs22.x`, `nodejs24.x` and `nodejs26.x` (found by grepping `@forge/cli`). Which runtime to use will be confirmed from the docs at `forge create` (step 3).

### Step 2: Demo site (2026-12-12)

| Item | Result |
|---|---|
| Forge account | Personal Atlassian account (verified with `forge whoami`). |
| Demo site | **https://one-atlas-gwcq.atlassian.net** (`one-atlas-gwcq`), active, **expires 2027-03-12**. |
| Developer Space | **"Baton"** (`6465dfff-223d-46ea-8a98-0d53e41ad926`), created by Ansh in the Developer Console. It's needed before `forge create`. `forge site provision` worked without one. |
| Test users | The site comes **seeded with spaces and people**: Commercial Legal Service Desk (4 members), Core Experience, and Design (2, incl. "AJ"). Exact user count not yet checked. Invites are deferred until we need a second real login. |
| First visit | Jira opens a "Let's get you where you need to be" picker (join a seeded space or create one). "Show all spaces" gets past it without joining anything. |

### Surprises

- `forge site provision --non-interactive` stops watching after about 10 minutes ("Provisioning timed out") but exits with code 0, and provisioning carries on server-side. Running the command again later prints the active site. The whole thing took roughly 10–20 minutes; I didn't time it precisely.
- **Developer Space → Marketplace:** the Marketplace partner profile is now created by **publishing the Developer Space** (Developer Console → space → Settings → "Make public on Marketplace"). That requires a billing account, billing consent and acceptance of the Marketplace Partner Agreement. Publishing can't be undone, and the space's profile name becomes the public vendor name. So **don't create a separate partner profile first**: the docs say publishing creates a *new* vendor profile, which would need support to merge. The PLAN's "create the Marketplace partner profile now" step is superseded by publishing this space in Phase 10.
- The demo site's 90-day expiry runs past the Codegeist deadline (Dec 22), so it's fine for judging and video recording, but it's a dev site only. Judges install into their own sites.

### Step 3: App scaffold (2026-12-12)

| Item | Result |
|---|---|
| App | **Baton**, `ari:cloud:ecosystem::app/69c8139e-847b-44a8-8f25-8f47ecccd48f`, in Developer Space "Baton". Environments: development, staging, production. |
| Template | `jira-global-page-custom-ui` (found in the template index `templates.json`, 163 templates). The `--preset jira-global-page-issue-panel` preset is **UI Kit**, not Custom UI. |
| Runtime | The template sets `nodejs24.x`, arm64, 256 MB. Local tooling runs on Node 22, which is fine for the CLI, tests and the build. |
| `forge lint` | Clean. |

### Surprises

- `forge create` needs `--accept-terms` (Developer Terms, Privacy Policy, billing for usage over the free allowance) unless you answer the prompt. Ansh accepted on 2026-12-12.
- The template's frontend is Create React App + React 16 and pins a **prerelease** `@forge/bridge@7.5.0-next.7`. Its lockfile holds 5.2.0, and `npm install` fails with ERESOLVE (bridge's optional peer `typescript>=5` vs react-scripts' `typescript ^3||^4`). Fix: pinned stable `@forge/bridge@7.5.0` (it includes `requestTeamworkGraph`) and `legacy-peer-deps=true` in `static/hello-world/.npmrc`. This scaffold is temporary: Phase 1 replaces it with Vite + TypeScript + ADS.
- The template ships an `AGENTS.md` of generic AI-agent instructions (UI Kit only, vanilla JS, "never use Custom UI", puns). It contradicts this project's rules, so it was **not** copied into the repo.
