/* The saved file, style-custom.json in Zotero's data folder: read at the start, written whole at each save.

   A save is written beside the file and moved over it once the disk has it, so a power cut leaves the old file or the
   new one. Before the first save of a day the file as it stands is kept as .bak, and the .bak of before as .1.bak, as
   Zotero keeps its own database. A file that is there and cannot be understood is set aside under a name of its own,
   never written over, and the start goes on from the newest copy that can be read. */
(function (root) {
  'use strict';
  const DAY = 24 * 60 * 60 * 1000;
  // Characters in one save. A character takes three bytes at the most, so whatever was saved can be read back.
  const MOST = 128 * 1024 * 1024;
  // Another program, a virus scanner for one, may hold the file for a moment after the computer has started.
  const WAITS = [300, 1000, 3000];

  const ours = value => value?.schema === 1 && !!value.items && typeof value.items === 'object' && !Array.isArray(value.items);

  /* `io` is Gecko's IOUtils. What comes back takes the text the store was made into (`takesText`), and says after a
     read what had to be put right (`recovered`): {at, aside}, `at` the time up to which the copy has the records, null
     when there was none and the start is a fresh one, and `aside` where the damaged file is, null when it was gone. */
  function create({io, path, now = Date.now, wait = async () => {}, log = () => {}}) {
    const last = path + '.bak', before = path + '.1.bak';
    const store = {takesText: true, recovered: null, read, write};

    async function look(file) {
      if (!await io.exists(file)) return {missing: true};
      if ((await io.stat(file)).size > MOST * 3) return {damaged: true};
      let text, value;
      // Its bytes can be read, and are no text: that is damage. When they cannot be, the file is somebody else's for now.
      try { text = await io.readUTF8(file); } catch (error) { await io.read(file, {maxBytes: 16}); return {damaged: true}; }
      try { value = JSON.parse(text); } catch (error) { return {damaged: true}; }
      // The file of a later version is whole, and for the caller to refuse.
      return ours(value) || Number(value?.schema) > 1 ? {value} : {damaged: true};
    }

    async function lookAgain(file) {
      for (const ms of WAITS) {
        try { return await look(file); } catch (error) { log(error); await wait(ms); }
      }
      return look(file);
    }

    async function read() {
      const main = await lookAgain(path);
      if (main.value) return main.value;
      let copy = null;
      for (const file of [last, before]) {
        try {
          const {value} = await look(file);
          if (!value) continue;
          copy = {file, value, at: (await io.stat(file)).lastModified};
          break;
        } catch (error) { log(error); }
      }
      const fresh = {schema: 1, items: {}};
      if (main.missing && !copy) return fresh;
      const aside = main.damaged ? path + '.damaged-' + new Date(now()).toISOString().slice(0, 19).replace(/:/g, '-') : null;
      if (aside) await io.move(path, aside);
      if (copy) await io.copy(copy.file, path);
      store.recovered = {at: copy ? copy.at : null, aside};
      return copy ? copy.value : fresh;
    }

    /* The file is one that was read or written here, so what is copied is whole. Its own time goes with it: a copy says
       up to when it has the records, and the next one is due a day after that. */
    async function keep() {
      if (!await io.exists(path)) return;
      const kept = await io.exists(last);
      if (kept && Math.abs(now() - (await io.stat(last)).lastModified) < DAY) return;
      const at = (await io.stat(path)).lastModified;
      await io.copy(path, last + '.tmp');
      if (kept) await io.move(last, before);
      await io.move(last + '.tmp', last);
      await io.setModificationTime(last, at);
    }

    let keepAfter = 0;
    async function write(value) {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      if (text.length > MOST) throw Object.assign(new Error('Zotelier storage is too large to save'), {tooLarge: true});
      // A copy that cannot be made does not hold up the save, and is not tried at every one.
      if (now() >= keepAfter) try { await keep(); } catch (error) { keepAfter = now() + 60 * 60 * 1000; log(error); }
      await io.writeUTF8(path, text, {tmpPath: path + '.tmp', flush: true});
    }
    return store;
  }

  const api = Object.freeze({create, MOST});
  root.CustomStyleStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
