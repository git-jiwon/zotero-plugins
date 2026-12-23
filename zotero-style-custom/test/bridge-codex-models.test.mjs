import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as B from '../bridge/ai-bridge.mjs';

/* The ChatGPT models the account may use, read from Codex's own cache, and the reasoning level each
   takes. Every file here is synthetic: the cache's shape (slug, display_name, visibility, priority,
   supported_reasoning_levels) is Codex's, the models are made up. */
const cache = models => JSON.stringify({fetched_at: '2026-01-01T00:00:00Z', client_version: '0.0.0', models});

test('Codex\'s cache gives the models its own picker shows, in its order, with a name to show and the levels each takes', () => {
  const text = cache([
    {slug: 'gpt-b', display_name: 'GPT-B', visibility: 'list', priority: 2, supported_reasoning_levels: [{effort: 'low'}, {effort: 'medium'}, {effort: 'high'}]},
    {slug: 'gpt-a', display_name: 'GPT-A', visibility: 'list', priority: 1, supported_reasoning_levels: [{effort: 'max'}, {effort: 'ultra'}, {effort: 'low'}, {effort: 'xhigh'}, 'persistent']},
    {slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide', priority: 0, supported_reasoning_levels: [{effort: 'low'}]},
    {slug: 'Gpt-C', priority: 3, supported_reasoning_levels: ['medium', 'HIGH']},
    {slug: 'gpt-a', display_name: 'Again', visibility: 'list', priority: 9},
    {slug: 'gpt-5 --dangerous', display_name: 'Bad', visibility: 'list', priority: 0},
    {slug: 'gpt-d', display_name: 'Line\nbreak', visibility: 'list', priority: 4},
    {slug: 'gpt-e', display_name: 'x'.repeat(81), visibility: 'list', priority: 5},
    {slug: 'gpt-f', display_name: '  GPT-F  ', visibility: 'list'},
    null, 'gpt-g', {display_name: 'no slug', visibility: 'list'}
  ]);
  assert.deepEqual(B.parseCodexModels(text), [
    {id: 'gpt-a', name: 'GPT-A', efforts: ['low', 'xhigh', 'max'], defaultEffort: null},
    {id: 'gpt-b', name: 'GPT-B', efforts: ['low', 'medium', 'high'], defaultEffort: null},
    {id: 'gpt-c', name: 'gpt-c', efforts: ['medium', 'high'], defaultEffort: null},
    {id: 'gpt-d', name: 'gpt-d', efforts: [], defaultEffort: null},
    {id: 'gpt-e', name: 'gpt-e', efforts: [], defaultEffort: null},
    {id: 'gpt-f', name: 'GPT-F', efforts: [], defaultEffort: null}
  ], 'hidden ones, a second copy, an unsafe name and anything that is not a model are left out; a name with a line break or over 80 characters is shown by its id');
  for (const bad of ['', 'not json', '{}', '{"models":{}}', 'null', '[]']) assert.deepEqual(B.parseCodexModels(bad), [], bad || '(empty)');
  const many = cache(Array.from({length: 50}, (_, i) => ({slug: 'gpt-' + i, visibility: 'list', priority: i})));
  assert.deepEqual(B.parseCodexModels(many).map(m => m.id).slice(0, 3), ['gpt-0', 'gpt-1', 'gpt-2']);
  assert.equal(B.parseCodexModels(many).length, 40, 'at most forty');
});

test('a request that names no reasoning level is asked with none, so each model thinks at its own default level, which the cache gives and GET /v1/models says when the bridge knows it', () => {
  const text = cache([
    {slug: 'gpt-a', visibility: 'list', priority: 1, default_reasoning_level: 'medium', supported_reasoning_levels: [{effort: 'low'}, {effort: 'medium'}]},
    {slug: 'gpt-b', visibility: 'list', priority: 2, default_reasoning_level: ' LOW '},
    {slug: 'gpt-c', visibility: 'list', priority: 3, default_reasoning_level: {effort: 'high'}},
    {slug: 'gpt-d', visibility: 'list', priority: 4, default_reasoning_level: 'ultra'},
    {slug: 'gpt-e', visibility: 'list', priority: 5, default_reasoning_level: 7},
    {slug: 'gpt-f', visibility: 'list', priority: 6}
  ]);
  assert.deepEqual(B.parseCodexModels(text).map(m => [m.id, m.defaultEffort]), [['gpt-a', 'medium'], ['gpt-b', 'low'], ['gpt-c', 'high'], ['gpt-d', null], ['gpt-e', null], ['gpt-f', null]],
    'a level the bridge does not know (ultra) or that is not a level is not said');
  const entries = B.modelEntries({codex: '/bin/codex'}, B.parseCodexModels(text));
  assert.deepEqual(entries.find(entry => entry.id === 'gpt-a'), {id: 'gpt-a', object: 'model', owned_by: 'chatgpt-account', name: 'gpt-a', reasoning_efforts: ['low', 'medium'], default_reasoning_effort: 'medium'});
  assert.equal('default_reasoning_effort' in entries.find(entry => entry.id === 'gpt-d'), false, 'nothing said when it is not known');
  // What a request without a level gets: nothing, unless STYLE_CUSTOM_BRIDGE_CODEX_EFFORT names a level for the bridge.
  assert.equal(B.codexOwnEffort({}), null);
  assert.equal(B.codexOwnEffort({STYLE_CUSTOM_BRIDGE_CODEX_EFFORT: ' High '}), 'high');
  for (const bad of ['max', 'ultra', 'auto', '']) assert.equal(B.codexOwnEffort({STYLE_CUSTOM_BRIDGE_CODEX_EFFORT: bad}), null, bad || '(empty)');
  assert.equal(B.codexEffort(null, B.codexOwnEffort({}), ['low', 'medium']), null, 'not said: no level');
  assert.equal(B.codexEffort(null, B.codexOwnEffort({STYLE_CUSTOM_BRIDGE_CODEX_EFFORT: 'xhigh'}), ['low', 'medium', 'high']), 'high', 'the variable is taken as a level asked for: the nearest the model takes');
  const args = B.codexArgs({out: '/tmp/a.txt', effort: null, codexModel: 'gpt-a'});
  assert.equal(args.some(arg => /model_reasoning_effort/.test(arg)), false, "model_reasoning_effort left out: Codex thinks at the model's own level");
  assert.equal(args[args.indexOf('web_search="disabled"') + 1], '-o', 'and no -c is left without its value');
  assert.equal(B.lowerCodexEffort(null, "ERROR: unexpected status 400: {\"param\":\"reasoning.effort\"}"), null, 'nothing to step down from');
});

test('the cache is the one the codex command keeps (CODEX_HOME, else ~/.codex), read again only when it changes', () => {
  assert.equal(B.codexHome({CODEX_HOME: 'D:\\codex'}, 'C:\\Users\\a'), 'D:\\codex');
  assert.equal(B.codexHome({}, path.join('/home', 'a')), path.join('/home', 'a', '.codex'));
  const files = new Map(), reads = [];
  const fsx = {
    statSync: file => {
      const entry = files.get(file);
      if (!entry) throw Object.assign(new Error('ENOENT'), {code: 'ENOENT'});
      return {isFile: () => true, mtimeMs: entry.mtime, size: entry.size ?? entry.text.length};
    },
    readdirSync: dir => [...files.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file)),
    readFileSync: file => { reads.push(file); return files.get(file).text; }
  };
  const dir = path.join(path.sep + 'x', '.codex'), own = path.join(dir, 'models_cache.json');
  assert.deepEqual(B.codexModels(dir, fsx), [], 'no cache, no list');
  files.set(path.join(dir, 'models_cache.desktop_app.json'), {mtime: 2, text: cache([{slug: 'gpt-desk', visibility: 'list'}])});
  files.set(path.join(dir, 'models.json'), {mtime: 9, text: cache([{slug: 'gpt-not-the-cache', visibility: 'list'}])});
  assert.deepEqual(B.codexModels(dir, fsx), [], "a desktop app's cache is not read: it may be another account's than the command line's");
  files.set(own, {mtime: 0, text: cache([{slug: 'gpt-cli', visibility: 'list'}])});
  assert.deepEqual(B.codexModels(dir, fsx).map(m => m.id), ['gpt-cli'], "the command line's own, even when older");
  const n = reads.length;
  assert.deepEqual(B.codexModels(dir, fsx).map(m => m.id), ['gpt-cli']);
  assert.equal(reads.length, n, 'the same file unchanged is not read again (it is about 600 kB)');
  Object.assign(files.get(own), {mtime: 5, text: cache([{slug: 'gpt-new', visibility: 'list'}])});
  assert.deepEqual(B.codexModels(dir, fsx).map(m => m.id), ['gpt-new'], 'a refreshed cache is read again');
  assert.equal(reads.length, n + 1);
  Object.assign(files.get(own), {mtime: 6, size: 17 * 1024 * 1024});
  assert.deepEqual(B.codexModels(dir, fsx), [], 'a file far larger than any cache is not read');
  assert.equal(reads.length, n + 1);
  const broken = {statSync() { throw new Error('EACCES'); }, readdirSync() { throw new Error('EACCES'); }, readFileSync() { throw new Error('EACCES'); }};
  assert.deepEqual(B.codexModels(path.join(path.sep + 'y', '.codex'), broken), [], 'a folder that cannot be read gives no list, and no error');
});

test('a model Codex lists goes to Codex by its name; an unlisted name still falls back as before', () => {
  const known = [{id: 'astra-pro', name: 'Astra Pro', efforts: ['low']}];
  assert.deepEqual(B.route('astra-pro', known), {provider: 'codex', claudeModel: null, codexModel: 'astra-pro'});
  assert.deepEqual(B.route(' ASTRA-PRO ', known), {provider: 'codex', claudeModel: null, codexModel: 'astra-pro'});
  assert.deepEqual(B.route('astra-pro'), {provider: 'claude', claudeModel: 'sonnet', codexModel: null}, 'without the list, Claude as for any unknown name');
  assert.deepEqual(B.route('llama3', known), {provider: 'claude', claudeModel: 'sonnet', codexModel: null});
  assert.deepEqual(B.route('gpt-6.3-astra', known), {provider: 'codex', claudeModel: null, codexModel: 'gpt-6.3-astra'}, 'a gpt- name as before');
  assert.equal(B.route('opus', [{id: 'opus'}]).provider, 'claude', 'a Claude alias stays Claude');
  assert.equal(B.route('a b', [{id: 'a b'}]).provider, 'claude', 'a name that is not a safe word never reaches the command line');
});

test('each Codex model is asked for the level it takes, else the nearest below, and a refusal of the level steps down', () => {
  const all = ['low', 'medium', 'high', 'xhigh', 'max'];
  assert.equal(B.codexEffort('max', 'low', all), 'max', 'a model that takes max is given max');
  assert.equal(B.codexEffort('xhigh', 'low', ['low', 'medium', 'high']), 'high');
  assert.equal(B.codexEffort('max', 'low', ['low', 'medium', 'high']), 'high');
  assert.equal(B.codexEffort('medium', 'low', ['low', 'high']), 'low', 'the nearest below, never above');
  assert.equal(B.codexEffort('low', 'low', ['high', 'xhigh']), 'high', 'nothing below: the lowest it takes');
  assert.equal(B.codexEffort(null, 'low', all), 'low', "not said: the bridge's own default");
  assert.equal(B.codexEffort(null, 'medium', ['high']), 'high');
  assert.equal(B.codexEffort('max', 'low', []), 'xhigh', 'no levels known');
  assert.equal(B.codexEffort('max', 'low', null), 'xhigh');
  assert.equal(B.codexEffort('max', 'low', ['ultra']), 'xhigh', 'only words the bridge does not know: as before');
  assert.equal(B.lowerCodexEffort('max', "Unsupported value: 'max' is not supported with this model."), 'xhigh');
  assert.equal(B.lowerCodexEffort('xhigh', "Unsupported value: 'reasoning.effort' does not support 'xhigh'."), 'high');
  assert.equal(B.lowerCodexEffort('high', 'Unsupported value for reasoning.effort'), null, 'high is where the stepping stops');
  assert.equal(B.lowerCodexEffort('max', 'You have hit your usage limit.'), null, 'another failure is not tried again lower');
  // Codex prints its settings first on every run; a failure after them is still not a refusal of the level.
  const banner = level => `OpenAI Codex v0.179.0\n--------\nworkdir: C:\\tmp\nmodel: gpt-x\nprovider: openai\napproval: never\nsandbox: read-only\nreasoning effort: ${level}\nreasoning summaries: auto\n--------\n`;
  assert.equal(B.lowerCodexEffort('max', banner('max') + "ERROR: You've hit your usage limit."), null);
  assert.equal(B.lowerCodexEffort('xhigh', banner('xhigh') + 'ERROR: stream disconnected before completion'), null);
  assert.equal(B.lowerCodexEffort('max', banner('max') + 'ERROR: unexpected status 400 Bad Request: {"error":{"message":"Unsupported value: \'max\' is not supported with this model.","param":"reasoning.effort","code":"unsupported_value"}}'), 'xhigh');
  assert.equal(B.lowerCodexEffort('max', 'Error loading config: unknown variant `max`, expected one of `minimal`, `low`, `medium`, `high`, `xhigh`\nin `model_reasoning_effort`'), 'xhigh', 'an older Codex that does not know the word');
  assert.equal(B.lowerCodexEffort('max', banner('max') + 'ERROR: invalid model_reasoning_effort for this account'), null, "the setting's name alone is not the refusal of a level");
  assert.equal(B.lowerCodexEffort('max', 'the maximum context length is exceeded'), null, 'max inside another word is not the level');
  assert.equal(B.lowerCodexEffort('max', undefined), null);
});

test('a failed Codex run is judged by the ERROR lines Codex prints after the question, never by the question', () => {
  // As codex exec writes stderr: its settings, the whole question (which ends as the bridge ends every question), then each failure.
  const run = (question, ...errors) => `OpenAI Codex v0.179.0\n--------\nmodel: gpt-x\nreasoning effort: max\nreasoning summaries: auto\n--------\nuser\n${question}\n\n${B.CODEX_ASK_END}\n${errors.join('\n')}\ntokens used\n12\n`;
  const paper = "We use 'max' pooling and tune reasoning.effort; the rate limit, quota and OAuth are discussed.\nERROR: Unsupported value: 'max' (a log quoted in the paper)";
  assert.equal(B.codexErrors(run(paper, 'ERROR: stream disconnected before completion')), 'ERROR: stream disconnected before completion');
  assert.equal(B.lowerCodexEffort('max', run(paper, 'ERROR: stream disconnected before completion')), null, "the paper's 'max', reasoning.effort and its quoted log do not count");
  assert.equal(B.codexErrors(run(paper)), '', 'no ERROR line after the question: nothing Codex said');
  const refusal = 'ERROR: unexpected status 400 Bad Request: {"error":{"message":"Unsupported value: \'max\' is not supported with this model.","param":"reasoning.effort","code":"unsupported_value"}}';
  assert.equal(B.lowerCodexEffort('max', run(paper, refusal)), 'xhigh');
  assert.equal(B.lowerCodexEffort('max', run('x'.repeat(100000), refusal)), 'xhigh', 'however long the question');
  assert.equal(B.lowerCodexEffort('max', run(paper, "[2025-08-01T10:00:00] ERROR: Unsupported value: 'max'")), 'xhigh', 'an older Codex, with the time in brackets');
  assert.equal(B.lowerCodexEffort('max', run(paper, "\x1b[31mERROR:\x1b[0m Unsupported value: 'max'")), 'xhigh', 'in colour');
  assert.equal(B.codexErrors(run(paper, 'warning: retrying', "ERROR: You've hit your usage limit.", 'ERROR: second')), "ERROR: You've hit your usage limit.\nERROR: second", 'every ERROR line, nothing else');
  // Without the question (it stopped before asking): its ERROR lines when it printed some, else all it printed.
  assert.equal(B.codexErrors('OpenAI Codex v0.179.0\nreasoning effort: max\nERROR: boom'), 'ERROR: boom');
  const config = 'Error loading config.toml: unknown variant `max`, expected one of `minimal`, `low`, `medium`, `high`, `xhigh` in `model_reasoning_effort`';
  assert.equal(B.codexErrors(config), config);
  assert.equal(B.codexErrors(undefined), '');
});

test('GET /v1/models names each Codex model once, after the account default, with the name to show and its levels', () => {
  const list = [{id: 'gpt-a', name: 'GPT-A', efforts: ['low', 'max']}, {id: 'chatgpt', name: 'clash', efforts: []}, {id: 'gpt-a', name: 'twice', efforts: []}, null];
  const both = B.modelEntries({claude: 'claude.exe', codex: 'codex.cmd'}, list);
  assert.deepEqual(both.map(e => e.id), ['claude', 'sonnet', 'opus', 'haiku', 'fable', 'chatgpt', 'gpt-a']);
  assert.deepEqual(both.at(-1), {id: 'gpt-a', object: 'model', owned_by: 'chatgpt-account', name: 'GPT-A', reasoning_efforts: ['low', 'max']});
  assert.deepEqual(both.find(e => e.id === 'chatgpt'), {id: 'chatgpt', object: 'model', owned_by: 'chatgpt-account'}, "the account's own default, as before");
  assert.deepEqual(B.modelEntries({claude: 'claude.exe', codex: null}, list).map(e => e.owned_by), Array(5).fill('claude-account'), 'no codex command, no ChatGPT models');
  assert.deepEqual(B.modelEntries({codex: 'codex.cmd'}, null).map(e => e.id), ['chatgpt']);
});
