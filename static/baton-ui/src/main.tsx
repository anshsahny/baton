import '@atlaskit/css-reset';
import { view } from '@forge/bridge';
import { createRoot } from 'react-dom/client';
import { App, type ModalContext } from './App';

async function boot() {
  // Must run before render so design tokens follow the product's light/dark theme.
  await view.theme.enable();
  const context = await view.getContext();
  // A modal opened by this app loads the same resource, with what the opener passed in `extension.modal`.
  const modal = (context.extension as { modal?: ModalContext } | undefined)?.modal;
  createRoot(document.getElementById('root')!).render(<App moduleKey={context.moduleKey} {...(modal ? { modal } : {})} />);
}

// Without this, a failed start leaves an empty frame. Plain DOM: nothing else is known to work here.
boot().catch((e: unknown) => {
  console.error('Baton failed to start', e);
  const p = document.createElement('p');
  p.setAttribute('role', 'alert');
  p.textContent = 'Baton couldn’t start. Reload the page to try again.';
  document.getElementById('root')!.replaceChildren(p);
});
