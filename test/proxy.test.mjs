import test from "node:test";
import assert from "node:assert/strict";
import P from "../content/proxy.js";
import S from "../content/sources.js";

/* The campus proxy. The pages below are what https://libproxy.gnu.ac.kr answered on 2026-12-16
   to a reader who was not signed in: every step is a 200 with the next address written in the
   page, which a download never follows by itself. */
const GNU = "https://libproxy.gnu.ac.kr/_Lib_Proxy_Url/";
const YONSEI = "https://access.yonsei.ac.kr/link.n2s?url=";
const ENTRY_PAGE = "<html><head></head><body></body><script>\nwindow.location='https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573';\n</script></html>";
const SIGNED_OUT_PAGE = "<html><head><META HTTP-EQUIV=Refresh CONTENT=\"0; URL='http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y?off_campus_url=http://lps3.doi.org.libproxy.gnu.ac.kr/10.1126/science.aaf5573'\"></head></html>";

test("the address a reader pastes becomes the prefix the plugin uses", () => {
	assert.equal(P.normalizePrefix("http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href"), GNU, "a bookmarklet's tail is dropped, and the rewriting proxy is asked over https");
	assert.equal(P.normalizePrefix("javascript:location.href='http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href;"), GNU);
	assert.equal(P.normalizePrefix("  http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/ "), GNU);
	assert.equal(P.normalizePrefix(YONSEI), YONSEI, "a link proxy is left exactly as typed");
	assert.equal(P.normalizePrefix("http://proxy.example.edu/login?url="), "http://proxy.example.edu/login?url=", "http is only upgraded for the rewriting kind");
	assert.equal(P.normalizePrefix("https://p.example/?u=%URL%"), "https://p.example/?u=%URL%");
	assert.equal(P.normalizePrefix("'https://p.example/go?u='+encodeURIComponent(location.href)"), "https://p.example/go?u=%URL%");
	assert.equal(P.normalizePrefix(""), "");
});

test("a paper URL is appended to the Gyeongsang prefix as it is, and never wrapped twice", () => {
	const paper = "https://www.nature.com/articles/s41586-020-2649-2.pdf";
	assert.equal(P.proxify(paper, GNU), GNU + paper);
	assert.equal(P.proxify(paper, "http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href"), GNU + paper, "the pasted bookmarklet form works the same");
	assert.equal(P.proxify(GNU + paper, GNU), GNU + paper);
	const rewritten = "https://www-nature-com.libproxy.gnu.ac.kr/articles/s41586-020-2649-2.pdf";
	assert.equal(P.proxify(rewritten, GNU), rewritten, "one of the proxy's own rewritten hosts is already proxied");
	assert.ok(P.viaProxy(rewritten, GNU) && P.viaProxy(GNU + paper, GNU));
	assert.ok(!P.viaProxy(paper, GNU) && !P.viaProxy("https://notlibproxy.gnu.ac.kr.evil.example/x", GNU));
	// The sources module hands out the same functions, so the importer and the window agree.
	assert.equal(S.proxify(paper, GNU), GNU + paper);
	assert.equal(S.proxyLandingURL({ doi: "10.1/x" }, "http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/"), GNU + "https://doi.org/10.1/x");
});

test("Yonsei's link proxy behaves exactly as before", () => {
	assert.equal(P.proxify("https://www.nature.com/a.pdf", YONSEI), YONSEI + "https://www.nature.com/a.pdf");
	assert.ok(P.viaProxy(YONSEI + "https://x/a", YONSEI));
	assert.ok(!P.viaProxy("https://access.yonsei.ac.kr/other", YONSEI), "a plain prefix is matched as a prefix");
	assert.ok(!P.isHopProxy(YONSEI));
	assert.equal(P.loginStartURL(YONSEI), "https://access.yonsei.ac.kr", "the portal signs in at its own front page");
});

test("signing in to a rewriting proxy starts from a proxied page, because its front page is an error", () => {
	assert.equal(P.loginStartURL(GNU), GNU + "https://www.sciencedirect.com/");
	assert.equal(P.loginStartURL("http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href"), GNU + "https://www.sciencedirect.com/");
	assert.equal(P.loginStartURL("https://login.ezproxy.example.edu/login?url="), "https://login.ezproxy.example.edu/login?url=https://www.sciencedirect.com/");
	assert.equal(P.loginStartURL(GNU, "https://lib.gnu.ac.kr/login"), "https://lib.gnu.ac.kr/login", "the reader's own sign-in address wins");
	assert.equal(P.loginStartURL(""), null);
});

test("the next address is read out of a hop page, and only out of a hop page", () => {
	assert.equal(P.hopTarget(ENTRY_PAGE, GNU + "https://doi.org/10.1126/science.aaf5573"), "https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573");
	assert.match(P.hopTarget(SIGNED_OUT_PAGE, "https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573"), /^http:\/\/www\.remotecheck\.co\.kr\/proxy\/gnu\/proxy_check\.asp/);
	assert.equal(P.hopTarget("<script>location.replace(\"/next?a=1&amp;b=2\")</script>", "https://h.example/x"), "https://h.example/next?a=1&b=2");
	assert.equal(P.hopTarget("%PDF-1.7 ..."), null);
	assert.equal(P.hopTarget("<html>" + "x".repeat(5000) + "<script>window.location='https://e.example/'</script></html>", "https://h.example/"), null, "a real page that assigns location somewhere is not a hop");
	assert.equal(P.hopTarget(""), null);
});

test("without a session the chain ends at the campus sign-in; with one it ends at the publisher", async () => {
	const probe = GNU + "https://doi.org/10.1126/science.aaf5573";
	const signedOut = { [probe]: ENTRY_PAGE, "https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573": SIGNED_OUT_PAGE };
	const asked = [];
	const out = await P.resolveHops(probe, GNU, async url => { asked.push(url); return signedOut[url]; }, { deep: true });
	assert.equal(out.login, true);
	assert.equal(out.url, "https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573");
	assert.equal(asked.length, 2);

	const signedIn = { [probe]: ENTRY_PAGE, "https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573": "<html><title>Science</title>" + "article ".repeat(900) + "</html>" };
	const live = await P.resolveHops(probe, GNU, async url => signedIn[url], { deep: true });
	assert.equal(live.login, false);
	assert.equal(live.url, "https://doi-org.libproxy.gnu.ac.kr/10.1126/science.aaf5573");

	// A download reads the entry page only, never the (possibly large) document behind it.
	const once = [];
	const first = await P.resolveHops(GNU + "https://www.nature.com/a.pdf", GNU, async url => { once.push(url); return "<script>window.location='https://www-nature-com.libproxy.gnu.ac.kr/a.pdf';</script>"; });
	assert.deepEqual(once, [GNU + "https://www.nature.com/a.pdf"]);
	assert.equal(first.url, "https://www-nature-com.libproxy.gnu.ac.kr/a.pdf");

	// A link proxy is never read at all.
	const none = await P.resolveHops(YONSEI + "https://x/a.pdf", YONSEI, async () => { throw new Error("must not be asked"); });
	assert.equal(none.url, YONSEI + "https://x/a.pdf");
	assert.equal(none.login, false);
});

test("the settings pane offers both campuses and the sign-in window loads the proxy helpers", async () => {
	const fs = await import("node:fs");
	const read = name => fs.readFileSync(new URL("../" + name, import.meta.url), "utf8");
	const pane = read("content/preferences.xhtml");
	assert.ok(pane.includes(P.PRESETS.yonsei.prefix) && pane.includes(P.PRESETS.gnu.prefix));
	for (const page of ["content/proxylogin.xhtml", "content/search.xhtml"]) {
		const html = read(page), at = html.indexOf("content/proxy.js");
		assert.ok(at > 0, page + " loads proxy.js");
		const user = html.indexOf(page.includes("search") ? "content/sources.js" : "content/proxylogin.js");
		assert.ok(at < user, page + " loads it before the script that uses it");
	}
	const I18N = (await import("../content/i18n.js")).default;
	for (const locale of ["en", "ko"]) assert.notEqual(I18N.make(locale)("prefProxyPresetGnu"), "prefProxyPresetGnu", locale);
});

test("a proxied article page is read for the PDF it names, and a sign-in is told apart", async () => {
	const GNU = P.PRESETS.gnu.prefix;
	assert.equal(P.pdfLinkIn('<meta content="/doi/pdf/10.1/x?a=1&amp;b=2" name="citation_pdf_url">', "https://pubs-acs-org.libproxy.gnu.ac.kr/doi/10.1/x"),
		"https://pubs-acs-org.libproxy.gnu.ac.kr/doi/pdf/10.1/x?a=1&b=2");
	assert.equal(P.pdfLinkIn("<html><title>no meta</title></html>", "https://x/"), null);

	// Signed in: the entry hop, then the article page, whose PDF is on the publisher's own host.
	const entry = GNU + "https://doi.org/10.1038/s41586-020-1";
	const pages = {
		[entry]: { text: "<script>window.location='https://doi-org.libproxy.gnu.ac.kr/10.1038/s41586-020-1';</script>" },
		"https://doi-org.libproxy.gnu.ac.kr/10.1038/s41586-020-1": { url: "https://www-nature-com.libproxy.gnu.ac.kr/articles/s41586-020-1",
			text: "<html><head>" + "<!-- pad -->".repeat(500) + '<meta name="citation_pdf_url" content="https://www.nature.com/articles/s41586-020-1.pdf"/></head></html>' },
	};
	const asked = [];
	const got = await P.pdfBehind(entry, GNU, async url => { asked.push(url); return pages[url]; });
	assert.equal(got.login, false);
	assert.equal(got.url, GNU + "https://www.nature.com/articles/s41586-020-1.pdf");
	assert.equal(asked.length, 2);

	// A link the proxy already rewrote is used as it is.
	const rewritten = await P.pdfBehind("https://a-b.libproxy.gnu.ac.kr/x", GNU, async () => ({ text: '<meta name="citation_pdf_url" content="https://a-b.libproxy.gnu.ac.kr/x.pdf">' }));
	assert.equal(rewritten.url, "https://a-b.libproxy.gnu.ac.kr/x.pdf");

	// Signed out, as measured: the rewritten host answers with a refresh to the campus check.
	const out = await P.pdfBehind("https://doi-org.libproxy.gnu.ac.kr/10.1/x", GNU, async () => ({ text: "<META HTTP-EQUIV=Refresh CONTENT=\"0; URL='http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y'\">" }));
	assert.deepEqual([out.login, out.url], [true, null]);
	// Or an HTTP redirect that ends at the library's own sign-in page.
	const redirected = await P.pdfBehind("https://doi-org.libproxy.gnu.ac.kr/10.1/x", GNU, async () => ({ url: "https://lib.gnu.ac.kr/#/login?url=x", text: "<html></html>" }));
	assert.equal(redirected.login, true);

	// A page that names no PDF, and a request that fails: nothing to try, no sign-in claimed.
	const none = await P.pdfBehind("https://a.libproxy.gnu.ac.kr/x", GNU, async () => ({ text: "<html></html>" }));
	assert.deepEqual([none.login, none.url], [false, null]);
	const failed = await P.pdfBehind("https://a.libproxy.gnu.ac.kr/x", GNU, async () => { throw new Error("timeout"); });
	assert.equal(failed.url, null); assert.equal(failed.error.message, "timeout");
});

/* The session check of the sign-in window. The pages are the ones the proxy answered with on
   2026-12-17: its entry address always hops to the rewritten host, and that host answers a reader
   without a session with a refresh to the campus check. */
const START = GNU + "https://www.sciencedirect.com/";
const DIRECT = "https://www-sciencedirect-com.libproxy.gnu.ac.kr/";
const HOP = { status: 200, text: "<html><head></head><body></body><script>\nwindow.location='" + DIRECT + "';\n</script></html>" };
const REFUSED = { status: 200, text: "<html><head><META HTTP-EQUIV=Refresh CONTENT=\"0; URL='http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y?off_campus_url=http://lps3.www.sciencedirect.com.libproxy.gnu.ac.kr/'\"></head></html>" };
const PUBLISHER = { status: 200, text: "<html><title>ScienceDirect</title>" + "journals and books ".repeat(400) + "</html>" };

test("the session check follows the proxy's own pages, and asks its entry address only once", async () => {
	let asked = [];
	const signedOut = await P.sessionProbe(GNU, async url => { asked.push(url); return url === START ? HOP : REFUSED; });
	assert.deepEqual([signedOut.signedIn, signedOut.login, signedOut.error], [false, true, undefined]);
	assert.deepEqual(asked, [START, DIRECT]);
	assert.equal(signedOut.direct, DIRECT, "the rewritten address is remembered for the next question");
	assert.deepEqual(signedOut.steps.map(step => [step.status, step.bytes > 0, Boolean(step.next)]), [[200, true, true], [200, true, true]]);
	assert.match(signedOut.steps[1].next, /remotecheck/);

	// The next question goes straight to the rewritten host: the entry address clears a cookie each time it is asked.
	asked = [];
	const signedIn = await P.sessionProbe(GNU, async url => { asked.push(url); return PUBLISHER; }, { direct: signedOut.direct });
	assert.deepEqual([signedIn.signedIn, signedIn.login], [true, false]);
	assert.deepEqual(asked, [DIRECT]);

	// From the entry address with a session: the hop, then the publisher's page.
	const fresh = await P.sessionProbe(GNU, async url => url === START ? HOP : PUBLISHER);
	assert.deepEqual([fresh.signedIn, fresh.direct, fresh.steps.length], [true, DIRECT, 2]);

	// An HTTP redirect that ends at the library's sign-in form is a no as well, and is not remembered as the address to ask.
	const redirected = await P.sessionProbe(GNU, async () => ({ status: 200, url: "https://lib.gnu.ac.kr/#/login?url=x", text: "<html></html>" }));
	assert.deepEqual([redirected.signedIn, redirected.login, redirected.direct], [false, true, ""]);
	assert.equal(redirected.steps[0].ended, "https://lib.gnu.ac.kr/#/login?url=x");
});

test("the session check never says yes to nothing: no answer, an empty page and a failing proxy are errors", async () => {
	for (const [answer, message] of [
		[{ status: 0, text: "" }, /no answer/],
		[{ status: 503, text: "<html>Service Unavailable</html>" }, /HTTP 503/],
		[{ status: 200, text: "  \n" }, /empty page/],
	]) {
		const res = await P.sessionProbe(GNU, async () => answer, { direct: DIRECT });
		assert.deepEqual([res.signedIn, res.login], [false, false], JSON.stringify(answer));
		assert.match(res.error.message, message);
	}
	// A request that throws, and a chain that never ends.
	const thrown = await P.sessionProbe(GNU, async () => { throw new Error("timeout"); });
	assert.deepEqual([thrown.signedIn, thrown.login, thrown.error.message], [false, false, "timeout"]);
	let n = 0;
	const endless = await P.sessionProbe(GNU, async () => ({ status: 200, text: "<script>window.location='https://a-b.libproxy.gnu.ac.kr/" + (++n) + "';</script>" }));
	assert.deepEqual([endless.signedIn, endless.login], [false, false]);
	assert.match(endless.error.message, /kept sending/);
	assert.equal(endless.steps.length, 4);
	// The proxy's own refusal ("abnormal access", what its front page says) is not a publisher's page.
	const refusal = await P.sessionProbe(GNU, async () => ({ status: 200, text: "<html><body>비정상적인 접근입니다.</body></html>" }), { direct: DIRECT });
	assert.deepEqual([refusal.signedIn, refusal.login], [false, false]);
	assert.match(refusal.error.message, /refused/);
	// A publisher's own refusal that came through the proxy is still an answer through the proxy.
	const wall = await P.sessionProbe(GNU, async () => ({ status: 403, text: "<html>" + "Are you a robot? ".repeat(300) + "</html>" }), { direct: DIRECT });
	assert.equal(wall.signedIn, true);
	// A link proxy is not this function's to ask.
	const link = await P.sessionProbe(YONSEI, async () => { throw new Error("must not be asked"); });
	assert.deepEqual([link.signedIn, link.login, link.steps.length], [false, false, 0]);
});

test("Gyeongsang's library has a page that passes its sign-in on to the proxy; a sign-in form is told by its address", () => {
	assert.equal(P.carryURL(GNU), "https://lib.gnu.ac.kr/#/proxy");
	assert.equal(P.carryURL("http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href"), "https://lib.gnu.ac.kr/#/proxy", "whatever form the prefix was pasted in");
	assert.equal(P.carryURL(YONSEI), null);
	assert.equal(P.carryURL("https://login.ezproxy.example.edu/login?url="), null);
	assert.equal(P.carryURL(""), null);
	assert.equal(P.presetFor(GNU).name, "gnu");
	assert.equal(P.presetFor("https://libproxy.example.ac.kr/_Lib_Proxy_Url/"), null);

	for (const url of ["https://lib.gnu.ac.kr/#/login?url=http:~2F~2Fwww.sciencedirect.com", "https://lib.gnu.ac.kr/#/login",
		"http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y", "https://sso.example.edu/auth?next=x", "https://x.example/signin"]) {
		assert.equal(P.signInAddress(url), true, url);
	}
	// The library's front page and its hand-over page are where a reader it knows stands, not a form.
	for (const url of ["https://lib.gnu.ac.kr/#/", "https://lib.gnu.ac.kr/", "https://lib.gnu.ac.kr/#/proxy", DIRECT,
		"https://www-nature-com.libproxy.gnu.ac.kr/articles/authors-and-referees", "about:blank", ""]) {
		assert.equal(P.signInAddress(url), false, url);
	}
});

test("an address in a report keeps where it points and drops what could sign someone in", () => {
	const cases = [
		["https://libproxy.gnu.ac.kr/lp1129_login~req.do?nurl=https%3A%2F%2Flib.gnu.ac.kr&liid=QWxhZGRpbjpvcGVuIHNlc2FtZQ", "https://libproxy.gnu.ac.kr/lp1129_login~req.do?nurl&liid"],
		["https://pdf.sciencedirectassets.com/271234/1-s2.0-S0001/main.pdf?X-Amz-Security-Token=IQoJb3JpZ2luX2Vj&X-Amz-Signature=0a1b2c", "https://pdf.sciencedirectassets.com/271234/1-s2.0-S0001/main.pdf?X-Amz-Security-Token&X-Amz-Signature"],
		["https://lib.gnu.ac.kr/#/login?url=http:~2F~2Fwww.sciencedirect.com", "https://lib.gnu.ac.kr/#/login?url"],
		["https://reader:hunter2@host.example/a/b", "https://host.example/a/b"],
		["https://x.example/s/AbCdEf0123456789AbCdEf0123456789/file.pdf", "https://x.example/s/…/file.pdf"],
		["https://www.sciencedirect.com/science/article/pii/S0092867421000015;jsessionid=0A1B2C3D4E5F", "https://www.sciencedirect.com/science/article/pii/S0092867421000015"],
		[GNU + "https://doi.org/10.1016/j.cell.2021.01.001", GNU + "https://doi.org/10.1016/j.cell.2021.01.001"],
		[GNU + "https://x.example/a?token=abc123", GNU + "https://x.example/a?token"],
		["https://lib.gnu.ac.kr/#/", "https://lib.gnu.ac.kr/#/"],
		["", ""],
	];
	for (const [given, shown] of cases) assert.equal(P.publicURL(given), shown, given);
	assert.ok(P.publicURL("not an address " + "x".repeat(100)).length <= 61);
});

test("the report says what was seen, lists cookies by name, and shortens every address in the download lines", () => {
	const text = P.report({
		plugin: "0.58.2", app: "10.0.11", platform: "Windows", when: new Date(2026, 11, 17, 14, 5).getTime(),
		prefix: "http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href", start: START, carry: P.carryURL(GNU), carried: 1,
		at: "https://lib.gnu.ac.kr/#/login?url=http:~2F~2Fwww.sciencedirect.com",
		path: [{ at: 250, url: START }, { at: 1500, url: "http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y?off_campus_url=http://x" }, { at: 2250, url: "https://lib.gnu.ac.kr/#/login?url=http:~2F~2Fwww.sciencedirect.com" }],
		layout: { window: [1000, 781], host: [1000, 664.5], page: [1000, 664.5], pinned: false },
		probe: { signedIn: false, login: true, steps: [{ url: START, status: 200, bytes: 120, next: DIRECT }, { url: DIRECT, status: 200, bytes: 205, next: "http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y?off_campus_url=http://x" }] },
		cookies: [{ host: "lib.gnu.ac.kr", name: "LOPEPYXIS2GNU", session: false, expires: new Date(2026, 11, 17, 14, 30).getTime() }, { host: ".libproxy.gnu.ac.kr", name: "LPSESSION", session: true, expires: 0 }],
		trail: [{ at: new Date(2026, 11, 17, 14, 1, 2).getTime(), line: "PDF download failed (https://doi-org.libproxy.gnu.ac.kr/10.1/x?sid=SECRETSID): Downloaded file was not a supported type" }]
	}).split("\n");
	assert.equal(text[0], "ZotPoP 0.58.2 | Zotero 10.0.11 | Windows | 12-17 14:05");
	assert.equal(text[1], "proxy: " + GNU + " (rewriting), preset gnu");
	assert.ok(text.includes("hand-over page: https://lib.gnu.ac.kr/#/proxy, used 1 time"));
	assert.ok(text.includes("page shown: https://lib.gnu.ac.kr/#/login?url"));
	const at = text.indexOf("pages, in order:");
	assert.deepEqual(text.slice(at + 1, at + 4), ["  +0.3s " + START, "  +1.5s http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus", "  +2.3s https://lib.gnu.ac.kr/#/login?url"]);
	assert.ok(text.includes("layout: window 1000x781, page area 1000x665, page 1000x665"));
	assert.ok(text.includes("session: no, sent to the sign-in"));
	assert.ok(text.includes("  200 205 B  " + DIRECT + "  ->  http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus"));
	assert.ok(text.includes("  lib.gnu.ac.kr: LOPEPYXIS2GNU (until 12-17 14:30)"));
	assert.ok(text.includes("  .libproxy.gnu.ac.kr: LPSESSION"));
	assert.ok(text.includes("  14:01:02 PDF download failed (https://doi-org.libproxy.gnu.ac.kr/10.1/x?sid): Downloaded file was not a supported type"));
	assert.ok(!text.join("\n").includes("SECRETSID"));

	// The other outcomes are said as plainly.
	const lines = info => P.report(info).split("\n");
	assert.ok(lines({ prefix: GNU, probe: { signedIn: true, steps: [] }, cookies: [] }).includes("session: yes"));
	assert.ok(lines({ prefix: GNU, probe: { error: new Error("no answer from the proxy"), steps: [] } }).includes("session: not checked (no answer from the proxy)"));
	assert.ok(lines({ prefix: GNU, cookies: null }).includes("cookies: not readable"));
	assert.ok(lines({ prefix: GNU, cookies: [] }).includes("cookies, names only: none"));
	assert.ok(lines({ prefix: YONSEI }).includes("proxy: " + YONSEI.replace("?url=", "?url") + " (link), preset yonsei"));
	assert.ok(lines({}).includes("proxy: (none)") && lines({}).includes("session: not asked") && lines({}).includes("recent downloads: none logged"));
	assert.ok(lines({ prefix: GNU, viewer: true }).includes("the page was opened in Zotero's own viewer instead"));
});

test("the sign-in window is laid out by its own rules, not the search window's", async () => {
	const fs = await import("node:fs");
	const read = name => fs.readFileSync(new URL("../" + name, import.meta.url), "utf8");
	const html = read("content/proxylogin.xhtml"), css = read("content/search.css");
	/* The search window's status line may grow (it is one cell of a footer row). In the sign-in
	   window's column the same rule took half of the window from the page, so the status line
	   there has its own name, and the row that holds the page is the only one that stretches. */
	assert.match(css, /#statusbar\s*\{[^}]*flex:\s*1 1 160px/, "the rule that must not reach the sign-in window is still the search window's");
	assert.doesNotMatch(html, /id="statusbar"/);
	for (const id of ["app", "pl-bar", "pl-back", "pl-reload", "pl-url", "pl-report", "pl-check", "pl-close", "pl-intro", "pl-browser-host", "pl-foot", "pl-status"]) {
		assert.ok(html.includes('id="' + id + '"'), id);
	}
	assert.match(html, /<div id="app" class="pl-app">/);
	const rule = selector => (new RegExp("(?:^|\\n)" + selector.replace(/[.#>]/g, "\\$&") + "\\s*\\{([^}]*)\\}").exec(css) || ["", ""])[1];
	assert.match(rule("#app.pl-app"), /padding:\s*0/);
	assert.match(rule("#pl-bar"), /flex:\s*none/);
	assert.match(rule("#pl-bar"), /flex-wrap:\s*nowrap/, "below 1440 px the search window wraps its toolbar; this one must not");
	assert.match(rule("#pl-bar > .spacer"), /flex:\s*1 1 0/);
	assert.match(rule(".pl-intro"), /flex:\s*none/);
	assert.match(rule("#pl-foot"), /flex:\s*none/);
	assert.match(rule("#pl-browser-host"), /flex:\s*1 1 auto/);
	assert.match(rule("#pl-browser-host"), /min-height:\s*0/);
	assert.match(rule("#pl-browser-host"), /display:\s*flex/);
	assert.match(rule("#pl-browser"), /flex:\s*1 1 auto/);
	// The script no longer sizes the rows itself: it used to give the page what a too-tall status line left over.
	const js = read("content/proxylogin.js");
	assert.doesNotMatch(js, /statusbar/);
	assert.doesNotMatch(js, /Math\.max\(240/);
	// Every label the window sets exists in both languages.
	const I18N = (await import("../content/i18n.js")).default;
	const keys = [...js.matchAll(/\bt\(\s*(?:opening \? )?"([A-Za-z]+)"(?:\s*:\s*"([A-Za-z]+)")?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean);
	assert.ok(keys.includes("loginReport") && keys.includes("loginCarryFailed") && keys.includes("loginAlready") && keys.includes("loginOk"));
	for (const locale of ["en", "ko"]) for (const key of keys) assert.ok(key in I18N.STRINGS[locale], locale + " " + key);
});

/* A paywalled paper's PDF, fetched the way the importer fetches it, against a model of the proxy:
   its entry address hops to the rewritten host; without a session that host answers with the
   refresh to the campus check; with one it follows the DOI to the publisher's article page,
   which names its PDF. What the real proxy does with a session has not been observed (that needs
   a reader's sign-in), so `doiRoute` covers the ways it may treat the DOI resolver. */
async function paywalled({ session, doiRoute = "carried" }) {
	const fs = await import("node:fs");
	const vm = await import("node:vm");
	const source = fs.readFileSync(new URL("../content/importer.js", import.meta.url), "utf8");
	const DOI = "10.1016/j.cell.2021.01.001";
	const rewrite = url => url.replace(/^https?:\/\/([^/]+)/, (all, host) => "https://" + host.replace(/\./g, "-") + ".libproxy.gnu.ac.kr");
	const ARTICLE = "https://www.cell.com/cell/fulltext/S0092-8674(21)00001-5", PDF = "https://www.cell.com/cell/pdf/S0092-8674(21)00001-5.pdf";
	const articlePage = "<html><head>" + "<!-- pad -->".repeat(500) + '<meta name="citation_pdf_url" content="' + PDF + '"/></head><body>full text</body></html>';
	const paywall = "<html><head>" + "<!-- pad -->".repeat(500) + "</head><body>Purchase access</body></html>";
	const refused = "<html><head><META HTTP-EQUIV=Refresh CONTENT=\"0; URL='http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y?off_campus_url=http://lps3.doi.org.libproxy.gnu.ac.kr/" + DOI + "'\"></head></html>";
	// One request, as the proxy and the sites would answer it: { text, url } with where it ended.
	function answer(url) {
		if (url.startsWith(GNU)) return { text: "<script>\nwindow.location='" + rewrite(url.slice(GNU.length)) + "';\n</script>", url };
		if (url === "https://doi.org/" + DOI) return { text: paywall, url: ARTICLE };                      // outside the proxy: the publisher's own page
		if (url === ARTICLE) return { text: paywall, url };
		if (!/\.libproxy\.gnu\.ac\.kr\//.test(url)) return { text: "", url };
		if (!session) return { text: refused, url };
		if (url === rewrite("https://doi.org/" + DOI)) {
			if (doiRoute === "carried") return { text: articlePage, url: rewrite(ARTICLE) };              // the proxy follows the DOI itself
			if (doiRoute === "redirected out") return { text: paywall, url: ARTICLE };                       // an HTTP redirect out to the publisher
			if (doiRoute === "hopped out") return { text: "<script>window.location='https://doi.org/" + DOI + "';</script>", url };
			return { text: paywall, url: "https://elsewhere.example/" + doiRoute };
		}
		if (url === rewrite(ARTICLE)) return { text: articlePage, url };
		return { text: "<html></html>", url };
	}
	const asked = [], downloads = [], log = [];
	const Zotero = {
		logError() {},
		Libraries: { get: () => ({ filesEditable: true }) },
		Items: { get: () => null },
		HTTP: { request: async (method, url) => { asked.push(url); const a = answer(url); return { status: 200, responseText: a.text, responseURL: a.url }; } },
		Attachments: {
			addAvailableFile: async () => null,
			importFromURL: async ({ url, contentType }) => {
				downloads.push(url);
				assert.equal(contentType, "application/pdf");
				if (session && url === rewrite(PDF)) return { id: 99, getFilePathAsync: async () => "the.pdf" };
				throw new Error("Downloaded file was not a supported type (PDF or EPUB)");
			}
		}
	};
	const IOUtils = { read: async () => [0x25, 0x50, 0x44, 0x46, 0x2d] };                                   // %PDF-
	const context = vm.createContext({ Zotero, ZotPoPSources: S, ZotPoPProxy: P, IOUtils });
	vm.runInContext(source + "\nglobalThis.__importer = ZotPoPImporter;", context);
	const told = {};
	const item = { id: 5, libraryID: 1, getAttachments: () => [] };
	const result = await context.__importer.fillPDF(item, { doi: DOI, title: "A paywalled paper" }, { proxyPrefix: "http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href", log: line => log.push(line), told });
	return { result, told, asked, downloads, log, rewrite, ARTICLE, PDF, DOI };
}

test("a paywalled paper's PDF comes through the proxy once the reader is signed in", async () => {
	const got = await paywalled({ session: true });
	assert.equal(got.result, "pdf:proxy");
	assert.deepEqual(got.told, {});
	assert.deepEqual(got.downloads, [got.rewrite("https://doi.org/" + got.DOI), got.rewrite(got.PDF)], "the DOI's page is not the PDF; the PDF it names is");
	assert.ok(got.log.includes("PDF named by the article page: " + GNU + got.PDF));
	assert.ok(got.log.includes("PDF attached (proxy): " + got.rewrite(got.PDF)), "the route is said, so a report can show it");
	assert.ok(got.asked.every(url => url.startsWith("https://libproxy.gnu.ac.kr/") || url.endsWith(".libproxy.gnu.ac.kr/" + got.DOI)), "only the proxy is asked");
});

test("without a session the same paper is saved without its PDF and the reason is the sign-in", async () => {
	const got = await paywalled({ session: false });
	assert.equal(got.result, "no pdf");
	assert.deepEqual(got.told, { proxyLogin: true }, "a paper already in the library says so too, so the window can offer the sign-in");
	assert.deepEqual(got.downloads, [got.rewrite("https://doi.org/" + got.DOI)]);
	assert.ok(got.log.some(line => line.startsWith("Library sign-in needed: ")));
	assert.equal(got.log[got.log.length - 1], "No PDF: the library proxy asked for a sign-in");
});

test("a proxy that passes the DOI on to the publisher's own address is handed that address, and it is not called a sign-in", async () => {
	for (const doiRoute of ["redirected out", "hopped out"]) {
		const got = await paywalled({ session: true, doiRoute });
		assert.equal(got.result, "pdf:proxy", doiRoute);
		assert.deepEqual(got.told, {}, doiRoute);
		assert.deepEqual(got.downloads, [got.rewrite("https://doi.org/" + got.DOI), got.rewrite(got.ARTICLE), got.rewrite(got.PDF)], doiRoute);
		assert.ok(got.log.includes("The proxy passed the request on to " + got.ARTICLE + ": asking the proxy for that address"), doiRoute);
		assert.equal(got.asked.includes("https://doi.org/" + got.DOI), doiRoute === "hopped out", "the resolver is followed outside the proxy only when the proxy handed back its bare address");
	}
	// An address the proxy does not carry either: tried once, then given up, and still not a sign-in.
	const lost = await paywalled({ session: true, doiRoute: "nowhere" });
	assert.equal(lost.result, "no pdf");
	assert.deepEqual(lost.told, {});
	assert.equal(lost.downloads.length, 2, "one more address through the proxy, never a loop");
	assert.equal(lost.log[lost.log.length - 1], "No PDF: none of the addresses gave one");

	// The same answers, read by the helper alone.
	const left = await P.pdfBehind("https://doi-org.libproxy.gnu.ac.kr/10.1/x", GNU, async () => ({ url: "https://www.cell.com/cell/fulltext/S1", text: "<html></html>" }));
	assert.deepEqual([left.login, left.left, left.url], [false, "https://www.cell.com/cell/fulltext/S1", null]);
	const hop = await P.pdfBehind("https://doi-org.libproxy.gnu.ac.kr/10.1/x", GNU, async () => ({ text: "<script>window.location='https://doi.org/10.1/x';</script>" }));
	assert.deepEqual([hop.login, hop.left], [false, "https://doi.org/10.1/x"]);
	// A link proxy has no "left": its redirects are real, and the publisher's host is where they end.
	const link = await P.pdfBehind(YONSEI + "https://doi.org/10.1/x", YONSEI, async () => ({ url: "https://www.cell.com/cell/fulltext/S1", text: '<meta name="citation_pdf_url" content="https://www.cell.com/cell/pdf/S1.pdf">' }));
	assert.deepEqual([link.login, link.left, link.url], [false, undefined, YONSEI + "https://www.cell.com/cell/pdf/S1.pdf"]);
});

test("the plugin keeps the last sixty lines an import logged, and the window says the sign-in is needed with the way to it", async () => {
	const fs = await import("node:fs");
	const vm = await import("node:vm");
	const read = name => fs.readFileSync(new URL("../" + name, import.meta.url), "utf8");
	const Zotero = {};
	vm.runInContext(read("src/zotpop.js"), vm.createContext({ Zotero }));
	const plugin = Zotero.ZotPoP;
	for (let i = 1; i <= 75; i++) plugin.note("line " + i);
	assert.equal(plugin._trail.length, 60);
	assert.deepEqual([plugin._trail[0].line, plugin._trail[59].line], ["line 16", "line 75"]);
	assert.ok(plugin._trail.every(entry => typeof entry.at === "number" && typeof entry.line === "string"));
	plugin.note({ toString: () => "not a string" });
	assert.equal(plugin._trail[59].line, "not a string");

	const ui = read("content/ui.js");
	// What an import logs also goes to the plugin, where the sign-in window's report reads it.
	assert.match(ui, /log:\s*msg\s*=>\s*\{\s*log\(msg\);\s*try\s*\{\s*Zotero\.ZotPoP\.note\(msg\);/);
	/* A paper whose PDF needs the sign-in is also "saved without its PDF". The sign-in used to be
	   asked about second, so it was never said: the banner that names the cure comes first, and
	   carries the button that opens the sign-in window. */
	const needed = ui.indexOf("else if (loginRecs.length) proxyLoginBanner(loginRecs);"), missed = ui.indexOf('showBanner(t("importPdfMissed"');
	assert.ok(needed > 0 && missed > needed);
	assert.match(ui, /showBanner\(t\("loginNeeded", recs\.length\), \{ label: t\("loginOpen"\)/);
	assert.match(ui, /Zotero\.ZotPoP\.openProxyLogin\(\)/);
	// A paper already in the library that could not be filled for the same reason counts as well.
	assert.equal((ui.match(/if \(res\.proxyLoginNeeded\) loginRecs\.push\(r\);/g) || []).length, 2);
	const importer = read("content/importer.js");
	assert.match(importer, /status:\s*"exists",[^\n]*proxyLoginNeeded:\s*Boolean\(told\.proxyLogin\)/);
});
