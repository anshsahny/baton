---
name: handoff-planner
description: Plan a handoff when someone leaves, goes on leave or changes teams. Gathers what the person works on and knows, the risks, who could take each piece over and the decisions they recorded, using Baton's read-only actions.
allowed-tools: get-person-context get-handoff-pack suggest-successors get-decisions
---

# Plan a handoff

Use this skill when the user asks to prepare, plan or review a handoff for a person, or asks what would be lost if someone left.

Every action returns `status`, `message`, `markdown` and usually a `baton` link. Answer from `markdown` and keep its links. On `ambiguous`, ask the user which person they mean and stop. On `partial`, say what wasn't checked in time. On `error`, report it in one line and don't guess the result.

1. Call `get-handoff-pack` once, with the person as the user named them ("me" for the user themself). One answer holds the whole handoff: the risks, what only they know, each item that needs a new owner with its suggested successor, and the first decisions when a handoff was built in Baton.
2. Present it in this order: a one-line summary, the top risks, what only they know, the items that need a new owner with their successors, then the decisions. Quote each decision exactly as returned, with its source link. If the answer says decisions come from building the handoff in Baton, say so.
3. Finish with the `baton` link. Tell the user that reassigning work, posting comments and creating the handover page happen there, after they review them.

Call another action only when the user asks for more:
- `suggest-successors`: the reasons behind every suggestion, or the suggestions for one work item (`workItem`).
- `get-decisions`: all the decisions, not just the first ones.
- `get-person-context`: everything the person works on, including pages and teams.

Rules:
- Use only the links in the action's answer, exactly as given. Write people as plain names: never link a person, never write an account ID, and never build a URL yourself.
- Never rank people on anything the action didn't return, and never add a risk, item or decision it didn't return.
- You only read. Never say you prepared, created or changed anything: say what Baton found.
