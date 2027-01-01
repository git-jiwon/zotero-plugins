/* Where a drive's app has the reader's files on this computer (src/drive-folder.js). The made-up files of pdf-library.mjs;
   nothing here looks at a real drive. */
import test from 'node:test';
import assert from 'node:assert/strict';
import Drive from '../src/drive-folder.js';
import {files, joiner} from './pdf-library.mjs';
const WINDOWS = {isWin: true, isMac: false, isLinux: false}, MAC = {isWin: false, isMac: true, isLinux: false}, LINUX = {isWin: false, isMac: false, isLinux: true};

function computer(system, folders = [], {home = system.isWin ? 'C:\\Users\\reader' : system.isMac ? '/Users/reader' : '/home/reader', chosen = ''} = {}) {
  let now = 1e12;
  const fs = files(() => now, {windows: system.isWin}), settings = {driveFolder: chosen};
  for (const path of [home, ...folders]) fs.folder(path);
  const runtime = {io: fs, paths: {join: joiner(system.isWin), homeDir: home}, clock: globalThis, getSetting: key => settings[key]};
  return {fs, settings, pass: ms => { now += ms; }, drive: Drive.create({Zotero: {...system, DataDirectory: {dir: system.isWin ? 'C:\\Users\\reader\\Zotero' : home + '/Zotero'}}, runtime, now: () => now})};
}

test('Google Drive is found where its app puts it: a drive of its own or a copy in the home folder on Windows, CloudStorage or a copy on macOS', async () => {
  const APP = 'C:\\Users\\reader\\AppData\\Local\\Google\\DriveFS';
  for (const [system, folders, want] of [
    [WINDOWS, ['G:\\My Drive'], 'G:\\My Drive'],
    [WINDOWS, ['G:\\내 드라이브', 'G:\\.shortcut-targets-by-id'], 'G:\\내 드라이브'],
    [WINDOWS, ['C:\\Users\\reader\\My Drive (reader@example.test)'], 'C:\\Users\\reader\\My Drive (reader@example.test)'],
    [WINDOWS, [APP, 'K:\\Mi unidad'], 'K:\\Mi unidad'],
    [WINDOWS, ['K:\\My Drive'], ''],   // a letter of its own, and no sign of the app: it may be anybody's
    [WINDOWS, ['G:\\Backup'], ''],
    [MAC, ['/Users/reader/Library/CloudStorage/GoogleDrive-reader@example.test/My Drive'], '/Users/reader/Library/CloudStorage/GoogleDrive-reader@example.test/My Drive'],
    [MAC, ['/Users/reader/Library/CloudStorage/Dropbox', '/Users/reader/Library/CloudStorage/GoogleDrive-a@example.test', '/Users/reader/Library/CloudStorage/GoogleDrive-b@example.test/' + '내 드라이브'.normalize('NFD')], '/Users/reader/Library/CloudStorage/GoogleDrive-b@example.test/' + '내 드라이브'.normalize('NFD')],
    [MAC, ['/Users/reader/My Drive'], '/Users/reader/My Drive'],
    [MAC, [], ''], [LINUX, ['/home/reader/My Drive'], '']
  ]) assert.equal((await computer(system, folders).drive.drive()).replaceAll('\\', '/'), want.replaceAll('\\', '/'), want || JSON.stringify(folders));
  const c = computer(WINDOWS, ['K:\\My Drive']);
  await c.drive.drive();
  assert.ok(!c.fs.asked.some(([, path]) => /^[D-FH-Z]:/.test(path)), 'no other letter is looked at where the app was never used');
});

test('the folder in it is made when it is needed, and never another', async () => {
  const c = computer(WINDOWS, ['G:\\My Drive']);
  assert.deepEqual(await c.drive.home(), {path: 'G:\\My Drive\\Zotero', drive: 'G:\\My Drive', chosen: false}); assert.equal(c.fs.has('G:\\My Drive\\Zotero'), false, 'looked at only');
  await c.drive.home({make: true}); assert.ok(c.fs.has('G:\\My Drive\\Zotero'));
  const chosen = computer(MAC, ['/Volumes/Disk/Papers'], {chosen: '/Volumes/Disk/Papers'});
  assert.deepEqual(await chosen.drive.home({make: true}), {path: '/Volumes/Disk/Papers', drive: '/Volumes/Disk/Papers', chosen: true});
  chosen.fs.away.add('/Volumes/Disk');
  assert.equal(await chosen.drive.home({make: true}), null, 'a disk that is not there is not made up');
  const none = computer(MAC); assert.equal(await none.drive.home({make: true}), null);
});

test('found once it is not looked for again until it is gone; where there was none it is looked for after a minute, or when that is asked', async () => {
  const c = computer(WINDOWS, ['G:\\My Drive']);
  await c.drive.drive(); const n = c.fs.asked.length; await c.drive.drive(); assert.equal(c.fs.asked.length, n + 1, 'only whether it is still there');
  c.fs.away.add('G:'); assert.equal(await c.drive.drive(), ''); c.fs.away.clear();
  assert.equal(await c.drive.drive(), '', 'not at every look'); assert.equal(await c.drive.drive({again: true}), 'G:\\My Drive');
  const d = computer(WINDOWS); assert.equal(await d.drive.drive(), ''); d.fs.folder('G:\\My Drive'); d.pass(61000); assert.equal(await d.drive.drive(), 'G:\\My Drive');
});

test('a folder that is typed or picked has to be one of this computer, and not in Zotero\'s own data', async () => {
  const c = computer(WINDOWS, ['C:\\Users\\reader\\Zotero\\storage', 'D:\\Papers']);
  for (const path of ['', '  ', 'D:\\Papers', 'd:/papers']) await c.drive.check(path);
  for (const [path, why] of [['Papers', /전체 경로를 적거나/], ['c:\\users\\READER\\zotero', /Zotero 데이터 폴더/], ['C:\\Users\\reader\\Zotero\\storage', /Zotero 데이터 폴더/], ['D:\\Nowhere', /이 컴퓨터에 없습니다/]]) await assert.rejects(c.drive.check(path), why, path);
  const file = computer(MAC); file.fs.put('/Users/reader/a.txt', 'x'); await assert.rejects(file.drive.check('/Users/reader/a.txt'), /이 컴퓨터에 없습니다/);
});

test('a drive that does not answer is not waited for', async () => {
  const c = computer(WINDOWS, ['G:\\My Drive']), waits = [];
  c.fs.getChildren = () => new Promise(() => {});
  const clock = {setTimeout(work, ms) { waits.push(ms); return setTimeout(work, 1); }, clearTimeout};
  const drive = Drive.create({Zotero: {...WINDOWS}, runtime: {io: c.fs, paths: {join: joiner(true), homeDir: 'C:\\Users\\reader'}, clock, getSetting: () => ''}});
  assert.equal(await drive.drive(), ''); assert.ok(waits.length && waits.every(ms => ms === 5000));
});

test('what of a path comes after a folder', () => {
  const {within} = Drive;
  assert.equal(within('G:\\My Drive\\Zotero\\a\\b.pdf', 'g:/my drive/zotero/'), 'a/b.pdf'); assert.equal(within('/a/b', '/a/b'), ''); assert.equal(within('/a/bc', '/a/b'), null); assert.equal(within('/a', '/a/b'), null); assert.equal(within('/a/b', ''), null);
  assert.equal(within('/a/B/c', '/a/b'), 'c'); assert.equal(within('/a/B/c', '/a/b', {exact: true}), null, 'Linux tells capitals from small letters');
  assert.equal(within('/' + '가'.normalize('NFD') + '/x', '/가'), 'x'); assert.equal(within('\\\\server\\share\\x', '\\\\server\\share'), 'x'); assert.equal(within('/x', '/'), 'x');
  assert.ok(Drive.isDrive('My Drive') && Drive.isDrive('내 드라이브 (reader@example.test)') && !Drive.isDrive('My Drives') && !Drive.isDrive('Zotero'));
  assert.ok(Drive.isAbsolute('C:\\x') && Drive.isAbsolute('\\\\server\\x') && Drive.isAbsolute('/x') && !Drive.isAbsolute('x\\y') && !Drive.isAbsolute('C:x'));
});
