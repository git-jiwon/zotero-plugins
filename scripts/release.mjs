#!/usr/bin/env node
/* Publish one plugin so that installed copies update themselves. Windows, macOS and Linux.

     node scripts/release.mjs <zotelier|zotpop> [--dry-run] [--notes <file>] [--trailer "Name: value"]

   The version is the one in the plugin's manifest: raise it there and in package.json, commit,
   then run this. The order keeps an update list from ever naming a file that is not there:

     1. the tree is clean, this commit continues GitHub's main branch, the version is a new one
     2. build the .xpi and hash it
     3. push the commit and publish the release with the .xpi
     4. download the file from its public address and compare the hash
     5. write the update lists and the README's link, commit, push

   Stopped after 3, it is simply run again: it goes on from the published file at step 4.
   --dry-run does 1 and 2 and says what 3 to 5 would do. Needs git, Python and the GitHub CLI. */
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const REPO = 'git-jiwon/zotero-plugins';
export const BRANCH = 'main';
/* `lists` are the update lists an installed copy may read. ZotPoP reads updates/zotpop-fork.json, a list only this
   repository has; updates/zotpop.json, a name the original repository uses too, is kept the same for early copies. */
export const PLUGINS = {
	zotelier: {name: 'Zotelier', dir: 'zotero-style-custom', prefix: 'zotelier', lists: ['updates/zotelier.json'], latest: true},
	zotpop: {name: 'ZotPoP', dir: '.', prefix: 'zotpop', lists: ['updates/zotpop-fork.json', 'updates/zotpop.json'], latest: false}
};

export const listURL = list => `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${list}`;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/* Everything a release is called by, from the manifest alone. */
export function named(plugin, manifest) {
	const tag = `${plugin.prefix}-v${manifest.version}`, file = `${plugin.prefix}-${manifest.version}.xpi`;
	return {tag, file, title: `${plugin.name} ${manifest.version}`, link: `https://github.com/${REPO}/releases/download/${tag}/${file}`};
}

/* The update list Zotero reads: one release, with the hash its download is checked against and the
   Zotero versions the manifest itself names. */
export function updateList(manifest, link, hash) {
	if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('not a SHA-256 hash: ' + hash);
	const zotero = manifest.applications.zotero, versions = {};
	for (const key of ['strict_min_version', 'strict_max_version']) if (zotero[key]) versions[key] = zotero[key];
	return {addons: {[zotero.id]: {updates: [{version: manifest.version, update_link: link, update_hash: 'sha256:' + hash, applications: {zotero: versions}}]}}};
}

/* The README's "Latest" column points at the new file. */
export function readmeWith(text, {prefix, file, link}) {
	let count = 0;
	const out = text.replace(new RegExp(`\\[${prefix}-\\d[^\\]]*\\.xpi\\]\\([^)]*\\)`, 'g'), () => { count++; return `[${file}](${link})`; });
	if (!count) throw new Error(`README.md has no link to a ${prefix} release`);
	return out;
}

/* The git remote that is this repository, whatever it is called on this computer. */
export function remoteOf(listing) {
	const line = listing.split('\n').find(l => l.trimEnd().endsWith('(push)') && l.toLowerCase().includes('github.com') && new RegExp(`[/:]${REPO}(\\.git)?\\s`, 'i').test(l));
	if (!line) throw new Error(`no git remote points at ${REPO}`);
	return line.split(/\s+/)[0];
}

export async function release(which, {dryRun = false, notes = '', trailers = [], root, sh, download, say = () => {}, wait = ms => new Promise(done => setTimeout(done, ms))}) {
	const plugin = PLUGINS[which];
	if (!plugin) throw new Error('say which plugin: ' + Object.keys(PLUGINS).join(' or '));
	const at = (...parts) => path.join(root, ...parts), read = file => fs.readFileSync(at(file), 'utf8');
	const git = (...args) => sh('git', args).trim();
	const manifest = JSON.parse(read(path.posix.join(plugin.dir, 'manifest.json')));
	const {tag, file, title, link} = named(plugin, manifest);
	if (!plugin.lists.some(list => listURL(list) === manifest.applications.zotero.update_url)) throw new Error(`${title}: the manifest's update_url is none of the lists this script writes`);

	// 1. What is about to be published is what is in the repository.
	// Untracked files count: a build packs whole folders.
	const clean = when => { const left = sh('git', ['status', '--porcelain']); if (left.trim()) throw new Error(`${when}:\n${left.trimEnd()}`); };
	clean('Commit or remove these first');
	const remote = remoteOf(sh('git', ['remote', '-v']));
	git('fetch', '--quiet', remote, BRANCH);
	if (sh('git', ['merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD'], {mayFail: true}) === null) throw new Error(`${remote}/${BRANCH} has commits this one does not: merge them first`);
	const listed = list => { try { return JSON.parse(read(list)).addons[manifest.applications.zotero.id].updates.some(u => u.version === manifest.version && u.update_link === link); } catch (_) { return false; } };
	const seen = sh('gh', ['release', 'view', tag, '-R', REPO, '--json', 'isDraft'], {mayFail: true});
	const published = seen !== null;
	if (published && JSON.parse(seen).isDraft) throw new Error(`${tag} is a draft on GitHub: delete it, then run this again`);
	if (published && plugin.lists.every(listed)) throw new Error(`${title} is already released: raise the version in ${path.posix.join(plugin.dir, 'manifest.json')} and package.json, commit, then run this again`);

	// 2 and 3. Built here and put on GitHub, unless an earlier run got that far.
	const branch = sh('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], {mayFail: true})?.trim();
	const push = () => git('push', '--quiet', '--atomic', remote, ...new Set([`HEAD:refs/heads/${BRANCH}`, ...branch ? [`HEAD:refs/heads/${branch}`] : []]));
	let hash = null;
	if (!published) {
		say(`Building ${title}`);
		sh(process.execPath, [at('scripts', 'py.mjs'), 'scripts/build.py'], {cwd: at(plugin.dir)});
		clean('The build changed files that are in the repository. Commit them first');
		const xpi = at(plugin.dir, 'build', file);
		hash = sha256(fs.readFileSync(xpi));
		say(`${file}: ${fs.statSync(xpi).size} bytes, sha256 ${hash}`);
		if (dryRun) {
			say(`Would push ${git('rev-parse', '--short', 'HEAD')} to ${remote}, publish ${tag}, and write ${plugin.lists.join(', ')} and README.md`);
			return {tag, link, hash, list: updateList(manifest, link, hash)};
		}
		push();
		sh('gh', ['release', 'create', tag, xpi, '-R', REPO, '--title', title, '--notes', notes || `${title}. How to use it is in WINDOWS.md.`, '--target', git('rev-parse', 'HEAD'), `--latest=${plugin.latest}`]);
		say(`Published ${tag}`);
	} else if (dryRun) { say(`${tag} is published already; would write ${plugin.lists.join(', ')} and README.md from the published file`); return {tag, link, hash: null, list: null}; }

	// 4. The file as anyone gets it.
	let bytes = null;
	for (let attempt = 0; attempt < 6 && !bytes; attempt++) {
		if (attempt) await wait(attempt * 2000);
		bytes = await download(link);
	}
	if (!bytes) throw new Error(`${link} cannot be downloaded yet; run this again in a minute`);
	const got = sha256(bytes);
	if (hash && got !== hash) throw new Error(`the published file is not the one built here (${got}); no update list was changed`);
	if (!hash) {
		// From an earlier run: it has to be this plugin at this version.
		const copy = at(plugin.dir, 'build', `published-${file}`);
		fs.mkdirSync(path.dirname(copy), {recursive: true}); fs.writeFileSync(copy, bytes);
		const inside = JSON.parse(sh(process.execPath, [at('scripts', 'py.mjs'), '-c', 'import sys, zipfile; print(zipfile.ZipFile(sys.argv[1]).read("manifest.json").decode())', copy]));
		fs.rmSync(copy);
		if (inside.version !== manifest.version || inside.applications?.zotero?.id !== manifest.applications.zotero.id) throw new Error(`${tag} on GitHub holds another plugin or version; no update list was changed`);
	}
	say(`${link} is what was built`);

	// 5. Only now do installed copies hear of it.
	const list = updateList(manifest, link, got);
	for (const name of plugin.lists) { fs.mkdirSync(path.dirname(at(name)), {recursive: true}); fs.writeFileSync(at(name), JSON.stringify(list, null, 2) + '\n'); }
	fs.writeFileSync(at('README.md'), readmeWith(read('README.md'), {prefix: plugin.prefix, file, link}));
	git('add', '--', ...plugin.lists, 'README.md');
	git('commit', '--quiet', '-m', `Release: ${title}`, ...trailers.flatMap(t => ['--trailer', t]));
	push();
	say(`${plugin.lists.join(', ')} now name ${title}. Installed copies look once a day, or from the Updates section of their settings; GitHub may serve the earlier list for up to five minutes.`);
	return {tag, link, hash: got, list};
}

/* ---- the command ---- */
function sh(cmd, args, {mayFail = false, cwd} = {}) {
	const run = spawnSync(cmd, args, {encoding: 'utf8', cwd: cwd || ROOT, maxBuffer: 1 << 26});
	if (run.error) throw new Error(`${cmd} could not be started: ${run.error.message}`);
	if (run.status !== 0) { if (mayFail) return null; throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed:\n${(run.stderr || run.stdout).trim()}`); }
	return run.stdout;
}
async function download(url) {
	const response = await fetch(url, {redirect: 'follow'}).catch(() => null);
	return response?.ok ? Buffer.from(await response.arrayBuffer()) : null;
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const args = process.argv.slice(2), options = {dryRun: false, notes: '', trailers: []}; let which = '';
	while (args.length) {
		const arg = args.shift();
		if (arg === '--dry-run') options.dryRun = true;
		else if (arg === '--notes') options.notes = fs.readFileSync(args.shift(), 'utf8');
		else if (arg === '--trailer') options.trailers.push(args.shift());
		else which = arg;
	}
	release(which, {...options, root: ROOT, sh, download, say: line => console.log(line)}).catch(error => { console.error(error.message); process.exitCode = 1; });
}
