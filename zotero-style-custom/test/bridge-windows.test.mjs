import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import * as B from '../bridge/ai-bridge.mjs';
import * as Book from '../bridge/tts/book.mjs';

/* The bridge on Windows: where it lives, where it looks for claude / codex, and how it starts an npm
   shim without a shell. The pure parts are tested everywhere; the ones that need cmd.exe only there. */

test('the support folder is the old one on macOS and ~/.style-custom-bridge on Windows and Linux', () => {
  assert.equal(B.supportDir('darwin', '/Users/a', {}), '/Users/a/Library/Application Support/StyleCustomBridge');
  assert.equal(B.supportDir('win32', 'C:\\Users\\a', {}), 'C:\\Users\\a\\.style-custom-bridge');
  assert.equal(B.supportDir('linux', '/home/a', {}), '/home/a/.style-custom-bridge');
  assert.equal(B.supportDir('win32', 'C:\\Users\\a', {STYLE_CUSTOM_BRIDGE_DIR: 'D:\\x'}), 'D:\\x', 'an explicit folder always wins');
});

test('Windows splits the PATH on semicolons and also looks where the installers put claude and codex', () => {
  const dirs = B.searchDirs('win32', {PATH: 'C:\\a;"C:\\b c";;C:\\a', APPDATA: 'C:\\Users\\a\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local'}, 'C:\\Users\\a');
  assert.deepEqual(dirs.slice(0, 2), ['C:\\a', 'C:\\b c'], 'quotes dropped, blanks and repeats removed');
  assert.ok(dirs.includes('C:\\Users\\a\\.local\\bin'), 'the native Claude Code installer');
  assert.ok(dirs.includes('C:\\Users\\a\\AppData\\Roaming\\npm'), 'npm install -g');
  assert.ok(!dirs.some(d => d.startsWith('/')), 'no Unix folders on Windows');
  const mac = B.searchDirs('darwin', {PATH: '/usr/bin:/bin'}, '/Users/a');
  assert.deepEqual(mac, ['/usr/bin', '/bin', '/Users/a/bin', '/Users/a/.local/bin', '/opt/homebrew/bin', '/usr/local/bin'], 'macOS is unchanged');
});

const NPM_SHIM = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';

test('an npm shim is read for the script it starts, never for its own copy of node', () => {
  assert.deepEqual(B.shimTarget(NPM_SHIM, 'C:\\Users\\a\\AppData\\Roaming\\npm'), {kind: 'node', file: 'C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'});
  assert.deepEqual(B.shimTarget('@"%~dp0\\node_modules\\x\\bin\\x.exe" %*', 'C:\\n'), {kind: 'exe', file: 'C:\\n\\node_modules\\x\\bin\\x.exe'});
  assert.equal(B.shimTarget('@echo off\r\nnode "C:\\somewhere\\cli.js" %*', 'C:\\n'), null, 'not a shim this can read: cmd.exe runs it');
});

test('a launcher starts the script with this node, an .exe directly, and leaves other platforms alone', () => {
  const shim = 'C:\\npm\\codex.cmd', script = 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js';
  assert.deepEqual(B.launcher(shim, {platform: 'win32', read: () => NPM_SHIM, exists: f => f === script}), {command: process.execPath, prefix: [script], shell: false});
  assert.deepEqual(B.launcher(shim, {platform: 'win32', read: () => NPM_SHIM, exists: () => false}), {command: shim, prefix: [], shell: true}, 'script gone: fall back to cmd.exe');
  assert.deepEqual(B.launcher('C:\\bin\\claude.exe', {platform: 'win32'}), {command: 'C:\\bin\\claude.exe', prefix: [], shell: false});
  assert.deepEqual(B.launcher('/usr/local/bin/claude', {platform: 'darwin'}), {command: '/usr/local/bin/claude', prefix: [], shell: false});
});

test('through cmd.exe, an empty argument, JSON and shell characters arrive exactly as given', t => {
  if (process.platform !== 'win32') return t.skip('needs cmd.exe');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge win-'));       // a space in the path, on purpose
  const echo = path.join(dir, 'echo.js'), cmd = path.join(dir, 'tool.cmd');
  fs.writeFileSync(echo, 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  fs.writeFileSync(cmd, `@echo off\r\nnode "${echo}" %*\r\n`);
  const args = ['--tools', '', '--settings', '{"autoMemoryEnabled":false}', '-c', 'web_search="disabled"', 'a b', '100% & <x> | ^y', 'tail\\'];
  const line = [B.cmdQuote(cmd), ...args.map(B.cmdQuote)].join(' ');
  const run = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], {windowsVerbatimArguments: true, encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), args);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('away from macOS the audiobook encoder is ffmpeg, with the same mono AAC', () => {
  assert.equal(Book.defaultEncoder('darwin'), '/usr/bin/afconvert');
  assert.equal(Book.defaultEncoder('win32'), 'ffmpeg');
  assert.ok(Book.isFfmpeg('C:\\tools\\ffmpeg.exe') || process.platform !== 'win32');
  assert.ok(Book.isFfmpeg('ffmpeg') && !Book.isFfmpeg('/usr/bin/afconvert'));
  const args = Book.ffmpegArgs('a.wav', 'b.m4a', {bitrate: 48000});
  assert.deepEqual(args.slice(-1), ['b.m4a']);
  assert.ok(args.includes('aac') && args.includes('48000') && args.join(' ').includes('-ac 1'));
});

test('ffmpeg and the hand-written tags make a tagged audiobook with its chapter list', async t => {
  const probe = spawnSync('ffmpeg', ['-version'], {encoding: 'utf8'});
  if (probe.error || probe.status !== 0) return t.skip('no ffmpeg on this machine');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bake-ffmpeg-')), out = path.join(dir, 'out');
  const voice = {async say({text}) {
    const rate = 44100, samples = Math.max(1, Math.round(text.length * 0.02 * rate)), pcm = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 20) * 6000), i * 2);
    return {audio: Buffer.concat([Book.wavHeader(pcm.length, rate), pcm]), seconds: samples / rate};
  }};
  const baker = Book.createBaker({speech: voice, outDir: out, tmpDir: path.join(dir, 'tmp'), afconvert: 'ffmpeg'});
  const id = baker.start({title: '형광펜 논문', lang: 'ko', chapters: [{title: '초록', text: '한 문장이다. 두 문장이다.'}], tags: {artist: 'Sung', album: 'Zotero · 논문 음성', year: '2026'}}).id;
  let job; const until = Date.now() + 30000;
  for (;;) { job = baker.get(id); if (['done', 'failed', 'cancelled'].includes(job.state)) break; if (Date.now() > until) throw new Error('bake stuck in ' + job.state); await new Promise(r => setTimeout(r, 20)); }
  assert.equal(job.state, 'done', job.error || '');
  const tagged = fs.readFileSync(job.file);
  assert.ok(tagged.includes(Buffer.from('형광펜 논문', 'utf8')), 'the title is written in');
  assert.ok(tagged.indexOf(Buffer.from('chpl', 'latin1')) > 0, 'the chapter list is written in');
  // ffmpeg itself must still be able to read what the tag writer produced.
  const read = spawnSync('ffmpeg', ['-v', 'error', '-i', job.file, '-f', 'null', '-'], {encoding: 'utf8'});
  assert.equal(read.status, 0, read.stderr);
  assert.equal(read.stderr.trim(), '', read.stderr);
  fs.rmSync(dir, {recursive: true, force: true});
});
