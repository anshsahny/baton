// Renders the few ADF nodes Baton writes (paragraphs, lists, bold, italic, links, mentions), so a preview
// reads the way Jira will show it. Links are styled, not followed: this is a preview inside a dialog.

import { token } from '@atlaskit/tokens';
import type { ReactNode } from 'react';

interface AdfNode {
  type: string;
  text?: string;
  content?: AdfNode[];
  marks?: Array<{ type: string }>;
  attrs?: { text?: string };
}

function render(n: AdfNode, key: number, inList = false): ReactNode {
  const kids = () => (n.content ?? []).map((c, i) => render(c, i, n.type === 'listItem'));
  switch (n.type) {
    case 'doc':
      return <>{kids()}</>;
    case 'paragraph':
      return (
        <p key={key} style={{ margin: inList ? 0 : `0 0 ${token('space.100')}` }}>
          {kids()}
        </p>
      );
    case 'heading':
      return (
        <p
          key={key}
          style={{
            margin: `0 0 ${token('space.100')}`,
            fontWeight: token('font.weight.semibold'),
          }}
        >
          {kids()}
        </p>
      );
    case 'bulletList':
    case 'orderedList': {
      const Tag = n.type === 'bulletList' ? 'ul' : 'ol';
      return (
        <Tag
          key={key}
          style={{
            margin: `0 0 ${token('space.100')}`,
            paddingInlineStart: token('space.300'),
          }}
        >
          {kids()}
        </Tag>
      );
    }
    case 'listItem':
      return <li key={key}>{kids()}</li>;
    case 'mention':
      return <span key={key}>{n.attrs?.text ?? '@someone'}</span>;
    case 'text': {
      let out: ReactNode = n.text ?? '';
      for (const m of n.marks ?? []) {
        if (m.type === 'strong') out = <strong>{out}</strong>;
        else if (m.type === 'em') out = <em>{out}</em>;
        else if (m.type === 'link') out = <span style={{ color: token('color.link') }}>{out}</span>;
      }
      return <span key={key}>{out}</span>;
    }
    default:
      return null;
  }
}

export function AdfPreview({ doc, label }: { doc: unknown; label: string }) {
  return (
    <div aria-label={label} role="document" style={{ font: token('font.body.small'), color: token('color.text') }}>
      {render(doc as AdfNode, 0)}
    </div>
  );
}
