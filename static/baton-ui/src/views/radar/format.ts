import type { RadarFlag } from '../../../../../src/shared/defs';
import { plural } from '../handoffs/format';

/** "Only Jo Park has worked on it · 3 work items", "Mostly Morgan Lee · 4 of 5 work items". */
export function exposureText(f: RadarFlag): string {
  if (f.kind === 'page') return `Only ${f.holder.name} has edited it${f.version && f.version > 1 ? ` (${plural(f.version, 'version')})` : ''}`;
  return f.exposure === 'single' ? `Only ${f.holder.name} has worked on it · ${plural(f.total, 'work item')}` : `Mostly ${f.holder.name} · ${f.held} of ${f.total} work items`;
}
