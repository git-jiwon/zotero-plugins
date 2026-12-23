/* The AI bridge installed from Zotero's settings on Windows and macOS (src/bridge-setup.js).
   Nothing here starts a process: the launcher, the files, the clock and the timers are all stand-ins. */
import test from 'node:test';
import assert from 'node:assert/strict';
import BS from '../src/bridge-setup.js';

const settle = async () => { for (let n = 0; n < 8; n++) await new Promise(resolve => setImmediate(resolve)); };
const argAfter = (args, flag) => args[args.indexOf(flag) + 1];
const join = (...parts) => parts.join('\\');
const joinMac = (...parts) => parts.join('/');

function memoryIO() {
  const files = new Map(), log = [];
  return {
    files, log,
    async makeDirectory(path, options) { log.push(['mkdir', path, options]); },
    async writeUTF8(path, text) { log.push(['write', path]); files.set(path, String(text)); },
    async readUTF8(path) { if (!files.has(path)) throw Object.assign(new Error('not found: ' + path), {name: 'NotFoundError'}); return files.get(path); },
    async remove(path, options) { log.push(['remove', path, options]); for (const key of [...files.keys()]) if (key === path || key.startsWith(path + '\\') || key.startsWith(path + '/')) files.delete(key); }
  };
}
function fakeClock() {
  let now = Date.UTC(2026, 11, 21, 9, 30), seq = 0;
  const due = new Map();
  return {
    now: () => now,
    timers: {set: (fn, ms) => { const id = ++seq; due.set(id, {at: now + ms, fn}); return id; }, clear: id => { due.delete(id); }},
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]); now = next[1].at; next[1].fn(); await settle();
      }
      now = end; await settle();
    },
    pending: () => due.size
  };
}
function harness({isWin = true, isMac = false, launchError = null, instant = null, readFails = '', nsProcess = false, assistStatus = {available: false}, cache = {}} = {}) {
  const io = memoryIO(), clock = fakeClock(), launches = [], progress = [], refreshes = [], guarded = [];
  const runtime = {t: text => text, cache, dirty: false, formatStamp: date => date.toISOString().slice(0, 16).replace('T', ' '),
    assist: {refresh: async () => { refreshes.push(clock.now()); return {}; }, status: () => assistStatus}};
  const setup = BS.create({Zotero: {isWin, isMac}, runtime, io, paths: isMac ? {tempDir: '/tmp', join: joinMac} : {tempDir: 'C:\\Temp', join},
    launch: nsProcess ? null : spec => {
      const error = typeof launchError === 'function' ? launchError(spec) : launchError;
      if (error) throw error;
      const entry = {...spec, killed: false}; launches.push(entry);
      // A launcher that reports the end before it even returns: the summary is there, the exit code given at once.
      if (instant) { io.files.set(argAfter(spec.args, isMac ? '--status-file' : '-StatusFile'), JSON.stringify(instant)); spec.onExit(0); }
      return {kill() { entry.killed = true; }};
    },
    read: async name => { if (name === readFails) throw new Error('missing ' + name); return '// ' + name + '\n'; }, timers: clock.timers, now: clock.now});
  return {setup, io, clock, launches, progress, refreshes, guarded, runtime, say: text => progress.push(text)};
}
const STATUS = {v: 1, mode: 'install', ok: true, error: '', detail: '', node: 'v22.11.0', installed: true, running: true, port: 47823, voices: 'skipped',
  claude: {found: true, installed: false, failed: false, loggedIn: true}, codex: {found: true, installed: true, failed: false, loggedIn: false}};
// What install.ps1 leaves behind: lines in the progress file while it runs, then the JSON summary.
const writeProgress = (h, launch, lines) => h.io.files.set(argAfter(launch.args, '-ProgressFile'), lines.join('\n') + '\n');
const writeStatus = (h, launch, status, bom = false) => h.io.files.set(argAfter(launch.args, '-StatusFile'), (bom ? '\uFEFF' : '') + JSON.stringify(status));
const caught = async promise => { try { await promise; } catch (error) { return error; } assert.fail('should reject'); };

test('the installer\'s command line: Windows PowerShell with Bypass for that one run, hidden runs never wait for an answer, and the sign-in window gets only its tool', () => {
  const base = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-NonInteractive', '-File', 'C:\\T\\install.ps1'];
  const files = ['-StatusFile', 'C:\\T\\s.json', '-ProgressFile', 'C:\\T\\p.txt'];
  const line = options => BS.commandLine({dir: 'C:\\T', status: 'C:\\T\\s.json', progress: 'C:\\T\\p.txt', join, ...options});
  assert.deepEqual(line({mode: 'install', tools: ['claude', 'codex'], voices: false}), [...base, '-NoVoices', '-InstallClaude', '-InstallCodex', ...files]);
  assert.deepEqual(line({mode: 'install', tools: ['codex'], voices: true}), [...base, '-InstallCodex', ...files], 'voices on: no -NoVoices');
  assert.deepEqual(line({mode: 'install', tools: [], voices: false}), [...base, '-NoVoices', ...files], 'no tools: the bridge alone');
  assert.deepEqual(line({mode: 'check'}), [...base, '-Check', ...files]);
  assert.deepEqual(line({mode: 'remove'}), [...base, '-Uninstall', ...files]);
  assert.deepEqual(line({mode: 'login', tools: ['codex']}), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\T\\install.ps1', '-Login', 'codex'],
    'the sign-in window is interactive and writes no summary');
  assert.equal(BS.choiceOf(['codex', 'claude']), 'both');assert.equal(BS.choiceOf(['codex']), 'codex');assert.equal(BS.choiceOf(null), 'none');
  assert.deepEqual(BS.FILES, ['install.ps1', 'ai-bridge.mjs', 'tts/speech.mjs', 'tts/book.mjs', 'tts/supertonic.mjs', 'tts/kokoro.mjs', 'tts/supertonic-helper.mjs', 'tts/LICENSE-supertonic']);
});

test('installing asks first, then copies the bundled installer to a fresh temporary folder, runs it hidden, follows its steps and reads its summary', async () => {
  const h = harness();
  const first = await h.setup.install({tools: ['claude', 'codex'], voices: false, progress: h.say});
  assert.equal(first, 'Claude Code와 Codex 중 이 컴퓨터에 없는 것을 npm으로 설치하고, AI 브리지를 설치해 Windows 시작 프로그램에 등록합니다. 읽어주기 음성은 받지 않습니다. 이미 실행 중인 AI 브리지는 잠시 다시 시작됩니다. 몇 분 걸릴 수 있습니다. 시작하려면 1분 안에 한 번 더 누르세요.');
  assert.equal(h.launches.length, 0, 'the first press only says what will happen');
  assert.equal(h.io.log.length, 0, 'and writes nothing');
  const running = h.setup.install({tools: ['claude', 'codex'], voices: false, progress: h.say});
  await settle();
  assert.equal(h.launches.length, 1);
  const [launch] = h.launches;
  assert.equal(launch.exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(launch.hidden, true, 'no console window');
  const script = argAfter(launch.args, '-File'), dir = script.replace(/\\install\.ps1$/, '');
  assert.match(dir, /^C:\\Temp\\style-custom-bridge-install-\d+-\d+$/);
  for (const name of BS.FILES) assert.equal(h.io.files.get(dir + '\\' + name.replace(/\//g, '\\')), '// bridge/' + name + '\n', name + ' is staged from the XPI');
  assert.deepEqual(launch.args.slice(0, 4), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-NonInteractive']);
  assert.ok(launch.args.includes('-InstallClaude') && launch.args.includes('-InstallCodex') && launch.args.includes('-NoVoices'));
  assert.equal(h.setup.busy(), true);
  assert.equal(h.setup.summary(), '진행 중: 설치 파일을 준비하는 중…');
  // The line under the button follows the installer.
  writeProgress(h, launch, ['check', 'install codex']);
  await h.clock.advance(1400);
  assert.equal(h.progress.at(-1), 'Codex를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)');
  assert.equal(h.setup.summary(), '진행 중: Codex를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)');
  writeProgress(h, launch, ['check', 'install codex', 'copy', 'start', 'login']);
  await h.clock.advance(700);
  assert.equal(h.progress.at(-1), '로그인 상태를 확인하는 중…');
  assert.deepEqual(h.progress, ['설치 파일을 준비하는 중…', 'Codex를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)', '로그인 상태를 확인하는 중…'],
    'each step is said once, however often the file is read');
  // Windows PowerShell may write its summary with a BOM.
  writeStatus(h, launch, STATUS, true);
  launch.onExit(0);
  const answer = await running;
  assert.equal(answer, '설치를 마쳤습니다. AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인 필요 (방금 설치함). 로그인이 필요합니다: Codex. ‘Codex 로그인’을 누르세요.');
  assert.equal(h.refreshes.length, 1, 'Zotero looks for the bridge again at once, with no restart');
  assert.equal(h.runtime.dirty, true);
  const kept = h.runtime.cache.bridgeSetup;
  assert.equal(kept.ok, true);assert.equal(kept.port, 47823);assert.equal(kept.codex.loggedIn, false);
  assert.ok(!('detail' in kept), 'the cache keeps no paths');
  await settle();
  assert.ok(![...h.io.files.keys()].some(key => key.startsWith(dir)), 'the temporary copy is removed');
  assert.ok(h.io.log.some(([op, path, options]) => op === 'remove' && path === dir && options.recursive));
  assert.equal(h.clock.pending(), 0, 'no timer is left behind');
  assert.equal(h.setup.busy(), false);
  assert.equal(h.setup.summary(), 'AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인 필요 · 2026-12-21 09:30 기준',
    '"just installed" was said once, in the answer to the press');
});

test('a confirmation lasts a minute and only for the plan it described: other tools or voices are asked about again', async () => {
  const h = harness();
  await h.setup.install({tools: ['claude'], voices: false});
  await h.clock.advance(61000);
  const again = await h.setup.install({tools: ['claude'], voices: false});
  assert.match(again, /^Claude Code가 없으면 npm으로 설치하고/);
  assert.equal(h.launches.length, 0, 'a minute later the first press counts again');
  const voices = await h.setup.install({tools: ['claude'], voices: true});
  assert.match(voices, /읽어주기 음성\(약 420MB\)도 내려받습니다\./);
  assert.equal(h.launches.length, 0, 'a changed plan is asked about again');
  const none = await h.setup.install({tools: [], voices: true});
  assert.match(none, /^AI 브리지를 설치해 Windows 시작 프로그램에 등록합니다\. Claude Code와 Codex는 설치하지 않습니다\./);
  const running = h.setup.install({tools: [], voices: true});
  await settle();
  assert.equal(h.launches.length, 1);
  const [launch] = h.launches;
  assert.ok(!launch.args.includes('-NoVoices') && !launch.args.includes('-InstallClaude') && !launch.args.includes('-InstallCodex'));
  // Voices take longer: forty-one minutes is still waited for.
  await h.clock.advance(41 * 60000);
  assert.equal(launch.killed, false);
  writeProgress(h, launch, ['check', 'copy', 'voices 0']);
  await h.clock.advance(700);
  assert.equal(h.progress.length, 0, 'no progress callback was given');
  assert.equal(h.setup.summary(), '진행 중: 읽어주기 음성을 준비하는 중… (npm)');
  writeProgress(h, launch, ['check', 'copy', 'voices 0', 'voices 7/16']);
  await h.clock.advance(700);
  assert.equal(h.setup.summary(), '진행 중: 읽어주기 음성을 받는 중… (7/16)');
  writeStatus(h, launch, {...STATUS, voices: 'installed', claude: {found: false}, codex: {found: true, loggedIn: true}});
  launch.onExit(0);
  assert.equal(await running, '설치를 마쳤습니다. AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 없음 · Codex 로그인됨 · 읽어주기 음성 있음.');
});

test('what goes wrong is said with what to do: Node missing, an installer that ends without a summary, PowerShell that cannot start, and a run that never ends', async () => {
  const run = async (h, status, code) => {
    await h.setup.install({tools: ['codex'], voices: false});
    const running = h.setup.install({tools: ['codex'], voices: false});
    await settle();
    const launch = h.launches.at(-1);
    if (status) writeStatus(h, launch, status);
    launch.onExit(code);
    return caught(running);
  };
  const h = harness();
  const node = await run(h, {...STATUS, ok: false, error: 'node_missing', running: false, installed: false}, 1);
  assert.equal(node.message, 'Node.js를 찾지 못했습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 누르세요.');
  assert.equal(node.own, true);
  assert.equal(h.runtime.cache.bridgeSetup.error, 'node_missing', 'a failure is remembered for the status line too');
  assert.equal(h.setup.summary(), 'Node.js를 찾지 못했습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 누르세요. · 2026-12-21 09:30 기준');
  const old = await run(h, {...STATUS, ok: false, error: 'node_old', detail: 'v16.20.2'}, 1);
  assert.equal(old.message, 'Node.js v16.20.2은(는) 너무 오래됐습니다. https://nodejs.org 에서 18 이상을 설치한 뒤 다시 누르세요.');
  const npm = await run(h, {...STATUS, ok: false, error: 'npm_missing', detail: 'codex'}, 1);
  assert.equal(npm.message, 'npm을 찾지 못해 Codex을(를) 설치하지 못했습니다. Node.js를 다시 설치한 뒤 다시 누르세요.');
  assert.equal(h.setup.summary(), 'npm을 찾지 못해 Codex을(를) 설치하지 못했습니다. Node.js를 다시 설치한 뒤 다시 누르세요. · 2026-12-21 09:30 기준',
    'the status line keeps the tool\'s name, which is no path');
  const none = await run(h, {...STATUS, ok: false, error: 'no_tool'}, 1);
  assert.equal(none.message, 'Claude Code도 Codex도 찾지 못했습니다. ‘함께 설치할 AI 도구’를 고르고 다시 누르세요.');
  // Both chosen, npm failed for both: choosing again would not help, and npm's records say why.
  const records = 'C:\\Temp\\style-custom-npm-claude.log C:\\Temp\\style-custom-npm-codex.log';
  const offline = await run(h, {...STATUS, ok: false, error: 'no_tool', detail: records, running: false, installed: false,
    claude: {found: false, installed: false, failed: true, loggedIn: null}, codex: {found: false, installed: false, failed: true, loggedIn: null}}, 1);
  assert.equal(offline.message, 'npm으로 설치하지 못했습니다: Claude Code, Codex. 인터넷 연결을 확인하고 다시 누르세요. 기록: ' + records);
  assert.ok(!('detail' in h.runtime.cache.bridgeSetup), 'npm\'s records are paths: the cache keeps none');
  assert.equal(h.setup.summary(), 'npm으로 설치하지 못했습니다: Claude Code, Codex. 인터넷 연결을 확인하고 다시 누르세요. · 2026-12-21 09:30 기준');
  const silent = await run(h, {...STATUS, ok: false, error: 'bridge_silent', running: false}, 1);
  assert.equal(silent.message, 'AI 브리지를 시작했지만 아직 응답하지 않습니다. 잠시 뒤 ‘AI 브리지 상태 다시 확인’을 누르세요.');
  const crashed = await run(h, null, 3);
  assert.equal(crashed.message, '설치 프로그램이 오류로 끝났습니다 (코드 3).');
  assert.equal(h.setup.summary(), '설치 프로그램이 오류로 끝났습니다 (코드 3). · 2026-12-21 09:30 기준', 'the exit code is kept');
  // A tool npm could not install still lets the bridge start with the other; the answer says which and where npm wrote why.
  await h.setup.install({tools: ['codex'], voices: false});
  const partial = h.setup.install({tools: ['codex'], voices: false});
  await settle();
  writeStatus(h, h.launches.at(-1), {...STATUS, detail: 'C:\\Temp\\style-custom-npm-codex.log', codex: {found: false, installed: false, failed: true, loggedIn: null}});
  h.launches.at(-1).onExit(0);
  assert.equal(await partial, '설치를 마쳤습니다. AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 설치 실패. npm으로 설치하지 못했습니다: Codex. 인터넷 연결을 확인하고 다시 누르세요. 기록: C:\\Temp\\style-custom-npm-codex.log');
  // PowerShell that cannot start at all.
  const blocked = harness({launchError: new Error('Access denied')});
  await blocked.setup.install({tools: [], voices: false});
  const launch = await caught(blocked.setup.install({tools: [], voices: false}));
  assert.equal(launch.message, 'Windows PowerShell을 시작하지 못했습니다: Access denied');
  assert.equal(blocked.setup.busy(), false, 'a failed start does not leave the buttons blocked');
  assert.equal(blocked.setup.summary(), 'Windows PowerShell을 시작하지 못했습니다. 다시 누르세요. · 2026-12-21 09:30 기준', 'an error\'s own text stays out of the cache');
  // A copy that fails half-way removes what it wrote.
  const unreadable = harness({readFails: 'bridge/tts/kokoro.mjs'});
  await unreadable.setup.install({tools: [], voices: false});
  const staged = await caught(unreadable.setup.install({tools: [], voices: false}));
  assert.equal(staged.message, '설치 파일을 준비하지 못했습니다: missing bridge/tts/kokoro.mjs');
  assert.equal(unreadable.launches.length, 0);
  assert.equal(unreadable.io.files.size, 0, 'nothing of the half-written copy is left');
  assert.ok(unreadable.io.log.some(([op, path]) => op === 'remove' && /^C:\\Temp\\style-custom-bridge-install-\d+-1$/.test(path)));
  assert.equal(unreadable.setup.summary(), '설치 파일을 준비하지 못했습니다. 다시 누르세요. · 2026-12-21 09:30 기준');
  // A check that never ends is stopped after three minutes, and says so.
  const slow = harness();
  const checking = caught(slow.setup.check({}));
  await settle();
  await slow.clock.advance(3 * 60000 + 1000);
  const timeout = await checking;
  assert.equal(slow.launches[0].killed, true);
  assert.equal(timeout.message, '설치 프로그램이 너무 오래 걸려 기다리기를 멈췄습니다. 인터넷 연결을 확인하고 다시 누르세요.');
  // A run that wrote its summary and then never ended was stopped: the summary is not trusted, and the status line
  // keeps the last summary that came from a whole run.
  const hung = harness({cache: {bridgeSetup: {...STATUS, at: '2026-12-20T08:00:00.000Z'}}});
  const hanging = caught(hung.setup.check({}));
  await settle();
  writeStatus(hung, hung.launches[0], {...STATUS, mode: 'check', running: false});
  await hung.clock.advance(3 * 60000 + 1000);
  assert.equal((await hanging).message, '설치 프로그램이 너무 오래 걸려 기다리기를 멈췄습니다. 인터넷 연결을 확인하고 다시 누르세요.');
  assert.equal(hung.runtime.cache.bridgeSetup.at, '2026-12-20T08:00:00.000Z');
  assert.equal(hung.runtime.dirty, false);
  assert.match(hung.setup.summary(), /^AI 브리지 실행 중 .* · 2026-12-20 08:00 기준$/);
});

test('signing in opens the one visible window, and closing it checks again by itself', async () => {
  const h = harness();
  const signing = h.setup.login('codex', {progress: h.say});
  await settle();
  assert.equal(h.launches.length, 1);
  const [win] = h.launches;
  assert.equal(win.hidden, false, 'the sign-in window is the one the reader sees');
  assert.deepEqual(win.args.slice(-2), ['-Login', 'codex']);
  assert.ok(!win.args.includes('-NonInteractive') && !win.args.includes('-StatusFile'));
  assert.equal(h.progress.at(-1), '로그인 창을 열었습니다. 브라우저에서 로그인을 마친 뒤 그 창을 닫으세요.');
  // Twenty minutes later the window is still the reader's: it is not closed for them.
  await h.clock.advance(19 * 60000);
  assert.equal(win.killed, false);
  win.onExit(0);
  await settle();
  assert.equal(h.launches.length, 2, 'closing the window starts a check');
  const check = h.launches[1];
  assert.equal(check.hidden, true);assert.ok(check.args.includes('-Check'));
  assert.equal(h.progress.includes('로그인 상태를 확인하는 중…'), true);
  writeStatus(h, check, {...STATUS, mode: 'check', codex: {found: true, installed: false, failed: false, loggedIn: true}});
  check.onExit(0);
  assert.equal(await signing, 'Codex에 로그인했습니다. AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인됨');
  assert.equal(h.refreshes.length, 1);
  // A window closed before signing in says so, and a tool that is not there says to install first.
  const again = h.setup.login('claude', {});
  await settle();
  h.launches.at(-1).onExit(-1073741510);
  await settle();
  writeStatus(h, h.launches.at(-1), {...STATUS, mode: 'check', claude: {found: true, loggedIn: false}});
  h.launches.at(-1).onExit(0);
  assert.match(await again, /^Claude Code 로그인이 아직 끝나지 않았습니다\. 다시 누르세요\. /);
  const missing = h.setup.login('claude', {});
  await settle();
  h.launches.at(-1).onExit(1);
  await settle();
  writeStatus(h, h.launches.at(-1), {...STATUS, mode: 'check', claude: {found: false, loggedIn: null}});
  h.launches.at(-1).onExit(0);
  assert.match(await missing, /^Claude Code을\(를\) 찾지 못했습니다\. 먼저 ‘AI 브리지 설치·업데이트’를 누르세요\./);
  // Past twenty minutes the window is no longer waited for, and still not closed: the check runs instead.
  const late = h.setup.login('codex', {});
  await settle();
  const open = h.launches.at(-1);
  await h.clock.advance(20 * 60000 + 1000);
  assert.equal(open.killed, false, 'the window is the reader\'s');
  const afterLimit = h.launches.at(-1);
  assert.notEqual(afterLimit, open);assert.ok(afterLimit.args.includes('-Check'));
  writeStatus(h, afterLimit, {...STATUS, mode: 'check', codex: {found: true, loggedIn: true}});
  afterLimit.onExit(0);
  assert.match(await late, /^Codex에 로그인했습니다\./);
  // A check that ends without a summary is an error, and the status line keeps the last whole one.
  const before = h.runtime.cache.bridgeSetup;
  const broken = h.setup.login('codex', {});
  await settle();
  h.launches.at(-1).onExit(0);
  await settle();
  h.launches.at(-1).onExit(5);
  assert.equal((await caught(broken)).message, '설치 프로그램이 오류로 끝났습니다 (코드 5).');
  assert.equal(h.runtime.cache.bridgeSetup, before);
  await assert.rejects(h.setup.login('gemini', {}), /Unknown tool/);
  // A sign-in window that cannot be opened says so, and no hidden check follows it.
  const noWindow = harness({launchError: spec => spec.hidden ? null : new Error('Access denied')});
  assert.equal((await caught(noWindow.setup.login('codex', {}))).message, 'Windows PowerShell을 시작하지 못했습니다: Access denied');
  assert.equal(noWindow.launches.length, 0);
});

test('one installer run at a time: every other button says one is running', async () => {
  const h = harness();
  const checking = h.setup.check({});
  await settle();
  const busy = 'AI 브리지 작업이 이미 진행 중입니다. 끝난 뒤 다시 누르세요.';
  assert.equal((await caught(h.setup.install({tools: ['claude'], voices: false}))).message, busy, 'not even a confirmation while one runs');
  assert.equal((await caught(h.setup.remove({}))).message, busy);
  assert.equal((await caught(h.setup.check({}))).message, busy);
  assert.equal((await caught(h.setup.login('codex', {}))).message, busy);
  assert.equal(h.launches.length, 1);
  writeStatus(h, h.launches[0], {...STATUS, mode: 'check'});
  h.launches[0].onExit(0);
  assert.equal(await checking, 'AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인 필요. 로그인이 필요합니다: Codex. ‘Codex 로그인’을 누르세요.',
    'the check sits below the sign-in buttons, so they are named, not pointed to');
});

test('Zotero closing stops following the installer and leaves it running, and a run that ends at once leaves no timer behind', async () => {
  const h = harness();
  const checking = h.setup.check({progress: h.say});
  await settle();
  h.setup.stop();
  writeProgress(h, h.launches[0], ['check']);
  await h.clock.advance(1400);
  assert.equal(h.clock.pending(), 1, 'only the time limit is left: the progress file is no longer read');
  assert.deepEqual(h.progress, ['설치 파일을 준비하는 중…']);
  assert.equal(h.launches[0].killed, false, 'half an install is worse than a whole one');
  void checking.catch(() => {});
  const quick = harness({instant: {...STATUS, mode: 'check'}});
  assert.match(await quick.setup.check({}), /^AI 브리지 실행 중 \(127\.0\.0\.1:47823\)/);
  assert.equal(quick.clock.pending(), 0);
  assert.equal(quick.setup.busy(), false);
});

test('in Zotero the installer starts through nsIProcess hidden, the sign-in window shown, and a run given up on ends with everything it started', async () => {
  const made = [];
  const Components = {
    interfaces: {nsIFile: 'nsIFile', nsIProcess: 'nsIProcess'},
    classes: {
      '@mozilla.org/file/local;1': {createInstance: () => ({initWithPath(path) { this.path = path; }})},
      '@mozilla.org/process/util;1': {createInstance: () => {
        const proc = {pid: 4100 + made.length, startHidden: false, killed: false, exitValue: 0,
          init(file) { this.file = file.path; }, runwAsync(args, count, observer) { this.args = args; this.count = count; this.observer = observer; }, kill() { this.killed = true; }};
        made.push(proc);return proc;
      }}
    }
  };
  const saved = globalThis.Components;
  globalThis.Components = Components;
  try {
    const h = harness({nsProcess: true});
    await h.setup.install({tools: ['codex'], voices: false});
    const installing = h.setup.install({tools: ['codex'], voices: false});
    await settle();
    const [ps] = made;
    assert.equal(ps.file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.equal(ps.startHidden, true);
    assert.equal(ps.count, ps.args.length);assert.ok(ps.args.includes('-InstallCodex'));
    h.io.files.set(argAfter(ps.args, '-StatusFile'), JSON.stringify(STATUS));
    ps.exitValue = 0;ps.observer.observe(null, 'process-finished');
    assert.match(await installing, /^설치를 마쳤습니다\./);
    // A check given up on after three minutes: taskkill /T ends the tree while its root is there, then kill().
    const checking = caught(h.setup.check({}));
    await settle();
    const stuck = made.at(-1);
    await h.clock.advance(3 * 60000 + 1000);
    const killer = made.at(-1);
    assert.notEqual(killer, stuck);
    assert.equal(killer.file, 'C:\\Windows\\System32\\taskkill.exe');
    assert.deepEqual(killer.args, ['/T', '/F', '/PID', String(stuck.pid)]);
    assert.equal(killer.startHidden, true);
    assert.equal(stuck.killed, false, 'the root stays until taskkill has walked the tree from it');
    killer.observer.observe(null, 'process-finished');
    assert.equal(stuck.killed, true);
    assert.match((await checking).message, /^설치 프로그램이 너무 오래 걸려/);
    // The sign-in window is the one shown; a window closed with its X arrives as process-failed, and the check decides.
    const signing = h.setup.login('codex', {});
    await settle();
    const win = made.at(-1);
    assert.equal(win.startHidden, false);
    assert.deepEqual(win.args.slice(-2), ['-Login', 'codex']);
    win.observer.observe(null, 'process-failed');
    await settle();
    const check = made.at(-1);
    assert.equal(check.startHidden, true);
    h.io.files.set(argAfter(check.args, '-StatusFile'), JSON.stringify({...STATUS, mode: 'check', codex: {found: true, loggedIn: true}}));
    check.observer.observe(null, 'process-finished');
    assert.match(await signing, /^Codex에 로그인했습니다\./);
  } finally {
    if (saved === undefined) delete globalThis.Components; else globalThis.Components = saved;
  }
});

test('removing asks first, runs -Uninstall hidden, and leaves Claude Code and Codex as they were', async () => {
  const h = harness({cache: {bridgeSetup: {...STATUS, at: '2026-12-20T08:00:00.000Z'}}});
  const first = await h.setup.remove({});
  assert.equal(first, 'AI 브리지를 멈추고 이 컴퓨터에서 지웁니다(복사본, 토큰, 시작 프로그램 항목). Claude Code와 Codex는 그대로 둡니다. 지우려면 1분 안에 한 번 더 누르세요.');
  assert.equal(h.launches.length, 0);
  const removing = h.setup.remove({progress: h.say});
  await settle();
  const [launch] = h.launches;
  assert.equal(launch.hidden, true);assert.ok(launch.args.includes('-Uninstall'));
  writeProgress(h, launch, ['remove']);
  await h.clock.advance(700);
  assert.equal(h.progress.at(-1), 'AI 브리지를 지우는 중…');
  writeStatus(h, launch, {...STATUS, mode: 'uninstall', running: false, installed: false, claude: {found: false}, codex: {found: false}});
  launch.onExit(0);
  assert.equal(await removing, 'AI 브리지를 지웠습니다. Claude Code와 Codex는 그대로입니다.');
  const kept = h.runtime.cache.bridgeSetup;
  assert.equal(kept.installed, false);assert.equal(kept.running, false);
  assert.equal(kept.claude.loggedIn, true, 'what was known about the tools is kept: removing the bridge does not touch them');
  assert.equal(h.setup.summary(), 'AI 브리지 없음 · Claude Code 로그인됨 · Codex 로그인 필요 · 2026-12-21 09:30 기준');
});

test('the status line: the last summary after a restart, else what Zotero itself found, and off Windows nothing runs (nor on a system with no installer; macOS has install.sh)', async () => {
  const before = harness({cache: {bridgeSetup: {...STATUS, at: '2026-12-20T08:00:00.000Z'}}});
  assert.equal(before.setup.summary(), 'AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인 필요 · 2026-12-20 08:00 기준');
  const found = harness({assistStatus: {available: true, source: 'bridge'}});
  assert.equal(found.setup.summary(), 'AI 브리지를 찾았습니다. Claude Code·Codex와 로그인 상태는 ‘AI 브리지 상태 다시 확인’으로 봅니다.');
  const none = harness({assistStatus: {available: true, source: 'endpoint'}});
  assert.equal(none.setup.summary(), 'AI 브리지가 설치되어 있지 않습니다. ‘AI 브리지 설치·업데이트’를 누르세요.');
  // A Zotero on neither Windows nor macOS (Linux) has no installer in the settings.
  const other = harness({isWin: false});
  const sentence = '이 버튼은 Windows와 macOS에서 설치합니다. 이 운영체제용 설치 프로그램은 아직 없습니다.';
  assert.equal(other.setup.summary(), sentence);
  for (const call of [() => other.setup.install({tools: ['claude'], voices: false}), () => other.setup.check({}), () => other.setup.login('claude', {}), () => other.setup.remove({})]) {
    const error = await caught(call());
    assert.equal(error.message, sentence);
  }
  assert.equal(other.launches.length, 0);assert.equal(other.io.log.length, 0);
  assert.equal(other.setup.platform(), '');assert.equal(other.setup.onWindows(), false);
});

test('a live self-check can block the installer\'s launch, and is told what was blocked', async () => {
  const h = harness();
  const seen = [];
  h.setup.setGuard(label => { seen.push(label); return true; });
  const error = await caught(h.setup.check({}));
  assert.deepEqual(seen, ['nsIProcess powershell.exe bridge/install.ps1']);
  assert.equal(error.message, 'Windows PowerShell을 시작하지 못했습니다: blocked');
  assert.equal(h.launches.length, 0);
  h.setup.setGuard(null);
});

/* -- the same buttons on macOS, with install.sh ------------------------------------------------------------ */
const mac = options => harness({isWin: false, isMac: true, ...options});
const macProgress = (h, launch, lines) => h.io.files.set(argAfter(launch.args, '--progress-file'), lines.join('\n') + '\n');
const macStatus = (h, launch, status) => h.io.files.set(argAfter(launch.args, '--status-file'), JSON.stringify(status));

test('on macOS the installer is install.sh through /bin/bash with the same choices as on Windows, and the sign-in run waits for its Terminal window', () => {
  const files = ['--status-file', '/T/s.json', '--progress-file', '/T/p.txt'];
  const line = options => BS.commandLine({dir: '/T', status: '/T/s.json', progress: '/T/p.txt', join: joinMac, platform: 'mac', ...options});
  assert.deepEqual(line({mode: 'install', tools: ['claude', 'codex'], voices: false}), ['/T/install.sh', '--no-voices', '--install-claude', '--install-codex', ...files]);
  assert.deepEqual(line({mode: 'install', tools: ['codex'], voices: true}), ['/T/install.sh', '--install-codex', ...files], 'voices on: no --no-voices');
  assert.deepEqual(line({mode: 'install', tools: [], voices: false}), ['/T/install.sh', '--no-voices', ...files], 'no tools: the bridge alone');
  assert.deepEqual(line({mode: 'check'}), ['/T/install.sh', '--check', ...files]);
  assert.deepEqual(line({mode: 'remove'}), ['/T/install.sh', '--uninstall', ...files]);
  assert.deepEqual(line({mode: 'login', tools: ['codex']}), ['/T/install.sh', '--login', 'codex'], 'install.sh opens the Terminal window, waits for it and writes no summary');
  // A press copies the installer of its system, then the same bridge and voices' scripts.
  assert.deepEqual(BS.filesFor('mac'), ['install.sh', ...BS.FILES.slice(1)]);
  assert.deepEqual(BS.filesFor('windows'), BS.FILES);
  assert.equal(BS.FILES[0], 'install.ps1');
});

test('on macOS the same buttons install, sign in and remove with install.sh, hidden: its own plan, a Terminal window for signing in, and a LaunchAgent', async () => {
  const h = mac();
  assert.equal(h.setup.platform(), 'mac');assert.equal(h.setup.onWindows(), false);
  const first = await h.setup.install({tools: ['claude', 'codex'], voices: false, progress: h.say});
  assert.equal(first, 'Claude Code와 Codex 중 이 컴퓨터에 없는 것을 npm으로 설치하고, AI 브리지를 설치해 macOS LaunchAgent로 등록합니다. 읽어주기 음성은 받지 않습니다. 이미 실행 중인 AI 브리지는 잠시 다시 시작됩니다. 몇 분 걸릴 수 있습니다. 시작하려면 1분 안에 한 번 더 누르세요.');
  assert.equal(h.launches.length, 0, 'the first press only says what will happen');
  const running = h.setup.install({tools: ['claude', 'codex'], voices: false, progress: h.say});
  await settle();
  const [launch] = h.launches;
  assert.equal(launch.exe, '/bin/bash', 'every Mac has it; install.sh needs no executable bit');
  assert.equal(launch.hidden, true);
  const dir = launch.args[0].replace(/\/install\.sh$/, '');
  assert.match(dir, /^\/tmp\/style-custom-bridge-install-\d+-\d+$/);
  for (const name of BS.filesFor('mac')) assert.equal(h.io.files.get(dir + '/' + name), '// bridge/' + name + '\n', name + ' is staged from the XPI');
  assert.equal(h.io.files.has(dir + '/install.ps1'), false, 'the Windows installer stays in the XPI');
  assert.ok(launch.args.includes('--install-claude') && launch.args.includes('--install-codex') && launch.args.includes('--no-voices'));
  // The same steps as install.ps1, in the same words.
  macProgress(h, launch, ['check', 'install codex']);
  await h.clock.advance(1400);
  assert.equal(h.progress.at(-1), 'Codex를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)');
  macStatus(h, launch, STATUS);
  launch.onExit(0);
  assert.equal(await running, '설치를 마쳤습니다. AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인 필요 (방금 설치함). 로그인이 필요합니다: Codex. ‘Codex 로그인’을 누르세요.');
  await settle();
  assert.ok(![...h.io.files.keys()].some(key => key.startsWith(dir)), 'the temporary copy is removed');
  // Signing in: install.sh opens a Terminal window and waits for it, hidden; when it is over, Zotero checks by itself.
  const signing = h.setup.login('codex', {progress: h.say});
  await settle();
  const waiter = h.launches.at(-1);
  assert.equal(waiter.exe, '/bin/bash');assert.equal(waiter.hidden, true, 'the window is Terminal\'s, opened by install.sh');
  assert.match(waiter.args[0], /^\/tmp\/style-custom-bridge-login-\d+-\d+\/install\.sh$/);assert.deepEqual(waiter.args.slice(1), ['--login', 'codex']);
  assert.equal(h.progress.at(-1), '터미널 창을 엽니다. 브라우저에서 로그인을 마치면 Zotero가 스스로 다시 확인합니다.');
  waiter.onExit(0);
  await settle();
  const check = h.launches.at(-1);
  assert.notEqual(check, waiter);assert.equal(check.hidden, true);assert.ok(check.args.includes('--check'));
  macStatus(h, check, {...STATUS, mode: 'check', codex: {found: true, installed: false, failed: false, loggedIn: true}});
  check.onExit(0);
  assert.equal(await signing, 'Codex에 로그인했습니다. AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인됨');
  // Terminal that would not open (120), or a window that never started (121): said so, and no check follows.
  for (const code of [120, 121]) {
    const failing = h.setup.login('claude', {});
    await settle();
    const count = h.launches.length;
    h.launches.at(-1).onExit(code);
    assert.equal((await caught(failing)).message, '터미널 창을 열지 못했습니다. 다시 누르세요.', String(code));
    await settle();
    assert.equal(h.launches.length, count, 'no check after ' + code);
  }
  // A sign-in that failed in the window is decided by the check, as on Windows.
  const unfinished = h.setup.login('claude', {});
  await settle();
  h.launches.at(-1).onExit(1);
  await settle();
  macStatus(h, h.launches.at(-1), {...STATUS, mode: 'check', claude: {found: true, loggedIn: false}});
  h.launches.at(-1).onExit(0);
  assert.match(await unfinished, /^Claude Code 로그인이 아직 끝나지 않았습니다\. 다시 누르세요\. /);
  // After twenty minutes the hidden run that waits is ended; the Terminal window is the person's and stays.
  const late = h.setup.login('codex', {});
  await settle();
  const waiting = h.launches.at(-1);
  await h.clock.advance(20 * 60000 + 1000);
  assert.equal(waiting.killed, true, 'the waiting run is Zotero\'s own');
  const afterLimit = h.launches.at(-1);
  assert.notEqual(afterLimit, waiting);assert.ok(afterLimit.args.includes('--check'));
  macStatus(h, afterLimit, {...STATUS, mode: 'check', codex: {found: true, loggedIn: true}});
  afterLimit.onExit(0);
  assert.match(await late, /^Codex에 로그인했습니다\./);
  // Removing names what a Mac has: the copy, the token and the LaunchAgent.
  assert.equal(await h.setup.remove({}), 'AI 브리지를 멈추고 이 컴퓨터에서 지웁니다(복사본, 토큰, LaunchAgent). Claude Code와 Codex는 그대로 둡니다. 지우려면 1분 안에 한 번 더 누르세요.');
  const removing = h.setup.remove({});
  await settle();
  const rm = h.launches.at(-1);
  assert.ok(rm.args.includes('--uninstall'));
  macStatus(h, rm, {...STATUS, mode: 'uninstall', installed: false, running: false});
  rm.onExit(0);
  assert.equal(await removing, 'AI 브리지를 지웠습니다. Claude Code와 Codex는 그대로입니다.');
  // A bash that cannot start says so by its name.
  const noBash = mac({launchError: new Error('No such file')});
  assert.equal((await caught(noBash.setup.check({}))).message, '/bin/bash를 시작하지 못했습니다: No such file');
});

test('in Zotero on macOS install.sh starts through nsIProcess as /bin/bash, and a run given up on is sent SIGTERM so it ends what it started, then kill() if it is still there', async () => {
  const made = [];
  const Components = {
    interfaces: {nsIFile: 'nsIFile', nsIProcess: 'nsIProcess'},
    classes: {
      '@mozilla.org/file/local;1': {createInstance: () => ({initWithPath(path) { this.path = path; }})},
      '@mozilla.org/process/util;1': {createInstance: () => {
        const proc = {pid: 5100 + made.length, startHidden: false, killed: false, isRunning: true, exitValue: 0,
          init(file) { this.file = file.path; }, runwAsync(args, count, observer) { this.args = args; this.count = count; this.observer = observer; },
          kill() { this.killed = true; this.isRunning = false; }};
        made.push(proc);return proc;
      }}
    }
  };
  const saved = globalThis.Components;
  globalThis.Components = Components;
  try {
    const h = mac({nsProcess: true});
    await h.setup.install({tools: ['codex'], voices: false});
    const installing = h.setup.install({tools: ['codex'], voices: false});
    await settle();
    const [sh] = made;
    assert.equal(sh.file, '/bin/bash');
    assert.match(sh.args[0], /^\/tmp\/style-custom-bridge-install-\d+-\d+\/install\.sh$/);
    assert.equal(sh.startHidden, true);
    assert.equal(sh.count, sh.args.length);assert.ok(sh.args.includes('--install-codex'));
    h.io.files.set(argAfter(sh.args, '--status-file'), JSON.stringify(STATUS));
    sh.isRunning = false;sh.observer.observe(null, 'process-finished');
    assert.match(await installing, /^설치를 마쳤습니다\./);
    // A check given up on after three minutes: SIGTERM first, which install.sh turns into ending npm, curl and the rest.
    const checking = caught(h.setup.check({}));
    await settle();
    const stuck = made.at(-1);
    await h.clock.advance(3 * 60000 + 1000);
    const killer = made.at(-1);
    assert.notEqual(killer, stuck);
    assert.equal(killer.file, '/bin/kill');
    assert.deepEqual(killer.args, ['-TERM', String(stuck.pid)]);
    assert.match((await checking).message, /^설치 프로그램이 너무 오래 걸려/);
    killer.observer.observe(null, 'process-finished');
    assert.equal(stuck.killed, false, 'install.sh is given three seconds to end its own');
    await h.clock.advance(3000);
    assert.equal(stuck.killed, true, 'then kill() for a run still there');
    // One that ended on SIGTERM is not killed again.
    const again = caught(h.setup.check({}));
    await settle();
    const quiet = made.at(-1);
    await h.clock.advance(3 * 60000 + 1000);
    await again;
    quiet.isRunning = false;made.at(-1).observer.observe(null, 'process-finished');
    await h.clock.advance(3000);
    assert.equal(quiet.killed, false);
    // Signing in: the run that waits for the Terminal window is hidden too.
    const signing = h.setup.login('codex', {});
    await settle();
    const waiter = made.at(-1);
    assert.equal(waiter.file, '/bin/bash');assert.equal(waiter.startHidden, true);
    assert.deepEqual(waiter.args.slice(-2), ['--login', 'codex']);
    waiter.isRunning = false;waiter.observer.observe(null, 'process-finished');
    await settle();
    const check = made.at(-1);
    assert.ok(check.args.includes('--check'));
    h.io.files.set(argAfter(check.args, '--status-file'), JSON.stringify({...STATUS, mode: 'check', codex: {found: true, loggedIn: true}}));
    check.isRunning = false;check.observer.observe(null, 'process-finished');
    assert.match(await signing, /^Codex에 로그인했습니다\./);
  } finally {
    if (saved === undefined) delete globalThis.Components; else globalThis.Components = saved;
  }
});

test('a live self-check on macOS is told the launch was /bin/bash bridge/install.sh', async () => {
  const h = mac();
  const seen = [];
  h.setup.setGuard(label => { seen.push(label); return true; });
  const error = await caught(h.setup.check({}));
  assert.deepEqual(seen, ['nsIProcess /bin/bash bridge/install.sh']);
  assert.equal(error.message, '/bin/bash를 시작하지 못했습니다: blocked');
  assert.equal(h.launches.length, 0);
  h.setup.setGuard(null);
});

test('an agent macOS did not start, and a stop the installer did not foresee, are said with what to do and which line', async () => {
  const run = async (h, status, mac) => {
    await h.setup.install({tools: [], voices: false});
    const running = h.setup.install({tools: [], voices: false});
    await settle();
    const launch = h.launches.at(-1);
    h.io.files.set(argAfter(launch.args, mac ? '--status-file' : '-StatusFile'), JSON.stringify(status));
    launch.onExit(1);
    return (await caught(running)).message;
  };
  const mac = harness({isWin: false, isMac: true});
  assert.equal(await run(mac, {...STATUS, ok: false, error: 'agent_blocked', detail: '5', running: false}, true),
    'macOS가 AI 브리지를 시작하지 않았습니다. 시스템 설정 → 일반 → 로그인 항목 및 확장 프로그램에서 백그라운드 실행이 허용돼 있는지 확인한 뒤 다시 누르세요.');
  assert.ok(!('detail' in mac.runtime.cache.bridgeSetup));
  const windows = harness();
  assert.equal(await run(windows, {...STATUS, ok: false, error: 'unexpected', detail: '354', running: false}), '설치 프로그램이 354번째 줄에서 멈췄습니다 (코드 1). 다시 눌러도 같으면 이 번호를 알려 주세요.');
  assert.match(windows.setup.summary(), /^설치 프로그램이 354번째 줄에서 멈췄습니다 \(코드 1\)\./, 'a line\'s number is no path: the status line keeps it');
  // Both installers write the two words the pane knows.
  const fs = await import('node:fs'), read = name => fs.readFileSync(new URL('../bridge/' + name, import.meta.url), 'utf8');
  assert.match(read('install.sh'), /stop_with agent_blocked /);assert.match(read('install.sh'), /S_ERROR=unexpected; S_DETAIL=\$LINE; save_status/);
  assert.match(read('install.ps1'), /\$Status\.error = 'unexpected'; \$Status\.detail = \[string\]\$_\.InvocationInfo\.ScriptLineNumber/);
});
