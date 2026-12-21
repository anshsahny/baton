# Baton: privacy and data handling

Last updated: 2026-12-21

Baton is a Forge app for Jira and Confluence, built by an independent developer for Codegeist 2026. It is not made by Atlassian.

## Where Baton runs

- All of Baton's code runs on Atlassian's Forge platform. Baton has no servers of its own and makes no calls outside Atlassian.
- The AI is Forge LLMs: Claude models hosted by Atlassian. Text sent to them stays within Atlassian.
- What Baton stores is kept in Forge storage on the site where it's installed. Its location follows the site's Jira data residency.

## What Baton reads

Baton reads as the signed-in person. It only sees and shows what that person can already see in Jira, Confluence and the Teamwork Graph.

## What Baton changes

Baton changes nothing on its own. It only reassigns work, comments, or creates work items, pages, projects or spaces after someone confirms in Baton. Its Rovo agent and MCP tools only read.

## What Baton keeps, and for how long

| Stored | Kept for |
|---|---|
| Text of comments and pages, read to build a pack | Until the pack is built. At most one day if building fails |
| A scan in progress; packs read for Rovo | 1 day |
| A handoff that never ran: its pack and review | 90 days after the last change |
| Bus-factor radar results | 90 days |
| A handoff that ran: its pack, results and an audit of every change | 365 days |

- Forge storage deletes expired data within 48 hours.
- When Baton is uninstalled, Atlassian keeps its data for 28 days, then destroys it.
- Baton's logs hold counts, ids and error messages, not names or content.

## Personal data

Packs contain people's names and account ids, plus quotes from their comments and pages.

Every week, Baton reports to Atlassian the accounts whose names it stores, as Atlassian's user privacy guide requires.
- **Name changed:** Baton updates it everywhere. Quotes stay as written.
- **Account closed:** the name becomes "Former user", and AI text and quotes that mention them are dropped. Handoffs they started are deleted, and so are plans about them that never ran. The audit of a handoff that ran is kept, without them.

Baton has no analytics or tracking, and sells or shares nothing.

## Contact

Questions or requests: [open an issue](https://github.com/anshsahny/baton/issues).
