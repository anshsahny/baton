---
name: handoff-planner
description: Plan a handoff when someone leaves, goes on leave or changes teams. Gathers what the person works on and knows, the risks, who could take each piece over and the decisions they recorded, using Baton's read-only actions.
allowed-tools: get-person-context get-handoff-pack suggest-successors get-decisions
---

# Plan a handoff

Use this skill when the user asks to prepare, plan or review a handoff for a person, or asks what would be lost if someone left.

Every action returns `status`, `message`, `markdown` and usually a `baton` link. Answer from `markdown` and keep its links. On `ambiguous`, ask the user which person they mean and stop. On `error`, report it in one line and don't guess the result.

1. Call `get-person-context` with the person as the user named them ("me" for the user themself). Summarise what they work on and what only they know.
2. Call `get-handoff-pack` for the same person. Give the top risks and the items that still need an owner.
3. Call `suggest-successors` for the same person. For each suggestion, give the reasons the action returned. Never rank people on anything the action didn't return.
4. Call `get-decisions` for the same person. Quote each decision exactly as returned, with its source link. If it returns `none`, say that decisions come from building the handoff in Baton.
5. Finish with the `baton` link from `get-handoff-pack`. Tell the user that reassigning work, posting comments and creating the handover page happen there, after they review them.

The first call reads everything live and takes a few seconds; the following calls reuse it.
