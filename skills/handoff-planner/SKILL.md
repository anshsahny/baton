---
name: handoff-planner
description: Plan a handoff when someone leaves, goes on leave or changes teams. Gathers what the person owns and knows, the decisions they recorded and who could take each piece over, using Baton's read-only actions.
allowed-tools: get-person-context get-handoff-pack suggest-successors get-decisions
---

# Plan a handoff

Use this skill when the user asks to prepare, plan or review a handoff for a person, or asks what would be lost if someone left.

1. Identify the person. Call `get-person-context` with the name or email the user gave. If it reports several matches or none, ask the user which person they mean and stop.
2. Call `get-handoff-pack` for the same person. If a pack already exists, summarise it: what is at risk, what has an owner and what still needs one.
3. Call `suggest-successors` for the same person. For each suggestion, give the reason the action returned. Never rank people on anything the action didn't return.
4. Call `get-decisions` for the same person. Quote each decision exactly as returned, with its source link. Leave out anything without a quote and a source.
5. Finish with the Baton link from `get-handoff-pack`, and tell the user that reassigning work and creating the handover page happen there after they review it.

If any action returns status `not_ready`, tell the user that this part of Baton isn't available yet and continue with the other steps. If an action fails, report the error in one line and don't guess its result.
