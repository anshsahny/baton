# Install Baton

Baton plans handoffs when people leave, go on leave or change teams, and flags work that only one person knows. It runs entirely on Atlassian: no outside servers, and the AI is Atlassian-hosted (Forge LLMs).

From install to your first handoff pack takes about 5 minutes.

## What you need

- An Atlassian Cloud site with **Jira** and **Confluence**.
- **Rovo** on the site for the Baton agent and the MCP tools. Everything else in Baton works without it.
- To install: **site and organization admin**, because Baton reads the Teamwork Graph.
- For the demo workspace: **Jira admin**, because it creates a Jira project.

## 1. Install (about 1 minute)

1. Open the install link: **INSTALL_LINK**
2. Choose your site and **Jira**, review the permissions, and install.
3. Open the same link again and install Baton in **Confluence** on the same site. Baton writes handover pages and reads source pages there.
4. In Jira, open **Apps** and choose **Baton**.

Why Baton asks for each permission:

| Permission | Used for |
|---|---|
| Teamwork Graph (`read:graph:*`) | A person's work, pages, teams, goals and pull requests, always as the signed-in user |
| Read Jira and Confluence | Open work, comments and pages, as the signed-in user |
| Write Jira work, write Confluence pages | Reassigning work, commenting and writing the handover page, **only after you confirm** in Baton |
| Create and delete Jira projects and Confluence spaces | Only the demo workspace in Setup, and only when you click |
| Forge LLMs | The summary and decisions, on Atlassian-hosted models |
| Report personal data | A weekly report of the accounts whose names Baton keeps, so names stay current |

## 2. Create the demo workspace (about 30 seconds)

1. In Baton, open **Setup**.
2. If other people use the site, tick **Assign some of the work to up to 3 other people on this site**.
3. Select **Create demo workspace**.

This creates the Jira project and Confluence space **Phoenix Payments**: a payments team's epics, stories, bugs, blockers, comments with decisions, decision records, a runbook and onboarding pages. All of it is in your name.

**Diagnostics** below it should turn green within a minute, including "Graph has indexed N/N demo items".

## 3. A three-minute tour

1. **Plan a handoff.** Open **Handoffs**, then **New handoff**. Pick yourself, a reason and a last day, then **Build handoff pack**.
   - The pack is ready in 10–15 seconds. The AI summary and decisions arrive about 10 seconds later.
   - Every decision shows its exact quote and a link to its source. Baton checks each quote against the source and drops any that don't match.
2. **Review and hand over.**
   - Each item has a suggested successor and the reasons for it. You can change any of them.
   - Select **Hand over…**, check the summary, then **Hand over**.
   - Baton reassigns the work, comments on each item with its context, creates a Handoff work item and a Confluence handover page, and logs every change.
   - This changes the demo items, so do it last if you want to try other things first.
3. **Find single points of failure.**
   - Open **Bus-factor radar**, pick **Phoenix Payments**, then **Scan**.
   - It ranks the epics and pages that only one person knows. **Plan a shadow** creates a task for someone to learn one of them.
4. **Ask Rovo.** In Rovo chat, choose the **Baton** agent. Try "Who are our single points of failure?" or "What would we lose if I left tomorrow?"

## Use Baton from an MCP client (optional)

The same five read-only tools are available to any MCP client, such as Claude Code.

1. A site or org admin turns them on: **Atlassian Administration → Apps → Sites → your site → Connected apps → Baton**. Open the app details and turn on the tools.
2. Add the server to your client. For Claude Code:

   ```bash
   claude mcp add --transport http baton https://mcp.atlassian.com/forge/69c8139e-847b-44a8-8f25-8f47ecccd48f
   ```

3. Run `/mcp` in Claude Code, sign in, choose your site and approve.
4. Ask, for example, "Use Baton to find our single points of failure in Phoenix Payments."

Each tool only reads, as you, and links back to Baton for any change.

## Troubleshooting

Start with **Setup → Diagnostics → Check again**. Each check says what's wrong and what to do.

| You see | Do this |
|---|---|
| An empty or thin pack right after creating the demo workspace | The Teamwork Graph is still indexing. Wait until Diagnostics shows N/N items, then **Rebuild pack**. |
| "Connect Baton to Confluence" | Install Baton in Confluence on the same site (step 1.3). Until then, the Handoff work item holds the whole handover. |
| "Baton has used this hour's AI allowance" | Forge LLMs give each app a shared hourly allowance. The rest of the pack is complete. **Rebuild pack** after the hour. |
| "Atlassian was busy" | Wait a minute, then **Rebuild pack** or **Scan again**. |
| No Baton agent in Rovo | The site needs Rovo. The rest of Baton works without it. |

## Remove Baton

1. In **Setup**, select **Remove demo workspace**. It deletes the Jira project and the Confluence space it created. It won't delete a space that holds anyone else's pages.
2. In **Atlassian Administration → Apps → Sites → your site → Connected apps → Baton**, uninstall Baton from Confluence first, then from Jira.

When Baton is uninstalled, Atlassian keeps its data for 28 days, then destroys it.

## Your data

Baton keeps what it needs for a limited time, in Atlassian's Forge storage, and sends nothing outside Atlassian. See [PRIVACY.md](PRIVACY.md).
