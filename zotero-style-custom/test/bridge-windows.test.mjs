import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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
  assert.deepEqual(mac, ['/usr/bin', '/bin', '/Users/a/bin', '/Users/a/.local/bin', '/Users/a/.claude/local', '/Users/a/.bun/bin', '/Users/a/.volta/bin', '/Users/a/.npm-global/bin', '/Users/a/Library/pnpm', '/opt/homebrew/bin', '/usr/local/bin'], 'macOS: a LaunchAgent has only the PATH install.sh wrote, so the folders the tools\' own installers use are looked in too (1.6.0)');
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

test('a client without voices is told the installer of the system the bridge runs on', () => {
  assert.equal(B.noVoicesMessage('win32'), 'Read-aloud voices are not installed; run powershell -ExecutionPolicy Bypass -File bridge\\install.ps1 (without -NoVoices)');
  assert.equal(B.noVoicesMessage('darwin'), 'Read-aloud voices are not installed; run bridge/install.sh');
  const text = fs.readFileSync(new URL('../bridge/ai-bridge.mjs', import.meta.url), 'utf8');
  assert.equal((text.match(/fail\(res, 501, noVoicesMessage\(\), 'not_installed'\)/g) || []).length, 2, 'both 501s: the speech and the bake');
  assert.ok(!text.includes("'Read-aloud voices are not installed; run bridge/install.sh'"));
});

test('install.sh stops before anything else on a system that is not macOS, says Linux has no installer, and names the Windows installer', () => {
  // Read, not run: install.sh changes the bridge that is running on a Mac.
  const lines = fs.readFileSync(new URL('../bridge/install.sh', import.meta.url), 'utf8').split('\n');
  const strict = lines.indexOf('set -euo pipefail');
  assert.ok(strict > 0);
  const code = lines.slice(strict + 1).filter(line => line.trim() && !line.trim().startsWith('#'));
  assert.equal(code[0], 'if [[ "$(uname -s)" != Darwin ]]; then', 'the first thing after the strict mode');
  assert.match(code[1], /is for macOS, and there is no installer for Linux yet\. On Windows, run: powershell -ExecutionPolicy Bypass -File bridge\\install\.ps1 \(add -Uninstall to remove it\)\.' >&2$/);
  assert.equal(code[2].trim(), 'exit 1');
  assert.equal(code[3], 'fi');
});

/* -- the installer the settings run -------------------------------------------------------- */
test('install.ps1 takes the modes the settings use, stays ASCII, installs the CLIs with npm only when missing, writes its summary without a BOM, and -Check installs, starts and stops nothing', () => {
  // Read, not run: install.ps1 changes the bridge that is running on this computer.
  const text = fs.readFileSync(new URL('../bridge/install.ps1', import.meta.url), 'utf8');
  assert.ok(/^[\x00-\x7f]*$/.test(text), 'ASCII only: Windows PowerShell 5.1 reads a file without a BOM as ANSI');
  const param = /param\(([\s\S]*?)\n\)/.exec(text)[1];
  for (const name of ['Uninstall', 'NoVoices', 'InstallClaude', 'InstallCodex', 'Check']) assert.match(param, new RegExp('\\[switch\\]\\$' + name + '\\b'), name);
  for (const name of ['Login', 'StatusFile', 'ProgressFile']) assert.match(param, new RegExp('\\[string\\]\\$' + name + " = ''"), name);
  assert.match(text, /\$Packages = @\{ claude = '@anthropic-ai\/claude-code'; codex = '@openai\/codex' \}/);
  assert.match(text, /New-Object System\.Text\.UTF8Encoding\(\$false\)/, 'the summary and the steps are written without a BOM');
  // npm runs through npm.cmd beside this node, for a tool that is missing only, with no window and no question.
  assert.match(text, /foreach \(\$tool in \$Wanted\) \{\n  if \(Find-Tool \$tool\) \{ continue \}/);
  assert.match(text, /Join-Path \$NodeDir 'npm\.cmd'/);
  assert.match(text, /Invoke-Quiet \$npm @\('install', '-g', \$Packages\[\$tool\], '--no-audit', '--no-fund'\) 900 \$record/);
  assert.match(text, /\$info\.CreateNoWindow = \$true/);assert.match(text, /\$p\.StandardInput\.Close\(\)/);
  // Signing in runs the tool's own command in the window; the status commands only read.
  assert.match(text, /if \(\$tool -eq 'claude'\) \{ & \$path auth login \} else \{ & \$path login \}/);
  assert.match(text, /if \(\$Tool -eq 'claude'\) \{ \$arguments = @\('auth', 'status'\) \} else \{ \$arguments = @\('login', 'status'\) \}/);
  // -Check: from its start to its exit nothing is copied, removed, stopped or started.
  const from = text.indexOf('if ($Check) {'), check = text.slice(from, text.indexOf('exit 0', from));
  assert.ok(from > 0 && check.length > 50);
  assert.doesNotMatch(check, /Copy-Item|Remove-Item|New-Item|Set-Content|Stop-Bridge|Start-Process|npm|CreateShortcut/);
  // -Login, -Uninstall and -Check each end before anything is installed.
  const at = s => text.indexOf(s);
  assert.ok(at('if ($Login) {') < at('if ($Uninstall) {') && at('if ($Uninstall) {') < at('if ($Check) {') && at('if ($Check) {') < at("Step 'copy'"));
  // Every step the pane says in words, and every failure it explains, is one the script writes.
  for (const step of ["Step 'check'", 'Step "install $tool"', "Step 'copy'", "Step 'voices 0'", 'Step "voices $n/$($Assets.Count)"', "Step 'start'", "Step 'login'", "Step 'remove'", "Step 'done'"]) assert.ok(text.includes(step), step);
  for (const code of ['node_missing', 'node_old', 'npm_missing', 'no_tool', 'bridge_silent']) assert.match(text, new RegExp("Stop-With '" + code + "'"), code);
});

test('install.ps1 puts Node first on PATH for every mode, keeps npm\'s records when no tool could be installed, ends a timed-out tool with its whole tree, fetches voices before the bridge stops, and writes the runner so a Hangul path survives', () => {
  // Read, not run. The functions were tried on stand-ins in Windows PowerShell 5.1.
  const text = fs.readFileSync(new URL('../bridge/install.ps1', import.meta.url), 'utf8');
  const at = s => text.indexOf(s);
  // npm's claude.cmd / codex.cmd run "node" from PATH, and Zotero passes on the PATH it started with.
  const path = '$env:Path = "$NodeDir;$env:Path"';
  assert.equal(text.split(path).length, 2, 'once, for every mode');
  assert.ok(at('$Node = $env:NODE') < at(path) && at(path) < at('if ($Login) {') && at(path) < at('if ($Check) {'));
  assert.match(text, /if \(-not \$Node -and \$path -match '\\\.\(cmd\|bat\)\$'\) \{/, 'a sign-in window says Node is missing instead of failing in node');
  // No tool after npm failed: the records stay in the summary.
  assert.match(text, /Stop-With 'no_tool' "[^"]*" \$Status\.detail/);
  // A tool that runs out of time ends with everything it started; output held open by a grandchild is not waited for.
  assert.match(text, /function Stop-Tree\(\[int\]\$Id\) \{[\s\S]*?'System32\\taskkill\.exe'[\s\S]*?"\/T \/F \/PID \$Id"/);
  assert.match(text, /if \(-not \$p\.WaitForExit\(\$Seconds \* 1000\)\) \{ Stop-Tree \$p\.Id; try \{ \$p\.Kill\(\) \} catch \{\}; return -1 \}/);
  assert.match(text, /\[System\.Threading\.Tasks\.Task\]::WaitAll\(\[System\.Threading\.Tasks\.Task\[\]\]@\(\$out, \$err\), 15000\)/);
  // Voices: npm with a limit, in the voices folder, while the bridge that runs now keeps answering; then seconds of stop.
  assert.match(text, /Invoke-Quiet \$Npm @\('install', '--omit=dev', '--no-audit', '--no-fund'\) 1800 \$record \$Tts/);
  assert.ok(at("Step 'voices 0'") < at("Step 'copy'") && at('Step "voices $n/$($Assets.Count)"') < at("Step 'copy'"));
  assert.ok(text.includes("Step 'copy'\nStop-Bridge\nCopy-Item (Join-Path $Here 'ai-bridge.mjs')"));
  assert.equal(text.split('Stop-Bridge\n').length, 3, 'stopped twice only: by -Uninstall and by the copy');
  // The runner: UTF-8 with a BOM, which Windows PowerShell 5.1 reads as UTF-8 (without one it reads ANSI: '??').
  assert.match(text, /\[System\.IO\.File\]::WriteAllText\(\$Runner, \$runnerText, \(New-Object System\.Text\.UTF8Encoding\(\$true\)\)\)/);
  assert.doesNotMatch(text, /Set-Content -Path \$Runner/);
});

test('Windows PowerShell parses install.ps1 without an error', {skip: process.platform !== 'win32' && 'Windows PowerShell only'}, () => {
  // Parsed, never run.
  const script = '$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($env:SC_PS1,[ref]$null,[ref]$e);if($e.Count){$e|ForEach-Object{$_.Message};exit 1}';
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {encoding: 'utf8', env: {...process.env, SC_PS1: fileURLToPath(new URL('../bridge/install.ps1', import.meta.url))}});
  assert.equal(result.status, 0, String(result.stdout) + String(result.stderr));
});

/* -- install.sh, which the settings run on macOS ------------------------------------------------------------ */
test('install.sh takes the modes the settings use, writes the same summary and steps as install.ps1, installs the CLIs with npm only when missing, signs in through a Terminal window of its own, and --check installs, starts and stops nothing', () => {
  // Read, not run: install.sh changes the bridge that is running on a Mac. It was run with stand-ins.
  const text = fs.readFileSync(new URL('../bridge/install.sh', import.meta.url), 'utf8');
  for (const flag of ['--uninstall', '--no-voices', '--install-claude', '--install-codex', '--check', '--login', '--sign-in', '--done-file', '--status-file', '--progress-file'])
    assert.match(text, new RegExp('\\n    ' + flag + '\\) '), flag);
  assert.match(text, /\*\) echo "Unknown option: \$1 \(the options are listed at the top of this file\)\." >&2; exit 2 ;;/);
  assert.match(text, /package_of\(\) \{ case "\$1" in claude\) printf '@anthropic-ai\/claude-code' ;; codex\) printf '@openai\/codex' ;; esac; \}/);
  // The summary has install.ps1's fields, so bridge-setup.js reads either the same way.
  for (const key of ['v', 'mode', 'ok', 'error', 'detail', 'node', 'installed', 'running', 'port', 'voices']) assert.ok(text.includes('"' + key + '":'), key);
  for (const key of ['found', 'installed', 'failed', 'loggedIn']) assert.ok(text.includes('\\"' + key + '\\":'), key);
  // Every step the pane says in words, and every failure it explains, is one the script writes.
  for (const step of ['step check', 'step "install $tool"', 'step copy', 'step "voices 0"', 'step "voices $N/16"', 'step start', 'step login', 'step remove', 'step done']) assert.ok(text.includes(step), step);
  for (const code of ['node_missing', 'node_old', 'npm_missing', 'no_tool', 'bridge_silent']) assert.match(text, new RegExp('stop_with ' + code + ' '), code);
  // npm for a missing tool only, with no question to answer, and into ~/.local when the global folder is not this user's.
  assert.ok(text.includes('  if find_tool $tool >/dev/null; then continue; fi\n'));
  assert.ok(text.includes('if global_is_mine; then run_quiet 900 "$RECORD" "$NPM" install -g "$(package_of $tool)" --no-audit --no-fund || CODE=$?'));
  assert.ok(text.includes('run_quiet 900 "$RECORD" "$NPM" install -g --prefix "$HOME/.local" "$(package_of $tool)" --no-audit --no-fund || CODE=$?'));
  assert.match(text, /"\$@" <\/dev\/null >>"\$keep" 2>&1 &/, 'a tool never waits for an answer nobody can see');
  // SIGTERM, which Zotero sends to a run it gives up on, ends the tools this run started.
  assert.ok(text.includes(`trap '[[ -z "$CHILD" ]] || kill_tree "$CHILD"; exit 143' TERM`));
  // Signing in: the tool's own command in a Terminal window; the run Zotero waits on ends with its code.
  assert.ok(text.includes('  if [[ "$SIGN_IN" == claude ]]; then "$TOOL" auth login && CODE=0 || CODE=$?\n  else "$TOOL" login && CODE=0 || CODE=$?; fi\n'));
  assert.match(text, /if ! open -a Terminal "\$WINDOW"; then echo "Terminal could not be opened\." >&2; exit 120; fi/);
  assert.match(text, /echo "The Terminal window did not start\." >&2; exit 121; fi/);
  assert.match(fs.readFileSync(new URL('../src/bridge-setup.js', import.meta.url), 'utf8'), /const NO_TERMINAL=\[120,121\];/, 'the same two codes');
  // --check: from its start to its exit nothing is copied, removed, stopped or started.
  const from = text.indexOf('if [[ "$CHECK" == 1 ]]; then'), check = text.slice(from, text.indexOf('exit 0', from));
  assert.ok(from > 0 && check.length > 50);
  assert.doesNotMatch(check, /install -m|rm -|mkdir|launchctl|npm|curl -o|unload|> "\$PLIST"/);
  // --login, --uninstall and --check each end before anything is installed.
  const at = s => text.indexOf(s);
  assert.ok(at('if [[ -n "$LOGIN" ]]; then') < at('if [[ "$UNINSTALL" == 1 ]]; then') && at('if [[ "$UNINSTALL" == 1 ]]; then') < at('if [[ "$CHECK" == 1 ]]; then') && at('if [[ "$CHECK" == 1 ]]; then') < at('step copy'));
  // macOS ships bash 3.2: nothing from bash 4 or later.
  assert.doesNotMatch(text, /declare -A|local -A|mapfile|readarray|\$\{[A-Za-z_]+(,,|\^\^)|&>>|\|&|coproc|local -n|declare -n|wait -n/);
});

test('bash parses install.sh without an error', {skip: !/GNU bash/.test(String(spawnSync('bash', ['--version'], {encoding: 'utf8'}).stdout || '')) && 'bash only'}, () => {
  // Parsed, never run.
  const file = fileURLToPath(new URL('../bridge/install.sh', import.meta.url));
  const result = spawnSync('bash', ['-n', file], {encoding: 'utf8'});
  assert.equal(result.status, 0, String(result.stdout) + String(result.stderr));
});

/* -- the bridge on Windows ------------------------------------------------------------------------------------------ */
test('the read-aloud voices are found on Windows too: each model is imported by its file: address, and so is what it loads', async () => {
  // Node refuses import('C:\\...'), and a refusal passed over in silence would leave the menu without the voices.
  const Speech = await import('../bridge/tts/speech.mjs'), Supertonic = await import('../bridge/tts/supertonic.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '음성 폴더-'));
  try {
    fs.writeFileSync(path.join(dir, 'supertonic.mjs'), "export const ID = 'supertonic', LABEL = 'Stand-in', LANGS = ['en', 'ko'], DEFAULT_VOICE = 'F3';\n" +
      "export const installed = () => true;\nexport const create = () => ({voices: async () => [{id: 'F3', style: 'clear'}], say: async ({text}) => ({samples: new Float32Array(text.length), sampleRate: 8000})});\n");
    assert.deepEqual((await Speech.models(dir)).map(model => model.ID), ['supertonic']);
    assert.equal(await Speech.installed(dir), true);
    const engine = Speech.create(dir);
    assert.deepEqual(await engine.list(), [{id: 'supertonic', label: 'Stand-in', langs: ['en', 'ko'], default: 'F3', voices: [{id: 'F3', style: 'clear'}]}]);
    assert.equal((await engine.say({model: 'supertonic', text: 'eight ch'})).seconds, 0.001);
    // The real Supertonic module, with a stand-in for its helper in the same folder.
    fs.writeFileSync(path.join(dir, 'supertonic-helper.mjs'), 'export const loadTextToSpeech = async () => ({sampleRate: 4, call: async () => ({wav: [0, 0.5, 1, 1, 1], duration: [1]})});\nexport const loadVoiceStyle = files => files;\n');
    assert.deepEqual(await Supertonic.create(dir).say({text: 'hello'}), {samples: [0, 0.5, 1, 1], sampleRate: 4});
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  for (const file of ['speech', 'supertonic', 'kokoro']) assert.doesNotMatch(fs.readFileSync(new URL('../bridge/tts/' + file + '.mjs', import.meta.url), 'utf8'), /import\(path\.join/, file);
});

test('a claude or codex installed while the bridge runs is found within fifteen seconds, and one its own update moved at once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-tools-')), at = {claude: null, codex: null}, asked = [];
  const look = (name, envName) => { asked.push(name + ' ' + envName); return at[name]; };
  const file = name => { const full = path.join(dir, name); fs.writeFileSync(full, ''); return full; };
  try {
    assert.deepEqual({...B.findTools(1e6, look)}, {claude: null, codex: null});
    assert.deepEqual(asked.splice(0), ['claude CLAUDE_BIN', 'codex CODEX_BIN']);
    at.codex = file('codex-1');
    B.findTools(1e6 + 14000, look);assert.deepEqual(asked, [], 'not at every request');
    assert.equal(B.findTools(1e6 + 15000, look).codex, at.codex);assert.equal(asked.splice(0).length, 2);
    fs.unlinkSync(at.codex);at.codex = file('codex-2');at.claude = file('claude-1');
    assert.deepEqual({...B.findTools(1e6 + 15100, look)}, {claude: at.claude, codex: at.codex}, 'gone from where it was: looked for at once');
    asked.length = 0;B.findTools(2e6, look);assert.deepEqual(asked, [], 'both there: nothing to look for');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('Claude Code keeps the two of its own names that are the person\'s: Git Bash\'s place and the account\'s long-lived sign-in, the second only when the bridge was not started by another agent', () => {
  const from = {PATH: '/bin', CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe', CLAUDE_CODE_OAUTH_TOKEN: 'sign-in', CLAUDE_CODE_ENTRYPOINT: 'cli', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', MCP_X: '1', CODEX_HOME: '/c'};
  assert.deepEqual(B.cleanEnv(from), {PATH: '/bin', CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe', CLAUDE_CODE_OAUTH_TOKEN: 'sign-in', CODEX_HOME: '/c'});
  assert.deepEqual(B.cleanEnv({...from, CLAUDECODE: '1'}), {PATH: '/bin', CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe', CODEX_HOME: '/c'});
});

/* A port held by `server`, above every number `fetch` refuses to call (4190, 5060, 6000, 6665 to 6669, 10080 and others):
   the bridge moves on from it to the next ones, where these tests ask it. */
async function hold(server) {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 40000);
    if (await new Promise(resolve => { server.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => resolve(true)); })) { server.removeAllListeners('error'); return port; }
  }
}

test('a port that is taken, or that Windows keeps, moves the bridge to the next free one; the same install already there, or a port asked for by name, does not', async () => {
  const http = await import('node:http'), taken = http.createServer((req, res) => res.end('not a bridge')), servers = [taken];
  const port = await hold(taken), server = () => { const made = http.createServer(); servers.push(made); return made; };
  try {
    const config = {port, token: 't'.repeat(43)}, moved = await B.listenOn(server(), config);
    assert.ok(moved > port && moved < port + 40);assert.equal(config.port, moved, 'and bridge.json will say so');
    await assert.rejects(B.listenOn(server(), {port, token: config.token}, {who: async () => 'mine'}), {code: 'EADDRINUSE'}, 'the same bridge twice is one too many');
    assert.ok(await B.listenOn(server(), {port, token: config.token}, {who: async () => 'other'}) > port, 'another person\'s bridge on this computer');
    await assert.rejects(B.listenOn(server(), {port, token: config.token}, {fixed: true}), {code: 'EADDRINUSE'});
    // EACCES, as Windows says of a port it keeps for Hyper-V or WSL.
    const tried = [], kept = Object.assign(new (await import('node:events')).EventEmitter(), {listen(p) { tried.push(p); setImmediate(() => p < 50002 ? this.emit('error', Object.assign(new Error('kept'), {code: 'EACCES'})) : this.emit('listening')); }});
    assert.equal(await B.listenOn(kept, {port: 50000, token: config.token}, {who: async () => assert.fail('nobody is there to ask')}), 50002);assert.deepEqual(tried, [50000, 50001, 50002]);
    assert.equal(kept.listenerCount('error') + kept.listenerCount('listening'), 0);
  } finally { for (const made of servers) made.close(); }
});

test('bridge.json is written once the bridge listens, with the port it got, and /health says which install answers without telling the token', {timeout: 40000}, async () => {
  const net = await import('node:net'), {spawn} = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-port-')), other = net.createServer(socket => socket.on('error', () => {}).end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n'));
  const port = await hold(other), token = 'a'.repeat(43), file = path.join(dir, 'bridge.json');
  fs.writeFileSync(file, JSON.stringify({port, token, audioOut: '/audio'}));
  const env = {...process.env, STYLE_CUSTOM_BRIDGE_DIR: dir, STYLE_CUSTOM_BRIDGE_LOG: path.join(dir, 'bridge.log'), CLAUDE_BIN: path.join(dir, 'none.exe'), CODEX_BIN: path.join(dir, 'none.exe')};
  delete env.STYLE_CUSTOM_BRIDGE_PORT;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../bridge/ai-bridge.mjs', import.meta.url))], {env, stdio: 'ignore', windowsHide: true}), exited = new Promise(resolve => child.once('exit', resolve));
  try {
    let config = null, health = null;
    for (const until = Date.now() + 20000; !health && Date.now() < until; await new Promise(resolve => setTimeout(resolve, 100))) {
      try { config = JSON.parse(fs.readFileSync(file, 'utf8')); if (config.port !== port) health = await (await fetch(`http://127.0.0.1:${config.port}/health`)).json(); } catch (_) {}
    }
    assert.ok(health && health.ok, 'it answers where bridge.json says');
    assert.equal(config.token, token);assert.equal(config.audioOut, '/audio');assert.equal(config.version, health.version);
    assert.match(health.id, /^[0-9a-f]{16}$/);assert.doesNotMatch(JSON.stringify(health), /aaaa/);
  } finally { child.kill(); await exited; other.close(); fs.rmSync(dir, {recursive: true, force: true}); }
});

test('bridge.json being read by another program while the bridge starts does not stop it: it answers, and writes the file when it is let go; a file that says it all already is left as it is', {timeout: 40000}, async () => {
  const net = await import('node:net'), {spawn} = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-held-')), file = path.join(dir, 'bridge.json'), token = 'h'.repeat(43), free = net.createServer(), port = await hold(free);
  await new Promise(resolve => free.close(resolve));
  const env = {...process.env, STYLE_CUSTOM_BRIDGE_DIR: dir, STYLE_CUSTOM_BRIDGE_LOG: path.join(dir, 'bridge.log'), CLAUDE_BIN: path.join(dir, 'none.exe'), CODEX_BIN: path.join(dir, 'none.exe')};
  delete env.STYLE_CUSTOM_BRIDGE_PORT;
  const until = async (what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 40))) { const got = await what(); if (got) return got; } return null; };
  const health = () => fetch(`http://127.0.0.1:${port}/health`).then(answer => answer.json(), () => null), said = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const start = () => { const child = spawn(process.execPath, [fileURLToPath(new URL('../bridge/ai-bridge.mjs', import.meta.url))], {env, stdio: 'ignore', windowsHide: true}), gone = new Promise(resolve => child.once('exit', resolve)); return () => { child.kill(); return gone; }; };
  let held = null, stop = null;
  try {
    fs.writeFileSync(file, JSON.stringify({port, token, version: '1.0.0'}));held = fs.openSync(file, 'r');
    stop = start();
    assert.ok(await until(health), 'it answers with the file held');
    await new Promise(resolve => setTimeout(resolve, 2300));   // past the two seconds a start that failed takes to leave
    const answer = await health();assert.ok(answer, 'and goes on answering');
    fs.closeSync(held);held = null;
    assert.ok(await until(() => said().version === answer.version), 'written once it is let go');
    assert.deepEqual({port: said().port, token: said().token}, {port, token});
    assert.deepEqual(fs.readdirSync(dir).filter(name => /\.tmp$/.test(name)), []);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'bridge.log'), 'utf8'), /-error/);
    // Started again with nothing changed: nobody's reading is disturbed.
    await stop();const before = fs.statSync(file).mtimeMs;
    stop = start();assert.ok(await until(health));await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(fs.statSync(file).mtimeMs, before);
  } finally { if (held !== null) fs.closeSync(held); if (stop) await stop(); fs.rmSync(dir, {recursive: true, force: true}); }
});

test('the encoder of an audiobook is looked for when a bake gets to it, so an ffmpeg installed since is used', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bake-look-'));
  try {
    const looks = [], pcm = Buffer.alloc(8820);
    for (let i = 0; i < 4410; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 20) * 6000), i * 2);
    const speech = {say: async () => ({audio: Buffer.concat([Book.wavHeader(pcm.length, 44100), pcm]), seconds: 0.1})};
    const baker = Book.createBaker({speech, outDir: path.join(dir, 'out'), tmpDir: path.join(dir, 'tmp'), afconvert: () => { looks.push(1); return path.join(dir, 'ffmpeg.exe'); }});
    assert.equal(looks.length, 0, 'not when the bridge starts');
    const job = baker.start({title: 'T', chapters: [{title: 'A', text: 'One sentence.'}]});
    for (const until = Date.now() + 8000; !['done', 'failed'].includes(baker.get(job.id).state) && Date.now() < until;) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(looks.length, 1);assert.match(baker.get(job.id).error, /^ffmpeg was not found\. Install it \(Windows: winget install Gyan\.FFmpeg\) and try again\./);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('both installers fetch Kokoro\'s package only where its model is, and Windows adds the PATH it holds now to the one Zotero started with', () => {
  const sh = fs.readFileSync(new URL('../bridge/install.sh', import.meta.url), 'utf8'), ps = fs.readFileSync(new URL('../bridge/install.ps1', import.meta.url), 'utf8');
  assert.ok(sh.includes(`KOKORO=""\n  [[ ! -d "$TTS/models/onnx-community/Kokoro-82M-v1.0-ONNX/onnx" ]] || KOKORO=',"kokoro-js":"1.2.1"'`));
  assert.ok(ps.includes(`$Kokoro = ''\n  if (Test-Path (Join-Path $Tts 'models\\onnx-community\\Kokoro-82M-v1.0-ONNX\\onnx')) { $Kokoro = ',"kokoro-js":"1.2.1"' }`));
  assert.ok(ps.indexOf("foreach ($scope in 'User', 'Machine')") > 0 && ps.indexOf("foreach ($scope in 'User', 'Machine')") < ps.indexOf('$Node = $env:NODE'));
  // install.sh: the health check asks no proxy, the agent is enabled before it is loaded, and what was added to its environment is kept.
  assert.ok(sh.includes(`curl -q -fsS --noproxy '*' --max-time 2 -o /dev/null "http://127.0.0.1:$port/health"`));
  assert.ok(sh.indexOf('launchctl enable "$DOMAIN/$LABEL"') < sh.indexOf('launchctl bootstrap "$DOMAIN" "$PLIST"') && sh.indexOf('launchctl enable') > 0);
  assert.ok(sh.includes('<key>HOME</key><string>$(xml "$HOME")</string>$EXTRA\n'));
});
