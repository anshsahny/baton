import Heading from '@atlaskit/heading';
import { Box, Stack, Text } from '@atlaskit/primitives';
import Spinner from '@atlaskit/spinner';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { useEffect, useState } from 'react';
import type { AppInfo } from '../../../src/shared/defs';
import { invoke } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useForgeHistory } from './useForgeHistory';
import { HandoffsView } from './views/handoffs';
import { ConfirmHandoff } from './views/handoffs/ConfirmHandoff';
import { IssuePanelView } from './views/IssuePanel';
import { RadarView } from './views/radar';
import { PlanShadow } from './views/radar/PlanShadow';
import { RawContextView } from './views/RawContext';
import { SetupView } from './views/Setup';

export const ISSUE_PANEL_KEY = 'baton-handoff-panel';

export interface Nav {
  pathname: string;
  push: (path: string) => void;
}

interface Route {
  path: string;
  label: string;
  render: (info: AppInfo, nav: Nav) => JSX.Element;
  devOnly?: boolean;
}

const ROUTES: Route[] = [
  { path: '/handoffs', label: 'Handoffs', render: (info, nav) => <HandoffsView nav={nav} devTools={info.devTools} /> },
  { path: '/radar', label: 'Bus-factor radar', render: () => <RadarView /> },
  { path: '/setup', label: 'Setup', render: (info) => <SetupView info={info} /> },
  { path: '/dev/raw-context', label: 'Raw context (dev)', render: () => <RawContextView />, devOnly: true },
];

function GlobalPage() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { pathname, push, ready } = useForgeHistory();

  useEffect(() => {
    invoke('getAppInfo').then(setInfo, (e: unknown) => setError(String(e)));
  }, []);

  if (error) return <Text color="color.text.danger">Could not load Baton: {error}</Text>;
  if (!info || !ready) return <Spinner label="Loading Baton" />;

  const routes = ROUTES.filter((r) => !r.devOnly || info.devTools);
  const found = routes.findIndex((r) => pathname.startsWith(r.path));
  const selected = found === -1 ? 0 : found;

  return (
    <Box padding="space.300">
      <Stack space="space.200">
        <Heading size="large">Baton</Heading>
        <Tabs id="baton-tabs" selected={selected} onChange={(index) => push(routes[index].path)}>
          <TabList>
            {routes.map((r) => (
              <Tab key={r.path}>{r.label}</Tab>
            ))}
          </TabList>
          {routes.map((r, i) => (
            <TabPanel key={r.path}>
              <Box paddingBlock="space.200" style={{ width: '100%' }}>
                {i === selected ? <ErrorBoundary resetKey={pathname}>{r.render(info, { pathname, push })}</ErrorBoundary> : null}
              </Box>
            </TabPanel>
          ))}
        </Tabs>
      </Stack>
    </Box>
  );
}

/** What a Baton modal is opened with (see `openConfirmHandoff`). */
export type ModalContext = { kind: 'confirm-handoff'; id: string } | { kind: 'plan-shadow'; projectId: string; flagId: string };

export function App({ moduleKey, modal }: { moduleKey: string; modal?: ModalContext }) {
  if (modal?.kind === 'confirm-handoff') return <ConfirmHandoff id={modal.id} />;
  if (modal?.kind === 'plan-shadow') return <PlanShadow projectId={modal.projectId} flagId={modal.flagId} />;
  return moduleKey === ISSUE_PANEL_KEY ? <IssuePanelView /> : <GlobalPage />;
}
