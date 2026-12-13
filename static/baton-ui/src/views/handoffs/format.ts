import type { HandoffReason, HandoffStatus } from '../../../../../src/shared/defs';
import type { Confidence } from '../../../../../src/core/handoff';

export const REASON_LABEL: Record<HandoffReason, string> = {
  leave: 'Going on leave',
  'team-change': 'Changing teams',
  departure: 'Leaving the company',
  other: 'Something else',
};

export const REASON_HINT: Record<HandoffReason, string> = {
  leave: 'Someone covers their work while they’re away.',
  'team-change': 'Their work stays with the team they’re leaving.',
  departure: 'Everything they own needs a new owner.',
  other: 'Any other reason to move their work to someone else.',
};

export const STATUS: Record<HandoffStatus, { appearance: 'success' | 'removed' | 'inprogress'; text: string }> = {
  gathering: { appearance: 'inprogress', text: 'Gathering' },
  analysing: { appearance: 'inprogress', text: 'Analysing' },
  ready: { appearance: 'success', text: 'Ready to review' },
  failed: { appearance: 'removed', text: 'Failed' },
  'handing-over': { appearance: 'inprogress', text: 'Handing over' },
  'handed-over': { appearance: 'success', text: 'Handed over' },
};

/** `10:42 AM` today, `Dec 12, 10:42 AM` before. */
export function formatTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  return d.toLocaleString(undefined, sameDay ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export const CONFIDENCE: Record<Confidence, string> = { high: 'Strong match', medium: 'Good match', low: 'Possible match' };

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `2026-12-19` → `Sat, Dec 19` (a calendar day, so no time zone shift). */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** `in 5 days`, `today`, `3 days ago` for a calendar day. */
export function fromToday(day: string, now = new Date()): string {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(`${day}T00:00:00Z`) - today) / 86_400_000);
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(days, 'day');
}

/** Recent times as `5 minutes ago`, older ones as a date. */
export function formatWhen(iso: string, now = Date.now()): string {
  const secs = Math.round((Date.parse(iso) - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(secs) < 60) return 'just now';
  if (Math.abs(secs) < 3600) return rtf.format(Math.round(secs / 60), 'minute');
  if (Math.abs(secs) < 86_400) return rtf.format(Math.round(secs / 3600), 'hour');
  if (Math.abs(secs) < 7 * 86_400) return rtf.format(Math.round(secs / 86_400), 'day');
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => [...w][0]?.toUpperCase() ?? '').join('') || '?';
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
