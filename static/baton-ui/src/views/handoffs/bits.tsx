// Small shared pieces: initials avatar, links that open in the product, chips, cards, disclosure headers.

import Heading from '@atlaskit/heading';
import { Box, Inline, Pressable, Text, xcss } from '@atlaskit/primitives';
import { token } from '@atlaskit/tokens';
import { router } from '@forge/bridge';
import type { CSSProperties, ReactNode } from 'react';
import { initials } from './format';
import { ChevronDownIcon, ChevronRightIcon } from '../../icons';

const AVATAR_PX = { small: 24, medium: 32, large: 48 } as const;

/** Initials instead of a profile photo: photos would need an external image source. */
export function Initials({ name, size = 'medium' }: { name: string; size?: keyof typeof AVATAR_PX }) {
  const px = AVATAR_PX[size];
  return (
    <span
      aria-hidden
      style={{
        width: px,
        height: px,
        flexShrink: 0,
        borderRadius: '50%',
        display: 'inline-grid',
        placeItems: 'center',
        background: token('color.background.accent.blue.subtler'),
        color: token('color.text.accent.blue.bolder'),
        font: token(size === 'large' ? 'font.heading.small' : 'font.body.small'),
        fontWeight: token('font.weight.semibold'),
      }}
    >
      {initials(name)}
    </span>
  );
}

export const srOnly: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

export const ScreenReaderOnly = ({ children }: { children: ReactNode }) => <span style={srOnly}>{children}</span>;

export type ProductTarget = { url?: string; key?: string };

export function openInProduct(t: ProductTarget) {
  if (t.url) void router.open(t.url);
  else if (t.key) void router.open({ target: 'issue', issueKey: t.key });
}

const linkStyle: CSSProperties = { color: token('color.link'), textDecoration: 'none', font: 'inherit' };

/** A real link (keyboard, middle-click) that Forge opens in the product rather than inside the iframe. */
export function ProductLink({ target, children, label }: { target: ProductTarget; children: ReactNode; label?: string }) {
  if (!target.url && !target.key) return <span>{children}</span>;
  return (
    <a
      href={target.url ?? '#'}
      aria-label={label}
      style={linkStyle}
      onMouseOver={(e) => (e.currentTarget.style.textDecoration = 'underline')}
      onMouseOut={(e) => (e.currentTarget.style.textDecoration = 'none')}
      onClick={(e) => {
        e.preventDefault();
        openInProduct(target);
      }}
    >
      {children}
    </a>
  );
}

export function Chip({ children, onClick, label, title }: { children: ReactNode; onClick?: () => void; label?: string; title?: string }) {
  const style: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    maxWidth: '100%',
    padding: `0 ${token('space.075')}`,
    minHeight: 20,
    borderRadius: token('radius.small'),
    background: token('color.background.neutral'),
    color: token('color.text.subtle'),
    font: token('font.body.small'),
    border: 'none',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  };
  return onClick ? (
    <button type="button" aria-label={label} title={title} onClick={onClick} style={{ ...style, cursor: 'pointer' }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{children}</span>
    </button>
  ) : (
    <span style={style} title={title}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{children}</span>
    </span>
  );
}

export function Card({ children, padding = 'space.300', tone = 'default' }: { children: ReactNode; padding?: 'space.200' | 'space.300' | 'space.400'; tone?: 'default' | 'accent' }) {
  return (
    <Box
      padding={padding}
      backgroundColor="elevation.surface.raised"
      style={{
        borderRadius: token('radius.large'),
        boxShadow: token('elevation.shadow.raised'),
        ...(tone === 'accent' ? { borderTop: `${token('border.width.selected')} solid ${token('color.border.brand')}` } : {}),
      }}
    >
      {children}
    </Box>
  );
}

const disclosureStyles = xcss({
  display: 'flex',
  alignItems: 'center',
  gap: 'space.100',
  paddingBlock: 'space.050',
  paddingInline: 'space.050',
  marginInlineStart: 'space.negative.050',
  borderRadius: 'radius.small',
  backgroundColor: 'color.background.neutral.subtle',
  color: 'color.text',
  ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' },
});

/** A section header that opens and closes its section. */
export function DisclosureHeading({ open, onToggle, controls, title, count, after }: { open: boolean; onToggle: () => void; controls: string; title: string; count?: number; after?: ReactNode }) {
  const Icon = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <Inline space="space.200" alignBlock="center" spread="space-between">
      <Pressable xcss={disclosureStyles} onClick={onToggle} aria-expanded={open} aria-controls={controls}>
        <Icon label="" color="currentColor" />
        <Heading size="small" as="h2">
          {title}
        </Heading>
        {count !== undefined && <Text color="color.text.subtle">{count}</Text>}
      </Pressable>
      {after}
    </Inline>
  );
}

export function Skeleton({ width }: { width: string }) {
  return <Box style={{ width, height: 12, borderRadius: token('radius.small'), background: token('color.skeleton') }} />;
}
