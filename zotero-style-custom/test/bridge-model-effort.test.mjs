import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../bridge/ai-bridge.mjs';

/* The request names the model and how hard it should think, and may carry a picture. These are
   the pure parts: which account and model a name means, what each CLI is told, and what counts as a picture. */

test('a model name picks the account and what its CLI is told: aliases, full names, and nothing unknown passed on', () => {
  assert.deepEqual(B.route('claude'), {provider: 'claude', claudeModel: 'sonnet', codexModel: null});
  assert.deepEqual(B.route(''), {provider: 'claude', claudeModel: 'sonnet', codexModel: null});
  assert.deepEqual(B.route('llama3'), {provider: 'claude', claudeModel: 'sonnet', codexModel: null}, 'a name meant for another server falls back to the default');
  for (const m of ['sonnet', 'opus', 'haiku', 'fable']) assert.deepEqual(B.route(m), {provider: 'claude', claudeModel: m, codexModel: null});
  assert.deepEqual(B.route('Claude-Opus-5-5'), {provider: 'claude', claudeModel: 'claude-opus-5-5', codexModel: null});
  assert.deepEqual(B.route('chatgpt'), {provider: 'codex', claudeModel: null, codexModel: null}, "the account's own default model");
  assert.deepEqual(B.route('codex'), {provider: 'codex', claudeModel: null, codexModel: null});
  assert.deepEqual(B.route('gpt-5.2-codex'), {provider: 'codex', claudeModel: null, codexModel: 'gpt-5.2-codex'});
  assert.deepEqual(B.route('o3'), {provider: 'codex', claudeModel: null, codexModel: 'o3'});
  assert.equal(B.route('gpt-5 --dangerous').codexModel, null, 'nothing with a space or an option in it reaches the command line');
  assert.equal(B.route('claude-opus; rm').claudeModel, 'sonnet');
});

test('one reasoning scale for both accounts, each CLI given the nearest word it knows', () => {
  for (const e of ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']) assert.equal(B.effortOf(e), e);
  assert.equal(B.effortOf(' HIGH '), 'high');
  for (const e of ['', 'auto', 'ultra', null, undefined, 5, {}]) assert.equal(B.effortOf(e), null, String(e));
  assert.equal(B.claudeEffort('minimal'), 'low', 'Claude Code has no minimal');
  assert.equal(B.claudeEffort('max'), 'max');
  assert.equal(B.claudeEffort(null), null, 'not said: the CLI default');
  assert.equal(B.codexEffort('max'), 'xhigh', "without Codex's list of what each model takes, max goes as xhigh");
  assert.equal(B.codexEffort('minimal'), 'minimal');
  assert.equal(B.codexEffort(null), null, "not said and no level set for the bridge: none, and Codex thinks at the model's own");
  assert.equal(B.codexEffort(null, 'medium'), 'medium');
});

test('the Claude command line adds --effort and the stream-json input only when asked, and never a tool', () => {
  const plain = B.claudeArgs({claudeModel: 'opus'});
  assert.deepEqual(plain.slice(0, 3), ['-p', '--model', 'opus']);
  assert.ok(!plain.includes('--effort'));
  assert.ok(!plain.includes('--input-format'));
  assert.equal(plain[plain.indexOf('--tools') + 1], '', 'tools stay off');
  const full = B.claudeArgs({claudeModel: 'claude-opus-5-5', effort: 'xhigh', sysFile: '/tmp/sys.txt', images: true});
  assert.equal(full[full.indexOf('--effort') + 1], 'xhigh');
  assert.equal(full[full.indexOf('--input-format') + 1], 'stream-json');
  assert.equal(full[full.indexOf('--system-prompt-file') + 1], '/tmp/sys.txt');
  assert.equal(full[full.indexOf('--model') + 1], 'claude-opus-5-5');
  assert.equal(full[full.indexOf('--tools') + 1], '', 'with a picture too');
  assert.equal(B.claudeArgs()[2], 'sonnet');
  // stdin: the transcript as it is, or one stream-json user message with the pictures first.
  assert.equal(B.claudeInput('Hello'), 'Hello');
  const line = B.claudeInput('What is this?', [{mediaType: 'image/png', data: 'QUJD'}]);
  assert.ok(line.endsWith('\n'));
  assert.deepEqual(JSON.parse(line), {type: 'user', message: {role: 'user', content: [
    {type: 'image', source: {type: 'base64', media_type: 'image/png', data: 'QUJD'}}, {type: 'text', text: 'What is this?'}]}});
});

test('the Codex command line names a model with -m, each picture with its own -i, and keeps the prompt on stdin last', () => {
  const plain = B.codexArgs({out: '/tmp/a.txt'});
  assert.ok(!plain.includes('-m'));
  assert.ok(!plain.includes('-i'));
  assert.ok(!plain.some(arg => /model_reasoning_effort/.test(arg)), 'no level named: none passed');
  assert.deepEqual(plain.slice(-3), ['-o', '/tmp/a.txt', '-']);
  const full = B.codexArgs({out: '/tmp/a.txt', effort: 'xhigh', codexModel: 'gpt-5.2-codex', imageFiles: ['/tmp/1.png', '/tmp/2.jpg']});
  assert.equal(full[full.indexOf('-m') + 1], 'gpt-5.2-codex');
  assert.ok(full.includes('model_reasoning_effort="xhigh"'));
  assert.deepEqual(full.slice(-7), ['-i', '/tmp/1.png', '-i', '/tmp/2.jpg', '-o', '/tmp/a.txt', '-'], 'an -i takes a list, so the option after it has to close it');
  assert.equal(full[full.indexOf('-s') + 1], 'read-only');
});

test('pictures are taken from the last user turn only, as data: URLs of an image, and anything else is counted as refused', () => {
  const png = 'data:image/png;base64,QUJD', jpg = 'data:image/jpeg;base64,QUJDRA==';
  assert.deepEqual(B.imagesOf([{role: 'user', content: 'words'}]), {images: [], rejected: 0});
  assert.deepEqual(B.imagesOf(null), {images: [], rejected: 0});
  const got = B.imagesOf([
    {role: 'user', content: [{type: 'image_url', image_url: {url: png}}]},
    {role: 'assistant', content: 'A'},
    {role: 'user', content: [{type: 'text', text: 'Q'}, {type: 'image_url', image_url: {url: jpg}}, {type: 'image_url', image_url: png}]}]);
  assert.deepEqual(got, {images: [{mediaType: 'image/jpeg', data: 'QUJDRA=='}, {mediaType: 'image/png', data: 'QUJD'}], rejected: 0}, "an earlier turn's picture is not sent again");
  for (const bad of ['https://example.org/a.png', 'data:image/svg+xml;base64,QUJD', 'data:text/html;base64,QUJD', 'data:image/png;base64,not base64!', 'file:///C:/a.png', ''])
    assert.equal(B.imagesOf([{role: 'user', content: [{type: 'image_url', image_url: {url: bad}}]}]).rejected, 1, bad || '(empty)');
  const many = B.imagesOf([{role: 'user', content: Array.from({length: 6}, () => ({type: 'image_url', image_url: {url: png}}))}]);
  assert.equal(many.images.length, 4);
  assert.equal(many.rejected, 2, 'more than four is refused, not dropped in silence');
  // The words of a message in parts are still its words.
  assert.equal(B.render([{role: 'system', content: 'S'}, {role: 'user', content: [{type: 'image_url', image_url: {url: png}}, {type: 'text', text: 'What is this?'}]}]).transcript, 'What is this?');
});
