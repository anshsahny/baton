import Lozenge from '@atlaskit/lozenge';
import type { CheckStatus } from '../../../../src/shared/defs';

type StepStatus = 'pending' | 'done' | 'skipped' | 'failed' | 'running';

const CHECK: Record<CheckStatus, { appearance: 'success' | 'removed' | 'moved' | 'inprogress' | 'default'; text: string }> = {
  ok: { appearance: 'success', text: 'OK' },
  fail: { appearance: 'removed', text: 'Problem' },
  warn: { appearance: 'moved', text: 'Check' },
  pending: { appearance: 'inprogress', text: 'Pending' },
  info: { appearance: 'default', text: 'Info' },
};

const STEP: Record<StepStatus, { appearance: 'success' | 'removed' | 'moved' | 'inprogress' | 'default'; text: string }> = {
  done: { appearance: 'success', text: 'Done' },
  failed: { appearance: 'removed', text: 'Failed' },
  skipped: { appearance: 'moved', text: 'Skipped' },
  running: { appearance: 'inprogress', text: 'Running' },
  pending: { appearance: 'default', text: 'Waiting' },
};

export const CheckLozenge = ({ status }: { status: CheckStatus }) => <Lozenge appearance={CHECK[status].appearance}>{CHECK[status].text}</Lozenge>;

export const StepLozenge = ({ status }: { status: StepStatus }) => <Lozenge appearance={STEP[status].appearance}>{STEP[status].text}</Lozenge>;
