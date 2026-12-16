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
