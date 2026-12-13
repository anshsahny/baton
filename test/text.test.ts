import { describe, expect, it } from 'vitest';
import phoenix from '../src/seed/fixtures/phoenix.json';
import { adfToText, clip, findVerbatim, normaliseForMatch, storageToText } from '../src/core/text';

const adf = (...content: unknown[]) => ({ type: 'doc', version: 1, content });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string) => ({ type: 'text', text });

describe('adfToText', () => {
  it('reads paragraphs, line breaks, mentions and lists', () => {
    const body = adf(
      p(t('Decision: we cap retries at three.'), { type: 'hardBreak' }, t('Thanks '), { type: 'mention', attrs: { id: 'x', text: '@Ada' } }),
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('first'))] }, { type: 'listItem', content: [p(t('second'))] }] },
      p({ type: 'inlineCard', attrs: { url: 'https://example.com/x' } }),
    );
    expect(adfToText(body)).toBe('Decision: we cap retries at three.\nThanks @Ada\nfirst\n\nsecond\n\nhttps://example.com/x');
  });

  it('passes plain strings through and ignores junk', () => {
    expect(adfToText('  plain  ')).toBe('plain');
    expect(adfToText(null)).toBe('');
    expect(adfToText({ type: 'doc', content: [{ type: 'unknownNode', content: [t('kept')] }] })).toBe('kept');
  });
});

describe('storageToText', () => {
  it('turns an ADR page into readable text with each block on its own line', () => {
    const text = storageToText(phoenix.pages[0].body);
    expect(text).toContain('Status\nAccepted\nContext');
    expect(text).toContain('We retry soft declines at most three times, after 1 minute, 10 minutes and 1 hour.');
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it('decodes entities, drops macro parameters and keeps code bodies', () => {
    const html = '<p>A &amp; B &lt;ok&gt; &rsquo;quoted&rsquo; &#163;5 &#x20AC;3&nbsp;now</p><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">sql</ac:parameter><ac:plain-text-body><![CDATA[select * from t where a < 1]]></ac:plain-text-body></ac:structured-macro>';
    expect(storageToText(html)).toBe('A & B <ok> ’quoted’ £5 €3 now\nselect * from t where a < 1');
  });
});

describe('findVerbatim', () => {
  const source = 'We’ll dedupe on the idempotency key before enqueuing;\n it’s the smallest   safe fix.';

  it('matches despite quote marks and whitespace, and returns the source’s words', () => {
    expect(findVerbatim(source, "We'll dedupe on the idempotency key before enqueuing; it's the smallest safe fix.")).toBe("We'll dedupe on the idempotency key before enqueuing; it's the smallest safe fix.");
    expect(findVerbatim(source, '"dedupe on the idempotency key before enqueuing"')).toBe('dedupe on the idempotency key before enqueuing');
  });

  it('rejects changed words, changed case, and quotes too short to mean anything', () => {
    expect(findVerbatim(source, 'We will dedupe on the idempotency key before enqueuing')).toBeNull();
    expect(findVerbatim(source, 'we’ll dedupe on the idempotency key')).toBeNull();
    expect(findVerbatim(source, 'the smallest')).toBeNull();
    expect(findVerbatim(source, 'x'.repeat(700))).toBeNull();
  });

  it('normalises only what a copy cannot avoid', () => {
    expect(normaliseForMatch(' “a”  ‘b’\n')).toBe('"a" \'b\'');
  });
});

describe('clip', () => {
  it('cuts at a word boundary and says so', () => {
    expect(clip('short', 10)).toEqual({ text: 'short', truncated: false });
    expect(clip('one two three four five', 15)).toEqual({ text: 'one two three', truncated: true });
    // No space near the end: a hard cut.
    expect(clip('one two three four five', 12)).toEqual({ text: 'one two thre', truncated: true });
  });
});
