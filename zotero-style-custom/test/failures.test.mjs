import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const failures = require("../src/failures.js");

const now = new Date(2026, 8, 18, 9, 20);
const refused = hold => Object.assign(new Error(
  "HTTP GET https://api.openalex.org/works?per_page=25&filter=author.id%3AA5024190906&sort=publication_date:desc&select=id,doi,title failed with status code 429"),
  {status: 429, ...(hold ? {hold} : {})});

test("a spent quota says which service, until when, and that nothing was lost", () => {
  const said = failures.describe(refused({until: new Date(2026, 8, 18, 13, 44, 20).getTime(), day: true}), {now});
  // The panel used to print that whole URL. It named no service the reader
  // could recognise, gave them nothing to do, and made a rate limit look like
  // a broken plugin.
  assert.doesNotMatch(said, /https?:\/\//);
  assert.doesNotMatch(said, /status code/);
  assert.match(said, /OpenAlex의 하루 사용량/);
  assert.match(said, /오늘 .*1:45/, "the reader's own clock, rounded up: a minute early is refused again");
  assert.match(said, /저장/, "the reader needs to know the run so far was kept");
  assert.match(failures.describe(refused({until: new Date(2026, 8, 19, 0, 5).getTime(), day: true}), {now}), /내일 /);
});

test("too many requests at once is not called a spent quota", () => {
  const busy = failures.describe(refused(), {now});
  assert.match(busy, /OpenAlex에 요청이 몰려/); assert.doesNotMatch(busy, /하루/); assert.match(busy, /몇 분 뒤/);
  const closed = failures.describe(refused({until: new Date(2026, 8, 18, 9, 50).getTime(), day: false}), {now});
  assert.match(closed, /지금은 요청을 받지 않습니다\. 오늘 .*9:50/); assert.doesNotMatch(closed, /하루/);
});

test("the sentence is in the reader's language to the last word", () => {
  const i18n = require("../src/i18n.js"), {en} = require("../src/strings.js");
  i18n.load(en); i18n.use("en-US");
  try {
    for (const hold of [null, {until: new Date(2026, 8, 18, 13, 45).getTime(), day: true}, {until: new Date(2026, 8, 19, 0, 5).getTime(), day: false}]) {
      const said = failures.describe(refused(hold), {now});
      assert.doesNotMatch(said, /[가-힣]/); assert.match(said, /OpenAlex/);
    }
    assert.doesNotMatch(failures.describe(Object.assign(new Error("x"), {status: 503}), {now}), /[가-힣]/, "an unknown service is named in English too");
  } finally { i18n.use("ko-KR"); }
});

test("each failure gets the sentence that fits it", () => {
  const at = (status, url) => Object.assign(new Error("x"), {status, url});
  assert.match(failures.describe(at(403, "https://www.easyscholar.cc/open/x"), {now}), /easyScholar.*API 키/s);
  assert.match(failures.describe(at(404, "https://api.crossref.org/works/10.1/x"), {now}), /Crossref.*기록이 없습니다/s);
  assert.match(failures.describe(at(503, "https://api.openalex.org/works"), {now}), /서버에 일시적인/);
  assert.match(failures.describe(new Error("request timed out"), {now}), /응답이 너무 늦어/);
  assert.match(failures.describe(new Error("The operation was aborted"), {now}), /중지/);
});

test("a message already written for this user is left exactly as it is", () => {
  const mine = "설정에서 본인의 easyScholar API 키를 입력하세요.";
  assert.equal(failures.describe(new Error(mine), {now}), mine);
  assert.equal(failures.describe(new Error("문헌을 하나 선택하세요."), {now}), "문헌을 하나 선택하세요.");
});

test("a service nobody recognises still produces a sentence, not a URL", () => {
  const said = failures.describe(Object.assign(
    new Error("HTTP GET https://example.invalid/a/b failed with status code 418"), {status: 418}), {now});
  assert.doesNotMatch(said, /https?:\/\//);
  assert.match(said, /418/);
});

test("nothing in, nothing out", () => {
  assert.equal(failures.describe(null), "");
  assert.equal(failures.status({}), 0);
  assert.equal(failures.service(""), "");
});

test('a guard the library or reader tools raise in English reaches the reader as a Korean sentence', () => {
  assert.equal(failures.describe(new Error('Select at least two annotations')), '병합할 주석을 두 개 이상 선택하세요.');
  assert.equal(failures.describe(new Error('A group name is required')), '탭 그룹 이름을 입력하세요.');
  assert.equal(failures.describe(new Error('Merge requires the same annotation color')), '색이 같은 주석만 병합할 수 있습니다.');
  // A sentence written for the reader already passes through untouched.
  assert.equal(failures.describe(new Error('주석을 먼저 선택하세요.')), '주석을 먼저 선택하세요.');
});
