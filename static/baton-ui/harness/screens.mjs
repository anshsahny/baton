// Saves a screenshot of each Handoffs state to docs/screens/, from the local harness (npm run harness
// must be running). Drives headless Chrome over the DevTools protocol so it can click through the wizard.
//   node harness/screens.mjs            (CHROME=/path/to/chrome and HARNESS_URL=… to override)

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.HARNESS_URL ?? 'http://localhost:5199/';
const OUT = new URL('../../../docs/screens/', import.meta.url);
const PORT = 9333;
const WIDTH = 1280;
const HEIGHT = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'baton-screens-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });

async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

const ws = new WebSocket(await target());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  const p = msg.id && pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if (msg.error) p.reject(new Error(msg.error.message));
  else p.resolve(msg.result);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
};
const waitFor = async (expression, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(expression)) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${expression}`);
};
const hasText = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const click = (text) => evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`);

async function open(query, text) {
  await send('Page.navigate', { url: `${BASE}?${query}` });
  await waitFor('document.readyState === "complete"');
  await waitFor(hasText(text));
  await sleep(500); // fonts, transitions
}

/** Whole page, or just what's in the viewport now. */
async function shot(name, { full = true, width = WIDTH, height: viewHeight = HEIGHT } = {}) {
  await sleep(300);
  const { height, y } = await evaluate('({ height: document.documentElement.scrollHeight, y: window.scrollY })');
  const clip = full ? { x: 0, y: 0, width, height: Math.max(height, viewHeight), scale: 1 } : { x: 0, y, width, height: viewHeight, scale: 1 };
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, clip });
  writeFileSync(new URL(`${name}.png`, OUT), Buffer.from(r.data, 'base64'));
  console.log(`saved docs/screens/${name}.png`);
}

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

  await open('scenario=list-empty', 'Plan your first handoff');
  await shot('01-list-empty', { full: false });
  await open('scenario=list-loading', 'Loading your handoffs');
  await shot('02-list-loading', { full: false });
  await open('scenario=list', 'Your handoffs');
  await shot('03-list', { full: false });

  await open('scenario=wizard', 'Who is handing over?');
  await waitFor(hasText('Sam Rivera'));
  await shot('04-wizard-person', { full: false });
  await click('Next');
  await waitFor(hasText('What’s happening?'));
  await shot('05-wizard-reason', { full: false });
  await click('Next');
  await waitFor(hasText('When is your last day?'));
  await shot('06-wizard-last-day', { full: false });

  await open('scenario=progress', 'Gathering Ada’s work');
  await shot('07-gathering', { full: false });
  await open('scenario=ai-pending', 'Reading Sam’s comments');
  await shot('08-review-summary-pending', { full: false });
  await open('scenario=review', 'Watch out for');
  await shot('09-review');

  await evaluate("document.getElementById('baton-openWork-0').scrollIntoView({ block: 'center' })");
  await evaluate("document.querySelector('#baton-openWork-0 input[role=combobox]').focus()");
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await waitFor(hasText('Suggested by Baton'));
  await shot('10-review-successor-picker', { full: false });

  await open('scenario=review&theme=dark', 'Watch out for');
  await shot('11-review-dark');
  await open('scenario=wizard&theme=dark', 'Who is handing over?');
  await waitFor(hasText('Sam Rivera'));
  await shot('12-wizard-dark', { full: false });

  await open('scenario=save-error', 'Watch out for');
  await evaluate("document.querySelector('#baton-openWork-0 input[type=checkbox]').click()");
  await waitFor(hasText('Your last change wasn’t saved'));
  await evaluate('window.scrollTo(0, 0)');
  await shot('13-save-error', { full: false });

  await open('scenario=failed', 'Baton couldn’t build this pack');
  await shot('14-failed', { full: false });
  await open('scenario=missing', 'This handoff isn’t available');
  await shot('15-not-found', { full: false });

  // Phase 6: the confirmation (an iframe, as Forge's modal is), the run, and the issue panel.
  const dialog = `document.querySelector('iframe[title="Baton dialog"]')?.contentDocument`;
  const confirm = async () => {
    await click('Hand over…');
    await waitFor(`${dialog}?.body.innerText.includes('The comment')`);
    await sleep(500);
  };
  await open('scenario=review', 'Watch out for');
  await confirm();
  await shot('16-confirm', { full: false });
  await evaluate(`[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Hand over').click()`);
  await waitFor(hasText('Handed over, with 1 step not done'), 30000);
  await shot('18-handed-over-partial', { full: false });
  await open('scenario=handing-over', 'Handing over…');
  await shot('17-handing-over', { full: false });
  await open('scenario=handed-over', 'Activity log');
  await evaluate("[...document.querySelectorAll('summary')].find((s) => s.textContent.startsWith('Activity log')).click()");
  await shot('19-activity-log');
  await open('scenario=review&theme=dark', 'Watch out for');
  await confirm();
  await shot('20-confirm-dark', { full: false });

  // Phase 7: the bus-factor radar, a scan, and "Plan a shadow".
  await open('scenario=radar-empty', 'Not scanned yet');
  await shot('23-radar-not-scanned', { full: false });
  await open('scenario=radar-scanning', 'Scanning Phoenix Payments');
  await shot('24-radar-scanning', { full: false });
  await open('scenario=radar', 'Who holds the most alone');
  await shot('25-radar');
  await evaluate(`document.querySelector('button[aria-label="Plan a shadow for Chargeback evidence packs"]').click()`);
  await waitFor(`${dialog}?.body.innerText.includes('Suggested steps')`);
  await sleep(500);
  await shot('26-plan-shadow', { full: false });
  await evaluate(`[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Create task').click()`);
  await waitFor(hasText('Shadow planned: PHX-'), 10000);
  await evaluate('window.scrollTo(0, 0)');
  await shot('27-shadow-planned', { full: false });
  await open('scenario=radar&theme=dark', 'Who holds the most alone');
  await shot('28-radar-dark', { full: false });
  await open('scenario=radar-clear', 'depends on one person');
  await shot('29-radar-clear', { full: false });

  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 600, deviceScaleFactor: 1, mobile: false });
  await open('scenario=panel', 'Open in Baton');
  await shot('21-panel-owner', { full: false, width: 420, height: 600 });
  await open('scenario=panel-viewer', 'Handed to you');
  await shot('22-panel-new-owner', { full: false, width: 420, height: 600 });
} finally {
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
