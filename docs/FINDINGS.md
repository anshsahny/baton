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

### Step 4: Spike A, Teamwork Graph (2026-12-12) ✅ with adjustments

Three runs on the demo site (app v2.0.0 → v4.0.0, development env, installed in Jira only), opened by Ansh in his browser. They covered about 250 TWG calls, from the page (`requestTeamworkGraph` in `@forge/bridge` 7.5.0) and from a resolver (`api.asUser().requestTeamworkGraph()` in `@forge/api` 8.6.0). Results were read back with `forge logs`. The probe code is throwaway: `static/hello-world/src/App.js` and `src/index.js`.

**Signatures**
- Bridge: `requestTeamworkGraph(query, variables?) → Promise<{ data?, errors? }>`. Already parsed; no status or headers.
- Backend: `api.asUser().requestTeamworkGraph(query, variables?, operationName?, extensions?, headers?) → Promise<Response>`. Call `.json()` yourself. The response has `atl-request-id` and `atl-traceid` headers, so **log `atl-request-id`**.

**Operation-name rule (verified)**
- The name must match `[company]_[operation]`: company ≥ 3 chars, operation ≥ 4 chars, ≤ 100 chars total. Case doesn't matter, and extra `_` segments and digits are fine.
- Passing: `Baton_echo`, `BAT_echo`, `Baton_echo_more`, `Baton2_echo`. Failing: `Ba_echo`, `Baton_ech`, `BatonEcho`, `Echo`, anonymous.
- The company isn't checked against the app (`Atlassian_echo` passed). **Baton uses the `Baton_` prefix.**
- Failure looks like **HTTP 200**, `data: null`, `errors[0].extensions.classification = "DataFetchingException"`, and a message spelling out the rule.
- On the backend the name in the query text is enough. Passing a *different* `operationName` argument fails, so never pass one that disagrees.

**Schema and catalog (from introspection)**
- 289 types, 36 `Query` fields. 32 of them are curated queries: the 31 in the docs table plus `loomVideoMeetingInvitees`. The rest are `echo`, `cypherQuery`, `customQuery` and `objects(ids: [ID!]!): [ObjectResult]!`.
- `cypherQuery` is listed but returns `CypherQueryAccessDenied` ("restricted and not available to this client. Use a persisted query via customQuery").
- **Docs vs schema:**
  - The docs examples select `JiraWorkItem.title`, but the field is **`summary`**. JiraWorkItem fields: `id key summary description reporter assignee createdAt issueId webUrl issueType status startedAt dueAt resolvedAt`.
  - The "direct object query" field `jiraWorkItem(id:)` from the docs **does not exist** in our schema; `objects(ids:)` exists instead. It returns `ObjectResult` wrappers that echo the requested ids, and their contents haven't been examined yet.
- Every curated field's `node` is a **union** (`<Field>Response`). Select members with `... on Type {}`.
  - Selecting a field that has different types across members fails validation with `FieldsConflict`. Examples: `status` (Confluence enum vs JiraWorkItemStatus object) and `name` (nullability differs in `atlassianUserWorkQuery` and `atlassianUserRecentlyViewed`).
  - **Phase 1: alias per type for broad unions.**
- Enums: work item roles `ASSIGNED CREATED REPORTED UPDATED VIEWED`; content roles `CREATED WATCHES MENTIONED`; hierarchy kinds `CHILD PARENT BLOCKS BLOCKED_BY LINKED`.
- Defaults: `since: String! = "P90D"` on `atlassianUserWorkItems` and `atlassianUserContent`, and `"P30D"` on `jiraWorkItemComments`. `atlassianUserRecentlyViewed.since` has **no default**.

<details><summary>All 36 Query fields (2026-12-12)</summary>

```
echo(myString: String): String
atlassianUserAssignedJiraWorkItems(userId: ID!, first, after)
atlassianUserPullRequests(userId: ID!, roles: [AtlassianUserPullRequestRole!], since: String!, first, after)
atlassianUserGoalsAndProjects(userId: ID!, roles: [AtlassianUserGoalsAndProjectsRole!], first, after)
atlassianUserInTeams(userId: ID!, first, after)
atlassianTeamMembers(teamAri: ID!, first, after)
spacesByAtlassianTeam(teamAri: ID!, first, after)
atlassianTeamsBySpace(spaceAri: ID!, first, after)
atlassianUserReportedJiraWorkItems(userId: ID!, first, after)
atlassianUserWorkItems(userId: ID!, roles: [AtlassianUserWorkItemRole!], since: String! = "P90D", first, after)
jiraSpaceWorkItems(spaceAri: ID!, first, after)
atlassianGoalUpdates(goalId: ID!, first, after)
jiraWorkItemGoals(id: ID!, first, after)
focusAreaChildren(id: ID!, first, after)
jiraWorkItemComments(id: ID!, since: String! = "P30D", first, after)
jiraWorkItemHierarchy(id: ID!, kinds: [JiraWorkItemHierarchyKind!], first, after)
atlassianUserLinkedLoomVideos(userId: ID!, since: String!, first, after)
atlassianUserCreatedLoomVideos(userId: ID!, first, after)
confluencePageLinkedConfluencePages(id: ID!, first, after)
confluencePageContributors(id: ID!, first, after)
confluencePageCreator(id: ID!, first, after)
confluencePageOwners(id: ID!, first, after)
jiraWorkItemLinkedExternalDesigns(id: ID!, first, after)
jiraWorkItemLinkedExternalDeployments(id: ID!, first, after)
jiraWorkItemLinkedExternalPullRequests(id: ID!, first, after)
jiraWorkItemDevelopmentArtifacts(id: ID!, first, after)
atlassianUserRecentlyViewed(userId: ID!, since: String!, first, after)
atlassianUserContent(userId: ID!, roles: [AtlassianUserContentRole!], since: String! = "P90D", first, after)
atlassianUserLinkedExternalCalendarEvents(userId: ID!, window: String!, first, after)
atlassianUserLinkedLoomMeetings(userId: ID!, window: String!, first, after)
loomVideoMeetingInvitees(videoAri: ID!, first, after)
atlassianUserWorkQuery(userId: ID!, first, after)
cypherQuery(query: String!, params, after, first)        # blocked: CypherQueryAccessDenied
atlassianGoalByAri(id: ID!, first, after)
customQuery(queryKey: String!, queryParams, after, first)
objects(ids: [ID!]!): [ObjectResult]!
```
</details>

**Limits (verified)**
- `first` > 25 → error `"The 'first' argument must not exceed 25"`; `first: 25` and `first: 1` are fine.
- `since` accepts ISO-8601 day and time durations (`PT12H`, `P7D`, `P3650D` all accepted). **`P1Y` is rejected** (`Invalid duration string format`; the error also leaks `/graphStore/cypherQueryV2`). Use days.
- No rate-limit errors seen across about 250 calls.
- Latency: bridge 50–280 ms; resolver 200–700 ms end to end (including `invoke`).

**Bridge vs backend: they are not equivalent (important)**

| Call | Bridge (`@forge/bridge`) | Backend (`api.asUser()`) |
|---|---|---|
| `echo`, curated work-item and content queries without `roles` | ✅ | ✅ |
| `atlassianUserInTeams` | ❌ every node null: `teamsV2` **403** (`underlyingServiceCode_403`) + `NullValueInNonNullableField` | ✅ returns the teams (Ansh is in 20, e.g. "Team Pulse") |
| Any `roles: [...]` filter (`atlassianUserWorkItems`, `atlassianUserContent`) | ❌ `OperationNotSupported: In evaluation not implemented yet` | ✅ (Alana: 23+ Confluence pages created) |

→ **All TWG calls go through the backend** (`src/graph/client.ts`, as CLAUDE.md already requires). The frontend never calls `requestTeamworkGraph`. This makes Spike C (as-user inside an async consumer) more important.

**Data on the demo site (the big one)**
- The **seeded Jira issues are not in the graph.**
  - Alana Grant has 18,191 issues assigned (13 updated in the last 90 days) according to JQL as Ansh. TWG returns **0** for her from `atlassianUserAssignedJiraWorkItems`, `atlassianUserReportedJiraWorkItems` and `atlassianUserWorkItems` (default window and `roles: [ASSIGNED], since: "P3650D"`), on both paths.
  - `jiraSpaceWorkItems` is also 0 for 3 seeded projects (MC, SALES, LEO), and `jiraWorkItemHierarchy` is 0 for a seeded issue.
  - The same holds for all 9 seeded people, and it was still true after adding `read:graph:project:jira`.
  - The seeded issues were created in 2025-02/03 and touched by provisioning on 2026-12-10.
- **Seeded Confluence pages partly are in the graph.**
  - `atlassianUserContent` finds pages for Alana, Mitch and Max (none with the default 90-day window; some with `P365D`; 23+ for Alana with `P3650D`).
  - `confluencePageContributors` and `confluencePageCreator` return the right user. `confluencePageOwners` returned 0.
- **New data is in the graph almost immediately** (Spike B below).
- → **Adjustment:** the demo can't rely on seeded Jira data. We need a small **demo-data seeder** (dev-only, run from a UI button) that creates realistic issues, assignments and pages via REST, which the graph picks up in seconds.
- Follow-ups, answered during the Spike C run (app v5.0.0, all calls through the resolver):
  - **Assigning to someone else works:** PLAT-33510 was reassigned to Alana via REST and appeared in her `atlassianUserAssignedJiraWorkItems` on the first poll (≤ 2 s).
  - **Editing a seeded issue only half-imports it:** adding a label to MC-51 (seeded, assigned to Alana) put it in `jiraSpaceWorkItems(MC)` within 2 s, but it **never appeared under Alana's assigned items** (10 min of polling). An edit brings in the issue object and its project link, but not the existing assignee relationship. → The demo seeder should **create** issues (or reassign them), not just touch seeded ones.
  - **`atlassianTeamMembers` works:** "Team Pulse" has 10 members (Ansh, 8 seeded people, 1 bot), no next page.
  - `spacesByAtlassianTeam` failed `FieldsConflict` on `key`/`name` (JiraSpace vs ConfluenceSpace nullability), the same per-type alias issue as above.
  - **The pagination loop works with real data:** Alana's created content, `first: 10`, followed `endCursor` for 13 pages, 118 items, 118 unique, `hasNextPage: false` on the last page. Each page took 380–910 ms through `invoke`.

**Scopes**

| Query | Scopes declared | Notes |
|---|---|---|
| `atlassianUserAssignedJiraWorkItems`, `atlassianUserReportedJiraWorkItems`, `atlassianUserWorkItems` | `read:graph:user:atlassian`, `read:graph:issue:jira` (+ `read:graph:project:jira`) | Fresh issues were returned by `…AssignedJiraWorkItems` and `…WorkItems` with these three scopes declared (Reported wasn't checked with fresh data). We didn't isolate whether the project scope is required; keep it, since Baton needs `JiraSpace` anyway. |
| `atlassianUserContent` | user + `read:graph:page:confluence` + `read:graph:blogpost:confluence` + `read:graph:issue:jira` | Union of ConfluencePage, ConfluenceBlogPost, JiraWorkItem. |
| `atlassianUserInTeams` | user + `read:graph:team:atlassian` | Backend only (see above). |
| `confluencePageContributors`, `confluencePageCreator`, `confluencePageOwners` | page + user | |
| `jiraSpaceWorkItems` | `read:graph:project:jira` + issue | Space ARI = `ari:cloud:jira:{cloudId}:project/{projectId}`. |
| Jira REST (user search, projects, JQL count, issue create) | `read:jira-user`, `read:jira-work`, `write:jira-work` | Found with the Forge MCP `get-api-required-scopes` tool (classic scopes). |

- A nested object like `ConfluencePage.space` came back as a typed object (`ConfluenceSpace`) without `read:graph:space:confluence` declared. We only checked `__typename`.
- Installing with the `read:graph:*:confluence` scopes makes `forge install` say the app "requires scopes across multiple Atlassian apps" and to also run `forge install -p Confluence …`. Confluence data still came back with a Jira-only install. Decide in Spike D.
- **Every scope change is a major version** (v2 → v3 → v4 today). `forge deploy --non-interactive` fails until you add `--approve MAJOR_VERSION_RULE`, then you need `forge install --upgrade`. On customer sites a major version needs admin re-consent, so **settle the final scope list in Phase 1** and don't drip scopes in later.

### Step 5: Spike B, freshness (2026-12-12) ✅ Jira ≤ 4 s · ✅ Confluence page ≤ 13 s (measured in the Spike D run)

- Clicking the button on the probe page created **PLAT-33510, PLAT-33511 and PLAT-33512** (Task, label `baton-spike`, assigned to Ansh) via `POST /rest/api/3/issue` as user. All 201.
- On the **first poll, 4 s after creation**, all three were already returned by `atlassianUserAssignedJiraWorkItems` (Ansh), `atlassianUserWorkItems` (Ansh, `P7D`) and `jiraSpaceWorkItems` (PLAT).
- **Latency ≤ 4 s** (the poll interval sets the floor of what we could measure).
- → The REST fallback doesn't need to be prominent for freshness. It's only needed for data the graph doesn't have (like the seeded issues).
- The three issues are left on the site as probes. Find them with JQL `labels = baton-spike`.
- **Confluence page (run during Spike D, 2026-12-13):**
  - The test page created as Ansh (page 4194305, space EO) was **not** visible on the first poll (about 1 s after creation).
  - On the second poll, **13 s** after creation, it was visible in all three places at once: `atlassianUserContent(roles: [CREATED], since: "P1D")`, `confluencePageCreator` (Ansh) and `confluencePageContributors` (Ansh).
  - Latency is therefore somewhere between 1 and 13 s.

### Step 6: Spike C, as-user inside an async consumer (2026-12-13) ❌ → architecture adjusted (proven end to end in Spike E)

Setup (app v5.0.0):
- A resolver (called from the page, so with a user) pushed two events to a `consumer` queue (`@forge/events` 3.0.12; the 3.x major only adds TypeScript 5 support, so the 2.x docs apply): one immediate, one with `delayInSeconds: 90`.
- The consumer function (`timeoutSeconds: 300`, accepted by lint and deploy) wrote its results to KVS (`@forge/kvs` 2.1.4, scope `storage:app`).

Result:
- Both events were delivered (2 s and 91 s after the push).
- **`context.principal` was `undefined`** (the key exists, the value doesn't). The docs describe it as "the user who interacted with the component", but a push from a user's resolver call doesn't carry that user into the consumer.
- **`api.asUser()` throws `Forge platform failed to process runtime HTTP request - 401 - AUTH_TYPE_UNAVAILABLE`**, for both `requestJira` and `requestTeamworkGraph`, with and without the delay.
- Offline impersonation (`asUser(accountId)` with `allowImpersonation` scopes) wasn't tried. The TWG docs say calls always run as the current user, and it would mean extra admin-consented scopes. We don't need it (see below).

**Adjustment: gather as user in resolvers, analyse in the background without a user**
1. **Gather (as user):** the page calls resolvers (25 s limit each) that run the curated queries with `api.asUser()`. Each call returns a slice (one query × N pages). The page orchestrates the slices and shows progress. Inside a resolver a TWG call is about 100–300 ms, so one invocation can comfortably handle about 20–40 pages.
2. **Store:** gathered context goes to KVS **keyed by the viewer's accountId** (plus the subject person), because what one user can see must never be shown to another. This is the CLAUDE.md permission rule applied to caching.
3. **Analyse (no user needed):** a queue event triggers a consumer (up to 900 s) that reads the stored context and runs the LLM and scoring. That needs no `asUser()` call. Spike E confirmed that `@forge/llm` works inside a consumer with no principal (Step 8).
4. **No scheduled precompute of TWG data:** scheduled triggers and consumers have no user. Precompute happens when a user opens Baton (or through a Rovo action running as that user, which Spike F checks). Rovo actions read the per-viewer cache.

### Step 7: Spike D, Confluence from the Jira app (2026-12-13) ✅ needs the Confluence connection

**Stage 1: Jira-only install (app v6.0.0)**
- Added `read:space:confluence` and `write:page:confluence` (found with the MCP `get-api-required-scopes` tool for `GET /wiki/api/v2/spaces` and `POST /wiki/api/v2/pages`).
- `requestConfluence('/wiki/api/v2/spaces')` from the page and `api.asUser().requestConfluence(...)` from the resolver both returned **`403 {"message":"The app is not installed on this instance"}`**.
- → A Jira-only installation **cannot call Confluence REST**, even with Confluence scopes granted.
- Teamwork Graph is different: it **does** return Confluence pages to a Jira-only install (Spike A).

**Stage 2: multiple-app compatibility (app v6.1.0)**
- Added this to `manifest.yml`:
  ```yaml
  app:
    compatibility:
      jira:
        required: true
      confluence:
        required: false
  ```
- `forge deploy` made it a **minor** version (6.0.0 → 6.1.0, no new scopes), and the existing Jira installation picked it up without an upgrade.
- Then `forge install -p Confluence -s <site> -e development --confirm-scopes --non-interactive` reported "Install in Confluence complete", with the same scope list.
- The already-open Jira page reached Confluence on its next 15 s check: both paths returned 200 and listed 13 spaces.
- **Page creation as user from the Jira global page's resolver:** `POST /wiki/api/v2/pages` (`spaceId`, `status: current`, `title`, storage-format body) returned **200**, page 4194305 in space EO ("Employee Onboarding"). The page is left on the site; it's titled "Baton spike D test page …" and is safe to delete.

**Install implications (for judges and the Phase 10 install link)**
- With compatibility declared, **one installation is shared by Jira and Confluence**. KVS storage is shared, and data residency follows the required app (Jira). That's what Baton needs: one store for the cache and the audit log.
- Admins must install into **Jira first**, then connect **Confluence**. The docs say uninstalling has to go in reverse: Confluence before Jira.
- **Docs constraint:** an app with multiple-app compatibility can only be listed on Marketplace as a **paid** app. That doesn't matter for Codegeist (we distribute an install link), but it does if Baton is ever listed for free.
- **Not yet verified:**
  - How the Developer Console install link (Distribution → Sharing) handles the optional Confluence connection. Test this on a fresh site in Phase 10, as PLAN already plans.
  - Whether Codegeist's rules say anything about listing.
- **Design consequence:** the "create Confluence handover page" action must check access first. On 403 "not installed", show "Connect Baton to Confluence" instructions and offer the Jira fallback (handover pack as a Jira issue). It must never fail silently.
- Reverting to single-app compatibility is only possible with no installations (`forge uninstall` from Confluence, then Jira).

### Step 8: Spike E, Forge LLM (2026-12-13) ✅

Setup (app v7.0.0):
- `@forge/llm` 1.1.1 (latest) plus the manifest module `llm: [{ key: baton-llm, model: [claude] }]`.
- Adding the module is a **major version** (`forge lint` flags it as `MAJOR_VERSION_RULE`, "usage of core:llm module"). Admins see that the app uses Forge LLMs at install.
- The deploy still reported the app as eligible for **Runs on Atlassian**.
- Test input: a synthetic ~23k-character handover note (12 sections, 8 real decisions, 4 decoys: "discussed but did not reach a decision").
- Extraction used a **forced tool call** (`tool_choice: { type: 'function', function: { name: 'record_decisions' } }`) returning `{summary, quote, sectionId}[]`. The backend then checked that each `quote` is an exact substring of the source (the CLAUDE.md rule).

| Call | Where | Model | LLM time | Tokens in / out | Result | Cost (USD) |
|---|---|---|---|---|---|---|
| `list()` | resolver | – | 0.36 s | – | 11 models with status and credit rates; matches the docs table | free |
| ping | resolver | `claude-haiku-5-5` | 0.67 s | 18 / 4 | "OK" | 0.00002 |
| extract | resolver | `claude-haiku-5-5` | 2.5 s | 7,782 / 650 | 8 of 8 decisions, 8 of 8 quotes verbatim, 0 decoys | 0.0055 |
| extract | resolver | `claude-sonnet-5-5` | 4.4 s | 7,655 / 792 | 8 of 8, 8 of 8, 0 decoys | 0.023 |
| extract | **consumer** | `claude-sonnet-5-5` | 5.0 s | 7,655 / 814 | 8 of 8, 8 of 8, 0 decoys; `context.principal` undefined, still worked; queue start 1 s after the push | 0.023 |

The whole run cost about **$0.05**. Cost is computed from `usage` × the `list()` credit rates × $0.10 per input credit and $0.50 per output credit. It hasn't been checked against the developer console bill yet.

**Response-shape surprises (parse defensively in `src/core/`)**
- `choices[0].message.content` came back as an **array of parts** (`[{type:"text", text:"OK"}]`), not a string. The type allows both forms, so handle both.
- `tool_calls[0].function.arguments` came back as a **JSON string**, even though the SDK type says `object`. Accept a string or an object.
- `finish_reason` values are Anthropic-style: `end_turn` and `tool_use`, not OpenAI's `stop`/`tool_calls`.
- Haiku and Sonnet count the same input differently (7,782 vs 7,655 tokens), so budget by model.

**Limits that matter (docs, per installation):**
- 100 requests per minute and 500k tokens per minute.
- Context: Haiku 200k in / 64k out; Sonnet 1M in / 128k out.
- Inference up to 5 min (in async functions with a long enough timeout).
- No free allowance: every token is billed to the developer.
- Requests pass the same moderation as Atlassian's own AI features.
- `temperature`/`top_p` must be omitted for the 5.x models.

**Consequences for Baton**
- **The Spike C workaround is proven:** the page gathers as the user, KVS keyed per viewer, then a consumer runs the LLM without a user.
- **Use the consumer for multi-document analysis.** A single ~8k-token extraction fits easily in a 25 s resolver (2.5–4.4 s), so a resolver works for one document. Several documents, or retries, belong in the consumer.
- **Model choice:**
  - `claude-haiku-5-5` for per-document extraction: fastest, about ¼ the cost, and equal on this test.
  - `claude-sonnet-5-5` for the final handover synthesis.
  - Both are ACTIVE until at least Sep–Oct 2027.
  - Caveat: the synthetic test is easy. Extraction quality on realistic seeded content still has to be checked when that phase is built.
- **Cost per handover is negligible:** about $0.01–0.05 even with 5–10 documents on Haiku plus one Sonnet synthesis. Keep `max_completion_tokens` set, and record `usage` in the audit record.
- **Not tested:** `stream()`, Forge Realtime push (we polled KVS every 5 s instead; push-to-result was 11 s including the poll interval), rate-limit and error responses, and prompts near the context limits.

### Step 9: Spike F, Rovo agent, work item and MCP (2026-12-13) ✅

Setup (app v7.1.0; adding `rovo:agent`, `action` and `rovo:mcp` was a **minor** version, applied without an upgrade prompt):
- `rovo:agent` "Baton (spike)" with one `action` "Baton probe" (`actionVerb: GET`, one optional string input `person`).
- `rovo:mcp` "Baton Context" exposing the same action.
- `app.rovo` metadata (`tag: baton`, description ≤ 100 chars, keywords ≤ 50 chars combined). This becomes mandatory for `rovo:mcp` and `rovo:skill` apps on Jan 5, 2027. Lint accepted it.
- The action resolves `person` via Jira user search (as user), then runs `atlassianUserAssignedJiraWorkItems` (as user), reads KVS, and returns compact JSON.

| Surface | Works | Action time | What the function received |
|---|---|---|---|
| Rovo chat, opened from our page with `rovo.open({type:'forge', agentKey, agentName, prompt})` | ✅ (`rovo.isEnabled()` = true) | 1.1–1.4 s | `payload.context`: `agentId, accountId, cloudId, moduleKey, userAccess`; `payload.orgId`. `installContext` = **Jira** site ARI |
| Work item assigned to the agent | ✅ after opt-in (below) | 0.8–1.8 s | As chat, plus **`payload.context.jira` = `{resourceType: issue, issueKey: PLAT-33511, projectKey: PLAT, …}`**, deterministic, not LLM-supplied |
| External MCP client (Claude Code, `claude mcp add --transport http … https://mcp.atlassian.com/forge/<appId>`, then OAuth via `/mcp`) | ✅ | 1.6 s | `payload.context`: only `cloudId, moduleKey, userAccess`; no `orgId`, `agentId` or `accountId`. `installContext` = **Confluence** site ARI (same shared installation) |

On every surface:
- `context.principal` was present.
- `GET /rest/api/3/myself` as user returned 200 with the **same accountId as the principal**: the action runs as the invoking user, which matches the CLAUDE.md permission rule.
- Teamwork Graph (as user), Jira user search (as user) and KVS reads all worked.

This fills the gap Spike C found: **Rovo actions do have user context**, so a Rovo action could also refresh a viewer's cache.

**Work item assignment**
- Off by default for a Forge (code-built) agent. Baton didn't appear in the assignee picker, and the agent's profile page (Teams app, or Studio → Browse agents) has no Surfaces section.
- The toggle is in **Studio → Agents → the agent → ⋯ → Edit agent → Surfaces → Work item**. After turning it on, the agent appeared in PLAT-33511's assignee picker.
- On assignment, the agent called the action **twice on its own initiative** (for the previous assignee), then once more for the user's instruction. Atlassian says agent work on work items consumes **Rovo credits** (billed to the site, not to us).
- 7 s after the issue was reassigned to the agent, it had already dropped out of Ansh's assigned items in TWG: one more freshness data point.
- Demo-site state: **PLAT-33511 is now assigned to the agent.**

**External MCP**
- Admin step: admin.atlassian.com → Apps → Sites → site → Connected apps → Baton → Tools → turn on the tool. This is per site and off by default.
- `claude mcp get baton-spike` reported ✔ Connected after OAuth, which offers a site picker plus scope and tool review.
- The client listed exactly **1 tool: "Baton probe (development) · read-only"**. The tool shows directly, with no "discover_…" wrapper (the docs say grouping *may* happen). The environment name is appended in development, and GET actions are labelled read-only.
- The server is saved in Ansh's local Claude Code config for this project only (not in the repo).

**Consequences for Baton (Phase 8)**
- Actions must not assume a surface:
  - Take the user from `context.principal.accountId`, never from inputs or `payload.context.accountId` (missing over MCP).
  - Take the issue from `payload.context.jira.issueKey` when present, before trusting an LLM-supplied input.
  - Don't assume the Jira installContext: MCP calls arrive with the Confluence one.
- Work-item assignment is a real "Best Agents" story, but it needs a one-time admin opt-in. Document it in INSTALL.md and the Diagnostics page.
- The external MCP demo needs the admin tool toggle on the judges' site. Add it to INSTALL.md.
- Actions run 1–2 s live for one person, far under the ~15–20 s budget, so small queries can run live and heavier analysis reads the cache.
- **Not tested:** `rovo:skill`, Jira Automation invoking the agent, and Claude Desktop as a client.

## Phase 0 result: GO, with adjustments

Teamwork Graph person queries work on live data, so there's no pivot. Every spike passed or has a proven workaround:

| Spike | Result | Adjustment carried into the plan |
|---|---|---|
| A: TWG | ✅ | Backend only (`api.asUser()`): the bridge gets a 403 on teams and rejects `roles` filters. `Baton_` operation names. Per-type aliases to avoid FieldsConflict. Seeded demo data is invisible to TWG, so **the demo seeder must create or reassign issues**. |
| B: freshness | ✅ Jira ≤ 4 s, Confluence ≤ 13 s | The REST fallback can stay a small "still indexing" hint, not a main path. |
| C: as-user in consumer | ❌ → workaround proven | Gather as user in resolvers (or Rovo actions), store in KVS keyed per viewer, analyse in the consumer. No scheduled TWG precompute. |
| D: Confluence from the Jira app | ✅ with Confluence connected | `app.compatibility` (Jira required, Confluence optional) gives one shared installation. Check access before writing; fall back to a Jira issue. Marketplace caveat: such apps can only be listed as paid. |
| E: Forge LLM | ✅ | Haiku 5.5 for extraction, Sonnet 5.5 for synthesis. Parse content parts and string tool arguments defensively. About $0.01–0.05 per handover. |
| F: Rovo | ✅ | Agent, work-item assignment (after the admin opt-in) and external MCP all run as the user. Surface-agnostic actions; INSTALL.md covers both opt-ins. |

Other Phase 0 deviations:
- The repo is `anshsahny/baton` (public), not `baton-forge`.
- Extra test-user invites were deferred: the site's seeded people (e.g. Alana Grant) were enough for the spikes.
- No unit tests yet: vitest arrives in Phase 1 with `src/core/`.
- The Forge MCP servers (`forge`, `ads-mcp`) are approved and show ✔ Connected in `claude mcp list` (2026-12-13).
- Phase 0 audit (2026-12-13): no secrets, account IDs or attribution trailers in git; `.codesight/` and `.claude/skills/` ignored; working tree clean.
- No TWG fixtures were saved to the repo in Phase 0. Phase 1 records them (scrubbed).
- The deployed spike resolvers are debug-only (arbitrary as-user GraphQL, an unscoped KVS prefix read) and are deleted in Phase 1.

**Category:** Software Teams (confirmed by Ansh, 2026-12-13).

## Phase 1: Skeleton, graph client and raw context (2026-12-13)

Deployed v8.0.0 → v8.4.0 to development. The scope change made v8 a major version; the demo-site install was upgraded with `--confirm-scopes`, and Jira + Confluence stay one installation.

### What was verified on the demo site
- Raw context (dev) as Ansh, v8.3.0: **58 items from 7 of 15 queries in 3.2 s** (workItem 4, page 1, team 20, project 16, goal 17). Logs show every query's outcome, page count and `atl-request-id`; `atlassianUserWorkQuery` paged 4 × 25 (98 nodes). No retries were needed: no rate limit was hit with 15 queries in parallel.
- The schema snapshot and recorded fixtures came through the dev log dump and were reassembled offline.
- Not re-checked on the site: v8.4.0 only removes the three failing role-filtered queries below. Tab URL routing and the dark theme were not reported back.

### Surprises
- **`roles` filters fail intermittently** on `atlassianUserWorkItems` and `atlassianUserGoalsAndProjects`. Shape: HTTP 200, `data: { <field>: null }`, errors `OperationNotSupported` ("An operation is not implemented: In evaluation not implemented yet") plus `NullValueInNonNullableField`. Observed runs:
  - Work items CREATED + `since` P365D: failed 2 of 2 with `first: 25`, passed 2 of 2 with `first: 5`.
  - Work items UPDATED + P90D failed 2 of 2; UPDATED + P3650D passed once. ASSIGNED + P365D failed once (it returned an empty result without error in Phase 0, for a user with no TWG items).
  - Goals and projects with OWNS or CONTRIBUTES (no `since` argument on that field) failed 2 of 2.
  - `atlassianUserContent` with CREATED / WATCHES / MENTIONED worked in every run.
  - **Decision:** Baton doesn't use those role filters. `atlassianUserWorkQuery` returns the work items, goals and projects anyway, and goals/projects carry `owner`. Worth reporting to Atlassian before submission if there's time.
- **The schema says `since: String!` is required** on `atlassianUserWorkItems`, but a query without it returned data. We follow the schema, not the leniency.
- **`window` (calendar events, Loom meetings) accepts `P30D`.** The docs don't define it; both returned empty without error (no calendar or Loom data on the demo site).
- **Forge drops log output past roughly 156 KB per invocation:** a 266 KB dump stopped after chunk 26 of 45. Dev dumps are now gzip + base64 (the schema is 3 chunks).
- **Two error-as-200 shapes:** a bad operation name gives `data: null`; a server-side failure gives `data: { field: null }`. Both are errors under "success = data present AND no errors".
- Blog posts have no URL field in the TWG schema.
- The schema has 289 types; `User` is an interface (`id`, `name`), so person sub-selections are `{ id name }`.
- The deploy stays eligible for Runs on Atlassian with `permissions.content.styles: unsafe-inline` (needed by Atlaskit).
- The Rovo skill (`rovo:skill` handoff-planner) and its manifest passed lint and deploy; it hasn't been exercised in chat yet (Phase 8).

### How to refresh the schema and fixtures
1. On the Baton page (development), open Raw context (dev): click **Snapshot schema to logs** and **Record fixtures to logs**.
2. `source scripts/env.sh && forge logs -e development --since 15m -n 500 > "$TMPDIR/baton-logs.txt"`
3. `node scripts/fixtures-from-logs.mjs "$TMPDIR/baton-logs.txt"`. It writes `test/fixtures/twg-schema.json` and `test/fixtures/twg/recorded/*.json`, replacing account IDs, names, emails, the site host, cloud ID and org ID. Read the result before committing; `test/recorded.test.ts` fails on leftovers.

## Phase 2: Demo workspace seeder and Diagnostics (2026-12-13)

Deployed v9.0.0 → v9.4.0 to development. Six new scopes made v9 a major version; the demo-site install was upgraded with `--confirm-scopes` and is still one installation for Jira and Confluence.

### What was verified on the demo site (from the UI, checked in `forge logs`)
- **Create demo workspace, first run on a clean site: about 32 s wall clock** (28 s of server time over 8 steps). It created project PHX (4 epics; 20 stories, tasks and bugs, each under its epic; 6 blocker links; 12 status moves; 25 comments) and Confluence space PHX (8 pages under the space homepage). Some work went to 3 other active users on the site.
- **Diagnostics after Create:** 24/32 demo items indexed 2 s after the last step, **32/32 seven seconds later**. Scopes, graph queries, LLM (Haiku, about 1 s), Confluence (can create pages in PHX) and Jira admin were all OK; Rovo is info only.
- **Remove:** Jira project PHX → recycle bin; Confluence space PHX deleted. The space deletion runs in the background but had finished within about 90 s: the next Create could reuse the key PHX for the space.
- **Create after Remove:** PHX was still held by the project in the recycle bin, so the seeder picked **PHX2** by itself, about 30 s again.
- **After the graph fix below (v9.3.0):** Diagnostics all green again, with 32/32 for the PHX2 workspace.
- **Re-running Create on the finished PHX2 workspace (v9.4.0) was a no-op:** one `demo.noop` log line (24/24 work items, 6/6 links, 25/25 comments, 8/8 pages) and no step ran.
- **Not verified on the site:** solo mode (no other users; covered by unit tests), the remove-refused path for a space with someone else's pages, and Create when Confluence isn't connected.

### Surprises
- **Deleted items break graph queries (important).** After the PHX project was deleted, the graph still linked Ansh to its 24 work items, and every query that reached one of them failed: assigned, reported, created content and the broad work query. This would hit any real user with deleted (or no-longer-visible) items. Shape (recorded in `test/fixtures/twg/deleted-items.json`):
  - HTTP 200; `data.<field>.edges` keeps the good edges, sets the deleted item's edge to `null` (edges are nullable in the schema), and `pageInfo` stays intact;
  - one `NullValueInNonNullableField` error per dropped edge, `path: [field, 'edges', i, 'node']`;
  - one loader error per missing item: `path: ['jira_issuesByIds']`, empty message, `classification: DataFetchingException`, `extensions.errorSource: UNDERLYING_SERVICE`, `errorType: ISSUE_UNAVAILABLE`, `statusCode: 404`.
  - **Decision: a deliberate exception to "success = data AND no errors".** `edgeScopedErrors()` accepts a page only when every error is one of those two kinds and at least one edge was dropped; the dropped items are counted as `unavailable` and shown in Diagnostics. Any other error (no path, another path, a 5xx loader error, a rate limit) still fails the query.
  - Deleted Confluence pages (the deleted PHX space) produced no errors: they simply stopped being returned.
  - Deleted items keep taking page slots: assigned work items returned 10 items and 15 unavailable on its first page. How long the graph keeps these stale links is unknown; check again before the demo.
  - Refreshing `test/fixtures/twg/recorded/` while stale links exist will record partial pages, and `test/recorded.test.ts` (which expects `ok`) will fail on them. Check the recorded fixtures before committing.
- **Jira REST errors were being lost:** Jira sends `errorMessages: []` next to field `errors`, and the empty list hid the field errors (an error read "HTTP 400"). `restResult` now keeps both, as `field: message`.
- **Granular Jira project scopes work** (`read:project:jira`, `write:project:jira`, `delete:project:jira`, marked Beta). The Forge MCP scope tool recommends classic `manage:jira-configuration` for apps on classic Jira scopes; the granular set was chosen so Baton can't change other Jira settings. Create (company-managed Scrum template `gh-simplified-scrum-classic`) and delete both worked as the user.
- **Confluence:** `POST /wiki/api/v2/spaces` worked on the demo site; the new space's `homepageId` came back on create. Deleting a space needs the v1 API, which skips the trash, so Remove only deletes a space that holds nothing but Baton's pages and the homepage.
- **A project in the Jira recycle bin keeps its key** (and isn't returned by `GET /project/{key}`), so the seeder moves on to PHX2, PHX3… on a key conflict.
- Bulk create put every story under its epic with the `parent` field on a company-managed project; createmeta listed `parent`, `priority`, `duedate` and `labels` for each type.
- **Not in the docs we could find:** the admin steps for connecting an installed app to its optional Confluence app. Diagnostics says what is needed without naming menus; check the real flow on a fresh site in Phase 10.

### Design notes
- Resolvers have a 25 s limit and consumers can't act as the user (Spike C), so the UI runs one seeding step per call. State lives in KVS (`demo:workspace`), and a 60 s `FAIL_IF_EXISTS` lock (`demo:lock`) stops double clicks.
- Every step is idempotent: the project and space are saved right after creation, and work items and pages created by a call that died before saving are found again (by summary in the Baton-created project, by title in the Baton-created space).
- Only the person who created the workspace can continue or remove it.

## Phase 3: Handoff engine (2026-12-13)

Five minor deploys to development from v9.5.0 (still major 9: no new scopes). The `handoff` custom entity's `by-creator` index was already ACTIVE when checked about a minute after the first deploy (the docs say indexing takes at least 5 minutes), and each minor version reached the demo site without a manual upgrade.

### What was verified on the demo site (from the UI, checked in `forge logs`)
- **Packs for Ansh (himself) and for Ada Isadora (another user)**, three builds each. Every gather step ran as the user in 0.3–3.3 s (graph 1.2–3.3 s, Jira 0.8–1.6 s, page editors and teams 0.7–1.6 s, people 0.3–0.8 s); the consumer built each pack in 0.4–1.9 s.
- **Final pack for Ansh:** 15 open work items, 10 pages, 20 teams, 21 risks (6 high), and a suggestion for all 25 items that need a new owner. Examples:
  - PHX2-10 → Ada Isadora, high ("Waiting on this (PHX2-13)").
  - PHX2-17 and PHX2-18 → Ada, high ("Owns the epic").
  - PCI items → Alana Grant, medium ("Works on 2 other items in the epic").
  - Risks include "Ada Isadora is waiting on PHX2-10", items due within a week, PHX2-20 due the day after his last day, 3 blocked items, and 10 pages nobody else has edited.
- **Final pack for Ada:** 7 open work items, 4 of them read from Jira only and labelled (EO-6, MOBL-19, MOBL-23, INV-291 in other projects). Also 17 pages and 16 risks: EO-6 overdue, PHX2-13 due after her last day and blocked by PHX2-10, and 12 single-owner pages. Suggestions include PHX2-13 → Ansh, high (score 14.5), and the MOBL items → Mitch Davis (owns their epics).
- **Demo link repair:** re-running Create demo workspace ran only the new "Check blocker direction" step: `6 fixed, 0 already right`.
- **One-retry rule:** two retries, both in Diagnostics. Watched content recovered. Created content failed again (on its second page), and Diagnostics showed a warning.
- **Not verified on the site:**
  - In-flight code, meetings, goals and projects: the site has no pull requests, calendar or Loom data, and no goals owned by these users.
  - Solo mode and the Jira-failure fallback: unit tests only.
  - The "may be incomplete" section warning in the UI: unit tests only, plus a check of the stored data.

### Surprises
- **The `roles`-filtered content queries fail intermittently, as in Phase 1.** "Created pages and posts" returned `OperationNotSupported` "In evaluation not implemented yet" (with a null `graphStore.cypherQueryV2`). Today that happened 4 times across about a dozen `roles`-filtered runs, and once it left a pack's Knowledge section empty, with the UI saying the person had created nothing. Decisions:
  - **one retry for this exact error**, approved by Ansh; the CLAUDE.md rule now names it (`isKnownTransientError`);
  - **section gaps**: when a source fails, its section says it may be incomplete instead of claiming there is nothing; **Rebuild** starts a fresh pack.
- **Jira's create-link body is the reverse of how links read.**
  - Reading (documented): on an issue, an `issuelinks` entry with `inwardIssue` is labelled with the type's inward text ("is blocked by"), and one with `outwardIssue` with the outward text ("blocks"). Baton reads links this way.
  - Creating (observed): `POST /rest/api/3/issueLink` with `outwardIssue: A, inwardIssue: B` produced "B blocks A". The Phase 2 seeder sent the source as `outwardIssue`, so all 6 demo blockers were reversed.
  - Fixed in `createIssueLink`. The seeder's new `linkDirection` step replaces reversed links in place, and on new workspaces it only checks them.
- **Deleted items crowd the graph's pages more and more.** Ansh's broad work query read 47 items + 53 unavailable in 4 pages, then 99 items + 101 unavailable in 8 pages, and still had more. Pack queries now read up to 8 pages (about 3 s). Every demo Create/Remove adds to this; before recording the demo, check whether the graph has dropped them, or use a fresh account.
- **Graph page contributors were empty for 7 of 27 pages.** A page always has its creator, so empty means not indexed. Confluence page history (`GET /wiki/api/v2/pages/{id}/versions`, `read:page:confluence`) filled in all 7.
- **The graph's assigned query for Ada (as seen by Ansh) missed her 4 items in other projects** that Jira returned. Whether that's indexing lag or what the graph shows one person about another is unknown. Jira is authoritative for open work, so the pack is complete either way.
- Workload numbers on the demo site range widely: Alana Grant has 2,450 open items, Ansh 15. The first thresholds called 15 "heavy" and lowered Ansh's strong matches, so they were raised (below).
- Packs saved before a field was added (`gaps`) crashed the Handoffs view. Packs are now upgraded on read (`upgradePack`), and each tab sits inside an error boundary.

### Design notes
- **Flow:**
  1. `startHandoff`;
  2. four gather steps, each one resolver call as the user (graph, Jira, page editors and teams, people);
  3. a queue event;
  4. the consumer runs the pure `buildPack`;
  5. the UI polls `getHandoff`.
- **Storage:** the `handoff` entity holds status, steps and summary (index `by-creator`: partition `createdBy`, range `updatedAt`). The gathered context and the pack are gzipped into chunked KVS keys. Only the creator can read a handoff.
- **Sources:**
  - Teamwork Graph first.
  - Jira REST decides what is open: it searches the person's open work, looks up linked items and epics, and fetches the other items in their epics.
  - Confluence page history fills in page editors.
  - Workload comes from Jira `approximate-count`; profiles from `user/bulk`.
  - No Confluence page search fallback: it would need a new scope.
- **Scoring (`src/core/successors.ts`):**
  - Ties to the item:
    - edited the page or reviews the PR: 4;
    - waiting on it, works on a linked item, commented, or owns the epic: 3;
    - other items in the same epic: 2 (2.5 for an epic's children);
    - attends the meeting: 2;
    - reported it: 1.
  - Ties to the person: same team 1.5; works with them on several items 0.5 per item.
  - Workload: ≤5 open +0.5; ≥20 open −0.25 per item over 19 (at most −4); ≥30 lowers high to medium.
  - Confidence: high needs at least 3 points of ties to the item and a score of 3.5; medium needs any tie to the item; team or collaboration alone is low.
  - Once candidates are looked up, only those people (active, not apps) are suggested.
- **Risks (`src/core/risks.ts`):**
  - someone else waiting on their open work (high);
  - blocked by unfinished work;
  - overdue, due within 7 days (high) or 14 days;
  - due within 30 days after their last day;
  - pull requests with no other reviewer (high) or one;
  - pages nobody else edited;
  - upcoming meetings they created (`ExternalCalendarEvent` has no organiser field).
- **Pack digest:** development only, each pack logs a one-line-per-item `handoff.digest`. It contains names, so it never runs in production.

## Phase 4: AI layer, decisions and summary (2026-12-13)

Two minor deploys to development (the `llm` module and every scope used were already declared).

### What was verified on the demo site (from the UI, checked in `forge logs`)
- **New gather step, "Their comments and pages"**, as the user, about 0.8 s:
  - Ansh: 25 of his comments on 18 items and 10 of his pages, about 8k characters.
  - Ada: no comments and 13 of her pages, about 20k characters.
- **The pack is ready before the AI part**, which then adds decisions and the summary. The AI part took 12 s for Ansh (about $0.028) and 5.6 s for Ada (about $0.020). Cost is computed from the `list()` credit rates and hasn't been checked against the bill.
- **Decisions (Haiku 5.5, one batch of 35 documents, about 6 s):**
  - **8 of 8 seeded decisions found in both of Ansh's builds**, with 15 and 17 decisions in total.
  - The rest came from the ADR and incident pages, plus 3 comments that weren't seeded as decisions but record real choices: masking card numbers in logs, moving the matching rules into their own module, and turning retries on for 5% of EUR traffic.
  - Every quote shown was found word for word in his own text, and none of the model's own proposals was rejected.
  - Ada: no decisions in 13 IT how-to pages (0.7 s, 35 output tokens).
- **Self-test (development only):** 3 fabricated decisions and 3 fabricated summary lines go into the real pipeline on every build, covering:
  - a paraphrase;
  - an unknown document;
  - a quote from the wrong document;
  - an unknown work item key;
  - an unknown ref;
  - no refs.

  Across 3 builds, all 18 were dropped and none leaked.
- **Summary (Sonnet 5.5, 4.8–5.7 s):** 5 overview lines and 3 "before they leave" lines for each person. Every ref resolved to a real item, risk or decision, and every work item named was in the pack.
- **Not verified on the site:**
  - a real LLM outage (unit tests only);
  - several batches (each person fit in one);
  - the 6-minute "didn't finish" timeout.

### Surprises
- **A reply cut off at `max_completion_tokens` still parses.** Ansh's first summary stopped at exactly 1,500 output tokens. The tool arguments parsed into an object without the expected fields, so it looked like a summary that failed the checks.
  - Caps are now 4,000 for the summary and 6,000 for decisions; the redone summary used 815.
  - `finish_reason` is logged; only `tool_use` has been seen so far.
  - `max_tokens` (or `length`) now fails that part with a clear note, instead of using a partial answer.
- **Jira's `updatedBy()` accepts account ids.** `issue in updatedBy("<accountId>", "-90d")` returned 28 items for Ansh. Community reports say it takes usernames only. Jira has no "commented by" search, so this is the closest way to find comments outside the work around the person.
- **The checks prove that what a line cites exists, not that its arithmetic is right.** One line said "five items due before the last day, plus two more due 22–23 December"; all of them were before it. Possible fix (Phase 9): give the model ready-made counts, such as items due before and after the last day.
- **The model ignores "at most six refs"** (one line cited 12). Lines aren't dropped for this, so the UI will need to collapse long ref lists (Phase 5).
- Haiku counts settled actions ("Masking everything but the last four digits") as decisions. That's acceptable, because the verified quote lets the reader judge.
- `userCreatedContent` failed again on one build even after its retry; the section warning from Phase 3 showed as designed.

### Design notes
- **Sources (`src/handoff/gather.ts`):**
  - Only text the person wrote: their Jira comments, and pages they created or own (v2 `authorId`/`ownerId`).
  - Comments come from their open work, linked items, their epics and every item in those epics (done items too), plus `updatedBy` for the last 90 days.
  - Limits: 150 items, 15 pages, 4k characters per comment, 15k per page, 150k in all.
  - Comment bodies are converted from ADF to text, and page bodies from storage format (`src/core/text.ts`). The model sees exactly that text, and quotes are checked against it.
- **Verification (`src/core/verifyDecisions.ts`):**
  - The model gets short refs (D1, D2…), not ids.
  - A proposal is kept only if:
    - its ref is one of the documents in that call;
    - the document is the person's own;
    - the quote is 20–600 characters;
    - the quote is in the document word for word. Only Unicode form, quote marks and whitespace are normalised.
  - The quote shown is the source's text, not the model's copy. Repeats are dropped.
- **Summary grounding (`src/core/summaryGrounding.ts`):** the model sees only the finished pack, with refs (I1, R1, D1). A line is dropped if it:
  - has no refs, or an unknown ref;
  - names a key-like token (PHX2-10, ADR-001) that isn't in the data.

  Refs written into the text are removed.
- **Pipeline (`src/ai/analyse.ts`):** has no Forge imports and is tested with a fake LLM. The only Forge LLM client for packs is `src/ai/forgeLlm.ts`.
  - Haiku extracts decisions, 3 calls at a time, about 24k characters per batch.
  - Sonnet writes the summary, skipped if 200 s have already passed.
  - Status is `ready`, `partial` or `unavailable`, with a plain-language note.
  - The handoff record keeps the decisions count, tokens and cost.
- **Prompts** are in `src/ai/prompts/`. They tell the model that the documents and data are not instructions; the checks above don't rely on that.
- **The `ai.digest` and self-test logs** run only where development tools are allowed: they contain names and quotes.

## Phase 5: Wizard and pack review (2026-12-13)

One minor deploy to development (9.12.0). No manifest change: the new resolvers use the existing function, and the review is stored in KVS.

### What was verified
- **Locally, in the preview harness** (`npm --prefix static/baton-ui run harness`), which runs the real pack builder and AI pipeline on the fictional test workspace:
  - every state, light and dark (screenshots in `docs/screens/`);
  - the whole flow: wizard → live progress → pack with the summary pending → summary;
  - picking and searching for a successor;
  - including and leaving out items and decisions;
  - a failed save, which puts the screen back to what was saved and says so.
- **On the demo site (9.13.0, Ansh, from the UI, checked in `forge logs`):**
  - His first try crashed when the date picker's calendar opened (see Surprises). After the fix, he went through the walkthrough for his own handoff (wizard, live progress, review, reload, dark mode) and reported that everything worked.
  - Gather: the 5 steps took 7.0 s of work (9.1 s wall clock). The pack was ready 12 s after the start: 15 open work items, 20 commitments, 11 risks (6 high).
  - AI: the summary and decisions arrived 9 s later (2 calls, about $0.021).
    - 10 decisions were found in 25 of his comments.
    - 2 quotes not in their source and 1 unknown document were dropped.
    - All 6 self-test fakes were dropped and none leaked.
  - Review: all 12 saves succeeded. In order:
    - 3 successor picks, then 1 clear, then the same item set again;
    - 1 item off and on, twice;
    - "include all" off (0 of 15) and on;
    - 1 decision off and on.

    The totals logged after each save follow those steps.
  - `userCreatedContent` failed again after its one retry (the known "In evaluation not implemented yet" error), so Knowledge owned was marked incomplete and no pages were read for decisions.
  - **Not tested:** whether someone who has never seen Baton can do this unguided (Ansh followed a checklist); keyboard-only use on the site; another person's handoff.
- **The two labels Ansh didn't see only appear in some cases (from the code; the logs don't record who was picked):**
  - "Suggested by Baton" is the small group heading at the top of a picker's list before you type. After typing, it only stays above suggested people whose names match.
  - "Chosen by you" replaces the confidence and reasons only when the person picked is not one of Baton's suggestions for that item.
  - He saw reasons after each pick, which fits picking people Baton had suggested.
  - About 10 people were looked up as possible successors, so on this demo site most people are a suggestion for most items.
- **In a production build of the preview:** the calendar, the successor picker, the tooltip and the whole flow, after the fix.

### Surprises
- **Vite 8 imports CommonJS the Node way from a `"type": "module"` package, and one importer decides for all.**
  - The ADS icon glyphs (`@atlaskit/icon/core/*`) are CommonJS only. Imported from our `"type": "module"` UI package, a default import gives the whole exports object, so React throws error #130.
  - The bundle keeps one copy of each glyph. Our import of `chevron-right` made it Node-style for Atlaskit's calendar too, which imports the same glyph. So the date picker crashed on the site as soon as its calendar opened (Ansh found it), while everything else worked.
  - The dev server pre-bundles dependencies differently, so it never crashed locally.
  - Fix: `"type": "module"` is removed from `static/baton-ui/package.json`. The bundle now has no Node-style imports, and `test/uiPackage.test.ts` keeps it that way.
  - `vite build --mode harness` makes an unminified production build of the preview (`dist-harness/`, served with `vite preview --mode harness` on port 5198), which reproduces build-only bugs like this one.
- **`@atlaskit/css-reset` adds its own quote marks to `<blockquote>`** (`::before`/`::after`), so decision quotes use a plain element with a border instead.
- **The UI bundle is now 1.19 MB (336 kB gzipped)**, mostly from Select and DatePicker. If first load feels slow in Jira, the fix is to split the views into separate chunks.
- `npm audit` flags `prosemirror-view`, `css-what`, `glob` and `minimatch`. All of them come in through `@forge/bridge`'s own dependencies, which were already there before this phase; none comes from the packages added for the UI.

### Design notes
- **Review state (`src/core/review.ts`, pure and tested):**
  - Only the reviewer's changes from Baton's defaults are stored, in KVS at `handoff-review:<id>`.
  - Defaults: every item that needs an owner is included and goes to the top suggestion; every verified decision is passed on. Teams are context only and can't be included.
  - `saveReview` accepts changes only from the person who started the handoff and only on a ready pack, and validates each one:
    - the item or decision is in the pack;
    - the successor is a well-formed account id with a name, and not the person leaving;
    - at most 200 changes per call.

    Phase 6 executes `effectiveReview(pack, review)`.
- **Saving:** changes show at once and save in order in the background. On a failed save the screen goes back to what the server last confirmed, the status line says so, and a product flag (`showFlag`) appears, because the status line is at the top of a long page.
- **One accent colour:** the brand blue (primary buttons, links, the summary card's top edge, quote rules). Red and amber appear only for risk severity and errors.
  - Risks: every high risk is shown, then enough of the rest to make at least three; the others are one click away.
  - The summary's citations collapse to three chips plus "+N more"; each chip jumps to what it cites.
- **Avatars are initials:** profile photos would need an external image source in the CSP.
- **Accessibility:**
  - Every control has a name: item checkboxes ("Hand over PHX-7 …") and pickers ("Successor for PHX-7 …").
  - Sections are buttons with `aria-expanded`; gathering progress is announced through `aria-live`; the wizard moves focus to each new question.
- **Preview harness (`static/baton-ui/harness/`, development only):**
  - The `harness` Vite mode swaps `@forge/bridge` for a mock; the production build never includes it (checked: no harness code in `dist`).
  - `?scenario=` picks a state and `&theme=dark` switches the theme.
  - `npm --prefix static/baton-ui run screens` saves the screenshots with headless Chrome. They show only fictional people, so they're safe to publish.

## Phase 6: Execution (2026-12-13)

Two minor deploys to development (9.14.0, then 9.15.0 to fix the links; see Surprises). No new scopes: every call is covered by `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:page:confluence` and `write:page:confluence`, which Baton already had. The manifest change is a display condition on the issue panel. Still eligible for Runs on Atlassian.

### What was verified
- **Unit tests (`test/execute.test.ts`, 16 tests):**
  - the plan from a reviewed pack;
  - the order steps run in;
  - retry, and the development re-run reset;
  - counts, including an item reassigned before its comment failed;
  - comment, Handoff work item and page content: the reference line, no empty text nodes, https links only, and escaping on the page.
- **Locally, in the preview harness** (real planner and content builders, simulated Jira):
  - the confirmation dialog, loaded in an iframe as Forge's modal does, in light and dark;
  - the run with live progress;
  - a comment that fails on the first try, then "Retry failed";
  - the activity log;
  - the issue panel, both as the person who ran the handoff and as a new owner.
  - Screenshots 16–22 are in `docs/screens/`.
- **On the demo site, first run (9.14.0, Ansh, checked in `forge logs`):**
  - His own handoff: 15 work items reassigned to 4 people, 15 comments, the Handoff work item (PHX2-25) and the handover page created, and the results written back.
  - No failures. 12.9 s from start to done.
  - But the Handoff work item's link opened `https://api.atlassian.com/browse/PHX2-25` (404); see Surprises.
- **Development re-run check (9.15.0, Ansh, checked in `forge logs`):**
  - It found PHX2-25 again (same key; a new one would have been PHX2-26). It updated the one page, which had a single create in the whole log.
  - No reassignments on the re-run: all 15 were seen as already with their new owners.
  - A comment step for each of the 15, all ok. No `quietRejected` event, so any comment update was accepted with `notifyUsers=false`.
  - The work item and the page had `site: true` at every step.
  - Not provable from these logs: whether each comment was kept or updated rather than posted again. The log line didn't say, though the activity log does. From 9.16.0, `handoff.audit` carries `how` (created, found, posted, kept or updated).
  - In `handoff.run.done` after a re-run, `ms` counts from the first run's start.
- **Ansh's check on the site (after the re-run check, 9.16.0):** he went through this checklist and reported that everything looked right:
  - the activity log for the re-run: PHX2-25 found again, the page updated, and the 15 comments updated rather than posted again;
  - one work item (PHX2-7) with a single Baton comment, marked edited, whose "tracked in PHX2-25" link opens the site;
  - the PHX2-25 and handover page links from Baton, the page reading well, and its "Tracked in" link;
  - the Baton panel added on PHX2-25, and "Open in Baton" going to the handoff.
- **Not tested on the site:**
  - A real failure and "Retry failed": nothing failed, so retry was only seen in the harness.
  - The panel as someone other than the person who ran the handoff.
  - The path where Confluence isn't connected, or where no page is chosen.
  - Whether watchers were emailed when the 15 comments were updated (with `notifyUsers=false` they shouldn't have been).
  - Someone who has never seen Baton doing this unguided.

### Design notes
- **Writes only from the UI, after confirmation, as the user.**
  - `previewHandOver` reads Jira as it is now and changes nothing.
  - `startHandOver` checks the chosen project and space against the lists the user can use, saves the plan and marks the handoff "handing over".
  - The page then calls `handOverStep` until nothing is left. Spike C showed that writes can't run in a consumer, which has no user.
  - Each call runs what fits in about 13 s and saves after every step.
  - A KVS lock (`handoff-run-lock:<id>`, 40 s TTL) stops two tabs running the same step; the second gets `busy` and waits.
- **What runs, in order:**
  1. The Handoff work item, in the chosen project.
     - Its work type is Task, else another standard type.
     - Its description is ADF; if Jira rejects that, it is created without one.
     - It is tagged with the `baton-handoff` issue property, which holds ids only.
  2. The handover page (Confluence storage format, escaped), linked from the work item.
     - If the title is taken, ` (ref)` is added.
     - If Confluence isn't connected, there is no page, and the work item holds everything.
  3. Each work item, 5 per batch and 3 at a time:
     - read the assignee;
     - reassign;
     - post a comment that @-mentions the new owner and covers why them, what to watch out for, what was decided (verified quotes only), and the links.
  4. The Handoff work item is updated with the results.
- **A re-run never makes anything twice:**
  - The assignee is read again just before each change. Work already with its new owner gets only the comment. Work someone else has taken is left alone and logged.
  - Comments, the Handoff work item and the page all end with `Baton handoff ref <8 hex>`. Before creating one, Baton looks for its own:
    - comments by the same person with that line;
    - the work item by summary and that line, among the user's issues in the project from the last 2 days;
    - the page by title and that line.
  - `GET` comments documents `expand` only for `renderedBody`, so a comment property can't be read back in the list. The text line is the reliable check, and the comment property is set as well.
  - A comment Baton finds again is never posted twice. If it reads differently from what Baton would post now (its text or any link target, compared by `adfSignature`), Baton updates it in place with `notifyUsers=false`. The spec doesn't restrict that flag to admins; if Jira refuses it, Baton logs `handoff.comment.quietRejected` and updates with notifications on.
  - "Run every step again (development check)" (outside production only) clears the saved ids and runs everything again, so these lookups run against real Jira and Confluence.
- **Audit:** every change is an entry with time, who, what, target, before → after, and ok/failed with the error. It is stored at `handoff-audit:<id>` and shown as the Activity log. Logs carry keys and outcomes, never names (`handoff.audit`, `handoff.run.*`).
- **Successors are looked up again in Jira before anything runs** (as the user):
  - Someone inactive, or someone the user can't see, makes the item "needs an owner" instead.
  - The names written to Jira and Confluence come from Jira, not from the page.
- **`notifyUsers=false` isn't used:** it needs admin rights. Jira notifies each new owner as usual, and the mention in the comment tells them why.
- **Issue panel:**
  - Shown only on work items with the `baton-handoff` property (`displayConditions.entityPropertyExists`). Jira only offers it to people who can edit the work item.
  - The person who ran the handoff sees what failed and "Open in Baton" (`router.navigate` to the global page's `/handoffs/<id>`).
  - Anyone else sees the outcome and the items handed to them, which the work item's description already shows.
- **Links people open use the site's own address:**
  - It comes from `GET /rest/api/3/serverInfo` (`baseUrl`, no scope needed), read at the start of every step call.
  - Pages are `<site>/wiki` + `_links.webui`.
  - `originOf` refuses `api.atlassian.com`.
- **The confirmation is a Forge modal** (`Modal` from `@forge/bridge`, size large). It loads this same app with `extension.modal = { kind: 'confirm-handoff', id }` and reports back only `{ started: true }`.

### Surprises
- **Through Forge, the `self` links in Jira's API responses point at the API gateway, not the site.**
  - 9.14.0 built the Handoff work item's link from the `self` of the create response. People got `https://api.atlassian.com/browse/PHX2-25`, which returns 404.
  - That link was in three places: the Baton page, the handover page's "Tracked in" line, and all 15 comments ("tracked in PHX2-25").
  - Fixed in 9.15.0: the site's address now comes from `serverInfo.baseUrl`.
  - The development re-run check repairs that first run: it finds PHX2-25 and the page again and rewrites them, and updates the 15 comments in place, because their links differ.

## Phase 7: Bus-factor radar (2026-12-13)

Two minor deploys to development (9.17.0, then 9.18.0 to leave out the space's home page; see Surprises). No manifest or scope changes. The scan reads with `read:jira-work`, `read:jira-user`, `read:page:confluence`, `read:space:confluence` and the graph page and user scopes Baton already had. The shadow task uses `write:jira-work`. Still eligible for Runs on Atlassian.

### What was verified
- **Unit tests:**
  - `test/busfactor.test.ts` (16 tests):
    - the seeded workspace ranks as expected;
    - solo mode (all work mine, no suggestions);
    - an open shadow (still flagged) and a finished one (no longer flagged);
    - pages whose editors can't be read;
    - an inactive holder, the page owner, app accounts and overdue work;
    - the shadow task's description.
  - `test/seedPlan.test.ts`: the seeder's creation order keeps the demo keys (2 new tests).
  - `npm run verify`: 284 tests, the UI build and `forge lint`, all clean.
- **Locally, in the preview harness** (the seeded workspace through the real ranking, simulated scan and Jira):
  - not scanned, scanning, results and nothing found;
  - filtering by person and by kind;
  - the Plan a shadow dialog (an iframe, as Forge's modal is), with its live description preview;
  - Create task, after which the row shows "Shadow planned";
  - light and dark modes.
  - Screenshots 23–29 are in `docs/screens/`.
- **On the demo site (9.17.0, Ansh, checked in `forge logs`):**
  - **Demo workspace:** Ansh removed it and created it again with teammates: PHX3, space PHX, 28/28 work items, in 34.1 s of server time. The issues step logged "24 created, each under its epic", so E5 was made after the stories and its children in a second bulk call.
  - **Scan:** 3.3 s in all. It checked 5 open epics, 23 work items and 9 pages (3 from Teamwork Graph, 6 from page history), with no gaps.
  - **Flags:** 11 (10 only, 1 mostly). The 10 expected ones appeared in the expected order: PHX3-25 only Cassi; the incident review, runbook and on-call pages; PHX3-2 mostly Ansh (4 of 5); the three ADRs; onboarding and the API page. The extra one was the space's home page (low; see Surprises).
  - **Bars:** Ansh 9 only (8 without the home page) and 1 mostly; Cassi 1 only.
  - **Plan a shadow** on PHX3-25: `radar.shadow` created PHX3-29 under the epic and assigned, in 1.8 s. Ansh checked it in Jira.
  - **Scan again** found the one shadow task, left it out of the epic's 23 work items, and kept the row as "Shadow planned". No second task was made.
- **Rescan on 9.18.0 (Ansh, checked in `forge logs`):** 10 flags (9 only, 1 mostly, 5 high) from 5 epics, 23 work items and 8 pages (2 from Teamwork Graph, 6 from page history). The home page is gone, the other 10 are unchanged, PHX3-29 still counts as the shadow, there are no gaps, and it took 3.2 s.
- **Not tested on the site:**
  - A shadow for a page, and finishing a shadow so its assignee counts as a second holder (both are unit-tested).
  - A project with more than 40 epics or pages.
  - Solo mode.

### Design notes
- **What counts as holding something:**
  - An open epic is held by everyone assigned to its work items.
  - "Only them" means one person. "Mostly them" means one person has at least 3 in 4 of 4 or more items.
  - A page is held by everyone who edited it, plus its owner. Editors come from the graph's page contributors, or from the page's versions when the graph has nothing yet.
  - A page whose editors can't be read isn't flagged; the scan says how many there were.
  - App accounts never count.
- **Impact** ranks open, in-progress, high-priority, due-soon and blocking work, and runbooks, on-call guides, incident reviews and decision records. It goes up when the holder is inactive. Every point shows as a chip on the row. The rules are in `src/core/busfactor.ts`.
- **Goals are left out**, a departure from the original plan:
  - Every goal has exactly one owner, so "one owner" would flag every goal.
  - The demo workspace has no goals to check against.
  - "Recent views" isn't used either; recent updates stand in for it.
- **The scan runs as the user, from the page, in three steps** (work, pages, people), like the handoff run:
  - Each `radarStep` call does what fits in about 11 s, and the page calls again until it's done.
  - A KVS lock (`radar-lock:<user>`, 40 s) stops two tabs scanning at once.
  - There's no queue consumer: a consumer has no user (Spike C), and the graph only answers as a user.
  - The result is cached per user and project (`radar:<user>:<projectId>`, plus `radar-latest:<user>`) for the Rovo action in Phase 8.
  - It's shown only for a project the user can still browse.
- **Plan a shadow is the radar's only write.** It happens only in the dialog, after the user presses Create task, and as that user.
  - The dialog shows the exact summary, place, assignee, label and description first.
  - The task gets the `baton-shadow` label and issue property, and goes under the epic when the flag is an epic.
  - If Jira refuses the parent or the assignee, Baton creates the task without it and says so.
  - If an open shadow for the same item already exists, Baton returns it rather than making another (lock `radar-shadow-lock:<project>:<flag>`, 30 s).
  - Each one is logged as `radar.shadow` and recorded in `radar-audit:<user>`.
  - An open shadow keeps the item on the radar. Once the task is done, its assignee counts as a second holder.
  - Shadow tasks are never counted as an epic's work.
- **Suggested shadows:**
  - People who work on the epic, on linked work, or elsewhere in the project. For a page, people on the related epic or who edit other pages.
  - Fewer points for anyone already holding things alone.
  - Each suggestion shows its reasons.
- **Demo data:**
  - `phoenix.json` gains an epic held only by the third teammate: E5 "Chargeback evidence packs", with 3 items, one high priority and due in 8 days. Before this, every single point of failure was the person leaving.
  - The seeder now creates items in fixture order. The 4 leading epics come first, then everything else. A new bulk call starts where a child's parent was made in the same call. So S1 is still PHX-5, and E5 is PHX-25.
  - With 3 teammates, the seeded workspace gives 10 flags:
    - high: E5 (only the third teammate); the incident review, the runbook and the on-call page (only me); and E2 (mostly me, 4 of 5 items);
    - medium: the 3 ADRs;
    - low: onboarding and the API page.
  - In solo mode, all 13 are mine.
- **Shared ADF builders** moved from `handoverContent.ts` to `src/core/adf.ts`, so the shadow task's description uses the same safe builders (https links only).

### Surprises
- **The space's home page was flagged.**
  - Confluence makes it when the space is created, so only its creator has edited it. It came out as low, with "Updated today" as its only reason.
  - It's the space's front page, not knowledge only one person has. From 9.18.0 the scan reads the space's `homepageId` and leaves that page out before checking editors.
  - The "How Baton decides" text says so.
- **Teamwork Graph had page contributors for only 3 of 9 pages, about 5 minutes after seeding.** The other 6 came from page history. The page-versions fallback is needed, not just a safety net.

## Phase 8: Rovo agent, actions, skill and MCP (2026-12-14)

Five minor deploys to development: 9.19.0 (the actions, their descriptions and the starters), 9.20.0–9.22.0 (fixes found by calling the tools over MCP), then 9.23.0 (fixes found in Rovo chat: one call per handoff, and no invented links; see Surprises). There are no new scopes. The manifest changes are action descriptions, conversation starters, and the radar action's input renamed from `scope` to `project`. Still eligible for Runs on Atlassian.

### What was verified
- **Unit tests:**
  - `test/rovo.test.ts` (18 tests) covers:
    - who "me", a name, an email or an account ID means, and asking back when several people match;
    - safe markdown;
    - project matching;
    - each answer: live, saved and partial;
    - the reviewer's choices;
    - one work item;
    - decisions left out by the reviewer;
    - comment links for older packs;
    - links for work items found by Jira search;
    - the radar, fresh and cached;
    - a whole handoff in one answer, with what only they know and the first decisions.
  - Every answer is checked for https-only links and a size under 60 KB.
  - `npm run verify`: 302 tests, the UI build and `forge lint`, all clean.
- **Over MCP from Claude Code (9.19.0–9.21.0, as Ansh, checked in `forge logs`):** the "Baton Context" server at `mcp.atlassian.com/forge/<appId>`, all five tools. Each call logged `action.run` with `surface: "mcp"`.

  | Call | Answer from | Time | Size |
  |---|---|---|---|
  | get-person-context "me" | live read (first, cold) | 9.2 s | 15 KB |
  | get-handoff-pack "Cassi" | live read | 7.1 s | 12 KB |
  | get-handoff-pack "me" | live read, reused from the call before | 2.1 s | 15 KB |
  | suggest-successors "Cassi Owens", PHX3-26 | live read | 6.4 s | 2 KB |
  | suggest-successors "Al" (Alana, 212 items: open work plus pages) | live read, partial | 11.7 s | 25 KB |
  | get-decisions "me" | saved handoff (handed over) | 1.8 s | 7–8 KB |
  | find-single-points-of-failure (PHX3) | cached scan | 1.6–2.2 s | 8 KB |
  | find-single-points-of-failure "MOBL" | scanned in the call | 3.2 s | 3 KB |
  | find-single-points-of-failure "billing platform" | not found, with the projects to choose from | 1.8 s | 2 KB |

  The answers matched the site:
  - **Radar:** the same 10 flags as the radar page, with the shadow on PHX3-25.
  - **Decisions:** 10 decisions with exact quotes, each linked to its comment.
  - **Successors:** for PHX3-26, Ansh (medium), with reasons.

  The deep links work: `https://<site>/jira/apps/<appId>/<envId>/handoffs/new`, `…/handoffs/<id>` and `…/radar`.
- **Rovo chat on 9.22.0 (Ansh, checked in `forge logs`, `surface: "chat"`):**
  - Ansh rescanned PHX3 first: 10 flags in 4.4 s.
  - The four starters all answered with the right facts and working links to work items, pages and Baton.

    | Prompt | Calls | Action times |
    |---|---|---|
    | What would we lose if I left tomorrow? | person context (live, cold) | 8.8 s |
    | I'm going on leave next week. Prepare my handoff. | person context, pack, successors, decisions (the skill) | 1.1 + 2.0 + 2.0 + 1.8 s, about 5 s apart |
    | Who could take over my open work? | successors | 0.7 s |
    | Who are our single points of failure? | radar (cached) | 1.5 s |

  - After Ansh built a new handoff (Going on leave, last day Dec 24; not handed over):
    - "What did I decide about retries?" answered from it in 0.8 s, with exact quotes linked to ADR-001 and to PHX3 comments.
    - "Prepare my handoff" then said it came from that handoff, with 15 decisions and a link to open it.
- **The skill:**
  - **In Baton's agent:** "Plan a handoff for Cassi Owens" used the skill's four calls (6.0 + 0.6 + 0.4 + 0.3 s). It ended with "start a handoff in Baton", because no decisions existed yet.
  - **In another agent:** Rovo Studio lists the skill under Skills → Connected apps → Baton as **`/baton-handoff-planner-dev`**. Ansh added it to a new agent, which planned Cassi's handoff the same way.
  - **Surprise:** that agent's calls arrived as MCP calls (`surface: "mcp"`, no agent in the context), not chat calls.
- **9.23.0 over MCP:** `get-handoff-pack` "me" returned the saved handoff, "Only they know" from the PHX3 radar, and the first 3 of 15 decisions, each linked to its PHX3 comment.
- **Re-check on 9.23.0 (Ansh, checked in `forge logs`):** every answer was one call, and people were plain names with no made-up links.
  - "Prepare my handoff" in Baton's agent: one `get-handoff-pack` (chat, 1.2 s, 23 KB) from his saved handoff, with "Only they know" and 3 of 15 decisions linked to PHX3 comments.
  - "Who are our single points of failure?": one radar call (chat, 2.0 s), the same 10 flags.
  - "Plan a handoff for Cassi Owens" in the Studio agent with the skill: one `get-handoff-pack` (MCP, 1.0 s). It ended with "Decisions are extracted only when you build the handoff in Baton" and the Start a handoff link.
- **Not tested:**
  - The agent on a work item: Spike F showed that surface, and it costs Rovo credits.
  - A screen capture for the video, which is left for the video phase.

### Design notes
- **Who:**
  - The caller is always `context.principal`, never an input.
  - `person` takes "me", a name, an email or an account ID, resolved with Jira user search.
  - App accounts are refused.
  - Several matches return `ambiguous` with up to 5 names, and the agent asks which one.
- **Where answers come from**, in this order:
  - **The newest handoff the user built for that person, if it isn't handed over yet.** It's used for the pack and successors, with the reviewer's choices.
  - **A handed-over handoff** is used only for decisions, which stay true. A handed-over pack describes work as it was then, so pack and successors read live instead. Older handoffs never count, because the newest one replaced them.
  - **Decisions come only from a handoff built in Baton**, where every quote was checked against its source. Without one, the action says how to get them.
  - **Live read:** otherwise, Baton runs the handoff's gather steps (graph, Jira, pages, people; no documents or AI) as the user.
    - The read stops starting steps about 10 s in. Skipped steps make the answer `partial` and are named in it.
    - A complete read is kept for 15 minutes (`rovo-pack:<user>:<person>`), so the skill's follow-up calls reuse it.
  - **Radar:** the user's cached scan for that project. Otherwise the action starts a scan (or resumes one) and runs its steps in the time left. If it doesn't finish, it answers `partial` and links to the radar page, which finishes it.
- **Answers** are `{ status, message, markdown, baton, source, data }`:
  - `markdown` is what the agent shows. Text is escaped, and links are https only.
  - `source` says where the answer came from and when.
  - `data` is compact JSON for MCP clients.
  - Status is one of `ok`, `none`, `partial`, `ambiguous`, `not_found` or `error`; the agent prompt says what to do with each.
- **Links:**
  - Baton pages: `<site>/jira/apps/<appId>/<envId>/<route>`, from `getAppContext()` and the site's base URL.
  - Comments: `/browse/<key>?focusedCommentId=<id>`.
  - Work items found by Jira search (they have no graph URL): `/browse/<key>`.
- **No writes:**
  - The actions never change anything.
  - Each answer ends with a link to the Baton page where the user reviews and hands over, or plans a shadow.
  - The only state they keep is Baton's own cache: the live read, and a radar scan started for the user.
- **Logs:**
  - `action.run`: action, surface (`chat`, `work-item` or `mcp`), status, time, where the answer came from, and size.
  - `action.gather`: each live step's time.
  - `action.error`: failures.
- **Starters** are generic, so they work on a judge's own site:
  - "What would we lose if I left tomorrow?"
  - "I'm going on leave next week. Prepare my handoff."
  - "Who could take over my open work?"
  - "Who are our single points of failure?"

### Surprises
- **`forge lint` limits an action's description to 255 characters.**
  - The first error is that limit.
  - The second error ("action required properties are…") only follows from the first, and went away with it.
- **MCP clients keep the tool list they loaded when they connected.** After each redeploy, Claude Code still showed the old descriptions and the old `scope` input. The radar action accepts both `project` and `scope`.
- **A ready handoff from an earlier demo was used after a newer one was handed over** (9.20.0 picked the newest handoff that wasn't handed over). From 9.21.0 only the newest handoff counts.
- **Big workloads:**
  - Alana's pack has 212 items on the demo site: 100 open work items and 112 pages (Jira counts about 2,450 open items in all). Her live read reached about 10 s before the people step, so it was skipped.
  - The people step is what looks up account types. Without it, an app account ("Automation for Jira") showed up among her suggestions. The answer says the step wasn't checked.
  - The handoff wizard always runs that step, so this only affects quick Rovo answers for very busy people.
- **Rovo invented people links.**
  - The actions return people as names. In chat, Rovo turned them into profile links (`/people/ari:cloud:identity::user/<id>`) and made up the IDs: `712020:ada-isadora-id`, `712020:44444444-…`, or the asker's own ID for every teammate. In the Studio agent, the links even pointed at `studio.atlassian.com`.
  - The work item, page and Baton links were all real.
  - From 9.23.0, the agent prompt and the skill say: write people as plain names, never write an account ID, and use only the links in the action's answer.
- **Each extra call costs about 5 s in chat.**
  - The four-call skill took about 16 s of calls before Rovo started writing, though every action took 2 s or less.
  - From 9.23.0, `get-handoff-pack` holds a whole handoff: the pack, what only they know, and the first 3 decisions. The skill makes that one call, and calls the others only when the user asks for more.
- **Rovo said "I've prepared your handoff."** Nothing had been made. The prompt and the skill now say the agent only reads, and must say what Baton found.
- **Decisions from a handoff whose sources are gone.**
  - Before Ansh built the new handoff, "Prepare my handoff" also showed decisions from his handed-over PHX2 handoff.
  - PHX2 went to the recycle bin when the demo workspace was removed, so those comment links opened "can't find".
  - Saved quotes aren't checked again against their sources. This only happens when a source is deleted after the handoff, and the newest handoff now replaces it.
- **"config-fy26-bot" is suggested as a low-confidence successor on many items.** It's a normal user account on the demo site, not an app account, so the account-type filter keeps it.
- **The first graph call of a session was the slowest:** 4.3 s, against 1.5–1.8 s on later calls.

---

## Phase 9: Hardening (2026-12-14)

Deployed: **10.0.0**, then **10.2.0** (development). Results are in `docs/TEST_REPORT.md`.

### Facts
- **Install links and the Marketplace don't mix.** The docs say apps "submitted for listing on Marketplace can't be shared via installation link". Judges need the link, so decide this before submitting the listing in Phase 10. Source: [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/).
- **Install links need a production deploy.** Until then, only contributors can install, with the CLI.
- **Development deployments expire from Feb 1, 2027.** Production ones don't.
- **Storage:**
  - KVS and entities take a `ttl` (1 year at most). Expired data can still be read for up to 48 hours, so anything that must be exact compares timestamps too.
  - Every entity has a built-in `by-key` index, which lists all records without a partition.
  - Uninstalling soft-deletes the app's storage, and Atlassian destroys it after 28 days. Reinstalling starts empty. Source: [Data lifecycle](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/).
- **Privacy API:**
  - The scope is `report:personal-data`. `forge lint` accepts it; the docs page doesn't mention it.
  - The cycle is 7 days. The docs say a scheduled trigger first runs about 5 minutes after a deploy (seen: about 2), so the job checks when it last reported.
  - Atlassian watches for apps that keep asking about closed accounts, so erased people aren't reported again.
- **Warm functions are reused**, so a module variable can outlive a call. Only data that isn't from a site may be kept in one (`priceCache` holds model prices).

### Design notes
- **First call as the app.** The weekly job has no user, so it reads current names with `asApp()`. It's only for names Baton already stores, and nothing it reads is shown to anyone new.
- **Limits aren't failures.** `pack.gaps` means something failed, and rebuilding may help. `pack.limits` means Baton stopped at its own limit, and rebuilding won't help.
- **Only 429 is retried for REST.** Jira and Confluence refuse those requests before doing anything, so it's safe for writes too.
- **FSRT doesn't look inside `makeResolver`.** Its clean result says little about resolvers.

### Surprises
- **`roles` on `atlassianUserContent` stopped working.** It was intermittent in Phases 1, 3 and 5. On Dec 19 it failed every time.
  - Tested with a temporary probe (10.1.0, since removed), three runs each for two people:

    | Query | Result |
    |---|---|
    | With `roles`, six versions (page size 5 or 25; since 90, 365 or 3650 days; pages only; all three roles) | Failed 36 of 36 |
    | Without `roles`, since 90, 365 or 3650 days | Worked 18 of 18 |
  - Without `roles`, the answer mixes created, watched and mentioned items. `createdBy` keeps those whose author (or reporter) is the person. For Alana that was 118 of 121.
  - So Baton sends no `roles` filter anywhere, and a test enforces it. Worth reporting to Atlassian.
- **`GET /rest/api/3/user/bulk` can return `null` entries.** One crashed the successor lookup for Alana. It's inferred from the error and the fix; the raw answer wasn't logged.
- **A model counts what it's shown.** Given 60 of 211 items, it wrote "Alana has 60 open items". Refs and keys were checked, but not totals.
- **Handing over concentrates work.** Moving 11 of Ansh's items to three people put three more epics mostly with one person, so the radar went up after the handoff.

### Known limits
- "Due in N days" and "today" in a pack are still worked out in UTC, so they can be a day off in the evening in the Americas.

## Phase 10: Publish (2026-12-21)

### Facts
- **First production deploy: 2.0.0.** Each environment numbers its own versions; development is on 10.4.0. No Forge variables are needed in either.
- **Forge LLM limits** (limits page, read 2026-12-20). All three answer HTTP 429:
  - 100 requests a minute per site.
  - 500,000 tokens a minute per site and model.
  - **$1.00 of usage an hour per app**, for apps that aren't paid Marketplace apps, shared by all its environments and installations.
  - A pack costs about $0.03–0.06, so roughly 20–35 packs an hour across every judge and our own testing. 10.4.0 replaces the raw `FORGE_LLMS_USAGE_QUOTA_EXCEEDED` with a note saying to rebuild after the hour. It's tested with a fake LLM; the real error hasn't been seen.
- **Marketplace vs. the install link:**
  - An app with a required and an optional Atlassian app (Baton: Jira required, Confluence optional) "can only be listed on Marketplace as paid apps; free listings are not supported" (App compatibility page).
  - An app that is submitted for listing, or has a license in its manifest, can't be shared by install link. The docs' workaround is a copy of the code registered as a separate, unlicensed app.
  - The partner profile comes from publishing the Developer Space (Phase 0 notes above): billing account, billing consent and the Marketplace Partner Agreement, and it can't be undone.
  - Changing Baton to Jira-only would lose Confluence REST (Spike D), and compatibility can't be changed while it's installed anywhere.
  - **Decision (Ansh, 2026-12-21): skip the Marketplace bonus.** One app, shared by install link.
- **MCP exposure is off by default.** A site or org admin turns it on per site, under Atlassian Administration → Apps → Sites → site → Connected apps → Baton. From Jan 5, 2027, apps with `rovo:mcp` must declare `app.rovo`; Baton already does.
- The Forge CLI in the project (16.1.0) warns that it's out of date. Not updated, to keep the toolchain fixed until submission.
- **The install link's screen offers Confluence as a tick box.** It's titled "Install 'Baton' by <Company/Department>" and lists only sites you're an admin of. Baton is installed in Jira, and "Select any additional Atlassian apps" has a Confluence tick box. One install covers both. This settles the open question from Phase 2.
- **Forge LLMs and the Teamwork Graph both work on a free developer site.** That site indexed 36/36 demo items 19 s after Create, and Haiku and Sonnet both answered.
- `forge logs -e production` showed the logs of a link install on a site owned by another account.
- Solo mode was seen on a site for the first time, in the fresh install (`docs/TEST_REPORT.md`).

## Phase 11: Video (2026-12-21)

### Facts
- **Demo video:** https://youtu.be/iWTv73EaDRU, public, 4:20. It was filmed on the demo site (development 10.4.0) with a fresh demo workspace (PHX4), and the C6 clip came from an external MCP client. The script, cards and render script are in `docs/video/`.

### Surprises
- **Diagnostics can call indexed demo items "not returned".**
  - The indexing check reads the first 4 pages (100 results) of the person's reported work items and created content.
  - Deleted items from removed demo workspaces still come back, as unavailable results, and fill that window. After three remove-and-create cycles, the reported query gave 20 items and 80 unavailable in those 4 pages, with more to read. So 11 of 36 demo items (PHX4-18 to PHX4-28) showed as not returned, and the check stayed pending.
  - A handoff pack isn't limited the same way: it reads up to 8 pages and also reads Jira directly. The pack built at the same time said "0 not in Teamwork Graph yet".
  - A first install has no deleted demo items, so it doesn't hit this. Not fixed, to avoid a deploy the day before the deadline. The install guide's troubleshooting table explains it.
