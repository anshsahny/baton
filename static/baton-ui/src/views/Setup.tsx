import Heading from '@atlaskit/heading';
import { Stack } from '@atlaskit/primitives';
import { useState } from 'react';
import type { AppInfo } from '../../../../src/shared/defs';
import { DemoWorkspace } from '../components/DemoWorkspace';
import { Diagnostics } from '../components/Diagnostics';

export function SetupView(_props: { info: AppInfo }) {
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <Stack space="space.400">
      <Heading size="medium">Setup</Heading>
      <DemoWorkspace onChanged={() => setRefreshKey((k) => k + 1)} />
      <Diagnostics refreshKey={refreshKey} />
    </Stack>
  );
}
