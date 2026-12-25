#!/usr/bin/env node
/* Zotelier AI bridge.

   A tiny OpenAI-compatible server on 127.0.0.1 that answers with the user's own
   logged-in command-line accounts instead of an API key:

     1. `claude -p`   (Claude Code, the Claude account)      -- primary, streamed
     2. `codex exec`  (Codex CLI, the ChatGPT account)       -- fallback, one piece

   Nothing leaves the machine except through those two CLIs. Prompts and answers
   are never written anywhere: the log holds one line per request with sizes,
   times and status only. Each CLI runs with no tools, no MCP servers, no hooks,
   no user instructions and no saved session, in an empty working directory.

   A request may also say:
     model             sonnet | opus | haiku | fable | claude-<full id>   -> claude --model
                       chatgpt | codex (the CLI's own default) | gpt-… / o3… / codex-…  -> codex exec -m
                       any other model that Codex's own list carries                -> codex exec -m
     reasoning_effort  low | medium | high | xhigh | max (and minimal)   -> claude --effort,
                       codex -c model_reasoning_effort: the level when the model takes it, else
                       the nearest it takes below; for the account's default model, or without Codex's
                       list, max is sent as xhigh as before. A level Codex refuses is asked one lower
                       (max -> xhigh -> high), judged, like a limit or a sign-in failure, by the ERROR
                       lines Codex prints after the question, never by the question itself.
                       Not said: Claude Code's own level for the model, and Codex's own for its model,
                       model_reasoning_effort left out
     image_url parts   on the last user turn, data: URLs only (a region of a page) -> Claude's
                       stream-json input, Codex's -i files

   GET /v1/models also names the models Codex's own cache says the ChatGPT account may use,
   for the settings' model list, and the level each thinks at when a request names none.

   Read-aloud voices (optional): when install.sh (install.ps1 on Windows) has put the Supertonic
   model in <support>/tts, POST /v1/audio/speech turns a sentence into a WAV on this computer.

   No dependencies (the voices bring their own, in <support>/tts). Node 18+. */
import http from 'node:http';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const VERSION = '1.6.1';
const HOME = os.homedir();
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
/* Where the bridge keeps its copy, its token and its log. macOS keeps the folder it always had.
   Windows and Linux use one folder in the home directory, ~/.style-custom-bridge: the plugin has to
   find bridge.json from inside Zotero, and the home folder is the one place both sides agree on
   (on Windows, AppData can be redirected for a packaged app, and then the two would not meet). */
export function supportDir(platform = process.platform, home = HOME, env = process.env) {
  if (env.STYLE_CUSTOM_BRIDGE_DIR) return env.STYLE_CUSTOM_BRIDGE_DIR;
  const P = platform === 'win32' ? path.win32 : path.posix;
  return platform === 'darwin' ? P.join(home, 'Library', 'Application Support', 'StyleCustomBridge') : P.join(home, '.style-custom-bridge');
}
const SUPPORT = supportDir();
const CONFIG = path.join(SUPPORT, 'bridge.json');
const WORK = path.join(SUPPORT, 'work');             // the CLIs' cwd: always empty
const LOG = process.env.STYLE_CUSTOM_BRIDGE_LOG || (MAC ? path.join(HOME, 'Library', 'Logs', 'StyleCustomBridge.log') : path.join(SUPPORT, 'bridge.log'));
const DEFAULT_PORT = 47823;
const MAX_CONCURRENT = 2;
const MAX_QUEUE = 16;
const QUIET_MS = Number(process.env.STYLE_CUSTOM_BRIDGE_QUIET_MS) || 300000;   // inactivity, not total
const MAX_BODY = 12 * 1024 * 1024;                   // room for a page region sent as an image
const MAX_IMAGES = 4;
const MAX_IMAGE_CHARS = 8 * 1024 * 1024;             // one image, in base64 characters
const MAX_PROMPT_CHARS = 400000;
const TTS_DIR = path.join(SUPPORT, 'tts');
const MAX_SPEECH_CHARS = 1200;
const MAX_BOOK_CHARS = 600000;                       // a very long paper is 120k; this is room to spare
const BAKE_TMP = path.join(SUPPORT, 'bake');         // the scratch WAV while a paper is being made

/* ---------- binaries ---------- */
/* Windows: the PATH is split on ';', a command has an extension (claude.exe from the native installer in
   ~\.local\bin, claude.cmd / codex.cmd from npm in %APPDATA%\npm), and those folders are often missing from
   the PATH a task started at logon is given, so they are looked in as well. */
export function searchDirs(platform = process.platform, env = process.env, home = HOME) {
  const win = platform === 'win32', P = win ? path.win32 : path.posix;
  const dirs = String(env.PATH || env.Path || '').split(win ? ';' : ':');
  dirs.push(P.join(home, 'bin'), P.join(home, '.local', 'bin'));
  if (win) {
    const roaming = env.APPDATA || P.join(home, 'AppData', 'Roaming'), local = env.LOCALAPPDATA || P.join(home, 'AppData', 'Local');
    dirs.push(P.join(roaming, 'npm'), P.join(home, '.claude', 'local'), P.join(local, 'Programs', 'claude'), P.join(local, 'Programs', 'codex'),
      P.join(home, '.bun', 'bin'), P.join(home, 'scoop', 'shims'), P.join(local, 'Microsoft', 'WinGet', 'Links'), P.join(local, 'pnpm'), P.join(home, '.volta', 'bin'));
  } else {
    // Where the tools' own installers put them on a Mac. A LaunchAgent has only the PATH install.sh wrote for it.
    dirs.push(P.join(home, '.claude', 'local'), P.join(home, '.bun', 'bin'), P.join(home, '.volta', 'bin'), P.join(home, '.npm-global', 'bin'),
      platform === 'darwin' ? P.join(home, 'Library', 'pnpm') : P.join(home, '.local', 'share', 'pnpm'), '/opt/homebrew/bin', '/usr/local/bin');
  }
  return [...new Set(dirs.map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean))];
}
const WIN_EXTS = ['.exe', '.cmd', '.bat'];
function which(name, envName) {
  const explicit = process.env[envName];
  if (explicit) return explicit;
  const names = WIN ? WIN_EXTS.map(ext => name + ext) : [name];
  for (const dir of searchDirs()) {
    for (const file of names) {
      const full = path.join(dir, file);
      try { fs.accessSync(full, fs.constants.X_OK); if (fs.statSync(full).isFile()) return full; } catch (_) {}
    }
  }
  return null;
}
const TOOLS = {claude: 'CLAUDE_BIN', codex: 'CODEX_BIN'};
const BIN = {claude: null, codex: null};
let looked = 0;
/* A tool installed since the bridge started, or moved by its own update, is found without starting the bridge
   again: one that is missing is looked for every fifteen seconds at most, one that has gone at once. */
export function findTools(now = Date.now(), look = which) {
  for (const name of Object.keys(TOOLS)) {
    if (!BIN[name] || fs.existsSync(BIN[name])) continue;
    launchers.delete(BIN[name]); BIN[name] = null; looked = 0;
  }
  if ((BIN.claude && BIN.codex) || now - looked < 15000) return BIN;
  looked = now;
  for (const [name, envName] of Object.entries(TOOLS)) if (!BIN[name]) BIN[name] = look(name, envName);
  return BIN;
}

/* ---------- Windows: starting a .cmd without a shell ----------
   Node refuses to start a .cmd or .bat directly (EINVAL since the 2024 argument-injection fix), and going
   through cmd.exe would put the arguments -- an empty string, JSON with quotes -- through two layers of
   quoting. npm's shims are three lines that start one script with node, so the script is read out of the
   shim and started with this same node: no shell, and the arguments arrive exactly as given. A shim that
   cannot be read that way still runs, through cmd.exe with every argument escaped for both layers. */
export function shimTarget(text, shimDir, P = path.win32) {
  const body = String(text || '');
  // "%dp0%\node_modules\pkg\bin\cli.js" (cmd-shim), or "%~dp0\..." in hand-written and older shims
  const re = /"(?:%dp0%|%~dp0)[\\/]?([^"\r\n]+?\.(?:js|mjs|cjs|exe))"/ig;
  let match, script = null, exe = null;
  while ((match = re.exec(body))) {
    const rel = match[1];
    if (/(?:^|[\\/])node\.exe$/i.test(rel)) continue;           // the shim's own copy of node, not the program
    if (/\.exe$/i.test(rel)) exe = exe || P.join(shimDir, rel); else script = script || P.join(shimDir, rel);
  }
  return script ? {kind: 'node', file: script} : exe ? {kind: 'exe', file: exe} : null;
}
export function cmdQuote(arg) {
  // First for the program's own argument parser (backslashes before a quote are doubled), then for cmd.exe.
  let s = String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  s = '"' + s + '"';
  return s.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1');
}
const launchers = new Map();
export function launcher(bin, {platform = process.platform, read = file => fs.readFileSync(file, 'utf8'), exists = file => fs.existsSync(file)} = {}) {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return {command: bin, prefix: [], shell: false};
  const P = path.win32;
  let target = null;
  try { target = shimTarget(read(bin), P.dirname(bin), P); } catch (_) {}
  if (target && exists(target.file)) return target.kind === 'node' ? {command: process.execPath, prefix: [target.file], shell: false} : {command: target.file, prefix: [], shell: false};
  return {command: bin, prefix: [], shell: true};
}
function launcherFor(bin) {
  if (!launchers.has(bin)) launchers.set(bin, launcher(bin));
  return launchers.get(bin);
}
/* Windows has no signals: kill() ends the one process, and a CLI started through a shim or cmd.exe leaves
   its children running. taskkill /T takes the whole tree. */
function killTree(child, hard) {
  if (WIN && child.pid) {
    try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {stdio: 'ignore', windowsHide: true}).on('error', () => { try { child.kill(); } catch (_) {} }); return; } catch (_) {}
  }
  try { child.kill(hard ? 'SIGKILL' : 'SIGTERM'); } catch (_) {}
}
const providers = () => { findTools(); return Object.keys(TOOLS).filter(p => BIN[p]); };

/* ---------- config: port + token, mode 600 ---------- */
let config0 = null;                     // what loadConfig() settled on, for the parts that are not handed it
const askedPort = () => { const n = Number(process.env.STYLE_CUSTOM_BRIDGE_PORT); return Number.isInteger(n) && n > 1023 && n < 65536 ? n : 0; };
function loadConfig() {
  fs.mkdirSync(SUPPORT, {recursive: true, mode: 0o700});
  fs.mkdirSync(WORK, {recursive: true, mode: 0o700});
  let config = {};
  try { config = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch (_) {}
  const port = askedPort() ? askedPort()
    : Number.isInteger(config.port) && config.port > 1023 && config.port < 65536 ? config.port : DEFAULT_PORT;
  const token = typeof config.token === 'string' && /^[A-Za-z0-9_-]{32,}$/.test(config.token) ? config.token : crypto.randomBytes(32).toString('base64url');
  const out = {port, token, version: VERSION, providers: []};
  if (typeof config.audioOut === 'string' && config.audioOut.trim()) out.audioOut = config.audioOut.trim();   // the user's own folder for baked papers, kept across restarts
  config0 = out;
  return out;
}
/* Written once the bridge listens, so what the plugin reads here is where the bridge answers; not when it says so
   already. Windows refuses (EPERM) to put a file in the place of one that is being read just then, by the plugin, by the
   installer waiting for the port or by a virus scanner: the bridge answers meanwhile, and tries again until it may. */
let wanted = '', writing = null;
function saveConfig(config) {
  config.providers = providers();
  wanted = JSON.stringify(config, null, 2) + '\n';
  return writing || (writing = writeConfig().finally(() => { writing = null; }));
}
async function writeConfig(tries = 60) {
  const tmp = CONFIG + '.' + process.pid + '.tmp', now = () => { try { return fs.readFileSync(CONFIG, 'utf8'); } catch (_) { return ''; } };
  for (let i = 1; ; i++) {
    try {
      if (now() !== wanted) { fs.writeFileSync(tmp, wanted, {mode: 0o600}); fs.renameSync(tmp, CONFIG); }
      fs.chmodSync(CONFIG, 0o600);
      return true;
    } catch (error) {
      if (i >= tries) { log({event: 'config-error', code: error.code}); try { fs.unlinkSync(tmp); } catch (_) {} return false; }
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, 25 * i)));
  }
}
/* Which install a bridge belongs to, for another one to ask at /health: made from the token, and tells nothing of it. */
const bridgeID = token => crypto.createHash('sha256').update('style-custom-bridge:' + token).digest('hex').slice(0, 16);

/* ---------- log: one line per request, never content ---------- */
function rotateLog() {
  try { if (fs.statSync(LOG).size > 5 * 1024 * 1024) fs.renameSync(LOG, LOG + '.1'); } catch (_) {}
}
function log(fields) {
  const line = [new Date().toISOString(), ...Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${String(v).replace(/\s+/g, '_').slice(0, 80)}`)].join(' ');
  try { fs.appendFileSync(LOG, line + '\n', {mode: 0o600}); } catch (_) {}
}

/* ---------- prompt rendering ---------- */
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(part => typeof part === 'string' ? part : part && part.type === 'text' ? String(part.text || '') : '').join('');
  return content == null ? '' : String(content);
}
export function render(messages) {
  const system = messages.filter(m => m.role === 'system' || m.role === 'developer').map(m => textOf(m.content)).filter(Boolean).join('\n\n');
  const turns = messages.filter(m => m.role === 'user' || m.role === 'assistant').map(m => ({role: m.role, text: textOf(m.content)}));
  let transcript;
  if (turns.length === 1 && turns[0].role === 'user') transcript = turns[0].text;
  else {
    transcript = turns.map(t => `[${t.role === 'user' ? 'User' : 'Assistant'}]\n${t.text}`).join('\n\n')
      + '\n\n[Reply as the Assistant to the last User turn above. Write only the reply.]';
  }
  return {system, transcript};
}
/* Images ride on the last user turn only, as OpenAI's content parts:
   {type: 'image_url', image_url: {url: 'data:image/png;base64,…'}}. Only data: URLs are taken -- the bridge
   never fetches an address for anyone -- and one that is not an image this can pass on is counted, so the
   request is refused rather than answered by a model that never saw the picture. */
const IMAGE_URL_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;
export function imagesOf(messages) {
  const last = [...(Array.isArray(messages) ? messages : [])].reverse().find(m => m && m.role === 'user');
  const images = []; let rejected = 0;
  if (!last || !Array.isArray(last.content)) return {images, rejected};
  for (const part of last.content) {
    if (!part || part.type !== 'image_url') continue;
    const url = String(part.image_url && typeof part.image_url === 'object' ? part.image_url.url || '' : part.image_url || '');
    const match = url.length <= MAX_IMAGE_CHARS ? IMAGE_URL_RE.exec(url) : null;
    if (!match || images.length >= MAX_IMAGES) { rejected++; continue; }
    images.push({mediaType: match[1], data: match[2]});
  }
  return {images, rejected};
}
export function route(model, known = null) {
  const m = String(model || '').trim().toLowerCase();
  // 'chatgpt' and 'codex' mean the account's own default model; a name (gpt-5.2-codex, o3) is handed to codex -m.
  if (/^(chatgpt|codex|gpt|o\d)/.test(m)) return {provider: 'codex', claudeModel: null, codexModel: /^(chatgpt|codex)$/.test(m) || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(m) ? null : m};
  if (/^(sonnet|opus|haiku|fable)$/.test(m) || /^claude-[a-z0-9.-]+$/.test(m)) return {provider: 'claude', claudeModel: m, codexModel: null};
  // Any other name that Codex's own list carries (codexModels) is one of its models.
  if (Array.isArray(known) && SLUG_RE.test(m) && known.some(entry => entry && entry.id === m)) return {provider: 'codex', claudeModel: null, codexModel: m};
  return {provider: 'claude', claudeModel: 'sonnet', codexModel: null};         // 'claude', '', anything else
}
/* How hard the model thinks. One scale for both accounts; each CLI is given the nearest word it knows:
   Claude Code has no "minimal" and Codex has no "max". Anything else means "not said": the CLI's own default. */
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export const effortOf = value => { const e = String(value == null ? '' : value).trim().toLowerCase(); return EFFORTS.includes(e) ? e : null; };
export const claudeEffort = effort => effort === 'minimal' ? 'low' : effort || null;
/* Codex: the level asked for when the model takes it, else the nearest one it takes below (else its lowest).
   supported comes from Codex's own list; without it "max" goes as "xhigh". Nothing asked
   for and no fallback: null, and Codex is given no level, so it thinks as its own list says the model does. */
export const codexEffort = (effort, fallback = null, supported = null) => {
  const want = effort || fallback;
  if (!want) return null;
  const levels = Array.isArray(supported) ? EFFORTS.filter(level => supported.includes(level)) : [];
  if (!levels.length) return want === 'max' ? 'xhigh' : want;
  if (levels.includes(want)) return want;
  const below = levels.filter(level => EFFORTS.indexOf(level) < EFFORTS.indexOf(want));
  return below.length ? below[below.length - 1] : levels[0];
};
/* What a request that names no level gets from Codex: STYLE_CUSTOM_BRIDGE_CODEX_EFFORT when it is set, else
   nothing, so each model thinks at its own default level, the one Codex's own list gives it (default_reasoning_level). */
export const codexOwnEffort = (env = process.env) => {
  const set = String(env && env.STYLE_CUSTOM_BRIDGE_CODEX_EFFORT || '').trim().toLowerCase();
  return /^(minimal|low|medium|high|xhigh)$/.test(set) ? set : null;
};

/* ---------- Codex's own list of models ----------
   Codex keeps the models the signed-in ChatGPT account may use in $CODEX_HOME/models_cache.json, fetched and
   refreshed by Codex itself. The bridge only reads it, for two things: the names the settings offer
   (GET /v1/models) and the reasoning levels each model takes, with the one it thinks at by default. A missing, unreadable or unfamiliar file
   means no list: the account's default model, with max asked as xhigh. Nothing else in the file is used or passed on. */
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_CODEX_MODELS = 40;
export function codexHome(env = process.env, home = HOME) { return env.CODEX_HOME || path.join(home, '.codex'); }
export function parseCodexModels(text) {
  let json;
  try { json = JSON.parse(String(text || '')); } catch (_) { return []; }
  const list = json && Array.isArray(json.models) ? json.models : [];
  const seen = new Map();
  list.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return;
    const id = typeof entry.slug === 'string' ? entry.slug.trim().toLowerCase() : '';
    // Only what Codex itself offers in its picker: "hide" is for retired and internal models.
    if (!SLUG_RE.test(id) || seen.has(id) || (entry.visibility !== undefined && entry.visibility !== 'list')) return;
    const shown = typeof entry.display_name === 'string' ? entry.display_name.trim() : '';
    const name = shown && shown.length <= 80 && !/[\u0000-\u001f\u007f]/.test(shown) ? shown : id;
    const levels = (Array.isArray(entry.supported_reasoning_levels) ? entry.supported_reasoning_levels : [])
      .map(level => String(level && typeof level === 'object' ? level.effort : level).trim().toLowerCase());
    const own = entry.default_reasoning_level;
    const defaultLevel = String(own && typeof own === 'object' ? own.effort : own == null ? '' : own).trim().toLowerCase();
    seen.set(id, {id, name, efforts: EFFORTS.filter(level => levels.includes(level)), defaultEffort: EFFORTS.includes(defaultLevel) ? defaultLevel : null,
      order: Number.isFinite(entry.priority) ? entry.priority : Number.MAX_SAFE_INTEGER, index});
  });
  return [...seen.values()].sort((a, b) => a.order - b.order || a.index - b.index).slice(0, MAX_CODEX_MODELS).map(({id, name, efforts, defaultEffort}) => ({id, name, efforts, defaultEffort}));
}
/* Only the command line's own cache: the bridge runs the codex command, and a desktop app's cache
   (models_cache.<client>.json) may be another account's. */
let codexMemo = {file: null, mtime: -1, size: -1, models: []};
export function codexModels(dir = codexHome(), fsx = fs) {
  try {
    const file = path.join(dir, 'models_cache.json'), stat = fsx.statSync(file);
    if (!stat.isFile()) return [];
    if (codexMemo.file === file && codexMemo.mtime === stat.mtimeMs && codexMemo.size === stat.size) return codexMemo.models;
    // Each model's instructions are in the file too (about 600 kB): read whole once, kept until the file changes.
    const models = stat.size <= 16 * 1024 * 1024 ? parseCodexModels(fsx.readFileSync(file, 'utf8')) : [];
    codexMemo = {file, mtime: stat.mtimeMs, size: stat.size, models};
    return models;
  } catch (_) { return []; }
}
/* What a failed Codex run said about itself. Before it asks anything, Codex prints its settings ("reasoning effort:
   max") and then the whole question to stderr; each failure after that is a line of its own, "ERROR: …" (in older
   versions after the time in brackets). So only those lines count, and a word in the paper or in the settings
   ('max', "rate limit", "OAuth") never reads as the failure. A run that stopped before printing the question (its
   settings refused, as an older Codex refuses a level it does not know) printed no paper, and all it printed counts. */
export const CODEX_ASK_END = '(Answer directly in plain text. Do not use any tools.)';
const CODEX_ERROR_LINE = /^(?:\[[^\]\n]*\]\s*)?ERROR:/;
export function codexErrors(stderr) {
  const text = String(stderr || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  const end = text.lastIndexOf(CODEX_ASK_END);
  const lines = (end < 0 ? text : text.slice(end + CODEX_ASK_END.length)).split(/\r?\n/).map(line => line.trim()).filter(line => CODEX_ERROR_LINE.test(line));
  return lines.length || end >= 0 ? lines.join('\n') : text;
}
/* A model that does not take a level says so and stops; the same question one level lower is what was meant.
   The next level to try, or null when the failure was something else: only the API's parameter (reasoning.effort)
   or the level in quotes (the API's 'max', an older Codex's `max`) in what Codex said about the failure counts. */
export const lowerCodexEffort = (level, stderr) =>
  (level === 'max' || level === 'xhigh') && /reasoning\.effort|[`'"](?:max|xhigh)[`'"]/i.test(codexErrors(stderr)) ? (level === 'max' ? 'xhigh' : 'high') : null;
/* GET /v1/models: the aliases each signed-in CLI answers to and the models Codex's own list names, with
   the name to show and the levels each takes, and the level each thinks at when none is asked for,
   when the list gives one the bridge knows. */
export function modelEntries(bins, codexList = []) {
  const data = [];
  if (bins && bins.claude) data.push(...['claude', 'sonnet', 'opus', 'haiku', 'fable'].map(id => ({id, object: 'model', owned_by: 'claude-account'})));
  if (bins && bins.codex) {
    data.push({id: 'chatgpt', object: 'model', owned_by: 'chatgpt-account'});
    for (const model of Array.isArray(codexList) ? codexList : []) {
      if (!model || data.some(entry => entry.id === model.id)) continue;
      data.push({id: model.id, object: 'model', owned_by: 'chatgpt-account', name: model.name, reasoning_efforts: model.efforts,
        ...(model.defaultEffort ? {default_reasoning_effort: model.defaultEffort} : {})});
    }
  }
  return data;
}

/* ---------- queue: at most MAX_CONCURRENT CLI processes ---------- */
let running = 0;
const waiting = [];
function acquire(ticket) {
  return new Promise((resolve, reject) => {
    if (running < MAX_CONCURRENT) { running++; resolve(); return; }
    if (waiting.length >= MAX_QUEUE) { reject(Object.assign(new Error('busy'), {status: 503})); return; }
    const entry = {resolve, reject, ticket};
    waiting.push(entry);
    ticket.onAbort(() => { const i = waiting.indexOf(entry); if (i >= 0) { waiting.splice(i, 1); reject(Object.assign(new Error('aborted'), {status: 499})); } });
  });
}
function release() {
  const next = waiting.shift();
  if (next) next.resolve(); else running--;
}

/* ---------- child process with an inactivity timer ---------- */
/* The account, not a key or a parent session: drop anything that would make the
   CLI use an API key, think it runs inside another agent, or load its plugins. */
/* Two of Claude Code's own names are the person's and stay: where Git Bash is, which Claude Code asks for on
   Windows when it is not in its usual folder, and the account's long-lived sign-in (claude setup-token) -- unless the
   bridge was started inside another agent, whose sign-in that would be. */
export function cleanEnv(from = process.env) {
  const env = {}, kept = from.CLAUDECODE ? /^CLAUDE_CODE_GIT_BASH_PATH$/i : /^CLAUDE_CODE_(GIT_BASH_PATH|OAUTH_TOKEN)$/i;
  for (const [k, v] of Object.entries(from)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PLUGIN|CLAUDE_AGENT|ANTHROPIC_|OPENAI_API_KEY|CODEX_COMPANION|MCP_)/.test(k) && !kept.test(k)) continue;
    env[k] = v;
  }
  return env;
}
function runChild(bin, args, {stdin, ticket, onStdout, env}) {
  return new Promise(resolve => {
    let child;
    try {
      const how = launcherFor(bin), options = {cwd: WORK, stdio: ['pipe', 'pipe', 'pipe'], env: {...cleanEnv(), ...env}, windowsHide: true};
      if (how.shell) {
        // The last resort for a .cmd that is not an npm shim: one command line, quoted here and passed on untouched.
        const line = [cmdQuote(how.command), ...args.map(cmdQuote)].join(' ');
        child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], {...options, windowsVerbatimArguments: true});
      } else child = spawn(how.command, [...how.prefix, ...args], options);
    } catch (error) { resolve({code: -1, spawnError: String(error && error.code || error), stderr: ''}); return; }
    let stderr = '', done = false, quiet = null, killedFor = null;
    const kill = reason => {
      if (done) return; killedFor = killedFor || reason;
      killTree(child, false);
      setTimeout(() => { if (!done) killTree(child, true); }, 3000).unref();
    };
    const arm = () => { clearTimeout(quiet); quiet = setTimeout(() => kill('timeout'), QUIET_MS); };
    arm();
    const off = ticket.onAbort(() => kill('client'));
    child.stdout.on('data', chunk => { arm(); onStdout && onStdout(chunk); });
    // Kept in memory for classification only, and its end, where the failure is: codex prints the whole question first.
    child.stderr.on('data', chunk => { arm(); stderr = (stderr + chunk).slice(-STDERR_KEEP); });
    child.on('error', error => { if (!done) { done = true; clearTimeout(quiet); off(); resolve({code: -1, spawnError: String(error && error.code || error), stderr}); } });
    child.on('close', (code, signal) => { if (done) return; done = true; clearTimeout(quiet); off(); resolve({code, signal, killedFor, stderr}); });
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

const STDERR_KEEP = 65536;
const LIMIT_RE = /usage limit|rate[ _-]?limit|limit reached|too many requests|\b429\b|quota|overloaded|out of (?:credits|extra usage)/i;
const AUTH_RE = /not logged in|please run \/login|invalid api key|authentication|unauthori[sz]ed|oauth|log ?in again|\b401\b/i;
function classify(text) {
  if (LIMIT_RE.test(text)) return 'limit';
  if (AUTH_RE.test(text)) return 'auth';
  return 'error';
}

/* The command line for one Claude answer. Tools, MCP servers, slash commands, settings and the saved session are
   all off; --effort and the stream-json input (which is how an image gets in) are added only when asked for. */
export function claudeArgs({claudeModel = 'sonnet', effort = null, sysFile = null, images = false} = {}) {
  const args = ['-p', '--model', claudeModel || 'sonnet',
    '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
    '--tools', '', '--setting-sources', '', '--settings', '{"autoMemoryEnabled":false}',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--disable-slash-commands', '--no-session-persistence',
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none'];
  if (effort) args.push('--effort', effort);
  if (images) args.push('--input-format', 'stream-json');
  if (sysFile) args.push('--system-prompt-file', sysFile);
  return args;
}
/* What goes to Claude's stdin: the transcript as it is, or -- with images -- one stream-json user message
   holding the pictures and then the transcript. */
export function claudeInput(transcript, images = []) {
  if (!images.length) return transcript;
  return JSON.stringify({type: 'user', message: {role: 'user', content: [
    ...images.map(image => ({type: 'image', source: {type: 'base64', media_type: image.mediaType, data: image.data}})),
    {type: 'text', text: transcript}]}}) + '\n';
}
// A Claude Code from before --effort existed stops at the flag: "error: unknown option '--effort'".
const OLD_EFFORT_RE = /(?:unknown|unrecognized|unexpected)[^\n]*--effort/i;
/* Claude: streamed text deltas. Resolves {ok, text, reason}. onText(piece) for each delta. */
async function runClaude({system, transcript, claudeModel, effort = null, images = [], ticket, onText}) {
  if (!BIN.claude) return {ok: false, reason: 'missing', text: ''};
  let sysFile = null;
  if (system) {
    sysFile = path.join(os.tmpdir(), `scb-sys-${process.pid}-${crypto.randomBytes(6).toString('hex')}.txt`);
    fs.writeFileSync(sysFile, system, {mode: 0o600});
  }
  const once = async level => {
    let text = '', buffer = '', failure = null, finalText = '';
    const handle = line => {
      if (!line.trim()) return;
      let event; try { event = JSON.parse(line); } catch (_) { return; }
      if (event.type === 'stream_event') {
        const e = event.event;
        if (e && e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta' && e.delta.text) { text += e.delta.text; onText(e.delta.text); }
      } else if (event.type === 'assistant' && event.error) {
        failure = failure || classify(String(event.error));
      } else if (event.type === 'rate_limit_event' && event.rate_limit_info && event.rate_limit_info.status === 'rejected') {
        failure = failure || 'limit';
      } else if (event.type === 'result') {
        if (event.is_error || (event.subtype && event.subtype !== 'success')) failure = failure || classify(String(event.result || '') + ' ' + String(event.api_error_status || '') + ' ' + String(event.subtype || ''));
        else if (typeof event.result === 'string') finalText = event.result;
      }
    };
    const result = await runChild(BIN.claude, claudeArgs({claudeModel, effort: level, sysFile, images: images.length > 0}), {stdin: claudeInput(transcript, images), ticket, onStdout: chunk => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n'); buffer = lines.pop();
      for (const line of lines) handle(line);
    }});
    if (buffer) handle(buffer);
    // Partial messages were off or lost: the whole answer is in the result line.
    if (!text && finalText && !failure) { text = finalText; onText(finalText); }
    if (result.killedFor) return {ok: false, reason: result.killedFor, text};
    if (result.spawnError) return {ok: false, reason: 'missing', text};
    if (failure) return {ok: false, reason: failure, text};
    if (result.code !== 0) return {ok: false, reason: classify(result.stderr) === 'error' ? 'exit' + result.code : classify(result.stderr), text, stderr: result.stderr};
    if (!text.trim()) return {ok: false, reason: 'empty', text};
    return {ok: true, text};
  };
  try {
    const level = claudeEffort(effort) || claudeEffort(effortOf(process.env.STYLE_CUSTOM_BRIDGE_CLAUDE_EFFORT));
    let result = await once(level);
    // An older Claude Code refuses the flag before it answers anything: the same question once more, without it.
    if (!result.ok && level && !result.text && OLD_EFFORT_RE.test(result.stderr || '') && !ticket.aborted) result = await once(null);
    return {ok: result.ok, reason: result.reason, text: result.text};
  } finally {
    if (sysFile) fs.rm(sysFile, {force: true}, () => {});
  }
}

/* Codex: one piece, read from the -o file. Tools are off and fail closed. */
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'image_generation',
  'multi_agent', 'plugins', 'view_image', 'hooks', 'in_app_browser', 'skill_mcp_dependency_install', 'tool_suggest', 'code_mode_host', 'goals', 'sleep_tool',
  'skill_search'];
/* The command line for one Codex answer. A named model goes to -m; each image is its own -i, closed by the
   option after it (--image takes a list, and would otherwise swallow the "-" that means "the prompt is on stdin").
   No level: model_reasoning_effort is left out, and Codex thinks at the model's own default level. */
export function codexArgs({out, effort = null, codexModel = null, imageFiles = []} = {}) {
  return ['exec', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--ephemeral',
    '-s', 'read-only', '--color', 'never', ...(codexModel ? ['-m', codexModel] : []), ...CODEX_OFF.flatMap(f => ['--disable', f]),
    '-c', 'skills.include_instructions=false', '-c', 'skills.bundled.enabled=false', '-c', 'web_search="disabled"', ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    ...imageFiles.flatMap(file => ['-i', file]), '-o', out, '-'];
}
const IMAGE_EXT = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif'};
async function runCodex({system, transcript, effort = null, codexModel = null, images = [], ticket}) {
  if (!BIN.codex) return {ok: false, reason: 'missing', text: ''};
  /* What the model takes, from Codex's own list. The account's default model is not named there, so its levels are
     not known: max is asked as xhigh, and a refusal steps down below. A request that names no
     level is asked with none: the model's own default, unless STYLE_CUSTOM_BRIDGE_CODEX_EFFORT says one. */
  const listed = codexModel ? codexModels().find(model => model.id === codexModel) : null;
  const supported = listed ? listed.efforts : null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scb-codex-'));
  const out = path.join(dir, 'answer.txt');
  const own = codexOwnEffort();
  const prompt = (system ? `Follow these instructions:\n${system}\n\n---\n\n` : '')
    + transcript + '\n\n' + CODEX_ASK_END;
  const once = async level => {
    try { fs.rmSync(out, {force: true}); } catch (_) {}
    const result = await runChild(BIN.codex, codexArgs({out, effort: level, codexModel, imageFiles}), {stdin: prompt, ticket});
    let text = '';
    try { text = fs.readFileSync(out, 'utf8'); } catch (_) {}
    if (result.killedFor) return {ok: false, reason: result.killedFor, text: ''};
    if (result.spawnError) return {ok: false, reason: 'missing', text: ''};
    const said = codexErrors(result.stderr);
    if (result.code !== 0) return {ok: false, reason: classify(said) === 'error' ? 'exit' + result.code : classify(said), text: '', stderr: result.stderr};
    if (!text.trim()) return {ok: false, reason: 'empty', text: ''};
    return {ok: true, text: text.trim()};
  };
  let imageFiles = [];
  try {
    // The pictures are files only for as long as the answer takes, in the folder that is removed below.
    imageFiles = images.map((image, i) => { const file = path.join(dir, `image-${i + 1}.${IMAGE_EXT[image.mediaType] || 'png'}`); fs.writeFileSync(file, Buffer.from(image.data, 'base64'), {mode: 0o600}); return file; });
    let level = codexEffort(effort, own, supported);
    let result = await once(level);
    // max, then xhigh, then high: at most two more tries, and only when Codex said the level was the trouble.
    for (let steps = 0, next; !result.ok && steps < 2 && !ticket.aborted && (next = lowerCodexEffort(level, result.stderr)); steps++) {
      level = next;
      result = await once(level);
    }
    return {ok: result.ok, reason: result.reason, text: result.text};
  } finally {
    fs.rm(dir, {recursive: true, force: true}, () => {});
  }
}

/* ---------- HTTP ---------- */
function sendJSON(res, status, body, headers = {}) {
  if (res.headersSent) { try { res.end(); } catch (_) {} return; }
  const data = JSON.stringify(body);
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(data), ...headers});
  res.end(data);
}
const fail = (res, status, message, type = 'invalid_request_error') => sendJSON(res, status, {error: {message, type}});

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
/* A web page always sends an http(s) Origin with a POST; Zotero's privileged
   requests send none (or "null"). Any web origin is refused outright, before the
   token is even looked at, and OPTIONS (CORS preflight) is never answered. */
function originKind(origin) {
  if (origin === undefined) return 'none';
  const o = String(origin).trim().toLowerCase();
  if (o === 'null') return 'null';
  if (/^(chrome|resource|moz-extension|zotero):/.test(o)) return 'app';
  return 'web';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', chunk => { size += chunk.length; if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), {status: 413})); req.destroy(); } else parts.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function ticketFor(res) {
  const handlers = new Set(); let aborted = false;
  res.on('close', () => { if (!res.writableFinished) { aborted = true; for (const h of [...handlers]) h(); } });
  return {
    get aborted() { return aborted; },
    onAbort(fn) { if (aborted) { fn(); return () => {}; } handlers.add(fn); return () => handlers.delete(fn); }
  };
}

const label = provider => provider === 'codex' ? 'chatgpt' : 'claude';

async function completions(req, res, config, started, meta) {
  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (error) { meta.status = error.status || 400; return fail(res, meta.status, error.status === 413 ? 'Request body too large' : 'Body must be JSON'); }
  const messages = Array.isArray(body && body.messages) ? body.messages.filter(m => m && typeof m === 'object') : [];
  if (!messages.some(m => m.role === 'user')) { meta.status = 400; return fail(res, 400, 'messages must include a user message'); }
  const {system, transcript} = render(messages);
  meta.inChars = system.length + transcript.length;
  if (meta.inChars > MAX_PROMPT_CHARS) { meta.status = 413; return fail(res, 413, 'Prompt too long'); }
  const {images, rejected} = imagesOf(messages);
  if (rejected) { meta.status = 400; return fail(res, 400, `Images must be data: URLs of a PNG, JPEG, WebP or GIF, at most ${MAX_IMAGES} of them`); }
  const stream = body.stream === true;
  const {provider: first, claudeModel, codexModel} = route(body.model, BIN.codex ? codexModels() : null);
  const effort = effortOf(body.reasoning_effort !== undefined ? body.reasoning_effort : body.effort);
  meta.stream = stream; meta.model = first === 'codex' ? codexModel || 'chatgpt' : claudeModel;
  if (effort) meta.effort = effort;
  if (images.length) meta.images = images.length;

  const ticket = ticketFor(res);
  const id = 'chatcmpl-' + crypto.randomBytes(9).toString('base64url');
  const created = Math.floor(Date.now() / 1000);
  let headersOut = false, outChars = 0;
  const chunk = (provider, delta, finish = null) => `data: ${JSON.stringify({id, object: 'chat.completion.chunk', created, model: label(provider), choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`;
  const openStream = provider => {
    if (headersOut) return; headersOut = true;
    res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'x-bridge-provider': provider, 'x-bridge-version': VERSION, 'X-Accel-Buffering': 'no'});
    res.write(chunk(provider, {role: 'assistant'}));
  };

  try {
    try { await acquire(ticket); } catch (error) { meta.status = error.status; if (error.status === 503) fail(res, 503, 'Bridge is busy; try again shortly', 'server_busy'); return; }
    meta.queuedMs = Date.now() - started;
    try {
      let provider = first, result;
      const attempts = [];
      if (provider === 'claude') {
        result = await runClaude({system, transcript, claudeModel, effort, images, ticket, onText: piece => {
          if (!meta.firstMs) meta.firstMs = Date.now() - started;
          outChars += piece.length;
          if (stream) { openStream('claude'); res.write(chunk('claude', {content: piece})); }
        }});
        attempts.push('claude:' + (result.ok ? 'ok' : result.reason));
        // Fall back only when nothing has reached the client yet and the client is still there.
        if (!result.ok && !headersOut && !ticket.aborted && BIN.codex && result.reason !== 'client') provider = 'codex';
      }
      if (provider === 'codex') {
        // Not opened before the answer exists, so a failure can still be a real HTTP error.
        result = await runCodex({system, transcript, effort, codexModel, images, ticket});
        attempts.push('codex:' + (result.ok ? 'ok' : result.reason));
        if (result.ok) {
          meta.firstMs = Date.now() - started; outChars = result.text.length;
          if (stream && !ticket.aborted) { openStream('codex'); res.write(chunk('codex', {content: result.text})); }
        }
      }
      meta.provider = provider; meta.attempts = attempts.join(',');
      if (ticket.aborted) { meta.status = 499; return; }
      if (stream) {
        if (!headersOut) {
          // Nothing was ever sent: a real HTTP error is still possible.
          meta.status = attempts.every(a => /limit/.test(a)) ? 429 : 502;
          return fail(res, meta.status, meta.status === 429 ? 'Usage limit reached on every account' : 'No account could answer', meta.status === 429 ? 'rate_limit' : 'upstream_error');
        }
        if (result.ok) { res.write(chunk(provider, {}, 'stop')); res.write('data: [DONE]\n\n'); meta.status = 200; }
        else { res.write(`data: ${JSON.stringify({error: {message: 'The answer stopped early', type: 'upstream_error'}})}\n\n`); meta.status = 206; }
        res.end();
        return;
      }
      if (!result.ok) {
        meta.status = attempts.every(a => /limit/.test(a)) ? 429 : 502;
        return fail(res, meta.status, meta.status === 429 ? 'Usage limit reached on every account' : 'No account could answer', meta.status === 429 ? 'rate_limit' : 'upstream_error');
      }
      meta.status = 200;
      sendJSON(res, 200, {id, object: 'chat.completion', created, model: label(provider),
        choices: [{index: 0, message: {role: 'assistant', content: result.text}, finish_reason: 'stop'}],
        usage: {prompt_tokens: 0, completion_tokens: 0, total_tokens: 0}}, {'x-bridge-provider': provider, 'x-bridge-version': VERSION});
    } finally { release(); }
  } finally {
    meta.outChars = outChars;
  }
}

/* ---------- read-aloud voices ---------- */
let speech = null;
async function speechModule() {
  if (speech) return speech;
  if (!fs.existsSync(path.join(TTS_DIR, 'speech.mjs'))) return null;
  const mod = await import(pathToFileURL(path.join(TTS_DIR, 'speech.mjs')).href);
  if (!(await mod.installed(TTS_DIR))) return null;
  speech = {mod, engine: mod.create(TTS_DIR)};
  return speech;
}
async function voices(res, meta) {
  const s = await speechModule().catch(() => null);
  meta.status = 200;
  if (!s) return sendJSON(res, 200, {available: false, models: []});
  const models = await s.engine.list().catch(() => []);
  return sendJSON(res, 200, {available: models.length > 0, models, bake: {out: audioOut(), busy: baker ? baker.busy : false}});
}

/* ---------- baking a whole paper into an audiobook ---------- */
/* Where the finished m4b lands. A sync folder by preference, so it is on the phone by the time the car
   starts; `"audioOut"` in bridge.json overrides it. */
/* What a client is told when the read-aloud voices are missing: the installer of the system the bridge runs
   on. install.ps1 adds the voices unless it was given -NoVoices; install.sh is macOS's. The plugin says it in
   the reader's language, with the same command, from the 501's type. */
export function noVoicesMessage(platform = process.platform) {
  return 'Read-aloud voices are not installed; run ' + (platform === 'win32'
    ? 'powershell -ExecutionPolicy Bypass -File bridge\\install.ps1 (without -NoVoices)'
    : 'bridge/install.sh');
}

function audioOut() {
  const asked = process.env.STYLE_CUSTOM_BRIDGE_AUDIO_OUT || (config0 && config0.audioOut);
  if (asked) return String(asked).replace(/^~(?=[\\/]|$)/, HOME);
  const synced = MAC ? [path.join(HOME, 'Dropbox'), path.join(HOME, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')]
    : [path.join(HOME, 'Dropbox'), process.env.OneDrive, path.join(HOME, 'OneDrive'), path.join(HOME, 'iCloudDrive')].filter(Boolean);
  for (const base of synced) {
    if (fs.existsSync(base)) return path.join(base, '논문 음성');
  }
  return path.join(HOME, 'Music', '논문 음성');
}

/* ---------- somebody listening comes before a bake ----------
   One ONNX session, one machine: while a paper is being baked the Mac has nothing left over, so a
   sentence the reader in Zotero asks for queues behind the bake and arrives many seconds late -- and
   the bake blocks even the bridge's answer about which voices exist, which is how the local voices
   went missing from the voice menu. So a live sentence marks the bridge as being listened to, and the
   bake waits between pieces until the listening stops. It resumes by itself; nothing is lost. */
const LIVE_QUIET = 45000;
let lastLive = 0;
function listening() { return Date.now() - lastLive < LIVE_QUIET; }
async function standAside() { while (listening()) await new Promise(resolve => setTimeout(resolve, 500)); }

let baker = null;
async function bakerFor() {
  if (baker) return baker;
  const s = await speechModule().catch(() => null);
  if (!s) return null;
  const {createBaker} = await import(pathToFileURL(path.join(TTS_DIR, 'book.mjs')).href);
  // ffmpeg is looked for where winget, scoop and the rest put it too: the PATH the bridge was started with may be older.
  baker = createBaker({speech: s.engine, outDir: audioOut(), tmpDir: BAKE_TMP, log, waitFor: standAside, ...(MAC ? {} : {afconvert: () => which('ffmpeg', 'FFMPEG_BIN')})});
  return baker;
}

/* POST /v1/audio/book {title, chapters:[{title,text}], lang, voice, model, speed, tags}
   -> {id, state, total}. The bake runs on after the answer; its text is never logged. */
async function bakeStart(req, res, meta) {
  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (error) { meta.status = error.status || 400; return fail(res, meta.status, 'Body must be JSON'); }
  const chapters = Array.isArray(body && body.chapters) ? body.chapters : [];
  const chars = chapters.reduce((n, c) => n + String(c && c.text || '').length + String(c && c.title || '').length, 0);
  if (!chars) { meta.status = 400; return fail(res, 400, 'Nothing to say'); }
  if (chars > MAX_BOOK_CHARS) { meta.status = 413; return fail(res, 413, 'Paper too long to bake in one file'); }
  const made = await bakerFor();
  if (!made) { meta.status = 501; return fail(res, 501, noVoicesMessage(), 'not_installed'); }
  meta.inChars = chars;
  try {
    const job = made.start({
      title: body.title, chapters, tags: body.tags, marks: body.marks,
      lang: String(body.lang || 'en'), voice: String(body.voice || ''), model: String(body.model || ''),
      rate: Number(body.speed) || 1
    });
    meta.status = 202;
    log({bake: job.id, start: job.total, chars});
    return sendJSON(res, 202, {...job, out: audioOut()});
  } catch (error) {
    meta.status = error.status || 500;
    return fail(res, meta.status, String(error && error.message || 'Bake failed'), meta.status === 500 ? 'server_error' : 'invalid_request_error');
  }
}

/* GET /v1/audio/book[/<id>] -> one job, or every job this run remembers. */
async function bakeShow(res, meta, id, title = '') {
  const made = await bakerFor();
  meta.status = 200;
  if (!made) return sendJSON(res, 200, id ? {error: {message: 'Read-aloud voices are not installed', type: 'not_installed'}} : {jobs: []});
  // ?title= asks two more things: is this paper already in the folder, and is one being made for it now.
  if (!id) return sendJSON(res, 200, {jobs: made.list(), out: audioOut(), busy: made.busy, have: title ? made.made(title) : null});
  const job = made.get(id);
  if (!job) { meta.status = 404; return fail(res, 404, 'No such bake', 'not_found'); }
  return sendJSON(res, 200, job);
}

async function bakeStop(res, meta, id) {
  const made = await bakerFor();
  const job = made && made.cancel(id);
  if (!job) { meta.status = 404; return fail(res, 404, 'No such bake', 'not_found'); }
  meta.status = 200;
  return sendJSON(res, 200, job);
}
/* {input, lang, voice, speed} -> audio/wav. Text is never logged, only its length and the time taken. */
async function speak(req, res, meta) {
  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (error) { meta.status = error.status || 400; return fail(res, meta.status, 'Body must be JSON'); }
  const input = String(body && body.input || '').replace(/\s+/g, ' ').trim();
  if (!input) { meta.status = 400; return fail(res, 400, 'Nothing to say'); }
  if (input.length > MAX_SPEECH_CHARS) { meta.status = 413; return fail(res, 413, 'Text too long for one request'); }
  const s = await speechModule().catch(() => null);
  if (!s) { meta.status = 501; return fail(res, 501, noVoicesMessage(), 'not_installed'); }
  const ticket = ticketFor(res);
  meta.inChars = input.length;
  lastLive = Date.now();
  try {
      const {audio, seconds} = await s.engine.say({model: String(body.model || ''), text: input, lang: String(body.lang || 'en').toLowerCase().split(/[-_]/)[0], voice: String(body.voice || ''), rate: Number(body.speed) || 1});
    lastLive = Date.now();                       // from the end of the sentence, not its start
    if (ticket.aborted) { meta.status = 499; return; }
    meta.status = 200; meta.audioMs = Math.round(seconds * 1000);
    res.writeHead(200, {'Content-Type': 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'no-store', 'x-audio-seconds': seconds.toFixed(3)});
    res.end(audio);
  } catch (error) {
    meta.status = 500; meta.error = String(error && error.message || error).slice(0, 60);
    fail(res, 500, 'Speech failed', 'server_error');
  }
}

async function handle(req, res, config, started, meta) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || (/:\d+$/.test(host) && Number(host.split(':').pop()) !== config.port)) { meta.status = 403; return fail(res, 403, 'Host not allowed', 'forbidden'); }
  if (meta.origin === 'web') { meta.status = 403; return fail(res, 403, 'Browser requests are not allowed', 'forbidden'); }
  // A tool found or gone since bridge.json was written is told there too.
  if (providers().join() !== config.providers.join()) saveConfig(config);
  if (req.method === 'GET' && meta.path === '/health') { meta.status = 200; return sendJSON(res, 200, {ok: true, version: VERSION, providers: providers(), id: bridgeID(config.token)}); }
  const auth = String(req.headers.authorization || '');
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!given || !safeEqual(given, config.token)) { meta.status = 401; return fail(res, 401, 'Missing or wrong bearer token', 'authentication_error'); }
  if (req.method === 'GET' && meta.path === '/v1/models') {
    meta.status = 200;
    return sendJSON(res, 200, {object: 'list', data: modelEntries(BIN, BIN.codex ? codexModels() : [])});
  }
  if (req.method === 'POST' && meta.path === '/v1/chat/completions') return completions(req, res, config, started, meta);
  if (req.method === 'GET' && meta.path === '/v1/audio/voices') return voices(res, meta);
  if (req.method === 'POST' && meta.path === '/v1/audio/speech') return speak(req, res, meta);
  if (req.method === 'POST' && meta.path === '/v1/audio/book') return bakeStart(req, res, meta);
  const bake = /^\/v1\/audio\/book(?:\/([0-9a-f]{4,32}))?$/.exec(meta.path);
  if (bake && req.method === 'GET') {
    let title = '';
    try { title = new URL(req.url, 'http://127.0.0.1').searchParams.get('title') || ''; } catch (_) {}
    return bakeShow(res, meta, bake[1] || '', title.slice(0, 300));
  }
  if (bake && req.method === 'DELETE' && bake[1]) return bakeStop(res, meta, bake[1]);
  meta.status = 404; fail(res, 404, 'Not found', 'not_found');
}

function createServer(config) {
  return http.createServer(async (req, res) => {
    const started = Date.now();
    const meta = {method: req.method, path: (req.url || '').split('?')[0].slice(0, 40), origin: originKind(req.headers.origin)};
    try { await handle(req, res, config, started, meta); }
    catch (_) { meta.status = 500; fail(res, 500, 'Bridge error', 'server_error'); }
    finally {
      if (meta.status === undefined) meta.status = res.headersSent ? res.statusCode : 499;
      if (!(meta.path === '/health' && meta.status === 200)) log({...meta, ms: Date.now() - started});   // probes stay out of the log
    }
  });
}

/* Whose bridge answers on a port: this install's own, another person's on the same computer, or none. */
function bridgeAt(port, id) {
  return new Promise(resolve => {
    const req = http.get({host: '127.0.0.1', port, path: '/health', timeout: 2000, agent: false}, res => {
      let body = '';
      res.on('data', chunk => { body = (body + chunk).slice(0, 4000); });
      res.on('end', () => {
        let said = null;
        try { said = JSON.parse(body); } catch (_) {}
        // An older bridge names no install: taken for this one, still on its way out after an update.
        resolve(said && said.ok === true && Array.isArray(said.providers) ? (!said.id || said.id === id ? 'mine' : 'other') : 'none');
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve('none'));
  });
}
/* The port of bridge.json (47823 at first), and the next free one when another program has it, another person's bridge
   on this computer has it, or Windows keeps it to itself (Hyper-V and WSL reserve blocks of ports: EACCES). This same
   install already answering there ends this start, and a port asked for by name is kept to. */
export async function listenOn(server, config, {fixed = false, tries = 40, who = bridgeAt} = {}) {
  for (let left = tries; ; left--) {
    const error = await new Promise(resolve => {
      const failed = e => { server.off('listening', up); resolve(e); }, up = () => { server.off('error', failed); resolve(null); };
      server.once('error', failed); server.once('listening', up);
      server.listen(config.port, '127.0.0.1');
    });
    if (!error) return config.port;
    if (fixed || left <= 1 || !/^(EADDRINUSE|EACCES)$/.test(error.code)) throw error;
    if (error.code === 'EADDRINUSE' && await who(config.port, bridgeID(config.token)) === 'mine') throw error;
    config.port = config.port >= 65535 ? DEFAULT_PORT : config.port + 1;
  }
}

function main() {
  rotateLog();
  const config = loadConfig();
  const server = createServer(config);
  server.requestTimeout = 0;          // long answers; the per-child inactivity timer is the limit
  server.headersTimeout = 30000;
  server.keepAliveTimeout = 5000;
  const failed = event => error => { log({event, code: error.code, port: config.port}); process.exitCode = 1; setTimeout(() => process.exit(1), 2000); };
  listenOn(server, config, {fixed: askedPort() > 0}).then(() => {
    server.on('error', failed('listen-error'));
    saveConfig(config);
    log({event: 'start', version: VERSION, port: config.port, providers: providers().join('+') || 'none', node: process.version});
    // Load the voices now, so the first sentence a reader asks for is not also the one that waits for the model.
    speechModule().then(async s => { if (!s) return null; const models = await s.engine.list(); await s.engine.warm(); return models; })
      .then(models => models && log({event: 'voices-ready', models: models.map(m => m.id + ':' + m.voices.length).join('+')}))
      .catch(error => log({event: 'voices-error', error: String(error && error.message || error).slice(0, 60)}));
  }, failed('listen-error')).catch(failed('start-error'));
  const stop = () => { server.close(); setTimeout(() => process.exit(0), 500).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

const isMain = (() => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch (_) { return false; } })();
if (isMain) main();
