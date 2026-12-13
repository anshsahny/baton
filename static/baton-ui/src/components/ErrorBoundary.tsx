// Shows a render error instead of a blank page (Phase 3: an older pack crashed the Handoffs view).

import SectionMessage from '@atlaskit/section-message';
import { Text } from '@atlaskit/primitives';
import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  componentDidCatch(error: Error) {
    console.error('Baton view crashed', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <SectionMessage appearance="error" title="Baton couldn't show this page">
        <Text>{this.state.error.message}</Text>
      </SectionMessage>
    );
  }
}
