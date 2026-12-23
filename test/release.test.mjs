/* Releases: what goes on GitHub, in which order, and what the update lists say. scripts/release.mjs runs here
   against a folder of its own, with git, the GitHub CLI and the download answered by the test. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {PLUGINS, REPO, BRANCH, listURL, named, updateList, readmeWith, remoteOf, release, sha256} from "../scripts/release.mjs";

const REAL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = Buffer.from("the packed plugin");
const LISTING = "origin\thttps://github.com/JAEYOONSUNG/zotero-plugins.git (push)\nfork\thttps://github.com/git-jiwon/zotero-plugins.git (fetch)\nfork\thttps://github.com/git-jiwon/zotero-plugins.git (push)\n";

/* A repository with the two manifests, a README and the lists of an earlier release. */
function repository(t, which, {answers = {}, served = FILE, version = "2.0.0"} = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "release-"));
	t.after(() => fs.rmSync(root, {recursive: true, force: true}));
	const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true}); fs.writeFileSync(path.join(root, name), text); };
	const read = name => { try { return fs.readFileSync(path.join(root, name), "utf8"); } catch (_) { return null; } };
	const {dir, prefix} = PLUGINS[which], id = which + "@example.org";
	const manifest = {name: which, version, applications: {zotero: {id, update_url: listURL(PLUGINS[which].lists[0]), strict_min_version: "9.0", strict_max_version: "10.*"}}};
	write(path.posix.join(dir, "manifest.json"), JSON.stringify(manifest));
	write("README.md", "| **Zotelier** | [zotelier-1.0.0.xpi](https://old/zotelier-1.0.0.xpi) |\n| **ZotPoP** | [zotpop-1.0.0.xpi](https://old/zotpop-1.0.0.xpi) |\n");
	for (const list of PLUGINS[which].lists) write(list, JSON.stringify(updateList({...manifest, version: "1.0.0"}, "https://old/" + prefix + "-1.0.0.xpi", "a".repeat(64))));
	const calls = [], said = [], waits = [];
	const sh = (cmd, args) => {
		const line = [cmd === process.execPath ? "node" : cmd, ...args].join(" ").split(root).join("").split("\\").join("/");
		calls.push(line);
		for (const [start, answer] of Object.entries(answers)) if (line.startsWith(start)) return typeof answer === "function" ? answer(calls) : answer;
		if (line.startsWith("git remote -v")) return LISTING;
		if (line.startsWith("git symbolic-ref")) return "work\n";
		if (line.startsWith("git rev-parse")) return "abc1234\n";
		if (line.startsWith("gh release view")) return null; // not published
		if (line.startsWith("node /scripts/py.mjs scripts/build.py")) { write(path.posix.join(dir, "build", `${prefix}-${version}.xpi`), FILE); return "Built"; }
		return "";
	};
	const download = async url => { calls.push("download " + url); return served; };
	const run = (options = {}) => release(which, {root, sh, download, say: line => said.push(line), wait: async ms => { waits.push(ms); }, ...options});
	return {root, read, write, calls, said, waits, run, id, manifest};
}
const before = (calls, first, second) => { const a = calls.findIndex(c => c.startsWith(first)), b = calls.findIndex(c => c.startsWith(second)); assert.ok(a >= 0 && b >= 0 && a < b, `${first} (${a}) before ${second} (${b})`); };

test("a release: pushed, published, downloaded again and compared, and only then named in the update list", async t => {
	const r = repository(t, "zotelier"), link = `https://github.com/${REPO}/releases/download/zotelier-v2.0.0/zotelier-2.0.0.xpi`;
	let listAtDownload = null;
	const out = await r.run({trailers: ["Reviewed-by: A"], download: async url => { r.calls.push("download " + url); listAtDownload = r.read("updates/zotelier.json"); return FILE; }});
	for (const [a, b] of [["git status", "node"], ["git fetch --quiet fork main", "git merge-base"], ["node", "git push"], ["git push", "gh release create zotelier-v2.0.0 "], ["gh release create", "download"], ["download", "git add"], ["git add", "git commit"]]) before(r.calls, a, b);
	assert.match(listAtDownload, /"1\.0\.0"/, "the list still names the earlier release while the new file is being checked");
	const list = JSON.parse(r.read("updates/zotelier.json"));
	assert.deepEqual(list, {addons: {[r.id]: {updates: [{version: "2.0.0", update_link: link, update_hash: "sha256:" + sha256(FILE), applications: {zotero: {strict_min_version: "9.0", strict_max_version: "10.*"}}}]}}});
	assert.deepEqual(out.list, list);
	assert.match(r.read("README.md"), new RegExp(`\\[zotelier-2\\.0\\.0\\.xpi\\]\\(${link.replaceAll(".", "\\.")}\\)`));
	assert.match(r.read("README.md"), /\[zotpop-1\.0\.0\.xpi\]\(https:\/\/old/, "the other plugin's link stays");
	// Both branches, together, never forced, and to this repository only.
	const pushes = r.calls.filter(c => c.startsWith("git push"));
	assert.deepEqual(pushes, Array(2).fill("git push --quiet --atomic fork HEAD:refs/heads/main HEAD:refs/heads/work"));
	assert.ok(!r.calls.some(c => / origin\b|--force|(^| )-f( |$)/.test(c)));
	const create = r.calls.find(c => c.startsWith("gh release create"));
	assert.ok(create.includes(`-R ${REPO}`) && create.includes("--title Zotelier 2.0.0") && create.includes("--target abc1234") && create.endsWith("--latest=true"), create);
	assert.ok(r.calls.includes("git commit --quiet -m Release: Zotelier 2.0.0 --trailer Reviewed-by: A"));
	assert.ok(r.calls.includes("git add -- updates/zotelier.json README.md"));
});

test("ZotPoP's release is written to its own list and to the one its earlier copies read", async t => {
	const r = repository(t, "zotpop"); await r.run();
	assert.equal(r.read("updates/zotpop-fork.json"), r.read("updates/zotpop.json"));
	assert.match(r.read("updates/zotpop.json"), /"version": "2\.0\.0"/);
	assert.ok(r.calls.find(c => c.startsWith("gh release create")).endsWith("--latest=false"), "Zotelier's release stays the repository's latest");
});

test("a published file that is not the one built here changes no update list", async t => {
	const r = repository(t, "zotelier", {served: Buffer.from("something else")}), was = [r.read("updates/zotelier.json"), r.read("README.md")];
	await assert.rejects(r.run(), /not the one built here/);
	assert.deepEqual([r.read("updates/zotelier.json"), r.read("README.md")], was);
	assert.ok(!r.calls.some(c => c.startsWith("git commit")));
	// Not there yet: asked again a few times, then left for a later run.
	const late = repository(t, "zotelier", {served: null});
	await assert.rejects(late.run(), /run this again/);
	assert.equal(late.calls.filter(c => c.startsWith("download")).length, 6); assert.equal(late.waits.length, 5);
	assert.ok(!late.calls.some(c => c.startsWith("git commit")));
});

test("nothing is built or published from a tree with changes, behind GitHub, or at a version already released", async t => {
	const stops = async (which, answers, reason, more = () => {}) => {
		const r = repository(t, which, {answers}); more(r);
		await assert.rejects(r.run(), reason);
		assert.ok(!r.calls.some(c => /^(git push|gh release create|git commit|download)/.test(c)), r.calls.join("\n"));
		return r;
	};
	const dirty = await stops("zotelier", {"git status": " M src/runtime.js\n?? src/new.js\n"}, /src\/new\.js/);
	assert.ok(!dirty.calls.some(c => c.startsWith("node")), "not even built");
	await stops("zotelier", {"git merge-base": null}, /merge them first/);
	await stops("zotpop", {"git status": calls => calls.some(c => c.startsWith("node")) ? " M content/updater.js\n" : ""}, /The build changed files[\s\S]*content\/updater\.js/);
	await stops("zotelier", {"gh release view": '{"isDraft":true}'}, /is a draft/);
	const link = named(PLUGINS.zotelier, {version: "2.0.0"}).link;
	await stops("zotelier", {"gh release view": '{"isDraft":false}'}, /already released: raise the version/, r => r.write("updates/zotelier.json", JSON.stringify(updateList(r.manifest, link, "b".repeat(64)))));
	await stops("zotelier", {"git remote -v": "origin\thttps://github.com/JAEYOONSUNG/zotero-plugins.git (push)\n"}, /no git remote points at/);
	await stops("zotelier", {}, /none of the lists/, r => r.write("zotero-style-custom/manifest.json", JSON.stringify({...r.manifest, applications: {zotero: {...r.manifest.applications.zotero, update_url: "https://elsewhere/list.json"}}})));
	await assert.rejects(release("style-custom", {}), /say which plugin/);
});

test("a run that stopped after publishing goes on from the published file", async t => {
	const inside = manifest => () => JSON.stringify(manifest);
	const r = repository(t, "zotelier", {answers: {"gh release view": '{"isDraft":false}', "node /scripts/py.mjs -c": calls => JSON.stringify(manifest)}}), manifest = r.manifest;
	await r.run();
	assert.ok(!r.calls.some(c => c.includes("build.py") || c.startsWith("gh release create")), "neither built nor published twice");
	assert.equal(r.calls.filter(c => c.startsWith("git push")).length, 1);
	assert.match(r.read("updates/zotelier.json"), new RegExp(sha256(FILE)));
	assert.deepEqual(fs.readdirSync(path.join(r.root, "zotero-style-custom", "build")), [], "the copy it looked into is gone");
	const other = repository(t, "zotelier", {answers: {"gh release view": '{"isDraft":false}', "node /scripts/py.mjs -c": inside({version: "1.9.0", applications: {zotero: {id: "zotelier@example.org"}}})}});
	await assert.rejects(other.run(), /another plugin or version/);
	assert.match(other.read("updates/zotelier.json"), /"1\.0\.0"/);
});

test("a dry run builds, says what it would do, and publishes and writes nothing", async t => {
	const r = repository(t, "zotpop"), was = [r.read("updates/zotpop.json"), r.read("README.md")];
	const out = await r.run({dryRun: true});
	assert.equal(out.hash, sha256(FILE)); assert.equal(out.list.addons[r.id].updates[0].version, "2.0.0");
	assert.ok(r.calls.some(c => c.includes("build.py")));
	assert.ok(!r.calls.some(c => /^(git push|git commit|git add|gh release create|download)/.test(c)), r.calls.join("\n"));
	assert.deepEqual([r.read("updates/zotpop.json"), r.read("README.md")], was);
	assert.match(r.said.join("\n"), /Would push abc1234 to fork, publish zotpop-v2\.0\.0/);
});

test("the parts: the remote by its address, a hash that is one, a README that has the link", () => {
	assert.equal(remoteOf(LISTING), "fork");
	assert.equal(remoteOf("origin\tgit@github.com:git-jiwon/zotero-plugins.git (push)\n"), "origin");
	assert.throws(() => remoteOf("fork\thttps://github.com/git-jiwon/zotero-plugins-old.git (push)\n"), /no git remote/);
	assert.throws(() => updateList({version: "1", applications: {zotero: {id: "x"}}}, "https://x", ""), /not a SHA-256/);
	assert.throws(() => readmeWith("no links here", {prefix: "zotelier", file: "f", link: "l"}), /no link to a zotelier release/);
});

test("this repository: each plugin reads a list of its own here, and the list, the README and the release agree", () => {
	const readme = fs.readFileSync(path.join(REAL, "README.md"), "utf8"), read = file => JSON.parse(fs.readFileSync(path.join(REAL, file), "utf8"));
	const lists = new Set();
	for (const [which, plugin] of Object.entries(PLUGINS)) {
		const manifest = read(path.posix.join(plugin.dir, "manifest.json")), zotero = manifest.applications.zotero, url = zotero.update_url;
		assert.equal(url, `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${plugin.lists[0]}`, which);
		assert.ok(!["updates/style-custom.json", "updates/zotpop.json"].includes(plugin.lists[0]), "not a list the original repository writes");
		lists.add(url);
		assert.equal(manifest.homepage_url, "https://github.com/" + REPO); assert.match(manifest.author, /Jae Yoon Sung/); assert.match(manifest.description, /Jae Yoon Sung/);
		assert.equal(read(path.posix.join(plugin.dir, "package.json")).version, manifest.version);
		const [, version, link] = readme.match(new RegExp(`\\[${plugin.prefix}-(\\d[\\d.]*)\\.xpi\\]\\(([^)]*)\\)`)) || [];
		assert.equal(link, named(plugin, {version}).link, "the README's link is the release's own address");
		for (const list of plugin.lists.filter(file => fs.existsSync(path.join(REAL, file)))) {
			const [update] = read(list).addons[zotero.id].updates;
			if (!update.update_link.includes("/" + REPO + "/")) continue; // the original's own entry, until the first release from here
			assert.equal(update.version, version, list + " and the README name the same release"); assert.equal(update.update_link, link);
			assert.match(update.update_hash, /^sha256:[0-9a-f]{64}$/); assert.equal(update.applications.zotero.strict_min_version, zotero.strict_min_version);
		}
	}
	assert.equal(lists.size, 2);
	assert.match(fs.readFileSync(path.join(REAL, "LICENSE"), "utf8"), /Copyright \(c\) 2026 Jae Yoon Sung\nCopyright \(c\) 2026 git-jiwon/);
});
