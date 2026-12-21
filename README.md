# Baton

**Context shouldn't leave when people do.**

Baton is an Atlassian Forge app (Codegeist 2026). It turns a departure, leave or team change into a reviewed, one-click handoff built from Teamwork Graph context, and flags single points of failure before anyone leaves.

[![Baton demo video on YouTube](docs/video/youtube-thumbnail.png)](https://youtu.be/iWTv73EaDRU)

**[Watch the demo video (4 min 20 s)](https://youtu.be/iWTv73EaDRU)** · **[Devpost submission](https://devpost.com/software/baton-jwe4pi)**

## What it does

- **Handoff packs.** Pick a person, a reason and a last day. Baton gathers their open work, pages, teams, goals and pull requests from the Teamwork Graph, Jira and Confluence, as you. It suggests a successor for each item with its reasons, and finds the decisions they recorded, each with an exact quote that Baton checks against the source.
- **One-click hand over, after review.** Baton reassigns the work, comments with context, creates a Handoff work item and a Confluence handover page, and logs every change.
- **Bus-factor radar.** It ranks the epics and pages only one person knows, before anyone leaves, and plans a shadow.
- **Rovo agent and MCP tools.** The same read-only answers in Rovo chat and in any MCP client, such as Claude Code.
- **Runs on Atlassian.** No outside servers. The AI is Forge LLMs. Baton only shows what the signed-in person can see.

## Install

You need a Jira and Confluence Cloud site, with Rovo for the agent and MCP tools, and site and organization admin rights.

1. Open the install link: **[Install Baton](https://developer.atlassian.com/console/install/69c8139e-847b-44a8-8f25-8f47ecccd48f?signature=AYABeMLk2SszVuDhaSPU7YXD7skAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8M8EeHEtPmV54aTJ5e7HiAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNFja6gCzyBWtNY5ygIBEIA7Kk9AF%2BpwFXLMqimfsvDBFJzYjsm2N27r%2F80ayoRoCJSz1BRLRwusVSbngUhqMEYDb8xXS1983jsDGiUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLi4QaRCC%2BKnNDJGUarjZOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMptUhcP5DD3VD%2FYXvAgEQgDvd4kiZKCjKyvRHyMovjDQI2tpTiydGTHQdeVRrc4SG6RRMwyNWtRtiToYSjZI0xRPVC4m54yx5s8MtxAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfnjsn9EEnjA%2BEokngv1BXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxXMpi3vDX0cAPhWS4CARCAOxFVpC59dRkL%2FKZdhyXmglUx966UgSvFFde2TksYRktx1Be5iTVoE2%2F17p6xtKJ82rO%2FNl%2F%2BwAwcHOAuAgAAAAAMAAAQAAAAAAAAAAAAAAAAAM6HsmD3pckLHuXNmDJbPsH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKLhOlqpYgb%2FVluYDgX%2FOcTxnVnhKNmMsv1whvoR%2FurqtdECC6SXCnCHVR1xyYs3tvMswMoClp3Uqu1u%2FoPbnNbceM%3D&product=jira&product=confluence)**. Choose your site, tick **Confluence**, and install.
2. In Jira, open **Apps → Baton → Setup** and select **Create demo workspace**.
3. Open **Handoffs → New handoff**, pick yourself, and select **Build handoff pack**.

The full guide, with a three-minute tour, MCP setup, troubleshooting and removal, is in [docs/INSTALL.md](docs/INSTALL.md). What Baton keeps and for how long: [docs/PRIVACY.md](docs/PRIVACY.md).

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

## License

MIT. See [LICENSE](LICENSE).
