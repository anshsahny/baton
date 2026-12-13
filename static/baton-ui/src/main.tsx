import '@atlaskit/css-reset';
import { view } from '@forge/bridge';
import { createRoot } from 'react-dom/client';
import { App } from './App';

async function boot() {
  // Must run before render so design tokens follow the product's light/dark theme.
  await view.theme.enable();
  const context = await view.getContext();
  createRoot(document.getElementById('root')!).render(<App moduleKey={context.moduleKey} />);
}

void boot();
