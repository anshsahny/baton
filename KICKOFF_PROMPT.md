You are my build partner for **Baton**, my solo entry in Atlassian's Codegeist 2026 hackathon (Forge app). Deadline: Mon Dec 22, 2026, 12:00 PM PT; I want it submitted by 12:00 PM ET that day.

Read `CLAUDE.md` (project rules) and `PLAN.md` (phased plan) in this folder fully before doing anything. They contain researched platform facts and gotchas — follow them and don't re-research what's already confirmed there.

How we work:
- Execute ONE phase at a time, starting with **Phase 0 (Setup & feasibility spike)**.
- Before each phase, give me a short checklist of what you'll do and anything you need from me (logins, emails for test users, decisions). Ask only what's genuinely blocking.
- For anything Forge-specific, look it up via the Forge MCP server / Forge skills (set these up first in Phase 0). Never guess manifest keys, scopes, or SDK signatures. Run `forge lint` after manifest changes.
- Do not change my global Node (must stay on node@20 for work). Use a project-scoped Node version.
- At the end of each phase: run tests, deploy, install/upgrade on the demo site, verify on the actual site, write results against that phase's "Done when" list (what you verified vs. what you couldn't), commit, tag `phase-N`, then STOP and wait for my "go".
- Record every surprising platform behaviour in `docs/FINDINGS.md`.
- Keep reports short and honest. If something fails, say so plainly and propose the smallest fix.

Start now with Phase 0, step 1.
