// What Baton writes when a handoff runs: the comment for each new owner and the Handoff work item's
// description (Atlassian Document Format), and the Confluence handover page (storage format).
// Pure: no Forge imports. Every string from Jira, Confluence or the LLM is escaped (storage) or placed
// in text nodes (ADF), and only https links are written.

import { firstName, type Decision, type Person, type Risk } from './handoff';
import { decisionsFor, executionCounts, formatDate, formatDay, markerText, REASON_PHRASE, risksFor, type Execution, type ItemTask } from './execute';

type Node = Record<string, unknown>;

// ---- ADF ----

const text = (t: string, marks?: Node[]): Node | null => (t ? { type: 'text', text: t, ...(marks ? { marks } : {}) } : null);
const strong = (t: string) => text(t, [{ type: 'strong' }]);
const em = (t: string) => text(t, [{ type: 'em' }]);
const safeHref = (u: string | undefined) => (u && /^https:\/\/[^\s"<>]+$/.test(u) ? u : undefined);
const link = (t: string, href: string | undefined, marks: Node[] = []) => (safeHref(href) ? text(t, [...marks, { type: 'link', attrs: { href: safeHref(href) } }]) : text(t, marks.length ? marks : undefined));
const mention = (p: Person): Node => ({ type: 'mention', attrs: { id: p.accountId, text: `@${p.name}` } });
const para = (...content: Array<Node | null>): Node => ({ type: 'paragraph', content: content.filter(Boolean) });
const heading = (level: number, t: string): Node => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const bullets = (lines: Array<Array<Node | null>>): Node => ({ type: 'bulletList', content: lines.map((l) => ({ type: 'listItem', content: [para(...l)] })) });
const quote = (t: string): Node => ({ type: 'blockquote', content: [para(text(t))] });
const doc = (content: Node[]): Node => ({ type: 'doc', version: 1, content });

function context(exec: Execution): string {
  return `${REASON_PHRASE[exec.reason]}${exec.lastDay ? `, last day ${formatDay(exec.lastDay)}` : ''}`;
}

/** "Sam's comment, Dec 4" / the page title, linked to the source. */
function sourceLine(d: Decision, subject: Person, sameItem: boolean): Array<Node | null> {
  const label = d.sourceKind === 'comment' ? `${firstName(subject.name)}'s comment${sameItem ? '' : ` on ${d.key ?? d.sourceTitle}`}` : d.sourceTitle;
  return [em('From '), link(label, d.url, [{ type: 'em' }]), d.createdAt ? em(`, ${formatDate(d.createdAt)}`) : null];
}

/** The comment the new owner gets on a work item. */
export function commentAdf(exec: Execution, task: ItemTask): Node {
  const subject = exec.subject;
  const first = firstName(subject.name);
  const content: Node[] = [
    para(task.successor ? mention(task.successor) : null, text(task.successor ? ", you're taking over this work item from " : 'This work item is being handed over by '), strong(subject.name), text(` (${context(exec)}).`)),
  ];
  if (task.reasons.length) content.push(para(strong('Why you: '), text(task.reasons.join(' · '))));

  const risks = risksFor(task, exec.risks).slice(0, 4);
  if (risks.length) {
    content.push(para(strong('Watch out for')));
    content.push(bullets(risks.map((r) => [text(r.title), r.detail ? text(`: ${r.detail}`) : null])));
  }

  const decisions = decisionsFor(task, exec.decisions).slice(0, 4);
  if (decisions.length) {
    content.push(para(strong(`What ${first} decided`)));
    for (const d of decisions) {
      content.push(quote(d.quote));
      content.push(para(...sourceLine(d, subject, d.key === task.key)));
    }
  }

  const links: Array<Node | null> = [];
  if (exec.page.url) links.push(text('Full handover: '), link(exec.page.title, exec.page.url));
  if (exec.tracker.key) links.push(text(links.length ? ' · tracked in ' : 'Tracked in '), link(exec.tracker.key, exec.tracker.url));
  if (links.length) content.push(para(...links));
  content.push(para(em(`Sent with Baton after ${exec.by.name} reviewed this handoff. ${markerText(exec.ref)}`)));
  return doc(content);
}

const MAX_PER_PERSON = 25;

function itemLine(t: ItemTask, final: boolean): Array<Node | null> {
  const head = t.key ? [link(t.key, t.url, [{ type: 'strong' }]), text(` ${t.title}`)] : [text(`${t.typeLabel}: `), link(t.title, t.url)];
  const suffix = !final
    ? ''
    : t.status === 'failed'
      ? ' (not done yet)'
      : t.action === 'already'
        ? ' (already theirs)'
        : t.status === 'pending'
          ? ' (in progress)'
          : '';
  return [...head, suffix ? em(suffix) : null];
}

/** Groups handed-over items by their new owner, in order of first appearance. */
function byOwner(items: readonly ItemTask[]): Array<{ person: Person; items: ItemTask[] }> {
  const groups = new Map<string, { person: Person; items: ItemTask[] }>();
  for (const t of items) {
    if (!t.successor || t.action === 'changed' || t.action === 'unowned') continue;
    const g = groups.get(t.successor.accountId) ?? { person: t.successor, items: [] };
    g.items.push(t);
    groups.set(t.successor.accountId, g);
  }
  return [...groups.values()];
}

/** The Handoff work item's description. `final`: after the run, with results. */
export function trackerAdf(exec: Execution, final = false): Node {
  const subject = exec.subject;
  const first = firstName(subject.name);
  const reviewer = exec.by.accountId === subject.accountId ? first : exec.by.name;
  const content: Node[] = [para(strong(subject.name), text(` is ${context(exec)}. ${reviewer} reviewed this handoff in Baton.`))];
  if (exec.page.url) content.push(para(text('Handover page: '), link(exec.page.title, exec.page.url)));
  else if (exec.page.status === 'skipped' && exec.page.note) content.push(para(em(exec.page.note)));

  if (exec.summary.length) {
    content.push(heading(3, 'Summary'));
    content.push(bullets(exec.summary.slice(0, 8).map((l) => [text(l)])));
  }

  const groups = byOwner(exec.items);
  if (groups.length) {
    content.push(heading(3, 'Who takes over what'));
    for (const g of groups) {
      content.push(para(strong(g.person.name), text(` (${g.items.length})`)));
      const shown = g.items.slice(0, MAX_PER_PERSON);
      const lines = shown.map((t) => itemLine(t, final));
      if (g.items.length > shown.length) lines.push([em(`and ${g.items.length - shown.length} more on the handover page`)]);
      content.push(bullets(lines));
    }
  }

  const unowned = exec.items.filter((t) => !t.successor);
  if (unowned.length) {
    content.push(heading(3, 'Needs an owner'));
    content.push(bullets(unowned.slice(0, MAX_PER_PERSON).map((t) => itemLine(t, false))));
  }

  const changed = exec.items.filter((t) => t.action === 'changed');
  if (changed.length) {
    content.push(heading(3, 'Left as they are'));
    content.push(bullets(changed.map((t) => [...itemLine(t, false), t.note ? em(` ${t.note}`) : null])));
  }

  const risks = [...exec.risks].sort((a, b) => sev(a) - sev(b)).slice(0, 8);
  if (risks.length) {
    content.push(heading(3, 'Watch out for'));
    content.push(bullets(risks.map((r) => [text(r.title)])));
  }

  if (exec.decisions.length && !exec.page.url) {
    content.push(heading(3, `Decisions ${first} recorded`));
    for (const d of exec.decisions.slice(0, 10)) {
      content.push(quote(d.quote));
      content.push(para(...sourceLine(d, subject, false)));
    }
  } else if (exec.decisions.length) {
    content.push(para(em(`${exec.decisions.length} decision${exec.decisions.length === 1 ? '' : 's'} ${first} recorded ${exec.decisions.length === 1 ? 'is' : 'are'} on the handover page, each with ${first}'s own words.`)));
  }

  if (final) {
    const c = executionCounts(exec);
    const parts = [`${c.reassigned} reassigned`, `${c.commented} new owner${c.commented === 1 ? '' : 's'} told in a comment`];
    if (c.failed) parts.push(`${c.failed} not done yet`);
    content.push(para(em(`Handed over on ${formatDate(exec.finishedAt ?? exec.updatedAt)}: ${parts.join(', ')}.`)));
  }
  content.push(para(em(`Created with Baton. ${markerText(exec.ref)}`)));
  return doc(content);
}

const sev = (r: Risk) => ({ high: 0, medium: 1, low: 2 })[r.severity];

// ---- Confluence storage format ----

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const a = (label: string, href: string | undefined) => (safeHref(href) ? `<a href="${esc(href!)}">${esc(label)}</a>` : esc(label));

/** The handover page. */
export function pageStorage(exec: Execution): string {
  const subject = exec.subject;
  const first = firstName(subject.name);
  const reviewer = exec.by.accountId === subject.accountId ? first : exec.by.name;
  const out: string[] = [];
  out.push(`<p><strong>${esc(subject.name)}</strong> is ${esc(context(exec))}. ${esc(reviewer)} reviewed this handoff in Baton on ${esc(formatDate(exec.startedAt))}.</p>`);
  if (exec.tracker.key) out.push(`<p>Tracked in ${a(exec.tracker.key, exec.tracker.url)}.</p>`);

  if (exec.summary.length) {
    out.push('<h2>Summary</h2>');
    out.push(`<ul>${exec.summary.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`);
    out.push('<p><em>Written by Baton from the pack and reviewed before it was sent.</em></p>');
  }

  const handed = exec.items.filter((t) => t.successor && t.action !== 'changed');
  if (handed.length) {
    out.push('<h2>Who takes over what</h2>');
    out.push('<table><tbody><tr><th>Item</th><th>New owner</th><th>Why them</th></tr>');
    for (const t of handed) {
      const item = t.key ? `${a(t.key, t.url)} ${esc(t.title)}` : `${esc(t.typeLabel)}: ${a(t.title, t.url)}`;
      out.push(`<tr><td>${item}</td><td>${esc(t.successor!.name)}</td><td>${esc(t.reasons.join(' · ') || 'Chosen by the reviewer')}</td></tr>`);
    }
    out.push('</tbody></table>');
  }

  const unowned = exec.items.filter((t) => !t.successor);
  if (unowned.length) {
    out.push('<h2>Needs an owner</h2>');
    out.push(`<ul>${unowned.map((t) => `<li>${t.key ? `${a(t.key, t.url)} ${esc(t.title)}` : `${esc(t.typeLabel)}: ${a(t.title, t.url)}`}</li>`).join('')}</ul>`);
  }

  const risks = [...exec.risks].sort((x, y) => sev(x) - sev(y));
  if (risks.length) {
    out.push('<h2>Watch out for</h2>');
    out.push(`<ul>${risks.map((r) => `<li><strong>${esc(r.title)}</strong>${r.detail ? `: ${esc(r.detail)}` : ''}</li>`).join('')}</ul>`);
  }

  if (exec.decisions.length) {
    out.push(`<h2>Decisions ${esc(first)} recorded</h2>`);
    out.push(`<p><em>Each quote is ${esc(first)}'s own words, found in the linked comment or page.</em></p>`);
    for (const d of exec.decisions) {
      out.push(`<p><strong>${esc(d.decision)}</strong></p>`);
      out.push(`<blockquote><p>${esc(d.quote)}</p></blockquote>`);
      const label = d.sourceKind === 'comment' ? `${first}'s comment on ${d.key ?? d.sourceTitle}` : d.sourceTitle;
      out.push(`<p><em>From ${a(label, d.url)}${d.createdAt ? `, ${esc(formatDate(d.createdAt))}` : ''}</em></p>`);
    }
  }

  out.push(`<p><em>Created with Baton. ${esc(markerText(exec.ref))}</em></p>`);
  return out.join('\n');
}
