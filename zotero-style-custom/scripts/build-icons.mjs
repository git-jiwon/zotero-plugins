#!/usr/bin/env node
// Draw the PNG sizes Zotero asks for from the two drawings that ship:
// style-custom.svg, and style-custom-small.svg for 24 pixels and below.
//
//   node scripts/build-icons.mjs        CHROME=/path/to/chrome names the browser
//
// A headless Chrome paints the very SVGs that ship, so a PNG cannot drift from
// its drawing. It shows no window and needs nothing else installed.
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const icons = fileURLToPath(new URL('../content/icons/', import.meta.url));
const SIZES = {'style-custom-small.svg': [16, 24], 'style-custom.svg': [32, 48, 96, 128, 256]};
const chrome = process.env.CHROME || {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
}[process.platform] || 'google-chrome';

const work = mkdtempSync(join(tmpdir(), 'zotelier-icons-'));
try {
  const jobs = Object.entries(SIZES).flatMap(([file, sizes]) => sizes.map(size => ({
    size, src: 'data:image/svg+xml;base64,' + readFileSync(join(icons, file)).toString('base64')})));
  const page = join(work, 'icons.html');
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><pre></pre><script>
for (const {size, src} of ${JSON.stringify(jobs)}) {
  const image = new Image();
  image.onload = () => {
    const canvas = Object.assign(document.createElement('canvas'), {width: size, height: size});
    canvas.getContext('2d').drawImage(image, 0, 0, size, size);
    document.querySelector('pre').append(size + '=' + canvas.toDataURL('image/png').split(',')[1] + '\\n');
  };
  image.src = src;
}
</script>`);
  const run = spawnSync(chrome, ['--headless=new', '--no-first-run', '--user-data-dir=' + join(work, 'profile'),
    '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(page).href], {encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60000});
  if (run.error) throw run.error;
  const drawn = [...run.stdout.matchAll(/^(?:.*<pre>)?(\d+)=([A-Za-z0-9+/=]+)$/gm)];
  if (drawn.length !== jobs.length) throw new Error(`Chrome drew ${drawn.length} of ${jobs.length} sizes`);
  for (const [, size, data] of drawn) writeFileSync(join(icons, `style-custom-${size}.png`), Buffer.from(data, 'base64'));
  console.log('Icons drawn: ' + drawn.map(match => match[1]).sort((a, b) => a - b).join(', '));
} finally {
  rmSync(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
