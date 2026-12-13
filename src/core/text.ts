// Plain text from Jira and Confluence bodies, and verbatim matching for LLM quotes. Pure: no Forge imports.
//
// The same text is sent to the LLM and used to verify its quotes, so a quote can only pass if it was
// in what the person wrote.

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (typeof v === 'object' && v !== null ? (v as Obj) : undefined);

/** ADF block nodes: each ends a line. */
const ADF_BLOCKS = new Set([
  'paragraph', 'heading', 'blockquote', 'listItem', 'codeBlock', 'panel', 'rule', 'tableRow', 'tableCell', 'tableHeader',
  'bulletList', 'orderedList', 'table', 'expand', 'nestedExpand', 'decisionItem', 'taskItem', 'mediaSingle',
]);

/** Jira comment bodies (Atlassian Document Format) to text. A plain string passes through. */
/**
 * What a reader sees of an ADF document: its text plus where each link goes. Two documents with the
 * same signature read the same, even if Jira added ids or attributes when it stored one of them.
 */
export function adfSignature(body: unknown): string {
  const hrefs: string[] = [];
  const walk = (node: unknown) => {
    const n = obj(node);
    if (!n) return;
    if (Array.isArray(n.marks)) for (const m of n.marks) {
      const href = obj(obj(m)?.attrs)?.href;
      if (obj(m)?.type === 'link' && typeof href === 'string') hrefs.push(href);
    }
    if (Array.isArray(n.content)) for (const c of n.content) walk(c);
  };
  walk(body);
  return `${adfToText(body)}\n${hrefs.join('\n')}`;
}

export function adfToText(body: unknown): string {
  if (typeof body === 'string') return tidy(body);
  const out: string[] = [];
  const walk = (node: unknown) => {
    const n = obj(node);
    if (!n) return;
    const attrs = obj(n.attrs);
    switch (n.type) {
      case 'text':
        if (typeof n.text === 'string') out.push(n.text);
        return;
      case 'hardBreak':
        out.push('\n');
        return;
      case 'mention':
      case 'emoji':
      case 'status':
        if (typeof attrs?.text === 'string') out.push(attrs.text);
        else if (typeof attrs?.shortName === 'string') out.push(attrs.shortName);
        return;
      case 'inlineCard':
      case 'blockCard':
        if (typeof attrs?.url === 'string') out.push(attrs.url);
        return;
    }
    if (Array.isArray(n.content)) for (const c of n.content) walk(c);
    if (typeof n.type === 'string' && ADF_BLOCKS.has(n.type)) out.push('\n');
  };
  walk(body);
  return tidy(out.join(''));
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Confluence storage format (XHTML with `ac:` macros) to text. Macro parameters are dropped; macro bodies kept. */
export function storageToText(html: string): string {
  if (typeof html !== 'string') return '';
  const s = html
    .replace(/<ac:parameter\b[^>]*>[\s\S]*?<\/ac:parameter>/gi, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body: string) => body.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|tr|div|blockquote|pre|ul|ol|table|ac:task)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return tidy(decodeEntities(s));
}

function tidy(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Only differences a copy can't avoid: Unicode form, quote marks, non-breaking spaces and runs of whitespace. */
export function normaliseForMatch(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export const MIN_QUOTE_CHARS = 20;
export const MAX_QUOTE_CHARS = 600;

/**
 * The quote as it appears in the source (whitespace and quote marks normalised), or null when it isn't
 * there word for word. Quote marks the model wrapped around the whole quote are ignored.
 */
export function findVerbatim(source: string, quote: string): string | null {
  if (typeof source !== 'string' || typeof quote !== 'string') return null;
  const q = normaliseForMatch(quote).replace(/^["']+|["']+$/g, '').trim();
  if (q.length < MIN_QUOTE_CHARS || q.length > MAX_QUOTE_CHARS) return null;
  const src = normaliseForMatch(source);
  const at = src.indexOf(q);
  return at >= 0 ? src.slice(at, at + q.length) : null;
}

/** Cuts text to `max` characters at a word boundary where possible. */
export function clip(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return { text: (space > max * 0.8 ? cut.slice(0, space) : cut).trimEnd(), truncated: true };
}
