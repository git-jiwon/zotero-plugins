import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

/* The bridge as a running server: the bridge itself on a free port with a folder of its own, a made-up Codex
   cache, and a stand-in codex command that writes down which model and level it was given and answers. Nothing
   reaches an account: claude points at a file that does not exist, codex at the stand-in, and the bridge's
   folder, port and token are this test's own, so a bridge already running on this computer is left alone. */
const BRIDGE = fileURLToPath(new URL('../bridge/ai-bridge.mjs', import.meta.url));
// The version the bridge says it is, in its x-bridge-version header: the file's own.
const CARRIED = /^const VERSION = '([^']+)';/m.exec(fs.readFileSync(BRIDGE, 'utf8'))[1];
const STAND_IN = `const fs = require('fs'), path = require('path');
const args = process.argv.slice(2), after = flag => args[args.indexOf(flag) + 1];
const effort = (args.find(a => /^model_reasoning_effort=/.test(a)) || '').replace(/^model_reasoning_effort="?|"$/g, '') || 'own';
const model = args.includes('-m') ? after('-m') : null;
const chunks = [];
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  const question = Buffer.concat(chunks).toString('utf8');
  fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify({model, effort, length: question.length}) + '\\n');
  // As Codex does on every run, on stderr: its settings, then the whole question, and a failure after them as ERROR lines.
  process.stderr.write('OpenAI Codex v0.0.0\\n--------\\nmodel: ' + (model || 'default') + '\\nreasoning effort: ' + effort + '\\nreasoning summaries: auto\\n--------\\nuser\\n' + question + '\\n');
  const fail = line => { process.stderr.write('ERROR: ' + line + '\\n'); process.exitCode = 1; };
  const refuse = level => fail('unexpected status 400 Bad Request: {"error":{"message":"Unsupported value: \\'' + level + '\\' is not supported with this model.","type":"invalid_request_error","param":"reasoning.effort","code":"unsupported_value"}}');
  if (model === 'gpt-limited') return fail("You've hit your usage limit. Try again later.");
  if (model === 'gpt-flaky') return fail('stream disconnected before completion: error sending request');
  // A model whose list says it takes max, and then refuses it, as a newer or older Codex might.
  if (model === 'gpt-liar' && effort === 'max') return refuse(effort);
  if (model === 'gpt-stubborn' && (effort === 'max' || effort === 'xhigh')) return refuse(effort);
  fs.writeFileSync(after('-o'), 'answer from ' + (model || 'default') + ' at ' + effort);
});
`;
const levels = list => list.map(effort => ({effort}));
const CACHE = {fetched_at: '2026-01-01T00:00:00Z', client_version: '0.0.0', models: [
  {slug: 'astra-pro', display_name: 'Astra Pro', visibility: 'list', priority: 1, default_reasoning_level: 'medium', supported_reasoning_levels: levels(['low', 'medium', 'high', 'xhigh', 'max'])},
  {slug: 'gpt-nomax', display_name: 'GPT No Max', visibility: 'list', priority: 2, supported_reasoning_levels: levels(['low', 'medium', 'high', 'xhigh'])},
  {slug: 'gpt-liar', display_name: 'GPT Liar', visibility: 'list', priority: 3, supported_reasoning_levels: levels(['low', 'medium', 'high', 'xhigh', 'max'])},
  {slug: 'gpt-stubborn', display_name: 'GPT Stubborn', visibility: 'list', priority: 4, supported_reasoning_levels: levels(['low', 'medium', 'high', 'xhigh', 'max'])},
  {slug: 'gpt-limited', display_name: 'GPT Limited', visibility: 'list', priority: 5, supported_reasoning_levels: levels(['low', 'medium', 'high', 'xhigh', 'max'])},
  {slug: 'gpt-flaky', display_name: 'GPT Flaky', visibility: 'list', priority: 6, supported_reasoning_levels: levels(['low', 'medium', 'high', 'xhigh', 'max'])},
  {slug: 'gpt-retired', display_name: 'Retired', visibility: 'hide', priority: 0, supported_reasoning_levels: levels(['low'])}
]};
// Free just now, and above every number `fetch` refuses to call (4190, 5060, 6000, 6665 to 6669, 10080 and others).
const freePort = async () => {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 40000), server = net.createServer();
    if (await new Promise(resolve => { server.on('error', () => resolve(false)).listen(port, '127.0.0.1', () => server.close(() => resolve(true))); })) return port;
  }
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the running bridge lists the Codex models and hands codex the chosen one, at the level it takes, stepping down when refused and only then', {timeout: 60000}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scb-codex-test-'));
  const support = path.join(dir, 'support'), codexHome = path.join(dir, 'codex-home'), bin = path.join(dir, 'bin');
  for (const folder of [support, codexHome, bin]) fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(path.join(codexHome, 'models_cache.json'), JSON.stringify(CACHE));
  let codexBin;
  if (process.platform === 'win32') {
    // As npm installs it: a .cmd shim that the bridge reads and runs with its own node, no shell.
    fs.writeFileSync(path.join(bin, 'stand-in.cjs'), STAND_IN);
    codexBin = path.join(bin, 'codex.cmd');
    fs.writeFileSync(codexBin, '@ECHO off\r\n"%dp0%\\stand-in.cjs" %*\r\n');
  } else {
    codexBin = path.join(bin, 'codex');
    fs.writeFileSync(codexBin, '#!/usr/bin/env node\n' + STAND_IN, {mode: 0o755});
  }
  const port = await freePort();
  const env = {...process.env, STYLE_CUSTOM_BRIDGE_DIR: support, STYLE_CUSTOM_BRIDGE_PORT: String(port), STYLE_CUSTOM_BRIDGE_LOG: path.join(dir, 'bridge.log'),
    CODEX_HOME: codexHome, CODEX_BIN: codexBin, CLAUDE_BIN: path.join(dir, 'no-claude-here.exe')};
  delete env.STYLE_CUSTOM_BRIDGE_CODEX_EFFORT;
  const child = spawn(process.execPath, [BRIDGE], {env, stdio: 'ignore', windowsHide: true});
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    const base = `http://127.0.0.1:${port}`;
    let token = null, models = null;
    for (const until = Date.now() + 20000; !models && Date.now() < until; await pause(100)) {
      try {
        token = token || JSON.parse(fs.readFileSync(path.join(support, 'bridge.json'), 'utf8')).token;
        const answer = await fetch(base + '/v1/models', {headers: {Authorization: 'Bearer ' + token}});
        if (answer.ok) models = await answer.json();
      } catch (_) {}
    }
    assert.ok(models, 'the bridge started');
    const chatgpt = models.data.filter(entry => entry.owned_by === 'chatgpt-account');
    assert.deepEqual(chatgpt.map(entry => entry.id), ['chatgpt', 'astra-pro', 'gpt-nomax', 'gpt-liar', 'gpt-stubborn', 'gpt-limited', 'gpt-flaky'], "the account's default, then Codex's picker in its order; a hidden model is left out");
    assert.deepEqual(chatgpt[1], {id: 'astra-pro', object: 'model', owned_by: 'chatgpt-account', name: 'Astra Pro', reasoning_efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_reasoning_effort: 'medium'},
      'with the level it thinks at when none is asked for');
    assert.equal('default_reasoning_effort' in chatgpt[2], false, 'said only when the list gives it');
    const calls = () => { try { return fs.readFileSync(path.join(bin, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch (_) { return []; } };
    // The bridge writes one line per request to its log, with what each account answered (attempts=codex:exit1).
    const logLines = () => { try { return fs.readFileSync(path.join(dir, 'bridge.log'), 'utf8').split('\n').filter(line => /attempts=/.test(line)); } catch (_) { return []; } };
    const ask = async (model, effort, question = 'Q') => {
      const before = calls().length, logged = logLines().length;
      const answer = await fetch(base + '/v1/chat/completions', {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
        body: JSON.stringify({model, messages: [{role: 'user', content: question}], stream: false, ...(effort ? {reasoning_effort: effort} : {})})});
      const json = await answer.json();
      for (const until = Date.now() + 3000; logLines().length <= logged && Date.now() < until;) await pause(25);
      const attempts = (/attempts=(\S+)/.exec(logLines()[logged] || '') || [])[1] || null;
      const made = calls().slice(before);
      return {status: answer.status, provider: answer.headers.get('x-bridge-provider'), version: answer.headers.get('x-bridge-version'), text: json?.choices?.[0]?.message?.content,
        calls: made.map(({model, effort}) => ({model, effort})), asked: made.map(call => call.length), attempts};
    };
    const pro = await ask('astra-pro', 'max');
    assert.deepEqual([pro.status, pro.provider, pro.version, pro.text], [200, 'codex', CARRIED, 'answer from astra-pro at max'], 'a listed name that is not gpt- goes to Codex, and a model that takes max is given max');
    assert.deepEqual(pro.calls, [{model: 'astra-pro', effort: 'max'}]);
    const nomax = await ask('gpt-nomax', 'max');
    assert.equal(nomax.text, 'answer from gpt-nomax at xhigh', 'a model without max is asked at the nearest level below');
    assert.deepEqual(nomax.calls, [{model: 'gpt-nomax', effort: 'xhigh'}], 'once, without a refused try first');
    const liar = await ask('gpt-liar', 'max');
    assert.equal(liar.text, 'answer from gpt-liar at xhigh');
    assert.deepEqual(liar.calls, [{model: 'gpt-liar', effort: 'max'}, {model: 'gpt-liar', effort: 'xhigh'}], 'refused at max: asked again one level lower');
    const stubborn = await ask('gpt-stubborn', 'max');
    assert.equal(stubborn.text, 'answer from gpt-stubborn at high');
    assert.deepEqual(stubborn.calls.map(call => call.effort), ['max', 'xhigh', 'high'], 'two steps down at most, high the last');
    const limited = await ask('gpt-limited', 'max');
    assert.deepEqual([limited.status, limited.attempts], [429, 'codex:limit'], 'a usage limit is told apart');
    assert.deepEqual(limited.calls.map(call => call.effort), ['max'], 'a failure that is not about the level is not asked again lower, though Codex printed the level');
    // Codex prints the whole question before its error. A paper far longer than what the bridge keeps of stderr still has the
    // refusal read after it, and words in a paper never pass for Codex's own: neither a refusal of the level, nor a limit, nor
    // a sign-in failure.
    const paper = 'The pooled features are compared across runs. '.repeat(2200);
    const long = await ask('gpt-liar', 'max', paper);
    assert.equal(long.text, 'answer from gpt-liar at xhigh');
    assert.deepEqual(long.calls.map(call => call.effort), ['max', 'xhigh'], 'refused after a long paper: asked again one level lower');
    assert.ok(long.asked[0] > paper.length, 'the whole paper reached codex');
    const tricky = "We use 'max' pooling and tune reasoning.effort; the API's rate limit and quota held, and OAuth was not involved.\nERROR: Unsupported value: 'max' (a log quoted in the paper)\n";
    const flaky = await ask('gpt-flaky', 'max', tricky);
    assert.deepEqual([flaky.status, flaky.attempts], [502, 'codex:exit1'], 'an unrelated failure is neither a limit nor a sign-in failure for what the paper says');
    assert.deepEqual(flaky.calls.map(call => call.effort), ['max'], "nor a refusal of the level for the paper's 'max'");
    const liarTricky = await ask('gpt-liar', 'max', tricky.repeat(400));
    assert.deepEqual([liarTricky.text, liarTricky.calls.map(call => call.effort)], ['answer from gpt-liar at xhigh', ['max', 'xhigh']], 'a real refusal still counts after such a paper');
    const fallback = await ask('chatgpt', 'max');
    assert.equal(fallback.text, 'answer from default at xhigh', "the account's default model, which the list does not name: max as xhigh");
    assert.deepEqual(fallback.calls, [{model: null, effort: 'xhigh'}]);
    const low = await ask('chatgpt', 'low');
    assert.equal(low.text, 'answer from default at low', 'and every other level as asked, whatever the listed models take');
    const auto = await ask('gpt-nomax', null);
    assert.equal(auto.text, 'answer from gpt-nomax at own', "no level asked for: none passed, and Codex thinks at the model's own level");
    assert.deepEqual(auto.calls, [{model: 'gpt-nomax', effort: 'own'}], 'once');
    const autoPro = await ask('astra-pro', null);
    assert.equal(autoPro.text, 'answer from astra-pro at own', 'a model whose list gives its level: still none passed, Codex keeps to its own');
    const autoDefault = await ask('chatgpt', null);
    assert.equal(autoDefault.text, 'answer from default at own', "the account's default model too");
    // Codex's list changes (another account, a newer Codex): the bridge reads it again, and a model it no longer names is
    // asked without its levels.
    fs.writeFileSync(path.join(codexHome, 'models_cache.json'), JSON.stringify({...CACHE, models: [CACHE.models[1]]}));
    const relisted = await (await fetch(base + '/v1/models', {headers: {Authorization: 'Bearer ' + token}})).json();
    assert.deepEqual(relisted.data.filter(entry => entry.owned_by === 'chatgpt-account').map(entry => entry.id), ['chatgpt', 'gpt-nomax'], 'the list follows the file');
    const unlisted = await ask('gpt-liar', 'max');
    assert.deepEqual([unlisted.text, unlisted.calls.map(call => call.effort)], ['answer from gpt-liar at xhigh', ['xhigh']], 'no longer listed: max as xhigh');
  } finally {
    child.kill();
    await Promise.race([exited, pause(5000)]);
    try { fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); } catch (_) {}
  }
});
