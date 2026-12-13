import Heading from '@atlaskit/heading';
import { Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import type { AppInfo } from '../../../../src/shared/defs';

export function SetupView({ info }: { info: AppInfo }) {
  return (
    <Stack space="space.200">
      <Heading size="medium">Setup</Heading>
      <SectionMessage appearance="information" title="Diagnostics are coming next">
        <Text as="p">Baton will check here that every Teamwork Graph permission it needs is granted, and that it is connected to Confluence.</Text>
      </SectionMessage>
      <Text as="p" color="color.text.subtle">
        Environment: {info.environmentType}
      </Text>
    </Stack>
  );
}
