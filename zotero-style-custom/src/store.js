/* The saved file, style-custom.json in Zotero's data folder: read at the start, written whole at each save.

   A save is written beside the file and moved over it once the disk has it, so a power cut leaves the old file or the
   new one. Before the first save of a day the file as it stands is kept as .bak, and the .bak of before as .1.bak, as
   Zotero keeps its own database. A file that is there and cannot be understood is set aside under a name of its own,
   never written over, and the start goes on from the newest copy that can be read. */
(function (root) {
  'use strict';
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
      // Refused as no text, or because another program had it for that moment: its bytes tell which. When they cannot be read either, the file is somebody else's for now.
      try { text = await io.readUTF8(file); } catch (error) {
        const bytes = await io.read(file);
        try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch (_) { return {damaged: true}; }
      }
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
      let copy = null, held = null;
      for (const file of [last, before]) {
        try {
          const {value} = await lookAgain(file);
          if (!value) continue;
          copy = {file, value, at: (await io.stat(file)).lastModified};
          break;
        } catch (error) { log(error); held = error; }
      }
      // No copy could be read, and one is there that could not be opened: this start stops with every file where it is, and the next one finds them.
      if (!copy && held) throw held;
      const fresh = {schema: 1, items: {}};
      if (main.missing && !copy) return fresh;
      const aside = main.damaged ? path + '.damaged-' + new Date(now()).toISOString().slice(0, 19).replace(/:/g, '-') : null;
      if (aside) await io.move(path, aside);
      // Without room for it on the disk, the records are here all the same, and the next save writes the file.
      if (copy) try { await io.copy(copy.file, path); } catch (error) { log(error); }
      store.recovered = {at: copy ? copy.at : null, aside};
      return copy ? copy.value : fresh;
    }

    const day = at => new Date(at).toDateString();
    // The day whose copy is made, and after one that could not be made the time of the next try.
    let keptOn = '', tryAt = 0;
    /* The file is one that was read or written here, so what is copied is whole. Its own time goes with it: a copy says
       up to when it has the records. */
    async function keep() {
      const today = day(now());
      if (keptOn === today || now() < tryAt || !await io.exists(path)) return;
      const kept = await io.exists(last), at = (await io.stat(path)).lastModified;
      // A file saved today already has its copy, made before the first of today's saves.
      if (!kept || tryAt || day(at) !== today) {
        await io.copy(path, last + '.tmp');
        if (kept) await io.move(last, before);
        await io.move(last + '.tmp', last);
        // The copy is made. A disk that does not take a time from us leaves the time it was made at.
        try { await io.setModificationTime(last, at); } catch (error) { log(error); }
      }
      keptOn = today; tryAt = 0;
    }

    async function write(value) {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      if (text.length > MOST) throw Object.assign(new Error('Zotelier storage is too large to save'), {tooLarge: true});
      // A copy that cannot be made does not hold up the save, and is not tried at every one.
      try { await keep(); } catch (error) { tryAt = now() + 60 * 60 * 1000; log(error); }
      await io.writeUTF8(path, text, {tmpPath: path + '.tmp', flush: true});
    }
    return store;
  }

  const api = Object.freeze({create, MOST});
  root.CustomStyleStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
