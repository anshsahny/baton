// Renders the demo-video graphics in docs/video/cards.html to docs/video/png/ (3840×2160), plus the YouTube
// thumbnail (1280×720), the Devpost thumbnail (1620×1080, 3:2) and the story cards for the Devpost gallery
// (docs/video/devpost/, 1920×1280). Uses the installed Google Chrome, headless; no npm packages.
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
const gallery = join(dir, 'devpost');
mkdirSync(gallery, { recursive: true });
const page = pathToFileURL(join(dir, 'cards.html')).href;
const ids = [...readFileSync(join(dir, 'cards.html'), 'utf8').matchAll(/<section class="(?:card|overlay)" id="([^"]+)"/g)].map((m) => m[1]);

async function shot(id, file, scale, size = '1920,1080', query = '') {
  const profile = mkdtempSync(join(tmpdir(), 'baton-cards-'));
  try {
    await run(CHROME, [
      '--headless=new', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
      `--window-size=${size}`, `--force-device-scale-factor=${scale}`, '--default-background-color=00000000',
      '--virtual-time-budget=1500', `--screenshot=${file}`, `${page}${query}#${id}`,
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
  // Devpost gallery: the story cards at 3:2, numbered in upload order (02–08 are UI screenshots from docs/screens).
  ...[['01-problem', 't02-problem'], ['02-how', 't03-how'], ['09-trust', 't04-trust'], ['10-hood', 't05-hood'], ['11-proof', 't06-proof']]
    .map(([name, id]) => () => shot(id, join(gallery, `${name}.png`), 1, '1920,1280', '?h=1280')),
];
await Promise.all(Array.from({ length: 4 }, async () => { while (jobs.length) await jobs.shift()(); }));
