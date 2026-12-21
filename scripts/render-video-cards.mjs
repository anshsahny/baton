// Renders the demo-video graphics in docs/video/cards.html to docs/video/png/ (3840×2160), plus the YouTube
// thumbnail (1280×720) and the Devpost thumbnail (1620×1080, 3:2). Uses the installed Google Chrome, headless;
// no npm packages.
//   node scripts/render-video-cards.mjs            (CHROME=/path/to/chrome to override)
// Cards are full-frame. Overlays keep a transparent background for the video editor.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'docs', 'video');
const out = join(dir, 'png');
mkdirSync(out, { recursive: true });
const page = pathToFileURL(join(dir, 'cards.html')).href;
const ids = [...readFileSync(join(dir, 'cards.html'), 'utf8').matchAll(/<section class="(?:card|overlay)" id="([^"]+)"/g)].map((m) => m[1]);

async function shot(id, file, scale, size = '1920,1080') {
  const profile = mkdtempSync(join(tmpdir(), 'baton-cards-'));
  try {
    await run(CHROME, [
      '--headless=new', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
      `--window-size=${size}`, `--force-device-scale-factor=${scale}`, '--default-background-color=00000000',
      '--virtual-time-budget=1500', `--screenshot=${file}`, `${page}#${id}`,
    ]);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
  console.log(file.replace(`${dir}/`, ''));
}

// Four at a time: each is its own short-lived headless Chrome.
const jobs = [
  ...ids.filter((id) => !id.endsWith('thumbnail')).map((id) => () => shot(id, join(out, `${id}.png`), 2)),
  () => shot('thumbnail', join(dir, 'youtube-thumbnail.png'), 2 / 3),
  () => shot('devpost-thumbnail', join(dir, 'devpost-thumbnail.png'), 1, '1620,1080'),
];
await Promise.all(Array.from({ length: 4 }, async () => { while (jobs.length) await jobs.shift()(); }));
