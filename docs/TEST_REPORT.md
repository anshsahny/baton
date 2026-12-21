# Test report

Phase 9, hardening. Checked on the demo site on 2026-12-19 with Baton **10.0.0** (development), fixed in **10.2.0** and checked again on 2026-12-20. Now **10.3.0**.

How each result was checked:
- **Site:** seen on the demo site, with `forge logs` checked.
- **Harness:** the real UI in a browser against simulated answers (`npm --prefix static/baton-ui run harness`, scenario in brackets).
- **Test:** a unit test.
- **Pending:** not checked yet.

## Done when

| Check | Result |
|---|---|
| Every error state is helpful | Pass in the harness and tests. On the site: a failing graph query and a very large workload, both fixed and checked again. |
| Zero console errors | Pass in the harness. On the site: Ansh reported nothing beyond the [findings below](#site-check), all of them fixed. |
| Pack build under 60 s | Pass on the site: ready to review in 8–15 s, AI included in under 30 s. |
| App review and security review, findings fixed | Pass |
| Dev-only views removed | Pass |
| Personal data: minimised, expires, reported | Pass. The first weekly run worked on the site; see [Personal data](#personal-data). |
| Fresh install on a second site | Pass in Phase 10, on a new free site with production 2.0.0 ([below](#fresh-install)). Not done on a second Rovo site |

## Error matrix

| State | What the person sees | Checked |
|---|---|---|
| Missing scope | Setup → Diagnostics names the missing scope. A section Baton couldn't read says so. | Test; Diagnostics seen on the site in Phase 1 |
| Teamwork Graph throttled | Retried with backoff. If it's still busy, the section says "Atlassian was busy: wait a minute, then rebuild the pack", and the pack uses Jira and Confluence instead. | Test; harness (`busy`) |
| Jira or Confluence throttled | Retried up to twice, waiting as long as they ask. Nothing else is ever sent twice. | Test |
| AI down | The pack is complete without the summary and decisions, and says why. | Test |
| Confluence not installed | Handoff: the Handoff work item holds the whole handover. Radar: "Jira only". | Test; harness (`radar-no-projects`) |
| No permission | Only what the person can see is used. The confirmation says what blocks a handoff, and nothing is written. | Test |
| Empty site | The list offers "Create demo data first". An empty pack says what was checked and links to Setup. The radar links to Setup. | Harness (`list-empty`, `empty-pack`, `radar-no-projects`) |
| Very large workload | "Sam has about 212 open work items. Baton read 100 of them…" in the pack, the confirmation, the handover page, the Handoff work item and Rovo's answers. | Test; harness (`limits`). Site: Rovo's answer for Alana Grant says about 2,453 open, 101 read |
| A call fails | The message, and "Try again". Nothing already gathered is lost. | Harness (`list-error`, `load-error`, `radar-error`, `setup-error`) |
| Building the pack dies | After 6 minutes it shows as failed, with "Try again". Before, it stayed on "Gathering" forever. | Test; harness (`stuck`) |
| Baton can't start | "Baton couldn't start. Reload the page to try again." Before, the page stayed blank. | Harness (`boot-error`, `no-history`) |

## Performance

From `forge logs` on the demo site, 10.0.0:

| Step | Demo data (13 items) | Very large workload (100 items, 111 pages) |
|---|---|---|
| Pack ready to review, from the start | 8.0 s; 15 s on 10.2.0 | 15.5 s; 15 s on 10.2.0 |
| AI summary and decisions, after that | 9.4 s; 14 s on 10.2.0 | 7.5 s; 13 s on 10.2.0 |
| Hand over, with the work item and page | 11 items in 11.2 s; 2 items and 12 pages listed in 8.5 s on 10.2.0 | not run |
| Radar scan | 3.4 s; 5.1 s on 10.2.0 | |
| Diagnostics | 1.5–2.3 s on 10.2.0 | |
| Rovo, live read (limit 15 s) | 6.4 s | 10.1 s on 10.2.0 |

Every step over a second shows progress. The first screen no longer waits for a backend call.

## Site check

Ansh, 2026-12-19, on 10.0.0. He reported three things, and nothing else wrong. The logs showed four more.

| Found | Cause | Fixed in 10.2.0 | Checked on the site |
|---|---|---|---|
| Three Teamwork Graph queries failed in Diagnostics | The `roles` filter on `atlassianUserContent` now always fails on Atlassian's side | "Created pages and posts" is asked for without it. The other two were used only by Diagnostics, so they're gone | Yes: Diagnostics passes every check, and Alana's pack has 112 pages |
| His own pack had no pages or page decisions | The same query. The pack did say it may be incomplete | Same fix | Yes: his new pack has 12 pages and 7 decisions |
| 211 items for Alana, not 212 | Not a bug. 211 was 100 open items plus 111 pages, and the expected number was wrong. She has about 2,450 open items | | Yes |
| 13 radar flags, not 10 | 12 are right: his handoff moved 11 items, which left three more epics mostly with one person and cleared one. The 13th was Baton's own handover page | Handover pages are left out of the radar and packs | Yes: 12 flags |
| Possible successors weren't checked for Alana | Jira answers `null` for an account it can't show, and the step crashed | Those accounts are skipped | Yes, in Rovo |
| The AI summary said Alana has "60 open items" | The model saw 60 items and counted them | It's told the totals, and a line with any other total is dropped | Yes: "about 2454 open work items, and Baton read the 101 with the earliest due dates". That line began "This pack shows only 60 of 213 items", which is wrong: the pack lists all 213. The note to the model said it badly; reworded in 10.3.0, not yet seen on the site |
| The handover page was dated Dec 20 on the evening of Dec 19 | Dates were in UTC | The reviewer's time zone, from Jira | Yes, reported by Ansh; the logs don't record the title |

## Fresh install

Phase 10, 2026-12-21. Ansh used the real install link (production **2.0.0**) on a new free developer site, signed in as a new account that isn't a Baton contributor, the same as a judge. Checked on the site and in `forge logs -e production`.

| Step | Result |
|---|---|
| Install | One screen: "Install 'Baton' by Independent developer". It lists only sites you're an admin of, installs in Jira, and offers Confluence as a tick box. One install covers both. |
| Setup → Create demo workspace | All 9 steps in about 33 s. The graph had indexed 36/36 items 19 s later. |
| Diagnostics | Everything OK: scopes, graph, indexing, Forge LLM, Confluence, Jira admin. The 6 graph queries with nothing to show on a new site are "Info". Rovo is "Info". |
| Plan a handoff → pack ready | 11 s. AI done 28 s after the start: 20 decisions, none rejected, an 8-line summary. |
| Solo mode, first time on a site | "Nobody else is connected to this work yet". No successors were invented, and the summary says someone must choose one. |
| Hand over | 4.7 s. Created the Handoff work item and the Confluence handover page. Left 23 items unowned and listed 15 pages, since there was nobody to give them to. |
| First Baton screen to pack ready | 1 min 44 s. Install time wasn't measured. The 5-minute target holds if installing took under 3 minutes. |
| Errors | None reported by Ansh, and none in the production logs. |
| Logs | Production logged no names or content: the development-only digests didn't run. |

**Not checked:**
- The radar, the agent and MCP on production. Their code is the same as development, where they were checked in Phases 6–8.
- A second site with Rovo. None was available.
- Connecting Confluence after an install without it.

## App review

Readiness: **ready**, once the fresh install passes. Findings from the `forge-app-review` checklist, all on the code before this phase (tag `phase-8`):

| Severity | Source | Finding | Location | Description | Fix |
|---|---|---|---|---|---|
| Warning | resolver | An analysis that died left the handoff "Gathering" forever | `src/handoff/build.ts` | Nothing noticed a job that never finished. | Fixed: shown as failed after 6 minutes, with "Try again" |
| Warning | resolver | The job was queued before the record was saved | `src/handoff/build.ts` | The save could undo what a fast job wrote. Forge can also deliver a job twice. | Fixed: save first; a job only runs for a handoff that is being analysed |
| Warning | resolver | Graph steps showed as done when every query had failed | `src/handoff/gather.ts` | Progress looked fine and the pack was thin. | Fixed: shown as failed, with what Baton uses instead |
| Warning | resolver | Reading stopped at 100 open items without saying so | `src/handoff/gather.ts` | A handover could look complete when it wasn't. | Fixed: said everywhere the pack is used |
| Warning | resolver | Dev tools were allowed unless the environment was production | `src/resolvers/index.ts` | They would have been open if Forge sent no environment. | Fixed: tools removed; detailed logs only in development |
| Warning | general | Stored data never expired | `src/handoff/store.ts`, `src/radar/scan.ts` | Packs, quotes and names were kept forever. | Fixed: see [Personal data](#personal-data) |
| Warning | frontend | No way back from a failed load | `static/baton-ui/src` | Some failures needed a page reload; one left the page blank. | Fixed |
| Info | resolver | App accounts could be suggested as successors in quick Rovo answers | `src/core/pack.ts` | Found in Phase 8 ("Automation for Jira"). | Fixed |
| Info | dependencies | `npm audit`: 11 moderate in the backend; 5 high and 7 moderate in the UI | `package.json`, `static/baton-ui/package.json` | All come through `@forge/*` and `@atlaskit/*`. The high ones are from `prosemirror-view`, which isn't in the built UI (searched the output). | Not fixed: the only fix is a breaking downgrade. Check again before submitting |

Clean: manifest wiring, resolver names (typed on both sides), no egress, `forge lint`, no hardcoded credentials, 335 unit tests.

## Security review

White-box review with the `forge-security-review` rules, on the code before this phase. Both findings are fixed in 10.0.0.

### Confirmed: a handoff's summary could be shown on another work item

- **CVSS 3.1:** 4.3 Medium, `AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N`. CWE-639.
- **Where:** `handoffPanel` in `src/handoff/execute.ts`.
- **Trace:** the panel read a handoff id from the work item's `baton-handoff` property, loaded that handoff, and returned it. It checked that the viewer could see the work item, but not that the handoff belonged to it.
- **Impact:** every reassigned item's comment carries the handoff id in a property. Anyone who could see one of those items could put the id on their own work item and read who was leaving, why, their last day, the counts and the page link. Packs, quotes and the activity log were not exposed.
- **To reproduce on 9.23.0, as a user who can see a reassigned item but not the Handoff work item:**
  1. Read the id: `GET /rest/api/3/comment/{commentId}/properties/baton-handoff`
  2. Copy it: `PUT /rest/api/3/issue/{ownKey}/properties/baton-handoff` with `{"handoffId": "<id>"}`
  3. Open the Baton panel on that work item.
- **Evidence:** found by reading the code, not run on the site.
- **Fix:** the panel answers only on the work item that run created, compared by id. Tested in `test/execute.test.ts`.

### Needs validation: a site's address was kept between calls

- **Where:** `siteCache` in `src/actions/sources.ts`. CWE-668.
- **Risk:** Forge can reuse a warm function for another site. A Rovo answer on one site could then have linked to another site's address.
- **Evidence:** the module variable is confirmed in code. Two sites sharing a warm function was not observed.
- **Fix:** the address is now read once per call and never kept.

### Hardening

- Shadow tasks stored two account ids in a property that anyone who can see the task can read. Removed: Baton never used them.
- Baton now makes one call as the app: the weekly job reads current display names. No page, action or agent can reach it.

### Coverage and evidence gaps

| Check | Status |
|---|---|
| OpenGrep 1.16.2, 46 Forge rules | Ran, 89 files, 0 errors. 3 hits, all false: one names a pure helper as a web trigger (Baton has none), two are in the local screenshot script, which is never deployed. |
| FSRT v0.1.1 | Ran, 0 findings. **Limited:** it caught a flaw planted in an exported handler, but missed the same flaw inside a resolver. Its API specs weren't downloaded, so its permission check proves little. |
| Resolver authorisation | By hand, all 21: 20 refuse a call without a signed-in user. The other, `getDemoWorkspace`, only returns the demo workspace's status. Every handoff id from the page goes through `ownRecord`. |
| `npm audit` | Ran, see the app review. |
| Snyk, gitleaks | Not run. Credentials were searched for with a text search only. |
| Rule groups not used | Egress and remotes, web triggers: Baton has neither. |
| Dynamic testing | None. No second account was used to attack the site. |

## Personal data

| Stored | Kept for |
|---|---|
| Text of comments and pages, read to build a pack | Until the pack is built. One day at most if that fails |
| Scan in progress, packs read for Rovo | 1 day |
| A handoff that never ran: pack and review | 90 days after the last change |
| Radar results | 90 days |
| A handoff that ran: pack, results, audit of every change | 365 days |

- Forge storage deletes expired data within 48 hours. When Baton is uninstalled, Atlassian keeps its data for 28 days, then destroys it.
- **Every week**, Baton reports the accounts whose names it stores, as Atlassian's user privacy guide requires.
  - **Name changed:** updated everywhere. Quotes stay as they were written.
  - **Account closed:** the name becomes "Former user", and AI text and quotes that mention them are dropped. Handoffs they started are deleted, and so are plans about them that never ran. The audit of a handoff that ran is kept without them.
- The logs hold counts only.
- **Checked:** 9 tests run the whole job over an in-memory copy of Forge storage, and breaking the code in six ways made them fail.
- **First run on the site:** about 2 minutes after the upgrade: 7 accounts reported in 4.0 s, none closed or changed, no errors (`forge logs`).
- **Not checked:** a real closed or renamed account.
