import EmptyState from '@atlaskit/empty-state';

export function ComingSoon({ header, description }: { header: string; description: string }) {
  return <EmptyState header={header} description={description} headingLevel={2} />;
}
