/* The folder that Google Drive's own app keeps on this computer, and the one in it that the plugin uses (the settings'
   동기화: 구글 드라이브 앱의 폴더). The app carries the files between the computers. The plugin reads and writes them here, knows
   no Google account and asks Google for nothing.

     Windows   a drive of the app's own (G: unless it was given another letter), or a copy in the reader's own folder
     macOS     ~/Library/CloudStorage/GoogleDrive-<account>, or a copy in the reader's own folder

   There is no such app for Linux. There, and for OneDrive, Dropbox or any other app of the kind, the folder is chosen by
   hand (driveFolder). Nothing is looked for until a folder is what the computers meet in (syncPlace). */
(function (root) {
  'use strict';
  const Assist = root.CustomStyleAssist || require('./assist.js');
  const INNER = 'Zotero', WAIT = 5000, AGAIN = 60000;
  // The reader's own part of Google Drive, as the app names it in the language of the computer.
  const NAMES = ['My Drive', '내 드라이브', 'マイドライブ', '我的云端硬盘', '我的雲端硬碟', 'Meine Ablage', 'Mon Drive', 'Mi unidad', 'Meu Drive', 'Il mio Drive', 'Mijn Drive', 'Мой диск', 'Mój dysk', 'Min enhet'];
  // A second account's has its address after the name.
  const isDrive = name => { const text = String(name).normalize('NFC'); return NAMES.some(one => text === one || text.startsWith(one + ' (') && text.endsWith(')')); };

  const parts = path => String(path || '').split(/[\\/]+/).filter((part, i) => part || !i);
  const last = path => parts(path).filter(Boolean).pop() || '';
  const isWindowsPath = path => /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\]/.test(path);
  const isAbsolute = path => isWindowsPath(path) || String(path).startsWith('/');
  const sizeText = bytes => bytes >= 2 ** 30 ? (bytes / 2 ** 30).toFixed(1) + ' GB' : Math.max(1, Math.round(bytes / 2 ** 20)) + ' MB';
  /* What of `path` comes after `folder`, its names joined with '/', '' for the folder itself, or null when it is not in
     there. Windows and macOS take capitals and small letters for the same. */
  function within(path, folder, {exact = false} = {}) {
    const same = text => exact ? text.normalize('NFC') : text.normalize('NFC').toLowerCase();
    const all = parts(path), outer = parts(folder);
    if (!folder || all.length < outer.length || outer.some((part, i) => same(part) !== same(all[i]))) return null;
    return all.slice(outer.length).join('/');
  }

  function create({Zotero: Z, runtime, now = () => Date.now()}) {
    const io = () => runtime.io || (typeof IOUtils !== 'undefined' ? IOUtils : null), paths = () => runtime.paths || (typeof PathUtils !== 'undefined' ? PathUtils : null);
    const join = (...names) => paths().join(...names);
    const setting = () => { try { return String(runtime.getSetting('driveFolder') || '').trim(); } catch (_) { return ''; } };
    const exact = () => Z.isLinux === true;
    // A drive that does not answer (a server that is off, behind a letter) is not waited for.
    function soon(work) {
      const host = runtime.clock || Z.getMainWindow?.();
      if (typeof host?.setTimeout !== 'function') return work;
      let timer = null;
      const late = new Promise((_, reject) => { timer = host.setTimeout(() => reject(new Error('no answer')), WAIT); });
      return Promise.race([work, late]).finally(() => host.clearTimeout(timer));
    }
    const isFolder = async path => { try { return (await soon(io().stat(path))).type === 'directory'; } catch (_) { return false; } };
    const list = async path => { try { return [...await soon(io().getChildren(path))].sort(); } catch (_) { return []; } };
    async function inside(path) {
      for (const one of await list(path)) if (isDrive(last(one)) && await isFolder(one)) return one;
      return '';
    }
    async function look() {
      const own = Assist.homeFolder(paths(), runtime.Services);
      if (Z.isWin === true) {
        const near = await inside('G:\\') || own && await inside(own);
        // The other letters can be drives on a network: they are looked at only where the app has been used.
        if (near || !own || !await isFolder(join(own, 'AppData', 'Local', 'Google', 'DriveFS'))) return near || '';
        for (const letter of 'CDEFHIJKLMNOPQRSTUVWXYZ') { const there = await inside(letter + ':\\'); if (there) return there; }
        return '';
      }
      if (Z.isMac !== true || !own) return '';
      for (const account of await list(join(own, 'Library', 'CloudStorage'))) { const there = /^GoogleDrive-/.test(last(account)) && await inside(account); if (there) return there; }
      return inside(own);
    }

    /* Google Drive's folder on this computer, or ''. Found once, it is looked for again when it is gone, and where there was
       none, a minute later at the soonest. */
    let found = '', lookedAt = 0, looking = null;
    async function drive({again = false} = {}) {
      if (found && await isFolder(found)) return found;
      if (!found && !again && lookedAt && now() - lookedAt < AGAIN) return '';
      return looking ||= look().catch(() => '').then(path => { found = path; lookedAt = now(); looking = null; return path; });
    }
    /* The folder in use: {path, drive: the folder it is in, or itself if it was chosen, chosen}, or null while it is not there.
       With `make`, the plugin's own folder is made in the drive. A chosen one never is: where it is missing, its disk or its
       app is. */
    async function home({make = false, again = false} = {}) {
      const chosen = setting();
      if (chosen) return await isFolder(chosen) ? {path: chosen, drive: chosen, chosen: true} : null;
      const at = await drive({again});
      if (!at) return null;
      const path = join(at, INNER);
      if (make) try { await io().makeDirectory(path, {ignoreExisting: true, createAncestors: false}); } catch (_) { return null; }
      return {path, drive: at, chosen: false};
    }

    // Zotero's own data folder is no place for what other apps carry away, nor is a folder in it.
    const inData = path => { const data = Z.DataDirectory?.dir; return !!data && within(path, data, {exact: exact()}) !== null; };
    // A folder that was typed or picked, before it is saved.
    async function check(path) {
      const text = String(path || '').trim();
      if (!text) return;
      if (!isAbsolute(text)) throw new Error('폴더의 전체 경로를 적거나 ‘고르기’로 고르세요.');
      if (inData(text)) throw new Error('Zotero 데이터 폴더와 그 안의 폴더는 고를 수 없습니다. 다른 폴더를 고르세요.');
      if (!await isFolder(text)) throw new Error('그 폴더가 이 컴퓨터에 없습니다. 폴더를 만든 뒤 다시 고르세요.');
    }

    return {drive, home, check, inData, isFolder, list, within: (path, folder) => within(path, folder, {exact: exact()})};
  }

  const api = Object.freeze({create, isDrive, isAbsolute, isWindowsPath, parts, last, within, sizeText, NAMES, INNER});
  root.CustomStyleDriveFolder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
