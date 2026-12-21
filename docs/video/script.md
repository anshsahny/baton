# Baton demo video: script, recording steps and edit

Target **4:30** (Devpost limit 5:00, and judges don't have to watch past it). The voiceover is about 590 words. Times below assume about 140 words a minute; if you read faster, the video just ends sooner.

What Devpost asks for, and how this video answers it:

| Devpost asks | Where |
|---|---|
| Show the project working, end to end | Scenes 4–9: a real Atlassian site, from starting a handoff to the reassigned work, the Handoff work item and the Confluence page |
| What problem it solves, who it's for, why it matters | Scenes 1–3 |
| "Your project and any relevant bonus prize specifics" | Teamwork Graph: scene 4 (the gather steps) and scene 5 ("How this pack was built"). Agents: scene 8 (the Rovo agent, its actions and skill). MCP: scene 9 (an external MCP client) |
| Under 5 minutes, public on YouTube | About 4:30; upload steps at the end |
| No third-party trademarks, copyrighted music or material | Cards are text and Baton's own icon. No music. Clear the MCP client's welcome screen (C6 steps) |

## Files

| File | What |
|---|---|
| `docs/video/png/t01-title.png` … `t07-end.png` | Full-screen cards, 3840×2160 (scales cleanly to a 1080p or 4K timeline) |
| `docs/video/png/o1-site.png` … `o8-mcp.png` | Optional lower-third labels, transparent PNG, same size |
| `docs/video/youtube-thumbnail.png` | 1280×720 thumbnail |
| `docs/video/cards.html` | The source. To change a word: edit it, then run `node scripts/render-video-cards.mjs` (uses your installed Chrome, about 10 s) |

Every number on the cards comes from `docs/TEST_REPORT.md` and `docs/FINDINGS.md`. The 42% and 5.3 h figures on the problem card come from Panopto and YouGov's *Workplace Knowledge and Productivity Report* (2018), and the card names that source. Keep the source line if you use the card.

## Tools (all free)

- **Screen:** macOS screen recording. Press Cmd+Shift+5, choose **Record Selected Portion**, and drag it over the browser window. Under **Options**, set Microphone to **None** and turn on **Show Mouse Clicks**.
- **Voice:** QuickTime → File → **New Audio Recording**, in a quiet room. Record one file per scene, so a mistake costs you one scene.
- **Edit:** iMovie, or DaVinci Resolve. Export at 1080p.

## Before you film (about 10 minutes)

The demo site's Phoenix Payments work was already handed over in Phase 9, so start from a fresh demo workspace. That gives you open work again, plus teammates, so the successors and their reasons show.

1. Use Chrome with one window and one tab. Hide the bookmarks bar (Cmd+Shift+B). Set page zoom to **110%** (Cmd and +) so text reads well at 1080p.
2. On the Mac: turn on Do Not Disturb, and hide the Dock (Cmd+Option+D).
3. Open the demo site **one-atlas-gwcq.atlassian.net** → Jira → **Apps** → **Baton** → the **Setup** tab.
4. Click **Remove demo workspace**, then **Remove**. Wait for the results (the Jira project goes to the recycle bin, and the space is deleted or kept).
5. Tick **Assign some of the work to up to 3 other people on this site**, then click **Create demo workspace**. It takes about 35 s. The new project may get a new key (PHX4, PHX5…). That's fine: wherever this script says PHX, use that key.
6. Still on Setup, under **Diagnostics**, click **Check again** until the indexing check shows every demo item (for example 36/36). This takes up to a minute. If you film before indexing finishes, the pack will look thin.
7. For C6, set up the MCP client once, in an empty folder so no project files show:

   ```bash
   mkdir -p ~/baton-demo && cd ~/baton-demo && claude mcp add --transport http baton https://mcp.atlassian.com/forge/69c8139e-847b-44a8-8f25-8f47ecccd48f
   ```

   Then start `claude` in that folder, type `/mcp`, choose **baton**, then **Authenticate**. In the browser, sign in, choose the demo site, and approve. Back in the terminal it should show baton as connected. If it shows no tools, a site admin has to turn them on (admin.atlassian.com → Apps → Sites → the demo site → Connected apps → Baton → Tools). They were on in Phase 8.

If Jira shows "(DEVELOPMENT)" next to Baton, that's because the demo site runs the development install, which is the one with teammates. You can leave it in, or record a selected portion that leaves Jira's sidebar out.

## Film in this order

Hand over last, because it changes the data. Every other clip only reads, apart from one shadow task. The clips are numbered in story order. Film them in this order:

| Order | Clip | Raw length |
|---|---|---|
| 1 | C1 Start a handoff | about 40 s |
| 2 | C2 Review the pack | about 75 s |
| 3 | C4 Bus-factor radar | about 60 s, including the scan |
| 4 | C5 Rovo agent | about 40 s |
| 5 | C6 MCP client | about 40 s |
| 6 | C3 Hand over | about 60 s |

General: move the mouse slowly, pause about 2 s on anything the voiceover names, and don't rush scrolling. You'll cut and speed things up in the edit, so dead time is fine.

To retake after the hand over, repeat steps 4–6 of "Before you film" (about 2 minutes).

---

## The script

**Say** is the voiceover. **On screen** is what the viewer sees. **Steps** says what to record, and how to edit it.

### 1 · Hook (0:00–0:12)

**Say:**
> Someone on your team is going on leave next week. Their work will get reassigned in an afternoon. What they know usually won't be. This is Baton.

**On screen:** `t01-title.png`.

**Steps:** Card for 12 s. Optional: a slow 3% zoom-in (iMovie: Ken Burns; Resolve: Zoom keyframes).

### 2 · The problem (0:12–0:37)

**Say:**
> In a survey of U.S. workers, forty-two percent of a company's know-how was unique to one person. And people lost more than five hours a week waiting for information, or recreating it. Today a handover is a checklist, and a page written on someone's last day. The decisions, the blockers, and who knows what, get lost.

**On screen:** `t02-problem.png`.

**Steps:** Card for the whole scene, at least 10 s, so the source line can be read.

### 3 · What Baton does (0:37–1:01)

**Say:**
> Baton is a Forge app for Jira and Confluence, for team leads, and anyone about to step away. Pick a person, and Baton reads their work from the Teamwork Graph, Jira and Confluence, as you. You review a handoff pack, then hand everything over in one step. And a bus-factor radar finds the risk before anyone leaves.

**On screen:** `t03-how.png`.

### 4 · Start a handoff (1:01–1:29) · clip C1

**Say:**
> This is a real Atlassian site, with a demo project called Phoenix Payments. I'm going on leave, so I plan my own handoff: who, why, and my last day. Baton runs curated Teamwork Graph queries for my work, pages, teams and goals, then checks Jira and Confluence for blockers, comments, and who else knows each page. The pack is ready in about fifteen seconds.

**On screen:** The Baton page, then the wizard, then the progress list.

**Record C1:**
1. Start on Baton's **Handoffs** tab.
2. Click **New handoff**.
3. **Who is handing over?** Choose yourself. Click **Next**.
4. **Reason:** choose **Going on leave**. Click **Next**.
5. **Last day:** pick a date next week. Click **Build handoff pack**.
6. Don't touch anything while the gathering steps tick through. Stop when the review page appears.

**Edit:** Put overlay `o1-site.png` on the first 3 s, and `o2-graph.png` while the progress list runs. Speed the progress list up 2× if it runs longer than the voiceover.

**After C1:** wait about 30 s, until the **Summary** card shows text instead of a "writing" state, before you film C2.

### 5 · Review the pack (1:29–2:21) · clip C2

**Say:**
> At the top is a summary, written by a Forge LLM. Every line cites the items it's based on, and Baton drops any line that doesn't. Risks show what's blocked or due soon. Every open item gets a suggested successor, with the reasons: they already work on that epic, they're on the same team, and how busy they are. I can change any of them. Decisions come from my comments and pages, each with its exact quote. Baton checks every quote word for word against the source, and drops anything it can't find, so I can click straight through to where it was said. And the pack shows exactly which Teamwork Graph queries it used.

**On screen:** The review page, top to bottom.

**Record C2:** one take, slowly.
1. Start at the top: the header ("N of N items to hand over · 3 people taking over…"). Pause 2 s.
2. Move the mouse along the **Summary** lines, and hover one grey reference chip. Pause on **Watch out for**.
3. Scroll to **Risks**. Pause 2 s.
4. Scroll to the open work. On one item, open the successor picker so the reasons show ("Works on … other item in …", "Same team", "Light workload: N open"). Choose the same person again, so nothing changes.
5. Scroll to **Decisions**. Pause on one that shows **Verified quote**. Click its source link, show the comment or page for 3 s, then go back to the Baton tab.
6. Scroll to the bottom and open **How this pack was built**. Pause 3 s on the graph-query line ("… items from N of N graph queries").

**Edit:** `o3-summary.png` over step 2, and `o4-verified.png` over step 5. Cut the scrolling between steps.

### 6 · Hand over (2:21–2:49) · clip C3, filmed last

**Say:**
> Nothing has changed yet. Hand over shows exactly what Baton will do, and does it as me. One click reassigns each item, with a comment saying why this person and what to know. It creates a Handoff work item that tracks everything, and writes a handover page in Confluence. Every step goes in the activity log, and the handoff can be run again safely.

**On screen:** The confirm dialog, the results, then Jira and Confluence.

**Record C3:**
1. Start at the top of the review page. Click **Hand over…**.
2. In **Hand over [your name]'s work**, pause on the "Baton will:" list, then scroll slowly through **Work items** and **Where the handover goes**.
3. Click **Hand over**. It takes about 5 s.
4. On the results, pause, then scroll to the activity log.
5. Click the link to the **Handoff work item**. In Jira, pause on the **Baton handoff** panel.
6. Open one reassigned work item (one that now belongs to a teammate). Scroll to Baton's comment. Pause 3 s.
7. Open the **handover page** in Confluence. Scroll down a little.

**Edit:** `o5-confirm.png` over step 2. Cut page loads.

### 7 · Bus-factor radar (2:49–3:09) · clip C4

**Say:**
> The better time to find this is before anyone leaves. The bus-factor radar scans a project and a space for the epics and pages only one person really knows, ranked by impact. Plan a shadow suggests who should learn it, and creates the task.

**On screen:** The radar page.

**Record C4:**
1. Click the **Bus-factor radar** tab.
2. Choose the **Phoenix Payments** project and its Confluence space. Click **Scan** (or **Scan again**).
3. Wait for the results. You'll cut the wait.
4. Pause on "N single points of failure in Phoenix Payments", then on **Who holds the most alone**.
5. On the first **High impact** card, click **Plan a shadow**.
6. Pause on the suggested person, scroll slowly through **The task**, then click **Create task**.

**Edit:** `o6-radar.png` over step 4. Cut the scan wait down to about 1 s.

### 8 · Rovo agent (3:09–3:22) · clip C5

**Say:**
> The same answers are in Rovo. The Baton agent and its handoff-planner skill call five read-only actions, always as the person asking.

**On screen:** Rovo chat with the Baton agent.

**Record C5:** film after C4, because the agent reads your latest radar scan.
1. In Jira, open Rovo chat (the **Rovo** button at the top).
2. Open the agent picker and choose **Baton**.
3. Click the starter **Who are our single points of failure?**
4. Wait for the answer, then scroll through it slowly.

**Edit:** `o7-rovo.png` over the answer. Cut the wait.

### 9 · MCP (3:22–3:42) · clip C6

**Say:**
> And through Baton's MCP server, any MCP client can use the same tools. Here, a client in my terminal lists the decisions from my handoff, each with its quote. Agents and MCP clients only read. Changes happen in Baton, after a person approves them.

**On screen:** A terminal.

**Record C6:**
1. In the terminal, in `~/baton-demo`, start `claude`. Type `/clear`, so the welcome banner and logo are gone. Make the font big (Cmd and + three times).
2. Start recording. Type:
   `Use Baton to list the decisions in my handoff, with their quotes.`
   Press Return. If it asks to run a Baton tool, choose **Yes**.
3. Wait for the answer, then scroll through it.

   If it can't find your handoff, use this prompt instead:
   `Use Baton to find our single points of failure in Phoenix Payments.`

**Edit:** `o8-mcp.png` over the answer. Cut the wait.

### 10 · Under the hood (3:42–4:15)

**Say:**
> Under the hood, three ways in share one action layer. Everything runs on Atlassian: Forge functions, Forge storage, and Forge LLMs, with no outside servers. All graph access goes through one client that pages through curated queries and checks scopes. Scoring, risk rules and quote checks are plain code, with three hundred and thirty-eight unit tests. So Baton only shows what you can already see, its AI can be checked, and every change is yours to approve.

**On screen:** `t05-hood.png` (about 23 s), then `t04-trust.png` (about 10 s, from "So Baton only shows…").

### 11 · Measured (4:15–4:23)

**Say:**
> On a brand-new site, from the first Baton screen to a ready pack took under two minutes.

**On screen:** `t06-proof.png`.

### 12 · Close (4:23–4:32)

**Say:**
> Baton. Context shouldn't leave when people do. The install link is on GitHub.

**On screen:** `t07-end.png`, held for 2 s after the voice ends.

---

## Edit

1. Make a new 1080p project. Lay the voiceover files down first, one per scene, in order. Then lay the cards and clips over them.
2. Cards: set each card's length to its scene's voiceover. Turn off any automatic Ken Burns, except the optional one on card 1.
3. Clips: trim to what the voiceover describes. Cut loading screens and waits, or speed them up (iMovie: the speedometer; Resolve: Change Clip Speed). Keep the mouse moving at a readable pace.
4. Overlays: put each `o*.png` above its clip for 3–4 s. In iMovie, add it as a **Cutaway** above the clip. If the editor shows a box behind the label instead of keeping it transparent, skip the overlays: the voiceover covers the same points.
5. Transitions: plain cuts, or 0.3 s cross-dissolves between cards. Nothing fancier.
6. Audio: no music. Normalise the voiceover to about −14 LUFS (iMovie: Adjust volume; Resolve: Normalize Audio Levels).
7. Watch it once at full screen and check:
   - total under 4:50;
   - every card can be read;
   - no logos except Atlassian's own UI;
   - no notifications or personal tabs.
8. Export: iMovie: Share → File → 1080p, High quality. Resolve: Deliver → YouTube 1080p.

## Upload to YouTube

**Published:** https://youtu.be/iWTv73EaDRU (public, 4:20).

1. youtube.com → **Create** → **Upload video**, and choose the file.
2. **Title:** `Baton: handoffs that keep the context (Codegeist 2026)`
3. **Description:**

   ```
   Baton is a Forge app for Jira and Confluence. It turns someone going on leave, changing teams or leaving into a reviewed, one-click handoff, using Teamwork Graph context. A bus-factor radar flags single points of failure before anyone leaves. The same read-only answers are in a Rovo agent and an MCP server.

   Runs on Atlassian: Forge functions, Forge storage and Forge LLMs. No outside servers.

   Code, install link and guide: https://github.com/anshsahny/baton

   Built for Codegeist 2026.
   ```

4. **Thumbnail:** upload `docs/video/youtube-thumbnail.png`. YouTube may ask you to verify the account by phone first. If you skip that, YouTube picks a frame for you.
5. **Audience:** "No, it's not made for kids".
6. **Visibility: Public.** Devpost requires public, not unlisted.
7. After it publishes, open the link in a private window to check it plays without signing in. Then paste the link into the Devpost form.

Upload early. The deadline is **Tue Dec 22, 12:00 PM PT** (Wed Dec 23, 9:00 AM in New Zealand), and YouTube can take a while to process HD.
