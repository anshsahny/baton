# Baton — Codegeist 2026 Build Plan

> **Deadline:** Mon **Dec 22, 2026, 12:00 PM PT / 3:00 PM ET** (Devpost). **Our target: submitted by 12:00 PM ET Dec 22.**
> **How to use this file:** Claude Code executes one phase at a time, runs that phase's tests, deploys to the demo site, reports against "Done when", and STOPS. Ansh verifies ("Ansh checks") and says "go" before the next phase. Tag each finished phase in git.

---

## 0. What we're building (one paragraph)

**Baton** makes sure context doesn't leave when people do. When someone goes on leave, changes teams, or departs, a manager opens Baton, picks the person and date, and Baton uses the **Teamwork Graph** to assemble a *handoff pack*: their open work (with blockers/children), in-flight pull requests, Confluence pages they own, goals/projects/teams, upcoming meetings, and the **decisions they made** (AI-extracted, verbatim-quoted, source-linked). For every item it suggests a successor with a transparent "why" (co-contribution, team membership, workload). The manager reviews, edits, and clicks **Approve & hand off** → work is reassigned, each new owner gets a context comment, a handover Confluence page is written, and everything is audit-logged. A **Bus-factor radar** flags work only one person understands *before* anyone leaves. The same intelligence is exposed as a **Rovo agent**, a reusable **Rovo skill**, and **MCP tools** for any AI client.

Tagline: **"Context shouldn't leave when people do."**

## 1. Hackathon requirements → how we meet each

| Requirement (Devpost rules) | How Baton meets it | Phase |
|---|---|---|
| Built on Forge | Forge app, Custom UI + functions | 1 |
| Integrates ≥1 Atlassian product/capability | Jira, Confluence, Teamwork Graph, Rovo | 1–8 |
| Fits theme "context → ship with confidence" | Surfaces context at the moment it's lost; connects silos (Jira+Confluence+code+goals+calendar) | all |
| Installation link + full instructions for judges | Production deploy, Distribution → Sharing, `docs/INSTALL.md` | 10 |
| Works consistently, as shown in video | Demo-workspace seeder + solo mode + Diagnostics page; fresh-install tests | 2, 9 |
| Video < 5 min, public YouTube, shows bonus specifics, no copyrighted music | Scripted 3:30–4:00 video | 11 |
| Category + bonus write-ups | Category: **Software Teams** (confirmed by Ansh after Phase 0, 2026-12-13). Bonus write-ups ×4 | 11 |
| Explanation of tech requirement | Devpost text section | 11 |
| Original work, English | Yes | — |

### Judging (5 criteria, equal weight; ties broken in order: Tech → Design → Impact → Innovation → Presentation)

| Criterion | Our evidence |
|---|---|
| **Technological Implementation** (real, non-trivial, not a hardcoded path) | ~8 curated TWG queries with pagination/retry/scope checks; deterministic successor scoring; verified (anti-hallucination) decision extraction; real write-back actions; agent + skill + MCP sharing one action layer; works on an empty site |
| **Design** (complete, coherent product) | One clear flow (Pick person → Review pack → Approve), Atlassian Design System, empty/loading/error states, light/dark |
| **Potential Impact** | Every company has turnover/leave; sourced cost stats; timed before/after in video |
| **Innovation** | Context inheritance via graph + decision capture + pre-emptive bus-factor radar — not an offboarding checklist |
| **Presentation** | Story-led video, end-to-end on a real site, bonus segments |

### Bonus prizes — enter all four (can win max one)
1. **Best apps with Teamwork Graph integration** ← primary, Baton is built on TWG.
2. **Best app with Atlassian MCP** ← `rovo:mcp` exposing Baton's GET actions; demo from an external MCP client (Claude Code / Claude Desktop).
3. **Best Agents** ← `rovo:agent` + `rovo:skill` + actions; assignable on work items if the Studio "Work item" surface works for Forge agents (verify Phase 0).
4. ~~**Best Marketplace published app**~~ ← **skipped** (Ansh, 2026-12-21): an app with Jira required and Confluence optional can only be listed as paid, and an app submitted for listing can't be shared by install link. See `docs/FINDINGS.md`, Phase 10.

## 2. Confirmed platform facts (researched Dec 12) — do not re-litigate

- Judges install via our install link into **their own demo sites which include Rovo**, and **Forge LLMs work there** (Atlassian staff, community thread "Codegeist 2026: will judges' test sites have Rovo enabled…"). Install link is site-agnostic.
- Develop/test on a **Forge demo site** (`forge site provision`; enterprise Jira, Confluence, JSM, Rovo; 90 days; one per developer). Free dev sites lack Rovo.
- TWG API: Preview. As-user only. Curated queries (31) or persisted Cypher; raw Cypher unavailable to new apps. `first` ≤ 25. Per-object scopes `read:graph:<object>:<product>`, missing scope = silent empty. Installing TWG-scoped apps requires **org admin**. Bad operation name = HTTP 200 + error. Rate-limit ≈ empty results.
- Useful curated queries: `atlassianUserWorkItems` (roles, since), `atlassianUserAssignedJiraWorkItems`, `atlassianUserReportedJiraWorkItems`, `atlassianUserPullRequests` (roles), `atlassianUserGoalsAndProjects`, `atlassianUserInTeams`, `atlassianTeamMembers`, `atlassianUserContent` (pages/blogs/work items created/watched/mentioned), `atlassianUserLinkedExternalCalendarEvents`, `atlassianUserLinkedLoomMeetings`, `atlassianUserRecentlyViewed`, `atlassianUserWorkQuery`, `jiraWorkItemHierarchy`, `jiraWorkItemComments`, `jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals`, `confluencePageContributors`, `confluencePageOwners`, `confluencePageCreator`, `confluencePageLinkedConfluencePages`, `jiraSpaceWorkItems`, `atlassianTeamsBySpace`, `spacesByAtlassianTeam`. **Schema introspection is the authoritative catalog** — confirm in Phase 0.
- TWG connector module (`graph:connector`) is **EAP-only → not used**.
- `rovo:mcp`: one per app, name ≤ 30 chars, `tools` = action keys (≤ 50). External clients connect at `https://mcp.atlassian.com/forge/<appId>` after an admin enables tool exposure (Admin → Apps → Sites → site → Connected apps → app → tools). OAuth 2.1, tool calls limited by invoking user's permissions.
- `rovo:agent`: key, name (≤ 30), description, icon, prompt (inline or resource file), conversationStarters, actions, skills, followUpPrompt. Assignability to work items is configured in Rovo Studio (Studio → Agents → agent → ⋯ → **Edit agent** → Surfaces → Work item; off by default for Forge agents, verified in Phase 0 Spike F).
- `rovo:skill`: `source.dir` → folder with `SKILL.md` (frontmatter `name` = folder name, `allowed-tools` lists every dependency action); `dependencies.tools` = action keys.
- From **Jan 5, 2027**, apps with `rovo:mcp`/`rovo:skill` must define `app.rovo` metadata → **add it now** (looks thorough, future-proof).
- Forge LLMs: `llm` module with `model: [claude]`; `chat()` from `@forge/llm`; adding it is a major version. Billed to developer, no free credits. Use `claude-haiku-5-5` for cheap extraction passes, `claude-sonnet-5-5` for the narrative summary. Opus/Sonnet 5.x models don't accept `temperature`/`top_p` — omit them. Keeps Runs on Atlassian eligibility.
- Rovo practical limits: ~20 s and ~1 MB output in practice; use GET actions; keep actions stateless.

## 3. Product design

### 3.1 Surfaces (Forge modules)
| Module | Purpose |
|---|---|
| `jira:globalPage` **"Baton"** (Custom UI) | Main app. Tabs: **Handoffs** (list + New), **Bus-factor radar**, **Setup** (demo workspace, diagnostics, about) |
| `jira:issuePanel` **"Baton handoff"** | On a Handoff ticket: status, link to pack, "Open in Baton". Also on any issue: "Context owner: X · 2 decisions" mini-view (stretch) |
| `rovo:agent` **"Baton"** | Chat + (if possible) assignable on work items. Conversation starters: "What would we lose if <person> left tomorrow?", "Prepare a handoff for <person>", "Who's a single point of failure in <space>?" |
| `rovo:skill` **handoff-planner** | Reusable instructions + tools so *any* Rovo agent can plan a handoff |
| `rovo:mcp` **"Baton Context"** | Same GET actions as MCP tools for Claude Code / Cursor / any MCP client |
| `action` ×5 (all GET) | `get-person-context`, `get-handoff-pack`, `suggest-successors`, `get-decisions`, `find-single-points-of-failure` |
| `llm` | Claude via Forge LLMs |
| `consumer` + `queue` (async events) | Build packs / radar in the background (long-running, ≤ 900 s if needed) |
| `app.rovo` metadata | Discoverability (required from Jan 2027) |

### 3.2 Core flows
**A. New handoff (UI)**
1. *Who & when*: user picker (default = me), reason (leave / team change / departure), last day, optional note. Creates a "Handoff" Jira issue in a Baton project (or chosen project) and a handoff record in storage.
2. *Gather* (progress UI with per-source status): TWG queries → normalised `ContextItem[]` (type: workItem | pullRequest | page | goal | project | team | meeting | loom), each with source link and relationship ("assignee", "owner", "contributor", "reviewer"…).
3. *Analyse*:
   - **Successor scoring** (deterministic, `src/core/successors.ts`): candidates from page co-contributors, work-item commenters, hierarchy (parent/children/blocked-by assignees), shared teams, PR reviewers. Score = weighted signals − workload penalty (open assigned items). Each suggestion carries `reasons[]` shown as chips ("Co-edited 3 pages", "Same team: Payments", "Light workload: 4 open"). Confidence high/med/low.
   - **Decisions** (LLM, `src/ai/decisions.ts`): for this person's items, fetch comments (`jiraWorkItemComments`) + page bodies (Confluence REST, as user); Haiku extracts `{decision, rationale, quote, sourceId, author}`; backend keeps only items whose `quote` is a verbatim substring of the source AND whose author is the person (or that they approved). Show "Verified quote" badge.
   - **Pack summary** (Sonnet): 5-line executive summary + risks ("2 in-flight PRs with no other reviewer", "Runbook X has a single owner").
4. *Review pack* (the hero screen): sections Open work · In-flight code · Knowledge owned · Commitments (goals/projects/teams/meetings) · Decisions · Risks. Each row: item, why it's theirs, suggested successor (editable), include/exclude toggle.
5. *Approve & hand off*: confirmation modal listing exact changes → execute: reassign Jira items; comment on each with context ("You're taking this over from X. Key context: … Decisions: …"); create Confluence "Handover: X → team" page (if Confluence write works; else Jira-hosted pack page); update Handoff issue; write audit record. Show results with per-item success/fail and retry.

**B. Bus-factor radar**: pick a Jira space (and optional Confluence space) → for epics: distinct assignees across children; for pages: distinct contributors/owners; for goals: owners. Flag single-person items, rank by importance (open children, recent views, linked goals). Action: "Plan a shadow" → creates a Jira task assigning a second person with context. Background job + cached result.

**C. Agent / MCP**: GET actions read cached packs/radar where available, or run a bounded (fast) version live. Writes are never done by agents — they return a deep link to the Baton UI to approve.

### 3.3 Solo / empty-site behaviour (critical for judges)
- **Setup → "Create demo workspace"**: creates project **"Phoenix Payments"** (key PHX) with ~4 epics, ~20 stories/bugs, blockers & children links, ~25 comments of which ~8 contain real decisions with rationale, and a Confluence space with ~8 pages (ADR-style decisions, runbook, onboarding, API spec) — created **as the current user** so the judge is the owner of everything. Assigns some items to any other active users on the site if present. Idempotent (detects existing workspace), with a "Remove demo workspace" button.
- **Solo mode**: if the site has no other users, the handoff target is "me", successors show "Choose a teammate" with team/role hints, and every other feature still works (pack, decisions, risks, Confluence page, audit).
- **Diagnostics**: checks each scope/query returns data, shows TWG ingestion status ("Graph has indexed 18/24 demo items — usually takes N min"), LLM reachability, Confluence write permission, Rovo availability. Judges and we can see exactly what's wrong.
- Fallback: if TWG has not yet indexed new items, gather falls back to Jira/Confluence REST for the same data and labels the source ("from Jira directly — Teamwork Graph still indexing"). Never show a blank pack.

### 3.4 Repo layout
```
baton/
  manifest.yml
  CLAUDE.md  PLAN.md
  docs/ FINDINGS.md INSTALL.md ARCHITECTURE.md VIDEO_SCRIPT.md DEVPOST.md MARKETPLACE.md PRIVACY.md EULA.md
  src/
    index.ts                 # function handlers export
    graph/ client.ts queries.ts scopes.ts   # ALL TWG access
    jira/ rest.ts            # as-user Jira REST helpers
    confluence/ rest.ts
    core/ types.ts normalise.ts successors.ts risks.ts busfactor.ts verifyDecisions.ts paginate.ts
    ai/ llm.ts decisions.ts summary.ts prompts/
    handoff/ build.ts execute.ts store.ts audit.ts
    seed/ demoWorkspace.ts fixtures/phoenix.json
    actions/ getPersonContext.ts getHandoffPack.ts suggestSuccessors.ts getDecisions.ts findSpof.ts
    resolvers/ index.ts      # Custom UI resolver functions
    queue/ consumer.ts
  static/baton-ui/ (Vite React app)
  skills/handoff-planner/SKILL.md
  agent/prompt.md
  test/ fixtures/ *.test.ts
```

---

## 4. Phases

### Before Phase 0 — Ansh's checklist (≈20 min, do before starting Claude Code)
- [ ] **Devpost:** registered for Codegeist 2026 (codegeist2026.devpost.com → Join). Start a draft submission early so the form holds no surprises.
- [ ] **Atlassian account** you'll own the app with. Sign in at developer.atlassian.com → Developer console once, and accept any developer terms / create a developer space if prompted.
- [ ] **Billing awareness:** Forge LLM calls are billed to you (no free credits). If the developer console asks for billing details for your developer space, add them; expected spend is small (Haiku/Sonnet, low volume).
- [ ] **Forge API token:** create one at id.atlassian.com → Security → API tokens (Forge CLI login uses email + token). Keep it out of the repo.
- [ ] **Claude Code** installed and signed in; **git** configured; **GitHub** account with `gh auth login` done (for the public repo).
- [ ] **Node version manager:** check which you have (`fnm`, `volta`, `nvm`, or none). If none, tell Claude Code which you'd like; global Node stays on node@20.
- [ ] **3 test-user emails** that can receive invites (e.g. Gmail `+alias` addresses) so the demo site has a realistic team. Pick fake display names (e.g. Priya, Sam, Marco).
- [ ] **MCP client for Spike F:** Claude Code itself is fine; Claude Desktop optional.
- [ ] **YouTube** channel you can upload a public video to (check now, not on Dec 21).
- [ ] **Optional, saves time later:** create your Atlassian Marketplace partner profile now (marketplace.atlassian.com → Publish/Partner), since profile setup can lag.
- [ ] Block your calendar: Phase 0 needs ~3–4 focused hours.

Times are targets in ET. Each phase ends with: `npm test` green → `forge lint` clean → `forge deploy` → `forge install --demo-site --upgrade` → manual check on the demo site → report → git tag → **STOP**.

### Phase 0 — Setup & feasibility spike (Sat Dec 12 night – Sun Dec 13) — GO/NO-GO GATE
**Goal:** prove the risky platform pieces work before building on them.
Tasks:
1. Project-scoped Node (do not touch global Node 20); install/upgrade Forge CLI; `forge login`; `forge skills install` (Forge MCP + skills) and confirm the Forge MCP server is reachable from Claude Code.
2. `forge site provision` → record demo site URL in `docs/FINDINGS.md`. Invite 3 extra test users to the site (Ansh provides emails, e.g. `+alias` addresses) for multi-user testing.
3. `forge create` (Custom UI global page template) → app "Baton". Git init, push to a new **public GitHub repo** `baton-forge`.
4. **Spike A – TWG**: from a resolver (as user) and from the bridge, call `echo`, then introspect the schema and save the curated query list to `docs/FINDINGS.md`. Determine the valid **operation-name prefix** pattern. Call `atlassianUserWorkItems`, `atlassianUserContent`, `atlassianUserInTeams`, `confluencePageContributors` for Ansh's user. Record exact scopes needed per query.
5. **Spike B – Freshness**: create 3 Jira issues + 1 Confluence page via REST as user; poll TWG until they appear; record latency. (Decides how prominent the REST fallback must be.)
6. **Spike C – Async + as-user**: does `api.asUser().requestTeamworkGraph()` work inside an async-events consumer? If not → gather in the frontend via bridge, send to backend for analysis.
7. **Spike D – Confluence from a Jira-installed app**: can the app create a Confluence page as user (cross-product compatibility / install in both)? Record the install implication for judges. Fallback: handover pack stored as a Jira issue + attachment/description.
8. **Spike E – LLM**: `chat()` with `claude-haiku-5-5` and `claude-sonnet-5-5` round trip; record latency/cost of a ~5k-token call.
9. **Spike F – Rovo**: deploy a hello `rovo:agent` with 1 GET action + `rovo:mcp` exposing it; confirm it appears in Rovo chat on the demo site; try enabling Studio → Surfaces → **Work item** and assigning a ticket to it; enable external tool exposure in Admin and connect from Claude Code/Claude Desktop to `https://mcp.atlassian.com/forge/<appId>`.

**Done when:** `docs/FINDINGS.md` has a ✅/❌ + notes for Spikes A–F, the scope list, operation-name rule, TWG freshness latency, and a **GO / ADJUST** recommendation.
**Ansh checks:** reads FINDINGS, confirms category choice (Software vs Business Teams), says go.
**If NO-GO on TWG people queries** → stop and discuss pivot to Trace (requirements traceability) before Monday.

### Phase 1 — Foundation & graph client (Sun Dec 13 – Mon Dec 14)
Tasks: final manifest skeleton (all modules stubbed, scopes from Phase 0, `llm`, `app.rovo`); Custom UI shell with ADS (tabs, routing, theming); `src/graph/client.ts` (named operations, pagination loop, success = data && !errors, rate-limit-only retry with jittered backoff, request_id logging, typed results); `src/graph/queries.ts` for every curated query we use; `normalise.ts` → `ContextItem`; Jira/Confluence REST helpers (as user); unit tests with recorded fixtures.
**Done when:** a dev-only "Raw context" view on the global page shows Ansh's normalised items from ≥6 queries with counts per source; tests cover pagination, error-as-200, rate-limit retry, empty-with-missing-scope detection.

### Phase 2 — Demo workspace seeder + Diagnostics (Mon Dec 14)
Tasks: `seed/fixtures/phoenix.json` (realistic payments-team content, decisions written naturally in comments/pages); idempotent create/remove; assigns to other users if present; progress UI; Diagnostics panel (scopes, per-query result counts, TWG indexing progress for demo items, LLM ping, Confluence write check, Rovo hint).
**Done when:** on a clean project, "Create demo workspace" finishes < 90 s, re-running is a no-op, "Remove" cleans up; Diagnostics is all green after indexing (or explains what's pending).

### Phase 3 — Handoff engine: gather + successors + risks (Tue Dec 15)
Tasks: `handoff/build.ts` orchestrates gather (TWG first, REST fallback per source, labelled); dedupe; `successors.ts` scoring with reasons/confidence; `risks.ts` (single reviewer PRs, single-owner pages, blocked items, due-soon items, upcoming meetings they lead); storage of handoff records (KVS custom entity) with status; async job + progress polling.
**Done when:** for a seeded multi-user site, building a pack for a test user returns correct items in each section, ≥1 sensible successor per item with reasons, and risks; unit tests for scoring edge cases (no candidates, tie, overloaded candidate, solo site).

### Phase 4 — AI layer: decisions + summary (Wed Dec 16 AM)
Tasks: prompts in `src/ai/prompts/`; Haiku decision extraction in batches; `verifyDecisions.ts` (verbatim-substring + author check; reject otherwise); Sonnet executive summary + risk narrative grounded only in the structured pack (pass IDs, require citations); per-handoff token/cost logging; graceful degradation if LLM fails (pack still works, "AI summary unavailable").
**Done when:** on demo data, ≥6 of the 8 seeded decisions are found, 0 unverifiable decisions are shown (tested with an injected hallucination fixture), summary cites only real items. Unit tests for the verifier.

### Phase 5 — The hero UI: wizard + pack review (Wed Dec 16 PM – Thu Dec 17 AM)
Tasks: New-handoff wizard (person, reason, date); live gather progress per source; pack review screen with sections, include toggles, editable successor (user picker), reason chips, verified-quote badges with source links, risk callouts, summary card; Handoffs list with status lozenges; empty/loading/error states; keyboard + a11y basics; light/dark.
Use the `frontend-design` mindset: calm, confident, Atlassian-native — one accent colour, generous spacing, no debug-looking tables.
**Done when:** a first-time user can create and review a pack with no instructions; screenshots of each state saved to `docs/screens/`.

### Phase 6 — Execute handoff + audit + issue panel (Thu Dec 17)
Tasks: confirmation modal with exact diff; `execute.ts`: reassign, context comment per item (ADF), Confluence handover page (or fallback), update Handoff issue, audit record (who/when/what/before→after); per-item results with retry; idempotency (re-run doesn't double-comment); `jira:issuePanel` on the Handoff issue.
**Done when:** executing a pack on demo data reassigns items, comments render well, the handover page is readable and linked, audit shows every change, re-run is safe.

### Phase 7 — Bus-factor radar (Fri Dec 18 AM)
Tasks: `busfactor.ts` (epics/pages/goals single-person detection + importance ranking); background compute + cache; radar UI (ranked list + simple visual — e.g. per-person "only-holder" count bar); "Plan a shadow" creates a task with context.
**Done when:** on demo data the radar flags the seeded single points of failure correctly and "Plan a shadow" works. (**First cut if behind:** reduce to epics + pages only, no visual.)

### Phase 8 — Rovo agent + skill + MCP (Fri Dec 18 PM – Sat Dec 19 AM)
Tasks: 5 GET actions with clear descriptions/inputs (person accepts name/email/accountId; resolve via user search); outputs compact JSON + markdown with deep links; agent prompt (`agent/prompt.md`) — grounded, never invents, always links back to Baton UI for writes; conversation starters; `skills/handoff-planner/SKILL.md` (+ `allowed-tools`); `rovo:mcp` "Baton Context" listing the 5 actions; `app.rovo` metadata; test in Rovo chat, via work-item assignment (if Phase 0 said yes), and from an external MCP client (record a short screen capture for the video).
**Done when:** each starter prompt produces a correct, linked answer in < 15 s; MCP tools callable from Claude Code; skill attachable to another agent.

### Phase 9 — Hardening & judge simulation (Sat Dec 19 PM – Sun Dec 20 AM)
Tasks:
- **Fresh-install test** on a second site (new demo site from another Atlassian account or a teammate's, plus a free dev site to check non-Rovo graceful behaviour): install link → admin consent → Setup → demo workspace → handoff → execute → radar → agent. Time it. Target < 5 min from install to "wow".
- Performance: pack build < 60 s on demo data; UI never blocks without progress.
- Error matrix: missing scope, TWG throttled, LLM down, Confluence not installed, user without permission, empty site, very large user (pagination). Each shows a helpful state.
- `forge-app-review` + security review skills; fix findings. Remove dev-only views.
- Data handling: personal data minimised; storage TTL/cleanup; uninstall cleanup; Forge privacy guidelines (personal data reporting).
**Done when:** checklist in `docs/TEST_REPORT.md` all passed with notes; zero console errors.

### Phase 10 — Publish: production, install link, Marketplace (Sun Dec 20)
Tasks:
1. `forge deploy -e production`; Developer console → Distribution → **Sharing** → generate install link (select Jira; and Confluence if Phase 0 requires). Test the link on a fresh site.
2. `docs/INSTALL.md` (also as a public README section): prerequisites (org admin, Rovo site), install link, consent, "Setup → Create demo workspace", 3-minute guided tour, how to enable MCP exposure, troubleshooting (Diagnostics page), uninstall.
3. **Marketplace submission (free)**: create Marketplace partner profile; listing copy, 144×144 logo, banner, 3–5 screenshots, highlights, privacy policy + EULA (host via GitHub Pages), support contact (email + repo issues), data-handling answers (Runs on Atlassian, no egress); submit for approval → record **review ticket link**. Check app-name conflicts first (fallback name "Baton — Handoff & Bus-factor").
**Done when:** install link verified on a clean site. (Task 3 skipped, see bonus 4 above.)

### Phase 11 — Video, Devpost, marketing (Mon Dec 21)
Tasks:
1. `docs/VIDEO_SCRIPT.md`, target 3:30–4:00 (hard cap 4:45):
   - 0:00 Hook — real story: inheriting a feature mid-flight and rebuilding its context by hand; one stat on turnover/knowledge loss (sourced).
   - 0:25 Problem & audience (eng managers, team leads, people ops).
   - 0:45 Demo: New handoff → live gather → pack review (decisions with verified quotes, successor reasons) → Approve → reassigned items, comments, Confluence page, audit.
   - 2:15 Bus-factor radar → Plan a shadow.
   - 2:45 Rovo agent ("What would we lose if Sam left tomorrow?"), assign a Handoff ticket to Baton (if supported), skill reuse.
   - 3:15 MCP: same tools from Claude Code.
   - 3:30 Under the hood: Teamwork Graph queries, Runs on Atlassian, permission-aware, verified AI. Close on tagline.
   - Royalty-free music only; captions on; 1080p; record on the demo site with realistic multi-user data.
2. Upload to YouTube (public), add chapters.
3. `docs/DEVPOST.md`: Inspiration · What it does · How we built it (architecture diagram) · Challenges (TWG preview gotchas) · Accomplishments · What we learned · What's next. Category. **Four bonus write-ups** (TWG depth with query list; MCP endpoint + client demo; agent + skill + actions; Marketplace ticket). Tech-requirement explanation. Install link + instructions. Repo link. Screenshots/gallery images.
4. Marketing: Atlassian Developer Community post (built-for-Codegeist story + install link), LinkedIn post with 30-s clip, README polish with GIF.
**Done when:** Devpost draft complete and previewed; video public; posts drafted (publish after submit).

### Phase 12 — Buffer & submit (Tue Dec 22, submit by 12:00 PM ET)
Final regression on the production install, re-check install link, submit Devpost, screenshot confirmation, then publish community/LinkedIn posts.

---

## 5. Cut list (in order) if behind schedule
1. Issue-panel mini-view on non-Handoff issues
2. Calendar / Loom meetings section
3. Radar visual (keep list)
4. Work-item assignability of the agent (keep chat)
5. Marketplace submission (lose one bonus option only)
Never cut: demo seeder, Diagnostics, decision verification, fresh-install test, video quality.

## 6. Risk register
| Risk | Mitigation |
|---|---|
| TWG indexing lag on judges' fresh sites | Spike B; REST fallback labelled; Diagnostics shows progress |
| Silent empty results (scopes/rate limits) | Central client, scope self-check, rate-limit-only retries |
| Rovo 20 s / 1 MB limits | Precompute + cache; compact action outputs |
| Confluence write from Jira app | Spike D; Jira-hosted fallback |
| LLM hallucinated decisions | Verbatim-quote verifier; drop unverified |
| Only one user on judge site | Solo mode designed in from Phase 2 |
| Preview API changes mid-hackathon | Check TWG changelog at start of each phase |
| Install needs org admin | State clearly in INSTALL.md (judges on demo sites are admins) |
| Running out of time | Strict phase gates; cut list; video/Devpost day reserved |
