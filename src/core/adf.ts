// Atlassian Document Format builders shared by everything Baton writes to Jira. Pure: no Forge imports.
// Strings only ever go into text nodes, and only https links are written.

import type { Person } from './handoff';

export type Node = Record<string, unknown>;

export const text = (t: string, marks?: Node[]): Node | null => (t ? { type: 'text', text: t, ...(marks ? { marks } : {}) } : null);
export const strong = (t: string) => text(t, [{ type: 'strong' }]);
export const em = (t: string) => text(t, [{ type: 'em' }]);
export const safeHref = (u: string | undefined) => (u && /^https:\/\/[^\s"<>]+$/.test(u) ? u : undefined);
export const link = (t: string, href: string | undefined, marks: Node[] = []) =>
  safeHref(href) ? text(t, [...marks, { type: 'link', attrs: { href: safeHref(href) } }]) : text(t, marks.length ? marks : undefined);
export const mention = (p: Person): Node => ({
  type: 'mention',
  attrs: { id: p.accountId, text: `@${p.name}` },
});
export const para = (...content: Array<Node | null>): Node => ({
  type: 'paragraph',
  content: content.filter(Boolean),
});
export const heading = (level: number, t: string): Node => ({
  type: 'heading',
  attrs: { level },
  content: [text(t)],
});
export const bullets = (lines: Array<Array<Node | null>>): Node => ({
  type: 'bulletList',
  content: lines.map((l) => ({ type: 'listItem', content: [para(...l)] })),
});
export const ordered = (lines: Array<Array<Node | null>>): Node => ({
  type: 'orderedList',
  content: lines.map((l) => ({ type: 'listItem', content: [para(...l)] })),
});
export const quote = (t: string): Node => ({
  type: 'blockquote',
  content: [para(text(t))],
});
export const doc = (content: Node[]): Node => ({
  type: 'doc',
  version: 1,
  content,
});
