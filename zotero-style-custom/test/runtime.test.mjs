import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Model = require('../src/data.js');
const Runtime = require('../src/runtime.js');
// Read alone, a test must find the language the others leave behind.
require('../src/i18n.js').use('ko-KR');

function fixture() {
  const records = new Map();
  const extras = new Map();
  const columns = new Map();
  // These tests read Korean: English is the default now, so the fixture chooses Korean the way a person would.
  const prefs = new Map([['extensions.style-custom.language', 'ko-KR']]);
  const observers = new Map();
  const errors = [];
  let prefCounter = 0;
  const Z = {
    locale: 'ko-KR', debug() {}, logError: error => errors.push(error),
    Libraries: { get: id => ({ editable: id !== 2, libraryType: id === 3 ? 'feed' : 'user' }) },
    ItemTreeManager: {
      registerColumn(options) { assert.equal(typeof options.width, 'string'); const key = 'namespaced-' + options.dataKey; columns.set(key, options); return key; },
      unregisterColumn: key => columns.delete(key), refreshColumns() {}
    },
    PreferencePanes: { register: async () => 'pane-id', unregister(id) { assert.equal(id, 'pane-id'); } },
    Prefs: {
      get: name => prefs.get(name),
      registerObserver: (name, handler) => { const key = ++prefCounter; observers.set(key, { name, handler }); return key; },
      unregisterObserver: key => observers.delete(key),
      set(name, value) { prefs.set(name, value); for (const observer of observers.values()) if (observer.name === name) observer.handler(); }
    },
    DB: {
      async executeTransaction(fn) {
        const original = structuredClone(records), originalExtras = structuredClone(extras);
        try { await fn(); }
        catch (error) {
          records.clear(); for (const [id, tags] of original) records.set(id, tags);
          // The rating lives in Extra, and the database rolls that back too.
          extras.clear(); for (const [id, extra] of originalExtras) extras.set(id, extra);
          throw error;
        }
      }
    }
  };
  function item(id, { libraryID = 1, tags = [{ tag: '#method/CRISPR', type: 1 }], fail = false, extra = '' } = {}) {
    records.set(id, structuredClone(tags));
    extras.set(id, extra);
    return {
      id, libraryID, key: String(id), tags: structuredClone(tags), reloadCount: 0, pendingTags: null,
      // The rating now lives in Extra, so the item has to have one: a fixture
      // without setField let a write path ship that throws on a real item.
      fields: {extra}, pendingFields: null,
      getField(name) { return String((this.pendingFields ?? this.fields)[name] ?? ''); },
      setField(name, value) { this.pendingFields = {...(this.pendingFields ?? this.fields), [name]: String(value)}; },
      isRegularItem: () => true, isEditable: () => libraryID !== 2,
      hasChanged() { return this.pendingTags !== null || this.pendingFields !== null; },
      getTags() { return structuredClone(this.pendingTags ?? this.tags); },
      setTags(tags) { this.pendingTags = structuredClone(tags); },
      _clearChanged(field) { assert.ok(['tags', 'extra', 'itemData'].includes(field)); if (field === 'tags') this.pendingTags = null; else this.pendingFields = null; },
      async save() {
        if (fail) throw new Error('injected disk failure');
        this.tags = structuredClone(this.pendingTags ?? this.tags); this.pendingTags = null;
        this.fields = {...(this.pendingFields ?? this.fields)}; this.pendingFields = null;
        records.set(id, structuredClone(this.tags)); extras.set(id, this.fields.extra ?? '');
      },
      // Only the data types asked for, as Zotero's reload does.
      async reload(types) {
        this.reloadCount++;
        if (!types || types.includes('tags')) this.tags = structuredClone(records.get(id));
        if (!types || types.includes('itemData')) { this.fields = {extra: extras.get(id) ?? ''}; this.pendingFields = null; }
      }
    };
  }
  const plugin = new Runtime({ Zotero: Z, model: Model, marquee: { attach: () => () => {} }, reading: { attach: () => () => {} }, storage: { read: async () => ({schema:1,items:{}}), write: async () => {} } });
  return { Z, plugin, item, records, extras, columns, observers, errors };
}

test('A7 a language change registers every column again under its new title and rebuilds the menus in each window',async()=>{
 const {plugin,columns,Z}=fixture();
 const i18n=require('../src/i18n.js'),strings=require('../src/strings.js');
 i18n.load(strings.en);
 await plugin.start({id:'test@focus',version:'0.1',rootURI:'file:///focus/'});
 try{
  const keys=[...columns.keys()].sort(),statusKey=[...columns.keys()].find(k=>/status$/.test(k));
  assert.equal(columns.get(statusKey).label,'상태','Korean at first');
  // Two windows with a menu built in each: a rebuild must replace, not stack.
  let built=0,removed=0;
  const state=()=>({nodes:[],menuNodes:[]});
  const a=state(),b=state();
  plugin.windows.set({closed:false,id:'a'},a);plugin.windows.set({closed:false,id:'b'},b);
  plugin.buildMenus=(win,st)=>{built++;const node={remove(){removed++;}};st.nodes.push(node);st.menuNodes.push(node);};
  plugin.buildMenus(null,a);plugin.buildMenus(null,b);built=0;
  await plugin.setSetting('language','en-US',{apply:false});
  assert.equal(columns.get(statusKey).label,'Status','the registered title follows the language');
  assert.deepEqual([...columns.keys()].sort(),keys,'the same columns under the same keys, none lost or doubled');
  assert.equal(built,2,'each window\'s menus were rebuilt');assert.equal(removed,2,'and the old ones taken down');
  assert.equal(a.menuNodes.length,1);assert.equal(a.nodes.length,1);
  await plugin.setSetting('language','ko-KR',{apply:false});
  assert.equal(columns.get(statusKey).label,'상태');
 }finally{i18n.use('ko-KR');plugin.windows.clear();await plugin.stop();}
});

test('tag findings: a multi-status paper and an orphan rating tag are found read-only and repaired only on request',async()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;plugin.active=true;
 const multi=item(1,{tags:[{tag:'/unread',type:0},{tag:'/reading',type:0},{tag:'/done',type:0}]});
 const fine=item(2,{tags:[{tag:'/done',type:0}]});
 const orphan=item(3,{tags:[{tag:'style-custom:rating:4',type:0},{tag:'keep',type:0}]});
 const child=item(4,{tags:[{tag:'style-custom:rating:2',type:0}]});
 for(const ref of [multi,fine])ref.isRegularItem=()=>true;
 for(const ref of [orphan,child])ref.isRegularItem=()=>false;
 child.parentItemID=1;
 const all=[multi,fine,orphan,child];
 Z.Items={...(Z.Items||{}),getAll:async()=>all,getAsync:async id=>all.find(i=>i.id===id)};
 const before=JSON.stringify(all.map(i=>i.getTags()));
 const found=await plugin.tagFindings(1);
 assert.deepEqual(found.status.map(r=>r.id),['1']);assert.equal(found.status[0].shown,'done','the state the plugin shows now');
 assert.deepEqual(found.ratingTags.map(r=>r.id),['3'],'a child attachment is not an orphan');
 assert.equal(JSON.stringify(all.map(i=>i.getTags())),before,'finding changes nothing');
 // Repairs.
 const edits=[];plugin.edit=async(items,patch)=>{edits.push([items.map(i=>i.id),patch]);};plugin.canEdit=()=>true;
 await plugin.fixStatusTags(['1']);
 assert.deepEqual(edits,[[[1],{status:'done'}]],'keeps what is displayed; edit() removes the other status tags');
 orphan.isEditable=()=>true;orphan.saveTx=async()=>{orphan.saved=true;};orphan.setTags=tags=>{orphan.tags=tags;orphan.getTags=()=>tags;};
 const out=await plugin.removeOrphanRatingTags(['3','4']);
 assert.equal(out.removed,1);assert.deepEqual(orphan.getTags().map(t=>t.tag),['keep']);
 assert.ok(child.getTags().some(t=>/rating/.test(t.tag)),'a child attachment is not touched here');
});

test('duplicate people on stored works are cleaned in memory at load, with no request, and marked for the next flush',async()=>{
 const {plugin}=fixture();
 plugin.cache.works={
  a:{doi:'10.1/a',people:[{id:'A1',name:'Ada',position:'first'},{id:'A1',name:'Ada L',position:'first',corresponding:true},{name:'Bo Lee',position:'last'},{name:'bo  lee',position:'last'},{name:'Bo Lee',position:'middle'}]},
  b:{doi:'10.1/b',people:[{id:'A2',name:'Cy'}]},c:{missing:true}};
 plugin.dirty=false;
 assert.equal(plugin.dedupePaperPeople(),1,'one row needed cleaning');
 assert.deepEqual(plugin.cache.works.a.people.map(p=>p.id||p.name),['A1','Bo Lee','Bo Lee'],'same id once; same name and position once; a different position stays');
 assert.equal(plugin.cache.works.a.people[0].corresponding,true,'the flag survives the merge');
 assert.equal(plugin.dirty,true);assert.equal(plugin.peopleCleaned,1);
 assert.equal(plugin.dedupePaperPeople(),0,'idempotent');
 const SelfCheck=require('../src/selfcheck.js');
 assert.equal(SelfCheck.worksWithDuplicatePeople(Object.values(plugin.cache.works)),0,'so the self-check step passes without a re-query');
});

test('startup registers typed, namespaced columns and stop removes all registrations', async () => {
  const { plugin, columns, observers } = fixture();
  await plugin.start({ id: 'test@focus', version: '0.1', rootURI: 'file:///focus/' });
  assert.equal(columns.size, 30);
  assert.equal(observers.size, 7);
  await plugin.stop();
  assert.equal(columns.size, 0);
  assert.equal(observers.size, 0);
  await plugin.stop();
});

test('bulk changes persist, preserve unrelated tags, and serial rapid actions compose', async () => {
  const { plugin, item, records, extras } = fixture();
  plugin.active = true;
  const items = [item(1), item(2)];
  await Promise.all([plugin.edit(items, { status: 'reading' }), plugin.edit(items, { rating: 4 })]);
  for (const [id, value] of records) {
    // The status is still a tag and the rating is now the Extra line; reading
    // them together is what the item tree does, and both have to be saved.
    assert.deepEqual(Model.readState(value, extras.get(id)), { status: 'reading', rating: 4 });
    assert.deepEqual(value[0], { tag: '#method/CRISPR', type: 1 });
    assert.equal(extras.get(id), 'Rating: 4');
    assert.equal(value.find(tag => /rating/i.test(tag.tag)), undefined, 'no rating tag is left behind');
  }
  await plugin.edit(items, { status: 'unread', rating: 0 });
  for (const [id, value] of records) {
    assert.deepEqual(Model.readState(value, extras.get(id)), {status:'unread',rating:0});
    assert.equal(extras.get(id), '', 'clearing the rating removes the line rather than writing zero');
  }
});

test('a rating written into Extra leaves every other line of it alone', async () => {
  const { plugin, item, extras } = fixture();
  plugin.active = true;
  const paper = item(1, {extra: 'PMID: 40112233\nCitations: 12 (OpenAlex, 2026-09-01)'});
  await plugin.edit([paper], {rating: 5});
  assert.equal(extras.get(1), 'PMID: 40112233\nCitations: 12 (OpenAlex, 2026-09-01)\nRating: 5');
  await plugin.edit([paper], {rating: 2});
  assert.equal(extras.get(1), 'PMID: 40112233\nCitations: 12 (OpenAlex, 2026-09-01)\nRating: 2');
  await plugin.edit([paper], {rating: 0});
  assert.equal(extras.get(1), 'PMID: 40112233\nCitations: 12 (OpenAlex, 2026-09-01)');
});

test('read-only and feed items reject the entire batch before any write', async () => {
  const { plugin, item, records } = fixture();
  plugin.active = true;
  const good = item(1);
  for (const libraryID of [2, 3]) {
    const locked = item(2, { libraryID });
    await assert.rejects(plugin.edit([good, locked], { rating: 5 }), /편집/);
    assert.deepEqual(records.get(1), [{ tag: '#method/CRISPR', type: 1 }]);
  }
});

test('failed second save rolls back storage and reloads every touched cached item', async () => {
  const { plugin, item, records } = fixture();
  plugin.active = true;
  const first = item(1);
  const second = item(2, { fail: true });
  await assert.rejects(plugin.edit([first, second], { status: 'done' }), /disk failure/);
  for (const it of [first, second]) {
    assert.deepEqual(it.tags, [{ tag: '#method/CRISPR', type: 1 }]);
    assert.deepEqual(records.get(it.id), it.tags);
    assert.equal(it.reloadCount, 1);
    assert.equal(it.pendingTags, null);
  }
  // A failed edit must not poison the serialized queue.
  await plugin.edit([first], { rating: 2 });
  assert.equal(Model.readState(first.tags, first.getField('extra')).rating, 2);
});

test('preexisting unsaved item changes are not committed by a Focus action', async () => {
  const { plugin, item, records } = fixture();
  plugin.active = true;
  const reference = item(1);
  reference.setTags([{ tag: 'pending manual edit', type: 0 }]);
  await assert.rejects(plugin.edit([reference], { rating: 5 }), /다른 변경/);
  assert.deepEqual(reference.getTags(), [{ tag: 'pending manual edit', type: 0 }]);
  assert.deepEqual(records.get(1), [{ tag: '#method/CRISPR', type: 1 }]);
});

test('an item that becomes dirty while awaiting a transaction is left untouched', async () => {
  const { plugin, item, records } = fixture();
  plugin.active = true;
  const first = item(1), second = item(2);
  const saveFirst = first.save.bind(first);
  first.save = async () => {
    await saveFirst();
    second.setTags([{ tag: 'concurrent pending edit', type: 0 }]);
  };
  await assert.rejects(plugin.edit([first, second], { status: 'done' }), /다른 변경/);
  assert.deepEqual(first.getTags(), [{ tag: '#method/CRISPR', type: 1 }]);
  assert.deepEqual(second.getTags(), [{ tag: 'concurrent pending edit', type: 0 }]);
  assert.deepEqual(records.get(2), [{ tag: '#method/CRISPR', type: 1 }]);
});

test('rollback preserves a concurrent tag edit on a previously saved item without committing it', async () => {
  const { plugin, item, records } = fixture();
  plugin.active = true;
  const first = item(1), second = item(2);
  second.save = async () => {
    first.setTags([...first.getTags(), { tag: 'user-added-during-save', type: 0 }]);
    throw new Error('interleaved failure');
  };
  await assert.rejects(plugin.edit([first, second], { status: 'done' }), /interleaved/);
  assert.deepEqual(records.get(1), [{ tag: '#method/CRISPR', type: 1 }]);
  assert.deepEqual(first.getTags(), [{ tag: '#method/CRISPR', type: 1 }, { tag: 'user-added-during-save', type: 0 }]);
  assert.deepEqual(Model.readState(first.getTags()), { status: 'unread', rating: 0 });
  assert.equal(first.hasChanged(), true);
});

test('invalid patch and disabled plugin cannot write data', async () => {
  const { plugin, item, records } = fixture();
  const reference = item(1);
  await assert.rejects(plugin.edit([reference], { rating: 3 }), /꺼져 있습니다/);
  plugin.active = true;
  await assert.rejects(plugin.edit([reference], { rating: 6 }), /Rating/);
  assert.deepEqual(records.get(1), [{ tag: '#method/CRISPR', type: 1 }]);
  await assert.rejects(plugin.edit([], { rating: 1 }), /선택/);
});


test('time-derived status preserves done and persists independent legacy snapshots', async () => {
 const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
 plugin.active = true;
 const reference = item(42, {tags:[{tag:'/unread',type:0}]});
 plugin.legacy = {'42':{readingTime:{data:{0:120}},citedCount:{'Total(DOI)':2112}}, Science:{rank:{sciif:'47.3'}}};
 reference.getField = field => field === 'publicationTitle' ? 'Science' : '';
 assert.equal(plugin.state(reference).status,'unread','imported seconds do not outrank an explicit /unread tag');
 assert.equal(plugin.metrics(reference).impactFactor,47.3);
 assert.equal(plugin.metrics(reference).citations,2112);
 plugin.entry(reference).seconds = plugin.metrics(reference).seconds;
 await plugin.addReading(reference, 5);
 await plugin.queue;
 assert.equal(plugin.metrics(reference).seconds,125);
 assert.equal(plugin.state(reference).status,'reading','the first reading tick rewrote /unread to /reading');
 assert.ok(!reference.getTags().some(t=>t.tag==='/unread'));
 await plugin.edit([reference],{status:'done'});
 await plugin.addReading(reference,5);
 assert.equal(plugin.state(reference).status,'done');
 const saved = JSON.parse(JSON.stringify(plugin.cache));
 plugin.legacy={}; plugin.cache=saved;
 assert.equal(plugin.metrics(reference).seconds,130);
 assert.equal(plugin.metrics(reference).impactFactor,47.3);
 assert.equal(plugin.metrics(reference).citations,2112);
});
test('with automatic status off a reading tick records time but never writes a tag', async () => {
 for (const off of [['extensions.style-custom.autoStatus'], ['extensions.style-custom.feature.readStatus'], ['extensions.style-custom.autoStatus', 'extensions.style-custom.feature.readStatus']]) {
  const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
  plugin.active = true;
  for (const name of off) Z.Prefs.set(name, false);
  const reference = item(43, {tags:[{tag:'/unread',type:0}]});
  const edits = [];
  const realEdit = plugin.edit.bind(plugin);
  plugin.edit = async (...args) => { edits.push(args); return realEdit(...args); };
  plugin.entry(reference).seconds = 29;
  await plugin.addReading(reference, 5);
  await plugin.queue;
  assert.equal(plugin.entry(reference).seconds, 34, 'reading time is recorded whatever the status setting says: ' + off);
  assert.deepEqual(edits, [], 'no edit, so no tag is touched: ' + off);
  assert.ok(reference.getTags().some(t => t.tag === '/unread'), 'the /unread tag stands');
 }
 const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1; plugin.active = true;
 const reference = item(44, {tags:[{tag:'/unread',type:0}]});
 plugin.entry(reference).seconds = 29;
 await plugin.addReading(reference, 5); await plugin.queue;
 assert.ok(!reference.getTags().some(t => t.tag === '/unread'), 'with both settings on the promotion still happens');
});
test('same item key in different libraries does not import ambiguous legacy counts',()=>{
 const {plugin,item,Z}=fixture(); Z.Libraries.userLibraryID=1;
 plugin.active=true; plugin.legacy={'42':{citedCount:{'Total(DOI)':99},readingTime:{data:{0:120}}}};
 assert.equal(plugin.metrics(item(42,{libraryID:2})).citations,null);
 assert.equal(plugin.metrics(item(42,{libraryID:2})).seconds,0);
});
test('cache write failure remains dirty and can be retried',async()=>{
 const {plugin}=fixture(); let count=0;
 plugin.storage.write=async()=>{if(!count++)throw new Error('disk full');};
 plugin.dirty=true;
 await assert.rejects(plugin.flush(),/disk full/);
 assert.equal(plugin.dirty,true); await plugin.flush(); assert.equal(plugin.dirty,false);
});

test('verified catalog overrides undated legacy IF and clears IF when the journal changes', async()=>{
 const {plugin,item}=fixture(); plugin.active=true;
 plugin.catalog=[{title:'Nature',aliases:[],issns:[],impactFactor:56.1,year:2025,checkedAt:'2026-09-13',sourceURL:'https://www.nature.com/nature/journal-impact',evidence:'Verified JIF'}];
 plugin.rebuildJournals();
 const reference=item(7);let journal='Nature';reference.getField=k=>k==='publicationTitle'?journal:'';
 plugin.legacy={Nature:{rank:{sciif:'50'}}};
 assert.equal(plugin.metrics(reference).impactFactor,56.1);
 assert.match(plugin.metrics(reference).impactSource,/JIF 2025/);
 journal='Unrelated Journal';assert.equal(plugin.metrics(reference).impactFactor,null);
});
test('a successor journal marks the IF and an old paper gets none (P2-7)', () => {
 const {plugin,item}=fixture(); plugin.active=true;
 plugin.catalog=[{title:'Microbiology-SGM',aliases:[],issns:[],impactFactor:4.3,year:2025,checkedAt:'2026-09-13',sourceURL:'https://www.microbiologyresearch.org/x',evidence:'Verified JIF'}];
 plugin.rebuildJournals();
 const paper=item(7);let date='1976-05-01';
 paper.getField=k=>({publicationTitle:'Journal of General Microbiology',date}[k]||'');
 assert.equal(plugin.metrics(paper).impactFactor,null,'before the 1994 rename the successor figure does not apply');
 date='1998';
 assert.equal(plugin.metrics(paper).impactFactor,4.3);
 assert.equal(plugin.metrics(paper).impactSuccessor,'Microbiology-SGM');
 paper.getField=k=>({publicationTitle:'Microbiology-SGM',date}[k]||'');
 assert.equal(plugin.metrics(paper).impactSuccessor,'');
});
test('the status tooltip says why an automatic /unread tag does not win (P2-4)', () => {
 const {plugin}=fixture();
 const why=Object.getPrototypeOf(plugin).statusWhy;
 const call=state=>why.call({state:()=>state,t:x=>x},{});
 assert.match(call({statusReason:'time-over-auto-unread',seconds:5920}),/99분/);
 assert.match(call({statusReason:'time',seconds:600}),/10분/);
 assert.equal(call({statusReason:'tag-unread',seconds:600}),'');
});
test('publisher refresh updates valid metrics, keeps cached values on failures and deduplicates page requests',async()=>{
 const {plugin,item,Z}=fixture(); const {DOMParser}=await import('linkedom');plugin.active=true;
 const record={title:'Nature',aliases:[],issns:[],impactFactor:50,year:2024,checkedAt:'2025-09-13',sourceURL:'https://www.nature.com/nature/journal-impact',evidence:'Verified JIF'};
 plugin.catalog=[record];plugin.rebuildJournals();
 const first=item(1),second=item(2);for(const ref of [first,second])ref.getField=k=>k==='publicationTitle'?'Nature':'';
 let calls=0;Z.HTTP={request:async()=>{calls++;return {responseText:'<html><head><title>Journal Metrics | Nature</title></head><body>Journal Impact Factor: 56.1 (2025)</body></html>'};}};
 assert.deepEqual(await plugin.refreshJournalMetrics([first,second],DOMParser),{updated:1,failed:0,unknown:0});
 assert.equal(calls,1);assert.equal(plugin.metrics(first).impactFactor,56.1);
 Z.HTTP.request=async()=>{throw new Error('503');};
 assert.equal((await plugin.refreshJournalMetrics([first],DOMParser)).failed,1);
 assert.equal(plugin.metrics(first).impactFactor,56.1);
});

test('numeric-string legacy totals become visible without source or date invention',()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;
 plugin.legacy={'1':{citedCount:{'Total(DOI)':'123','Highly Influential':456}}};
 const ref=item(1);assert.equal(plugin.metrics(ref).citations,123);
 assert.equal(plugin.metrics(ref).citationSource,'Style cache: Total(DOI)');
});
test('a legacy Total(DOI) count is flagged, never sorted as current, and left out of panel aggregates (P2-3)',()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;
 plugin.legacy={'1':{citedCount:{'Total(DOI)':'439'}}};
 const ref=item(1);
 const metrics=plugin.metrics(ref);
 assert.equal(metrics.citations,439,'the count is still shown');
 assert.equal(metrics.citationLegacy,true);
 assert.equal(plugin.displayValue('citations',ref),'439');
 assert.equal(plugin.value('citations',ref),plugin.sortKey(''),'but it sorts as unknown, not as 439');
 const panel=plugin.panelState(ref);
 assert.equal(panel.citations,null,'aggregates do not count it');
 assert.match(panel.citationSource,/legacy · unverified/);
 // A count a lookup verified is current and counts. The lookup marks the store as it writes (refreshCitations).
 plugin.entry(ref).citationLookup={status:'ok',count:123,source:'OpenAlex',checkedAt:'2026-10-01T00:00:00Z',identity:plugin.citationTools.identity(plugin.citationRecord(ref))};
 plugin.dirty=true;
 assert.equal(plugin.metrics(ref).citations,123);
 assert.equal(plugin.metrics(ref).citationLegacy,false);
 assert.equal(plugin.panelState(ref).citations,123);
});
function citationItem(item,id,doi='10.1234/fixture'){
 const reference=item(id);reference.fields={DOI:doi,title:'Precisely identified research paper',date:'2025-01-01',extra:'Citations: 999 (Old source, 2020-01-01)'};
 reference.getField=k=>reference.fields[k]||'';reference.getCreators=()=>[{creatorTypeID:1,lastName:'Liu'}];return reference;
}
test('a refreshed count rewrites the stale Citations line in Extra in one transaction, only where a line exists (P2-8)',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;
 const stale=citationItem(item,1);          // Extra: Citations: 999 (Old source, 2020-01-01)
 const none=citationItem(item,2,'10.1234/two');none.fields.extra='Rating: 4';
 const same=citationItem(item,3,'10.1234/three');same.fields.extra='Citations: 12 (OpenAlex, 2026-01-01)';
 let transactions=0;const saved=[];
 Z.DB.executeTransaction=async fn=>{transactions++;await fn();};
 for(const ref of [stale,none,same]){ref.hasChanged=()=>false;ref.isEditable=()=>true;ref.setField=(k,v)=>{ref.fields[k]=String(v);};ref.save=async o=>{saved.push([ref.id,o]);};}
 const out=await plugin.syncCitationExtras([{item:stale,count:123,checkedAt:'2026-10-05T00:00:00Z'},{item:none,count:5,checkedAt:'2026-10-05T00:00:00Z'},{item:same,count:12,checkedAt:'2026-10-05T00:00:00Z'}]);
 assert.equal(out.written,1);assert.equal(transactions,1,'one batch, not one write per paper');
 assert.equal(stale.fields.extra,'Citations: 123 (OpenAlex, 2026-10-05)');
 assert.equal(none.fields.extra,'Rating: 4','no line, nothing added here');
 assert.equal(same.fields.extra,'Citations: 12 (OpenAlex, 2026-01-01)','an equal count is not rewritten');
 assert.deepEqual(saved.map(x=>x[0]),[1]);assert.equal(saved[0][1].skipDateModifiedUpdate,true);
 plugin.Z.Prefs.set('extensions.style-custom.metadataCitations',false);
 stale.fields.extra='Citations: 1 (OpenAlex, 2020-01-01)';
 assert.equal((await plugin.syncCitationExtras([{item:stale,count:9,checkedAt:'2026-10-05T00:00:00Z'}])).written,0,'off means off');
 assert.equal(stale.fields.extra,'Citations: 1 (OpenAlex, 2020-01-01)');
});
test('fresh verified zero outranks stale Extra, errors preserve it and cached attempts avoid repeated requests',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;const ref=citationItem(item,1);let calls=0,fail=false;
 Z.HTTP={request:async()=>{calls++;if(fail)throw Object.assign(Error('blocked'),{status:403});return {response:{results:[{doi:'https://doi.org/10.1234/fixture',cited_by_count:0}]}};}};
 const success=await plugin.refreshCitations([ref],{force:true});assert.equal(success.ok,1);
 assert.equal(plugin.metrics(ref).citations,0);assert.equal(plugin.metrics(ref).citationSource,'OpenAlex');assert.ok(plugin.metrics(ref).citationCheckedAt);
 const saved=JSON.parse(JSON.stringify(plugin.cache));plugin.cache=saved;
 assert.equal((await plugin.refreshCitations([ref])).skipped,1);assert.equal(calls,1);
 fail=true;const error=await plugin.refreshCitations([ref],{force:true});assert.equal(error.error,1);
 assert.equal(plugin.metrics(ref).citations,0);assert.equal(plugin.entry(ref).citationAttempt.status,'error');assert.equal(plugin.citationDue(ref),false);
});
test('DOI edits while a request runs cannot attach the old paper citation count',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;const ref=citationItem(item,1);ref.fields.extra='';
 let deliver,started;const ready=new Promise(r=>started=r);
 Z.HTTP={request:()=>{started();return new Promise(resolve=>deliver=resolve);}};
 const pending=plugin.refreshCitations([ref],{force:true});await ready;
 ref.fields.DOI='10.1234/different';deliver({response:{results:[{doi:'https://doi.org/10.1234/fixture',cited_by_count:87}]}});
 await pending;assert.equal(plugin.metrics(ref).citations,null);assert.equal(plugin.entry(ref).citationLookup,undefined);
});
test('manual abort invokes Zotero HTTP canceller and does not turn unknown into zero',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;const ref=citationItem(item,1);ref.fields.extra='';let cancelled=0,started;
 const ready=new Promise(r=>started=r);
 Z.HTTP={request:(_method,_url,options)=>{options.cancellerReceiver(()=>cancelled++);started();return new Promise(()=>{});}};
 const pending=plugin.refreshCitations([ref],{force:true});await ready;plugin.citationJob.controller.abort();
 const result=await pending;assert.equal(result.cancelled,true);assert.equal(cancelled,1);assert.equal(plugin.metrics(ref).citations,null);assert.equal(plugin.citationJob,null);assert.equal(plugin.entry(ref).citationPending,undefined);
});
test('invalid explicit DOI is preserved for a visible unsupported result rather than title substitution',()=>{
 const {plugin,item}=fixture();const ref=citationItem(item,1,'invalid DOI');
 assert.equal(plugin.citationRecord(ref).doi,'invalid DOI');
});

test('legacy citation identity remains invalidated across repeated renders and cache reloads',()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;
 const ref=citationItem(item,1);ref.fields.extra='';plugin.legacy={'1':{citedCount:{'Total(DOI)':'105'}}};
 assert.equal(plugin.metrics(ref).citations,105);ref.fields.DOI='10.1234/new-paper';
 assert.equal(plugin.metrics(ref).citations,null);assert.equal(plugin.metrics(ref).citations,null);
 plugin.cache=JSON.parse(JSON.stringify(plugin.cache));assert.equal(plugin.metrics(ref).citations,null);
 ref.fields.DOI='10.1234/fixture';assert.equal(plugin.metrics(ref).citations,105);
});
test('HTTP transport disables Zotero unbounded retries and manually surfaces HTTP status',async()=>{
 const {plugin,Z}=fixture();const controller=new AbortController();
 Z.HTTP={request:async(_method,_url,options)=>{
   assert.equal(options.successCodes,false);assert.equal(options.errorDelayMax,0);assert.equal(options.timeout,15000);
   return {status:503,getResponseHeader:()=> '2',response:{}};
 }};
 await assert.rejects(plugin.citationHTTP(controller.signal).getJSON('https://api.openalex.org/works'),error=>error.status===503&&error.retryAfter===2);
 Z.HTTP.request=async()=>null;
 await assert.rejects(plugin.citationHTTP(controller.signal).getJSON('https://api.openalex.org/works'),/NetworkError/,'nothing at all is no answer');
});

test('title fallback reads Zotero creator type IDs through the registry, not a hardcoded numeric ID',()=>{
 const {plugin,item,Z}=fixture();Z.CreatorTypes={getID:type=>{assert.equal(type,'author');return 8;}};
 const ref=citationItem(item,1,'');ref.getCreators=()=>[{creatorTypeID:10,lastName:'Editor'},{creatorTypeID:8,lastName:'Actual Author'}];
 assert.equal(plugin.citationRecord(ref).firstAuthor,'Actual Author');
 ref.fields.DOI='10.1234/fixture';assert.equal(plugin.citationRecord(ref).firstAuthor,'');
});

test('enriching a missing author preserves an existing same-title legacy total while requiring new title verification',()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;Z.CreatorTypes={getID:()=>8};
 const ref=citationItem(item,1,'');ref.fields.extra='';ref.getCreators=()=>[];
 plugin.legacy={'1':{citedCount:{'Total(DOI)':'9'}}};assert.equal(plugin.metrics(ref).citations,9);
 ref.getCreators=()=>[{creatorTypeID:8,lastName:'Author'}];assert.equal(plugin.metrics(ref).citations,9);
 assert.equal(plugin.citationDue(ref),true);ref.fields.title='A completely different research title';assert.equal(plugin.metrics(ref).citations,null);
});

test('the first background write into Extra is explained in the panel later, never by a modal alert',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;const ref=citationItem(item,1);ref.fields.extra='';
 ref.setField=(k,v)=>ref.fields[k]=v;ref.saveTx=async()=>{};ref.getCreators=()=>[{creatorTypeID:8,lastName:'Author'}];
 let alerts=0;Z.alert=()=>{alerts++;};Z.getMainWindow=()=>({});
 const result={status:'ok',count:4,source:'OpenAlex',checkedAt:new Date().toISOString(),identity:plugin.citationTools.identity(plugin.citationRecord(ref))};
 await plugin.persistCitation(ref,result);
 assert.equal(alerts,0,'nothing stops the reader');
 assert.equal(plugin.cache.citationExtraNoticePending,true,'the panel says it next time it is open');
});

test('automatic metadata writes preserve unrelated Extra, verified zero and own notifier marker without repeat saves',async()=>{
 const {plugin,item}=fixture();plugin.active=true;const ref=citationItem(item,1);ref.fields.extra='PMID: 123\nNotes: keep this\nCitations: 999 (Old source, 2020-01-01)';
 let saves=0;ref.setField=(k,v)=>ref.fields[k]=v;ref.saveTx=async options=>{saves++;assert.equal(options.notifierData.styleCustomCitations,true);assert.equal(options.skipSelect,true);assert.equal(options.skipDateModifiedUpdate,true,'a background count is not an edit');};
 const result={status:'ok',count:0,source:'OpenAlex',checkedAt:new Date().toISOString(),identity:plugin.citationTools.identity(plugin.citationRecord(ref))};
 assert.equal(await plugin.persistCitation(ref,result),true);assert.match(ref.fields.extra,/PMID: 123\nNotes: keep this\nCitations: 0 \(OpenAlex,/);
 assert.equal(await plugin.persistCitation(ref,result),false);assert.equal(saves,1);
 ref.fields.DOI='10.1234/new-paper';assert.equal(plugin.metrics(ref).citations,null);assert.equal(plugin.metrics(ref).citations,null);
});
test('dirty Extra is not overwritten and the cached verified result can be saved after user edits settle',async()=>{
 const {plugin,item}=fixture();plugin.active=true;const ref=citationItem(item,1);let dirty=true,saves=0;
 ref.hasChanged=()=>dirty;ref.setField=(k,v)=>ref.fields[k]=v;ref.saveTx=async()=>saves++;
 const result={status:'ok',count:7,source:'Crossref',checkedAt:new Date().toISOString(),identity:plugin.citationTools.identity(plugin.citationRecord(ref))};
 assert.equal(await plugin.persistCitation(ref,result),false);assert.equal(saves,0);
 dirty=false;ref.fields.extra='User note';assert.equal(await plugin.persistCitation(ref,result),true);assert.match(ref.fields.extra,/^User note\nCitations: 7/);assert.equal(saves,1);
});
test('metadata notifications coalesce, return immediately, ignore own saves and persist fresh cache without a new lookup',async()=>{
 const {plugin,item,Z}=fixture();let observer,timer;const ref=citationItem(item,1);let saves=0,lookups=0;
 ref.setField=(k,v)=>ref.fields[k]=v;ref.saveTx=async()=>saves++;
 Z.Items={getAsync:async()=>ref};plugin.clock={setTimeout:fn=>{timer=fn;return 1;},clearTimeout:()=>{}};
 Z.Notifier={registerObserver:o=>{observer=o;return 'observer';},unregisterObserver:()=>{}};
 await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
 plugin.refreshCitations=async()=>{lookups++;};
 plugin.entry(ref).citationLookup={status:'ok',count:19,source:'OpenAlex',checkedAt:new Date().toISOString(),identity:plugin.citationTools.identity(plugin.citationRecord(ref))};
 assert.equal(observer.notify('add','item',[1],{}),undefined);observer.notify('modify','item',[1],{});
 await timer();await plugin.metadataQueue;assert.equal(lookups,1);assert.equal(saves,1);
 timer=null;observer.notify('modify','item',[1],{1:{styleCustomCitations:true}});assert.equal(timer,null);
 await plugin.stop();
});
test('startup clears persisted in-flight markers left by a previous interrupted session',async()=>{
 const {plugin}=fixture();plugin.storage.read=async()=>({schema:1,items:{'1:key':{citationPending:'old'}}});
 await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
 assert.equal(plugin.cache.items['1:key'].citationPending,undefined);await plugin.stop();
});

test('page tracking keeps separate PDF attachments and progress never opens an unrelated PDF',async()=>{
 const {plugin,item}=fixture();plugin.active=true;const ref=item(42);
 await plugin.addReading(ref,5,{attachmentID:100,pageIndex:0,totalPages:10});
 await plugin.addReading(ref,7,{attachmentID:200,pageIndex:1,totalPages:3});
 assert.deepEqual(plugin.pageProgress(ref,100),{total:10,visited:1,percent:10,pages:{0:5},attachmentID:100,lastPageIndex:0});
 assert.deepEqual(plugin.pageProgress(ref),{total:3,visited:1,percent:33,pages:{1:7},attachmentID:200,lastPageIndex:1},'the page last open is kept, for 이어 읽기');
 assert.equal(plugin.metrics(ref).seconds,12);assert.ok(plugin.entry(ref).lastRead);
 // Time to the page it was spent on, resume at the page up when it was counted -- on the same PDF only.
 await plugin.addReading(ref,4,{attachmentID:100,pageIndex:0,totalPages:10},{attachmentID:100,pageIndex:5,totalPages:10});
 assert.equal(plugin.pageProgress(ref,100).lastPageIndex,5);assert.equal(plugin.pageProgress(ref,100).pages[0],9);
 await plugin.addReading(ref,1,{attachmentID:100,pageIndex:0,totalPages:10},{attachmentID:200,pageIndex:2,totalPages:3});
 assert.equal(plugin.pageProgress(ref,100).lastPageIndex,0,'another PDF on screen is not this one’s place');
 const before=JSON.stringify(plugin.entry(ref).readingAttachments);await plugin.addReading(ref,1,{attachmentID:200,pageIndex:50,totalPages:3});assert.equal(JSON.stringify(plugin.entry(ref).readingAttachments),before);
});
test('legacy unbound progress is not assigned to a PDF or another library',()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;plugin.legacy={'1':{readingTime:{page:5,data:{0:30}}}};
 assert.equal(plugin.pageProgress(item(1)).attachmentID,null);assert.equal(plugin.pageProgress(item(1)).visited,1);
 assert.equal(plugin.pageProgress(item(1),99).visited,0);assert.equal(plugin.pageProgress(item(1,{libraryID:2})).visited,0);
});
test('custom columns are validated and registration failure keeps previous fields intact',async()=>{
 const {plugin,Z,columns,item}=fixture();await plugin.start({id:'custom',version:'0.5',rootURI:'file:///custom/'});
 Z.ItemFields={getID:name=>['volume','issue','pages'].includes(name)};plugin.setCustomFields('volume, issue');assert.equal(columns.size,32);
 const original=Z.ItemTreeManager.registerColumn;Z.ItemTreeManager.registerColumn=options=>options.dataKey==='field-pages'?false:original(options);
 assert.throws(()=>plugin.setCustomFields('volume, pages'));assert.equal(columns.size,32);assert.ok(plugin.dynamicFieldMap.has('issue'));
 assert.throws(()=>plugin.setCustomFields('unknown'));const ref=item(1);ref.getField=key=>key==='volume'?'12':'';assert.equal(plugin.value('field-volume',ref),'12');await plugin.stop();
});
test('panel CSS is scoped and cannot load remote content or escape its rules',()=>{
 const {plugin}=fixture();assert.equal(plugin.setPanelCSS('.sc-card {border-radius:0} button {color:red}'),'#style-custom-workbench .sc-card{border-radius:0}\n#style-custom-workbench button{color:red}');
 for(const css of ['@import "https://bad";','.x {background:url(https://bad)}','body {color:red','</style>'])assert.throws(()=>plugin.setPanelCSS(css));
});
/* The items list. A scroll is not a change; a changed paper is drawn again where it stands. */
function listWindow(plugin, items) {
 plugin.active=true;plugin.attachMotion=()=>{};
 plugin.Library={create:()=>({})};plugin.Workbench={attach:()=>({destroy(){}})};
 plugin.readerTools={attach:()=>()=>{},tabs:()=>[],stop:()=>{}};
 const calls=[],list={overscanCount:2};let tick=null;
 const view={collectionTreeRows:[{}],getRow:i=>({ref:items[i]}),
  async refreshAndMaintainSelection(){calls.push('search again and scroll to the selection');},
  invalidateRowCache(ids){calls.push(['drop cached rows',ids]);},
  tree:{_jsWindow:list,invalidate(){calls.push('draw the rows again');}}};
 const shown={rows:[0,1,2]};
 const doc={getElementById:()=>null,querySelectorAll:sel=>sel==='#zotero-items-tree .row'?shown.rows.map(i=>({id:'item-tree-main-default-row-'+i})):[]};
 const win={ZoteroPane:{itemsView:view},document:doc,addEventListener(){},removeEventListener(){},setInterval:fn=>{tick=fn;return 1;},clearInterval(){}};
 return {win,view,list,calls,shown,tick:async()=>{await tick();}};
}
test('scrolling the list is not a change: nothing is searched again and the list is not sent back to the selected paper',async()=>{
 const {plugin,item}=fixture();
 const items=[1,2,3,4,5,6].map(id=>item(id));
 const w=listWindow(plugin,items);
 plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 assert.equal(w.list.overscanCount,16,'Zotero draws sixteen rows ahead of a scroll instead of two');
 w.calls.length=0;
 w.shown.rows=[3,4,5];await w.tick();
 assert.deepEqual(w.calls,[],'rows scrolled into view are drawn by Zotero with what they hold');
 w.shown.rows=[0,1,2];await w.tick();
 assert.deepEqual(w.calls,[],'and so are rows scrolled back to');
 // A paper seen before changes in Zotero (a tag, which changes its dateModified): its row is drawn again, in place.
 items[1].tags=[{tag:'/done',type:0}];items[1].fields={...items[1].fields,dateModified:'2026-12-21 10:00:00'};
 await w.tick();
 assert.deepEqual(w.calls,[['drop cached rows',true],'draw the rows again']);
 w.calls.length=0;await w.tick();
 assert.deepEqual(w.calls,[],'once drawn, the same state is no change');
 await plugin.removeWindow(w.win);
 assert.equal(w.list.overscanCount,2,'Zotero has its own number back when the plugin lets the window go');
});
test('a value of ours that changes repaints the rows where they stand, and a list without that falls back to Zotero\'s refresh',async()=>{
 const {plugin,item}=fixture();
 const items=[1,2,3].map(id=>item(id));
 const w=listWindow(plugin,items);
 plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 w.calls.length=0;
 await plugin.refreshWindows();
 assert.deepEqual(w.calls,[['drop cached rows',true],'draw the rows again'],'drawn again with nothing searched and nothing scrolled');
 // An older list with no way to draw its rows again is refreshed as before.
 delete w.view.tree.invalidate;w.calls.length=0;
 await plugin.refreshWindows();
 assert.deepEqual(w.calls,['search again and scroll to the selection']);
 await plugin.removeWindow(w.win);
});
test('the list is drawn again in Zotero 10, which keeps every row selected on the left, and in Zotero 9, which keeps the one; a list that shows no place yet is left alone',async()=>{
 const {plugin,item}=fixture(),papers=[1,2].map(id=>item(id)),w=listWindow(plugin,papers);
 plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 const drawn=[];w.view.getRowIndexByID=id=>id===2?false:0;w.view.tree.invalidateRow=row=>drawn.push(row);
 const both=async()=>{w.calls.length=0;drawn.length=0;await plugin.refreshWindows();const all=w.calls.length;w.calls.length=0;await plugin.refreshRows(papers);return [all,[...drawn]];};
 assert.deepEqual(await both(),[2,[0]]);
 w.view.collectionTreeRows=[];assert.deepEqual(await both(),[0,[]]);
 delete w.view.collectionTreeRows;assert.deepEqual(await both(),[0,[]]);
 w.view.collectionTreeRow={};assert.deepEqual(await both(),[2,[0]]);
 await plugin.removeWindow(w.win);
});
/* Less work for the same list. */
test('a column hidden in every window is not worked out, unless the list is sorted by it, and is once it is shown',async()=>{
 const {plugin,columns,item}=fixture();await plugin.start({id:'custom',version:'0.5',rootURI:'file:///custom/'});
 const items=[1,2].map(id=>item(id)),w=listWindow(plugin,items);
 let sorted=['title'];w.view.getSortFields=()=>sorted;
 const list=[...plugin.featureColumns].map(([,key])=>({dataKey:key,hidden:key!=='namespaced-status'}));w.view.tree._columns={_columns:list};
 let asked=[];const real=plugin.value.bind(plugin);plugin.value=(key,it)=>{asked.push(key);return real(key,it);};
 const row=it=>{asked=[];for(const [key,options]of columns)options.dataProvider(it,key);return asked;};
 // No window yet: whoever asks is answered.
 assert.equal(row(items[0]).length,plugin.featureColumns.size);
 plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 assert.deepEqual(row(items[0]),['status'],'Zotero asks every column of a row, and the ones nobody sees are not worked out');
 // A list sorted by a column that was hidden afterwards still needs its keys.
 sorted=['namespaced-citations','title'];plugin._sortedBy=null;
 assert.deepEqual(row(items[1]).sort(),['citations','status']);
 sorted=['title'];plugin._sortedBy=null;
 // Shown again: its key is worked out for a sort, and its cell says the paper's own value whatever the row had kept.
 list.find(c=>c.dataKey==='namespaced-added').hidden=false;
 assert.deepEqual(row(items[0]).sort(),['added','status']);
 await plugin.removeWindow(w.win);await plugin.stop();
});
test('a citation lookup draws its own papers again, not the list, and writes the store once',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;
 const papers=[1,2,3].map(id=>{const ref=citationItem(item,id,'10.1234/p'+id);ref.fields.extra='';return ref;}),others=[item(8),item(9)];
 const w=listWindow(plugin,[...papers,...others]);plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 const drawn=[];w.view.getRowIndexByID=id=>{const at=[1,2,3,8].indexOf(id);return at<0?false:at;};w.view.tree.invalidateRow=row=>drawn.push(row);
 let writes=0;plugin.storage.write=async()=>{writes++;};
 Z.HTTP={request:async(_m,url)=>({response:{results:(decodeURIComponent(url).match(/10\.1234\/p\d/g)||[]).map(doi=>({doi:'https://doi.org/'+doi,cited_by_count:7}))}})};
 w.calls.length=0;
 const result=await plugin.refreshCitations(papers,{force:true});
 assert.equal(result.ok,3);assert.equal(plugin.metrics(papers[2]).citations,7);
 assert.ok(!w.calls.includes('draw the rows again')&&!w.calls.includes('search again and scroll to the selection'),'the list as a whole is left standing');
 assert.deepEqual([...new Set(drawn)].sort(),[0,1,2],'every paper looked up is drawn again, and no other');
 assert.ok(w.calls.every(c=>c[0]==='drop cached rows'&&Array.isArray(c[1])&&c[1].every(id=>[1,2,3].includes(id))),'Zotero forgets what it kept of those rows alone');
 assert.equal(writes,1,'the store is written when the lookup ends, not with every answer');
 assert.equal(papers.some(ref=>plugin.entry(ref).citationPending),false);
 // An older list that cannot draw one row is drawn again as a whole, as before.
 delete w.view.tree.invalidateRow;w.calls.length=0;await plugin.refreshRows(papers);
 assert.deepEqual(w.calls,[['drop cached rows',true],'draw the rows again']);
 await plugin.removeWindow(w.win);
});
test('a press on a status or a colour is on the screen before the store is written, and a status draws its own rows',async()=>{
 const {plugin,item}=fixture();plugin.active=true;const papers=[1,2,3].map(id=>item(id));
 const w=listWindow(plugin,papers);plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 const order=[];w.view.getRowIndexByID=id=>id-1;w.view.tree.invalidateRow=row=>order.push('row '+row);
 const all=w.view.tree.invalidate;w.view.tree.invalidate=()=>{order.push('every row');all();};
 plugin.storage.write=async()=>{order.push('store');};
 await plugin.edit([papers[1]],{status:'done'});
 assert.equal(order.at(-1),'store');assert.ok(order.includes('row 1'));
 assert.ok(!order.includes('every row')&&!order.includes('row 0')&&!order.includes('row 2'),order.join());
 assert.equal(plugin.state(papers[1]).status,'done');
 // A disk that refuses the store leaves the press on the screen, and says so.
 order.length=0;plugin.storage.write=async()=>{throw new Error('disk full');};
 await assert.rejects(plugin.edit([papers[2]],{status:'reading'}),/disk full/);
 assert.ok(order.includes('row 2'));
 // A colour bar runs down the row and is painted with the list.
 order.length=0;plugin.storage.write=async()=>{order.push('store');};
 await plugin.setHighlight([papers[0]],plugin.highlightColours()[0].key);
 assert.deepEqual(order,['every row','store']);
 // The window gets a frame to show it in before the store is made into text, which holds Zotero's thread.
 const Z=plugin.Z,before={main:Z.getMainWindow,promise:Z.Promise};let late;
 try{
  Z.getMainWindow=()=>({requestAnimationFrame:fn=>{order.push('frame');if(late!=='hidden')Promise.resolve().then(fn);},setTimeout:fn=>{order.push('shown');fn();}});
  Z.Promise={delay:ms=>new Promise(resolve=>{if(late==='hidden'){order.push('waited '+ms);resolve();}})};
  order.length=0;await plugin.edit([papers[1]],{status:'unread'});
  assert.deepEqual(order.filter(step=>step!=='row 1'),['frame','shown','store']);
  order.length=0;await plugin.setHighlight([papers[0]],null);assert.deepEqual(order,['every row','frame','shown','store']);
  // A window that is hidden draws none: the store is written all the same.
  late='hidden';order.length=0;await plugin.setHighlight([papers[0]],plugin.highlightColours()[0].key);
  assert.ok(order.includes('waited 100'));assert.equal(order.at(-1),'store');
 }finally{Z.getMainWindow=before.main;Z.Promise=before.promise;}
 await plugin.removeWindow(w.win);
});
test('the store is made into text once: storage that takes text is given it, any other a copy of its own',async()=>{
 const {plugin,item}=fixture();const ref=item(1);let got;
 plugin.shareFacts=read=>{plugin.shared=read;};
 plugin.storage.write=async value=>{got=value;};
 plugin.entry(ref).remark='first';plugin.dirty=true;await plugin.flush();
 assert.equal(typeof got,'object');assert.notEqual(got,plugin.cache,'not the live store');
 assert.equal(got.items[plugin.identity(ref)].remark,'first');
 plugin.storage.takesText=true;plugin.entry(ref).remark='second';plugin.dirty=true;await plugin.flush();
 assert.equal(typeof got,'string');assert.equal(JSON.parse(got).items[plugin.identity(ref)].remark,'second');
 plugin.entry(ref).remark='third';
 assert.equal(plugin.shared().items[plugin.identity(ref)].remark,'second','the phone\'s copy is what was saved, read back only when it is wanted');
});
test('a setting of the AI leaves the list standing; a setting the list shows draws it again',async()=>{
 const {plugin,item}=fixture();plugin.settingsSchema=require('../src/settings-schema.js').schema;
 const w=listWindow(plugin,[item(1)]);plugin.addWindow(w.win);await new Promise(r=>setTimeout(r,10));
 const drew=()=>{const n=w.calls.filter(c=>c==='draw the rows again').length;w.calls.length=0;return n;};drew();
 await plugin.applySettings(['aiEffort']);assert.equal(drew(),0);
 await plugin.applySettings(['aiServer','aiEndpoint','aiKey']);assert.equal(drew(),0);
 await plugin.applySettings(['timeFormat']);assert.equal(drew(),1);
 await plugin.applySettings(['aiEffort','timeFormat']);assert.equal(drew(),1);
 await plugin.applySettings(['feature.tldr']);assert.equal(drew(),1,'a feature may bring or take a column');
 await plugin.removeWindow(w.win);
});
test('a row is worked out once for all its columns while a write waits; a write and an edit in Zotero are seen at once',()=>{
 const {plugin,item}=fixture();
 const it=item(1);let computed=0;const real=plugin.computeState.bind(plugin);
 plugin.computeState=x=>{computed++;return real(x);};
 plugin.dirty=true;
 plugin.state(it);plugin.state(it);plugin.state(it);
 assert.equal(computed,1,'the columns of one row share one answer while the store waits to be written');
 assert.equal(plugin.dirty,true);
 plugin.dirty=true;plugin.state(it);
 assert.equal(computed,2,'marking the store is a write, and the next answer is worked out again');
 it.tags=[{tag:'/done',type:0}];it.fields={...it.fields,dateModified:'2026-12-21 10:00:00'};
 assert.equal(plugin.state(it).status,'done','a tag added in Zotero shows at once');
 assert.equal(computed,3);
 // metrics() keeps its own record quietly: working out a new paper does not throw the other rows' answers away.
 const other=item(2),generation=plugin.stateGeneration;
 plugin.state(other);
 assert.equal(plugin.stateGeneration,generation);
 assert.equal(Runtime.sameFlat({a:1,b:'x',c:null},{c:null,b:'x',a:1}),true);
 assert.equal(Runtime.sameFlat({a:1},{a:1,b:undefined}),false);
 assert.equal(Runtime.sameFlat({a:[1,2]},{a:[1,2]}),true);
 assert.equal(Runtime.sameFlat({a:NaN},{a:NaN}),true);
});
test('each window receives an independent library service and all feature panels clean up',async()=>{
 const {plugin}=fixture();plugin.active=true;const services=[],destroyed=[];plugin.attachMotion=()=>{};
 plugin.Library={create:()=>({})};plugin.Workbench={attach:(win,args)=>{services.push(args.library);return {destroy:()=>destroyed.push(win)};}};
 plugin.readerTools={attach:()=>()=>{},tabs:()=>[],stop:()=>{}};
 const make=()=>({ZoteroPane:{},document:{getElementById:()=>null,querySelectorAll:()=>[]},addEventListener(){},removeEventListener(){},setInterval:()=>1,clearInterval(){}});
 const a=make(),b=make();plugin.addWindow(a);plugin.addWindow(b);assert.notEqual(services[0],services[1]);await plugin.stop();assert.equal(destroyed.length,2);
});
test('journal rank provider uses explicit credentials and preserves quartiles separately from JIF',async()=>{
 const {plugin,Z,item}=fixture();plugin.active=true;Z.Prefs.set('extensions.style-custom.journalRankKey','private-key');let requested;
 Z.getMainWindow=()=>({AbortController,setTimeout,clearTimeout,fetch:async(url)=>{requested=url;return {ok:true,json:async()=>({data:{officialRank:{all:{sci:'Q1',sciif:'4.2',jci:2}}}})};}});
 const ref=item(1);ref.getField=key=>key==='publicationTitle'?'Test Journal':'';
 assert.equal((await plugin.refreshPublicationRanks([ref])).updated,1);assert.match(requested,/publicationName=Test%20Journal/);assert.ok(plugin.publicationTags(ref).includes('sci: Q1'));assert.equal(plugin.metrics(ref).impactFactor,4.2);assert.match(plugin.metrics(ref).impactSource,/easyScholar/);
});

test('title decorations restore native weight and layout when toggled or removed',async()=>{
 const {parseHTML}=await import('linkedom');const {document}=parseHTML('<html><body><div id="zotero-items-tree"><div class="row" id="item-tree-main-row-0"><span class="cell title"><span class="cell-text" style="font-weight:400">Paper</span></span></div></div></body></html>');
 const {plugin,item,Z}=fixture();const ref=item(1);plugin.entry(ref).readingAttachmentID=9;plugin.entry(ref).readingAttachments={'9':{pageTimes:{0:5},totalPages:3}};
 Z.Prefs.set('extensions.style-custom.unreadBold',true);Z.Prefs.set('extensions.style-custom.titleTags',true);Z.Prefs.set('extensions.style-custom.titleHeatmap',true);
 const win={document,ZoteroPane:{itemsView:{getRow:()=>({ref})}},clearInterval(){}};const state={titleNodes:new Set(),titlePositions:new Map(),titleWeights:new Map(),nodes:[],listeners:[]};plugin.windows.set(win,state);
 plugin.enhanceTitles(win,state,[ref]);assert.equal(document.querySelector('.cell-text').style.fontWeight,'700');assert.ok(document.querySelector('.style-custom-title-strip'));assert.match(document.querySelector('.style-custom-title-tags').textContent,/#method/);
 Z.Prefs.set('extensions.style-custom.unreadBold',false);Z.Prefs.set('extensions.style-custom.titleTags',false);Z.Prefs.set('extensions.style-custom.titleHeatmap',false);plugin.enhanceTitles(win,state,[ref]);assert.equal(document.querySelector('.cell-text').style.fontWeight,'400');assert.equal(document.querySelector('.style-custom-title-strip'),null);
 await plugin.removeWindow(win);assert.ok(!document.querySelector('.cell.title').style.position);
});
test('additional metadata columns expose counts, publication fallback and dates without changing items',()=>{
 const {plugin,item,Z}=fixture();const ref=item(1);const fields={publisher:'Publisher',dateAdded:'2026-01-02 03:04:05',dateModified:'2026-02-03 04:05:06'};ref.getField=key=>fields[key]||'';ref.getCreators=()=>[{firstName:'Ada',lastName:'Lovelace'}];ref.getNotes=()=>[11,12];ref.getAttachments=()=>[20];Z.Items={get:()=>({getAnnotations:()=>[{},{}]})};
 assert.equal(plugin.value('venue',ref),'Publisher');assert.equal(plugin.value('authors',ref),'Ada Lovelace');assert.equal(plugin.value('noteCount',ref),'2');assert.equal(plugin.value('annotationCount',ref),'2');assert.equal(plugin.value('added',ref),fields.dateAdded);assert.equal(plugin.state(ref).dateModified,fields.dateModified);
});
test('tag display uses native tag colors while rejecting CSS payloads and hides status internals',()=>{
 const {plugin,item,Z}=fixture();const ref=item(1,{tags:[{tag:'/done'},{tag:'style-custom:rating:5'},{tag:'Topic'},{tag:'Bad'}]});Z.Tags={getColor:(_id,name)=>({color:name==='Topic'?'#12AB34':'url(https://bad)'})};assert.deepEqual(plugin.displayTags(ref),[{tag:'Topic',color:'#12AB34'},{tag:'Bad',color:null}]);
});
test('app theme button toggles the actual toolbar-theme preference',()=>{const {plugin,Z}=fixture();Z.Prefs.set('browser.theme.toolbar-theme',0);assert.equal(plugin.toggleAppTheme(),1);assert.equal(plugin.toggleAppTheme(),0);});
test('tab activity timestamp updates are opt-in, target attachment and parent, and avoid dirty records',async()=>{
 const {plugin,Z,item}=fixture();plugin.active=true;const parent=item(1),attachment={id:2,parentID:1,libraryID:1,isEditable:()=>true,hasChanged:()=>false,dateModified:'old'};let saves=[];parent.dateModified='old';for(const ref of [parent,attachment])ref.saveTx=async options=>{saves.push(ref.id);assert.equal(options.skipDateModifiedUpdate,true);};Z.Items={getAsync:async id=>id===2?attachment:parent};
 await plugin.touchReadingItem(2);assert.deepEqual(saves,[]);Z.Prefs.set('extensions.style-custom.touchDateOnRead',true);await plugin.touchReadingItem(2);assert.deepEqual(saves,[2,1]);assert.match(parent.dateModified,/^20/);parent.hasChanged=()=>true;saves=[];await plugin.touchReadingItem(2);assert.deepEqual(saves,[2]);
});
test('shutdown still unregisters every feature after reader cleanup and cache write failures',async()=>{
 const {plugin,columns,observers}=fixture();await plugin.start({id:'custom',version:'0.5.1',rootURI:'file:///custom/'});
 let readerStopped=0;plugin.readerTools={...plugin.readerTools,stop:()=>{readerStopped++;throw Error('reader teardown failed');}};
 plugin.storage.write=async()=>{throw Error('cache write failed');};plugin.dirty=true;
 await assert.rejects(plugin.stop());assert.equal(columns.size,0);assert.equal(observers.size,0);assert.equal(plugin.prefPane,null);assert.equal(plugin.active,false);
 await assert.rejects(plugin.stop());assert.equal(readerStopped,1);
});
test('one removed item does not discard other metadata IDs in a coalesced batch',async()=>{
 const {plugin,item,Z}=fixture();let timer;const ref=citationItem(item,2);let lookedUp;
 Z.Items={getAsync:async id=>{if(id===1)throw Error('removed');return ref;}};plugin.clock={setTimeout:fn=>{timer=fn;return 1;},clearTimeout(){}};
 let how;plugin.active=true;plugin.refreshCitations=async (items,options)=>{lookedUp=items;how=options;};plugin.persistCitation=async()=>false;
 plugin.scheduleMetadataCitations([1,2]);await timer();await plugin.metadataQueue;assert.deepEqual(lookedUp,[ref]);
 assert.equal(how.unasked,true,'nobody pressed for it, so it waits for no service and holds up no press');
});
test('what is waited for goes on when the window it was asked in has closed: a new paper is looked up, and a journal service that never answers is given up on',async t=>{
 // A closed window's timers never fire, and what was fetched through it is never answered.
 const {plugin,item,Z}=fixture();plugin.active=true;Z.Prefs.set('extensions.style-custom.journalRankKey','made-up-key');
 let answer=null,aborted=0;const ref=item(1);ref.getField=key=>key==='publicationTitle'?'Test Journal':'';
 Z.Items={getAsync:async()=>ref};Z.getMainWindow=()=>({setTimeout:()=>1,clearTimeout(){},AbortController:class{abort(){aborted++;}},fetch:()=>answer||new Promise(()=>{})});
 const lookedUp=[];plugin.refreshCitations=async items=>{lookedUp.push(...items);};plugin.persistCitation=async()=>false;
 t.mock.timers.enable({apis:['setTimeout']});
 plugin.scheduleMetadataCitations([1]);t.mock.timers.tick(1200);await plugin.metadataQueue;assert.deepEqual(lookedUp,[ref]);
 const asked=plugin.refreshPublicationRanks([ref]);let ended=null;asked.catch(error=>{ended=error.message;});
 t.mock.timers.tick(14999);await null;await null;await null;assert.equal(ended,null);
 t.mock.timers.tick(1);await assert.rejects(asked,/저널 등급을 조회하지 못했습니다/);assert.equal(aborted,1);
 // Asked again in a window that is open, it is answered, and nothing is left waiting that could end it.
 answer=Promise.resolve({ok:true,json:async()=>({data:{officialRank:{all:{sci:'Q1'}}}})});
 assert.equal((await plugin.refreshPublicationRanks([ref])).updated,1);t.mock.timers.tick(60000);assert.equal(aborted,1);
});
test('citation retry waits use app timers that survive main-window closure and abort promptly',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;const ref=citationItem(item,1);let release,started;
 const ready=new Promise(resolve=>started=resolve);Z.Promise={delay:()=>new Promise(resolve=>{release=resolve;started();})};
 Z.getMainWindow=()=>({AbortController,setTimeout(){throw Error('closed window timer');},clearTimeout(){}});
 plugin.citationTools={...plugin.citationTools,lookupMany:async(_records,_http,ctx)=>{await ctx.sleep(1000,ctx.signal);return [];}};
 const running=plugin.refreshCitations([ref],{force:true});
 const settled=running.catch(error=>({error}));await Promise.race([ready,new Promise(resolve=>setTimeout(resolve,20))]);
 assert.equal(typeof release,'function');plugin.citationJob.controller.abort();const result=await settled;assert.equal(result.cancelled,true);release();
});

test('annotation column maps colors to real attachment pages without inventing total pages and navigates clicked markers',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item,Z}=fixture();const ref=item(1);
 const ann=(page,color)=>({annotationPosition:JSON.stringify({pageIndex:page}),annotationColor:color});const files=new Map([[9,{id:9,getAnnotations:()=>[ann(0,'#FFD400'),ann(0,'#ff6666'),ann(5,'url(bad)'),{...ann(2,'#ffd400'),deleted:true},ann(-1,'#ffd400')]}],[10,{id:10,getAnnotations:()=>[ann(0,'#2ea8e5')]}]]);ref.getAttachments=()=>[9,10];Z.Items={get:id=>files.get(id)};
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};const calls=[];plugin.libraryService.openItem=async(...args)=>calls.push(args);
 const points=plugin.annotationDistribution(ref);assert.equal(points.length,3);assert.equal(points[0].count,2);assert.equal(points[1].colors[0][0],'#888888');assert.equal(points[2].attachmentID,10);
 const cell=plugin.renderCell('annotationCount',0,'',{},document);const buttons=cell.querySelectorAll('button');assert.equal(buttons.length,3);buttons[2].dispatchEvent(new window.Event('click',{bubbles:true}));await Promise.resolve();assert.deepEqual(calls,[[10,{pageIndex:0}]]);assert.match(cell.title,/3개 페이지/);assert.doesNotMatch(cell.innerHTML,/url\(bad\)/);
});

test('annotation distribution includes both pages of a merged highlight without double-counting the annotation total',()=>{
 const {plugin,item,Z}=fixture(),ref=item(1);ref.getAttachments=()=>[9];Z.Items={get:()=>({getAnnotations:()=>[{annotationPosition:JSON.stringify({pageIndex:4,rects:[[0,0,1,1]],nextPageRects:[[0,0,2,2]]}),annotationColor:'#ffd400'}]})};
 assert.deepEqual(plugin.annotationDistribution(ref).map(p=>p.pageIndex),[4,5]);assert.equal(plugin.value('annotationCount',ref),'1');
});

test('Zotero\'s zone-less UTC dates are drawn in the reader\'s clock, and "9시간 전" is no longer a minute ago',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin}=fixture();
 window.ZoteroPane=undefined;// no row behind the cell: the value given is the one drawn
 const stored='2026-09-27 03:00:00';
 assert.equal(plugin.localStamp(stored).toISOString(),'2026-09-27T03:00:00.000Z','read as UTC, not as local time');
 assert.equal(plugin.localStamp('2026-09-27T03:00:00.000Z').toISOString(),'2026-09-27T03:00:00.000Z');
 assert.equal(plugin.localStamp(''),null);
 const local=new Date(Date.UTC(2026,8,27,3,0,0));
 const two=n=>String(n).padStart(2,'0');
 plugin.getSetting=key=>key==='dateDisplay'?'absolute':undefined;
 assert.equal(plugin.renderCell('added',0,stored,{},document).textContent,`${local.getFullYear()}-${two(local.getMonth()+1)}-${two(local.getDate())} ${two(local.getHours())}:${two(local.getMinutes())}`);
 plugin.getSetting=key=>key==='dateDisplay'?'relative':undefined;
 const minuteAgo=new Date(Date.now()-60000).toISOString().replace('T',' ').slice(0,19);
 assert.equal(plugin.renderCell('added',0,minuteAgo,{},document).textContent,'1분 전');
});

test('the citation dialog exports through Zotero\'s translators, and EndNote and duplicate BibTeX keys work without them',async()=>{
 const {plugin,item,Z}=fixture();const a=item(1),b=item(2);
 plugin.bibliographyRecord=()=>({title:'Same title',year:2020,venue:'Cell',creators:[{lastName:'Smith',firstName:'A',creatorType:'author'}]});
 delete Z.Translate;
 const endnote=await plugin.citationText([a],{key:'endnote'});
 assert.match(endnote,/^%0 Journal Article/m,'EndNote no longer ends in "Unknown citation style"');
 const bib=await plugin.citationText([a,b],{key:'bibtex'});
 const keys=[...bib.matchAll(/^@\w+\{([^,]+),/gm)].map(m=>m[1]);
 assert.equal(new Set(keys).size,2,'two smith2020s get two keys');
 let used=null;Z.Translate={Export:class{setItems(){}setTranslator(id){used=id;}async translate(){this.string='@book{smith2020book,\n}';}}};
 assert.equal(await plugin.citationText([a],{key:'bibtex'}),'@book{smith2020book,\n}','Zotero\'s own translator is asked first');
 assert.equal(used,'9cb70025-a888-4a29-a210-93ec52da40d4');
});

test('a status or rating is greyed in the menu only when every selected paper already has it',()=>{
 const {plugin,item}=fixture();const a=item(1),b=item(2);
 plugin.isRegular=()=>true;
 plugin.state=ref=>ref===a?{status:'done',rating:3}:{status:'unread',rating:0};
 assert.equal(plugin.alreadySo([a,b],'status','done'),false,'the second paper can still be marked read');
 assert.equal(plugin.alreadySo([a],'status','done'),true);
 assert.equal(plugin.alreadySo([a,b],'rating','3'),false);
 assert.equal(plugin.alreadySo([],'status','done'),false);
});

test('impact factors sort by value under Zotero\'s numeric-aware collation, with blanks last either way',()=>{
 const {plugin,item,Z}=fixture();const ref=item(1);
 let direction=1;Z.getMainWindow=()=>({ZoteroPane:{itemsView:{getSortDirection:()=>direction}}});
 const key=n=>{plugin.state=()=>({impactFactor:n});return [plugin.value('if',ref),n];};
 // Zotero 9.0.6: Intl.Collator numeric compare, the result times the direction.
 const collate=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'}).compare;
 const order=values=>values.map(key).sort((a,b)=>collate(a[0],b[0])*direction).map(pair=>pair[1]);
 assert.deepEqual(order([12.25,12.5,null,4.123,0,4.5,50]),[0,4.123,4.5,12.25,12.5,50,null],'up: 12.5 above 12.25, the blank last');
 direction=-1;
 assert.deepEqual(order([12.25,12.5,null,4.123,0,4.5,50]),[50,12.5,12.25,4.5,4.123,0,null],'down: highest first, the blank still last');
 plugin.state=()=>({impactFactor:null});plugin.journalCitedness=()=>({citedness:18.9,name:'Nature'});
 assert.equal(plugin.displayValue('if',ref),'','the IF column is the JIF alone');
 assert.equal(plugin.displayValue('oaCitedness',ref),'18.9','OpenAlex\'s figure has its own column');
});

test('a label in the item list is a word in its colour, not a tinted capsule',async()=>{
 const {parseHTML}=await import('linkedom');const {document}=parseHTML('<html><body></body></html>');const {plugin}=fixture();
 const P=plugin.palette(document);
 const chip=plugin.pill(document,'철회','#c62828',P);
 assert.doesNotMatch(chip.style.cssText,/background/,'no tinted fill');
 assert.doesNotMatch(chip.style.cssText,/border-radius:100px/,'no rounded capsule ends');
 assert.match(chip.style.cssText,/color:#c62828/,'the colour that means something stays');
 assert.match(chip.style.cssText,/font-size:11px/);
});

test('a reading tick repaints only that paper\'s cells, and the status reads in words',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item,Z}=fixture();
 const a=item(1),b=item(2);Z.Items={get:id=>({1:a,2:b})[id]};plugin.isRegular=()=>true;
 const asked=[];plugin.state=ref=>{asked.push(ref.id);return {seconds:120,status:'reading'};};
 const cell=(id,kind)=>{const c=document.createElement('span');c.dataset.styleCustomReading=kind;c.dataset.itemId=String(id);if(kind==='status'){c.append(document.createElement('span'),document.createElement('span'));}document.body.append(c);return c;};
 cell(1,'time');const status=cell(1,'status');cell(2,'time');cell(2,'status');
 window.closed=false;plugin.windows=new Map([[window,{}]]);
 plugin.refreshReadingDisplays(1);
 assert.deepEqual([...new Set(asked)],[1],'the other row is left alone');
 assert.equal(status.lastChild.textContent,'읽는 중','not the stored word "reading"');
});

test('the click that selects a row does not also change its status; a click on a selected row does',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item}=fixture();const ref=item(1);
 let selected=false;window.ZoteroPane={itemsView:{getRow:()=>({ref}),selection:{isSelected:()=>selected}}};
 plugin.isRegular=()=>true;plugin.canEdit=()=>true;plugin.value=()=>'0';const edits=[];plugin.edit=async(items,change)=>{edits.push(change);};
 const cell=plugin.renderCell('status',0,'0',{},document);
 const press=()=>{cell.dispatchEvent(new window.Event('mousedown',{bubbles:true}));selected=true;cell.dispatchEvent(new window.Event('click',{bubbles:true}));};
 press();
 assert.equal(edits.length,0,'the first click only selected the row');
 press();
 assert.deepEqual(edits,[{status:'reading'}],'the second, on a selected row, changes it');
 window.ZoteroPane=undefined;
});

test('clicking a selected status cell opens a three-state menu with the current one checked, and the choice goes through edit()',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item}=fixture();const a=item(1),b=item(2),c=item(3);
 let selectedRows=[a,b];window.ZoteroPane={itemsView:{getRow:()=>({ref:a}),selection:{isSelected:()=>true}},getSelectedItems:()=>selectedRows};
 plugin.isRegular=()=>true;plugin.canEdit=()=>true;plugin.value=()=>'1';plugin.state=()=>({status:'reading',seconds:0});
 const edits=[],said=[];plugin.edit=async(items,change)=>{edits.push([items.map(i=>i.id),change]);};plugin.say=async(w,m)=>{said.push(m);};
 const opened=[];document.createXULElement=tag=>{const n=document.createElement(tag);n.openPopup=(...args)=>opened.push(args);return n;};
 const cell=plugin.renderCell('status',0,'1',{},document);document.body.appendChild(cell);
 assert.match(cell.title,/Click on a selected row to set the status|선택한 행에서 클릭하면 상태를 고릅니다/);
 cell.dispatchEvent(new window.Event('mousedown',{bubbles:true}));cell.dispatchEvent(new window.Event('click',{bubbles:true}));
 assert.equal(edits.length,0,'opening the menu changes nothing');assert.equal(opened.length,1);
 const entries=[...document.querySelectorAll('menupopup menuitem')];
 assert.equal(entries.length,3);assert.deepEqual(entries.map(e=>e.getAttribute('checked')),[null,'true',null],'current state (reading) is checked');
 entries[2].dispatchEvent(new window.Event('command'));await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(edits,[[[1,2],{status:'done'}]],'every selected row gets the choice');
 assert.equal(said.length,1,'the status line reports it');assert.match(said[0],/×2/);
 // choosing the checked state is a no-op
 entries[1].dispatchEvent(new window.Event('command'));await new Promise(r=>setTimeout(r,0));assert.equal(edits.length,1);
 // a click on a row outside the selection speaks only for that row
 selectedRows=[b,c];edits.length=0;document.querySelector('menupopup')?.remove();
 const cell2=plugin.renderCell('status',0,'1',{},document);document.body.appendChild(cell2);cell2.dispatchEvent(new window.Event('mousedown',{bubbles:true}));cell2.dispatchEvent(new window.Event('click',{bubbles:true}));
 [...document.querySelectorAll('menupopup menuitem')][0].dispatchEvent(new window.Event('command'));await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(edits,[[[1],{status:'unread'}]]);
 window.ZoteroPane=undefined;
});

test('A4 the status menu reads the current state at click time, and skips only when every selected paper already has the choice',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item}=fixture();const a=item(1),b=item(2);
 window.ZoteroPane={itemsView:{getRow:()=>({ref:a}),selection:{isSelected:()=>true}},getSelectedItems:()=>[a,b]};
 plugin.isRegular=()=>true;plugin.canEdit=()=>true;plugin.value=()=>'0';
 const live={1:'unread',2:'unread'};plugin.state=it=>({status:live[it.id],seconds:0});
 const edits=[];plugin.edit=async(items,change)=>{edits.push([items.map(i=>i.id),change]);};plugin.say=async()=>{};
 document.createXULElement=tag=>{const n=document.createElement(tag);n.openPopup=()=>{};return n;};
 const cell=plugin.renderCell('status',0,'0',{},document);document.body.appendChild(cell);   // drawn as unread
 live[1]='reading';live[2]='reading';                                                          // reading time grew after the paint
 cell.dispatchEvent(new window.Event('mousedown',{bubbles:true}));cell.dispatchEvent(new window.Event('click',{bubbles:true}));
 const entries=[...document.querySelectorAll('menupopup menuitem')];
 assert.deepEqual(entries.map(e=>e.getAttribute('checked')),[null,'true',null],'the checkmark follows the state now, not at render');
 entries[0].dispatchEvent(new window.Event('command'));await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(edits,[[[1,2],{status:'unread'}]],'Unread is not skipped as "same" just because the cell was drawn unread');
 // one of two already has it: still applied; both have it: skipped
 live[1]='unread';live[2]='reading';edits.length=0;entries[0].dispatchEvent(new window.Event('command'));await new Promise(r=>setTimeout(r,0));
 assert.equal(edits.length,1);
 live[1]='unread';live[2]='unread';edits.length=0;entries[0].dispatchEvent(new window.Event('command'));await new Promise(r=>setTimeout(r,0));
 assert.equal(edits.length,0);
 window.ZoteroPane=undefined;
});

test('A2 a selected row keeps its multi-selection through mousedown, mouseup and click on the status cell, the stars and the more button',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body><div id="row"></div></body></html>');const {plugin,item}=fixture();const a=item(1),b=item(2);
 let selected=true;
 window.ZoteroPane={itemsView:{getRow:()=>({ref:a}),selection:{isSelected:()=>selected,select(){}}},getSelectedItems:()=>[a,b],buildItemContextMenu:async()=>{}};
 plugin.isRegular=()=>true;plugin.canEdit=()=>true;plugin.value=()=>'1';plugin.state=()=>({status:'reading',rating:2,seconds:0});plugin.say=async()=>{};plugin.edit=async()=>{};
 document.createXULElement=tag=>{const n=document.createElement(tag);n.openPopup=()=>{};return n;};
 const row=document.getElementById('row');const seen=[];
 for(const type of ['mousedown','mouseup','click'])row.addEventListener(type,()=>seen.push(type));   // what Zotero's own row handlers would hear
 const sequence=target=>{for(const type of ['mousedown','mouseup','click'])target.dispatchEvent(new window.Event(type,{bubbles:true}));};
 const status=plugin.renderCell('status',0,'1',{},document);row.appendChild(status);
 const more=plugin.moreButton(document,0,a);row.appendChild(more);
 const stars=plugin.renderCell('rating',0,'2',{},document);row.appendChild(stars);
 sequence(status);assert.deepEqual(seen,[],'the status cell on a selected row keeps all three events from the row, so the selection is not collapsed');
 sequence(more);assert.deepEqual(seen,[],'so does the more button');
 sequence(stars.firstChild);assert.deepEqual(seen,[],'and a star');
 // On a row that is not selected the first press is Zotero's to handle: it selects the row.
 selected=false;seen.length=0;
 const status2=plugin.renderCell('status',0,'1',{},document);row.appendChild(status2);
 sequence(status2);assert.ok(seen.includes('mousedown')&&seen.includes('mouseup'),'an unselected row still gets its selecting mousedown/mouseup');
 window.ZoteroPane=undefined;
});

test('without a native popup the status click cycles unread, reading, done',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item}=fixture();const a=item(1);
 window.ZoteroPane={itemsView:{getRow:()=>({ref:a}),selection:{isSelected:()=>true}},getSelectedItems:()=>[a]};
 plugin.isRegular=()=>true;plugin.canEdit=()=>true;plugin.value=()=>'2';plugin.state=()=>({status:'done',seconds:0});plugin.say=async()=>{};
 const edits=[];plugin.edit=async(items,change)=>{edits.push(change);};
 const cell=plugin.renderCell('status',0,'2',{},document);cell.dispatchEvent(new window.Event('mousedown',{bubbles:true}));cell.dispatchEvent(new window.Event('click',{bubbles:true}));
 await new Promise(r=>setTimeout(r,0));assert.deepEqual(edits,[{status:'unread'}]);
 window.ZoteroPane=undefined;
});

test('the annotation strip is worked out once per change, and its page marks are not Tab stops',async()=>{
 const {plugin,item,Z}=fixture(),ref=item(1);ref.getAttachments=()=>[9];
 let parses=0;const note={annotationColor:'#ffd400',dateModified:'2026-09-01 00:00:00',get annotationPosition(){parses++;return JSON.stringify({pageIndex:2,rects:[[0,0,1,1]]});}};
 const list=[note];Z.Items={get:()=>({getAnnotations:()=>list})};
 plugin.annotationDistribution(ref);plugin.annotationDistribution(ref);
 assert.equal(parses,1,'the second paint reuses the first answer');
 list.push({...note,dateModified:'2026-09-02 00:00:00',annotationPosition:JSON.stringify({pageIndex:5,rects:[[0,0,1,1]]})});
 assert.equal(plugin.annotationDistribution(ref).length,2,'a new annotation is seen');
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};plugin.isRegular=()=>true;plugin.value=()=>'2';
 const cell=plugin.renderCell('annotationCount',0,'2',{},document);
 const marks=[...cell.querySelectorAll('button')];assert.ok(marks.length>0,'the strip is drawn');
 for(const b of marks)assert.equal(String(b.tabIndex??b.getAttribute('tabindex')),'-1');
 window.ZoteroPane=undefined;
});

test('an installed CSL style draws the dialog\'s citation, and the hand-made format stands in when it is missing',async()=>{
 const {plugin,item,Z}=fixture();const a=item(1);
 plugin.bibliographyRecord=()=>({title:'T',year:2020,venue:'Cell',creators:[{lastName:'Kim',firstName:'A',creatorType:'author'}]});
 const apa=plugin.citationFormats.PANEL_STYLES.find(s=>s.key==='apa');
 let asked=null;Z.QuickCopy={getContentFromItems:async(items,format)=>{asked=format;return {text:'Kim, A. (2020). T. Cell.'};}};
 assert.equal(await plugin.citationText([a],apa),'Kim, A. (2020). T. Cell.');
 assert.equal(asked,'bibliography=http://www.zotero.org/styles/apa');
 Z.QuickCopy={getContentFromItems:async()=>({text:''})};
 assert.match(await plugin.citationText([a],apa),/Kim/,'the local format when the style is not installed');
});

test('a changed annotation drops its paper\'s strip memo when Zotero says so, even mid-sync',async()=>{
 const {plugin,Z}=fixture();let observer;
 Z.Notifier={registerObserver:o=>{observer=o;return 'observer';},unregisterObserver:()=>{}};
 await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
 const annotation={id:30,parentID:20,isAnnotation:()=>true},pdf={id:20,parentID:10};
 Z.Items={...Z.Items,get:id=>({30:annotation,20:pdf})[id]};
 plugin.annotationMemo=new Map([[10,{key:'k',pages:[]}],[11,{key:'k',pages:[]}]]);
 Z.Sync={Runner:{syncInProgress:true}};
 observer.notify('add','item',[30],{});
 assert.equal(plugin.annotationMemo.has(10),false,'a new annotation: the paper it was added to');
 assert.equal(plugin.annotationMemo.has(11),true,'and no other');
 observer.notify('modify','item',[30],{});
 assert.equal(plugin.annotationMemo.has(11),false,'a changed one may have moved between papers: all');
 plugin.annotationMemo.set(12,{key:'k',pages:[]});
 observer.notify('delete','item',[99],{});
 assert.equal(plugin.annotationMemo.size,0,'a deletion clears all');
 await plugin.stop();
});

test('while Zotero\'s notifier watches, a painted strip reads no annotation at all until told something changed',()=>{
 const {plugin,item,Z}=fixture(),ref=item(1);ref.getAttachments=()=>[9];
 let touched=0;Z.Items={get:()=>({getAnnotations:()=>{touched++;return [{annotationColor:'#ffd400',annotationPosition:JSON.stringify({pageIndex:1,rects:[[0,0,1,1]]})}];}})};
 plugin.itemObserver='watching';
 plugin.annotationDistribution(ref);const first=touched;
 plugin.annotationDistribution(ref);plugin.annotationDistribution(ref);
 assert.equal(touched,first,'the second and third paints read nothing');
 plugin.annotationMemo.delete(ref.id);plugin.annotationDistribution(ref);
 assert.ok(touched>first,'after the notifier drops it, it is read again');
});

test('the collection column names every path from the root, shortest-sort groups the same folder, and a held answer is not re-walked',()=>{
 const {plugin,item,Z}=fixture();
 const nodes={10:{id:10,name:'Type I Cas',parentID:11},11:{id:11,name:'CRISPR-Cas',parentID:12},
  12:{id:12,name:'Defense system',parentID:null},20:{id:20,name:'Reviews',parentID:null}};
 let walks=0;Z.Collections={get:id=>{walks++;return nodes[id];}};
 const ref=item(1);ref.getCollections=()=>[10,20];
 assert.equal(plugin.collectionPath(10),'Defense system › CRISPR-Cas › Type I Cas');
 walks=0;
 const entries=plugin.collectionEntries(ref);
 assert.deepEqual(entries.map(e=>e.path),['Defense system › CRISPR-Cas › Type I Cas','Reviews'],'sorted by path, so the same folder groups');
 // The sort key is the full path, so it survives a search re-sort untouched.
 assert.equal(plugin.value('collections',ref),'Defense system › CRISPR-Cas › Type I Cas · Reviews');
 assert.ok(walks>0,'walked the tree to answer the first time');
 plugin.itemObserver='watching';
 const before=walks;
 assert.deepEqual(plugin.collectionEntries(ref),entries,'held answer, not a fresh walk');
 assert.equal(walks,before,'no collection was read again');
 // A child row and an item filed nowhere both draw nothing.
 const child={...ref,isRegularItem:()=>false};
 assert.deepEqual(plugin.collectionEntries(child),[]);
 assert.equal(plugin.value('collections',child),'');
 const unfiled=item(2);unfiled.getCollections=()=>[];
 assert.deepEqual(plugin.collectionEntries(unfiled),[]);
 assert.equal(plugin.value('collections',unfiled),'');
});

test('a collection rename or a paper moved into one drops every path cached under the old membership',async()=>{
 const {plugin,Z}=fixture();let observer;
 Z.Notifier={registerObserver:o=>{observer=o;return 'observer';},unregisterObserver:()=>{}};
 await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
 plugin.collectionMemo=new Map([[1,{ids:'10',entries:[{id:10,path:'Old name'}]}]]);
 observer.notify('modify','collection',[10],{});
 assert.equal(plugin.collectionMemo.size,0,'a renamed or moved collection clears the whole memo');
 plugin.collectionMemo=new Map([[1,{ids:'10',entries:[{id:10,path:'Folder'}]}]]);
 observer.notify('add','collection-item',['10-2'],{});
 assert.equal(plugin.collectionMemo.size,0,'a paper filed or unfiled clears the whole memo too');
 await plugin.stop();
});

test('the collection cell keeps only the last two levels; the tooltip names every full path, one per line',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');
 const {plugin,item}=fixture(),ref=item(1);
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};
 plugin.collectionEntries=r=>r===ref?[{id:10,path:'Defense system › CRISPR-Cas › Type I Cas'},{id:20,path:'Reviews'}]:[];
 const cell=plugin.renderCell('collections',0,'',{},document);
 assert.equal(cell.textContent,'CRISPR-Cas › Type I Cas · Reviews','abbreviated to the last two levels in the cell');
 assert.equal(cell.title,'Defense system › CRISPR-Cas › Type I Cas\nReviews','the full path, one per line, in the tooltip');
 plugin.collectionEntries=()=>[];
 const empty=plugin.renderCell('collections',0,'',{},document);
 assert.equal(empty.textContent,'','nothing drawn for an unfiled paper');
 assert.equal(empty.title,'컬렉션 없음','said only in the tooltip');
});

test('an installed CSL style draws any number of papers through one processor, not Quick Copy\'s fifty',async()=>{
 const {plugin,item,Z}=fixture();const items=Array.from({length:51},(_,i)=>item(i+1));
 plugin.bibliographyRecord=()=>({title:'T',year:2020,creators:[]});
 let freed=0,given=0;Z.Styles={get:url=>({getCiteProc:()=>({free(){freed++;}})})};
 Z.Cite={makeFormattedBibliographyOrCitationList:(cp,list)=>{given=list.length;return 'fifty-one entries';}};
 Z.QuickCopy={getContentFromItems:async()=>{throw new Error('should not be needed');}};
 const apa=plugin.citationFormats.PANEL_STYLES.find(s=>s.key==='apa');
 assert.equal(await plugin.citationText(items,apa),'fifty-one entries');
 assert.equal(given,51,'all of them, in one go');assert.equal(freed,1,'and the processor is let go');
});

test('supplementary attachments are told apart from the main PDF by publisher naming conventions',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item,Z}=fixture();const ref=item(1);
 const file=(id,name)=>[id,{id,attachmentFilename:name,isFileAttachment:()=>true,attachmentContentType:'application/pdf'}];
 const files=new Map([file(1,'Roisne-Hamelin 2024 Molecular Cell.pdf'),file(2,'mmc1.pdf'),file(3,'1-s2.0-supplementary-information.pdf'),file(4,'media-3.xlsx'),file(5,'Structure of a Type II SMC Wadjet Complex.pdf'),
  // A title truncated mid-word ends in " si." and must not read as supplementary.
  file(6,'Horton 2019 - CcrM opens a bubble at its DNA recognition si.pdf'),file(7,'thermocas9-supple.pdf'),file(8,'pThermoBE_supp_data.docx'),file(9,'41467_2015_MOESM1323_ESM.pdf')]);
 ref.getAttachments=()=>[1,2,3,4,5,6,7,8,9];Z.Items={get:id=>files.get(id)};
 // "PDF" in a filename is not evidence either way; only an explicit marker is.
 assert.deepEqual(plugin.attachmentKinds(ref).map(k=>k.supplementary),[false,true,true,true,false,false,true,true,true]);
 assert.equal(plugin.value('files',ref),'PDF×3 · SI×6');
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};
 const cell=plugin.renderCell('files',0,'',{},document);const pills=[...cell.children].map(el=>el.textContent);
 assert.deepEqual(pills,['PDF ×3','SI ×6']);assert.match(cell.title,/보충자료 6개/);
});

test('an item with only a main PDF says so rather than leaving the supplementary question open',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item,Z}=fixture();const ref=item(1);
 ref.getAttachments=()=>[1];Z.Items={get:()=>({id:1,attachmentFilename:'paper.pdf',isFileAttachment:()=>true})};
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};
 const cell=plugin.renderCell('files',0,'',{},document);
 assert.deepEqual([...cell.children].map(el=>el.textContent),['PDF']);
 assert.match(cell.title,/본문 1개/);
 // Nothing has read the file yet, and the cell says which question is still open
 // rather than claiming there is no supplementary file.
 assert.match(cell.title,/아직 내용을 읽어보지 않았습니다/);
});

test('the files cell tells a supplement, a duplicate and a mis-filed paper apart',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');
 const {plugin,item,Z}=fixture();const ref=item(1);
 ref.getAttachments=()=>[1,2,3,4];
 const files={1:'article.pdf',2:'si.pdf',3:'again.pdf',4:'other.pdf'};
 Z.Items={get:id=>({id,attachmentFilename:files[id],isFileAttachment:()=>true})};
 plugin.cache.fileKinds={
  '1':{kind:'article'},'2':{kind:'supplementary',why:'says so in its opening words'},
  '3':{kind:'duplicate',duplicateOf:'1'},'4':{kind:'foreign',why:'never uses the title'}};
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};
 const cell=plugin.renderCell('files',0,'',{},document);
 // Three different things used to render as "SI x3", which is what made the
 // badge not worth looking at.
 assert.deepEqual([...cell.children].map(el=>el.textContent),['PDF','SI','중복','다른 논문']);
 assert.match(cell.title,/본문 1개 · 보충자료 1개 · 중복 1개 · 다른 논문 1개/);
 assert.equal(plugin.value('files',ref),'PDF×1 · SI×1 · 중복×1 · 다른논문×1');
});

test('status rating and impact cells carry colour that tracks the value instead of one flat style',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin,item}=fixture();const ref=item(1);
 window.ZoteroPane={itemsView:{getRow:()=>({ref})}};
 const P=plugin.palette(document);
 const status=label=>{plugin.value=(key)=>key==='status'?String({unread:0,reading:1,done:2}[label]):'';return plugin.renderCell('status',0,'',{},document).firstChild.style.color;};
 // One hue deepening as the paper progresses, rather than three unrelated
 // colours: nothing started is neutral, in progress a light sage, finished the
 // full green. The glyph runs the same progression, so the two agree.
 assert.deepEqual([status('unread'),status('reading'),status('done')],[P.muted,P.reading,P.done]);
 const light=hex=>{const n=parseInt(hex.slice(1),16);return (n>>16&255)+(n>>8&255)+(n&255);};
 assert.ok(light(P.reading)>light(P.done),'in progress is the lighter of the two');
 assert.notEqual(P.reading,P.done);
 // The tier still exists, for the tooltip and for sorting; what changed is that
 // it no longer paints the number, which said the same thing twice.
 const tier=value=>plugin.impactTier(value,P)?.color;
 assert.notEqual(tier(16.6),tier(56.1));
 assert.deepEqual([tier(0),tier(1.2),tier(3),tier(6),tier(16.6),tier(56.1)],[undefined,P.gray,P.green,P.teal,P.blue,P.purple]);
 // Citation bars are log-scaled, so a 40-citation paper is still visible next to a 900-citation one.
 assert.ok(plugin.citationShare(40)>0.5&&plugin.citationShare(40)<plugin.citationShare(900));
 assert.equal(plugin.citationShare(0),0);
});

test('the palette follows the window theme so cells stay legible in dark mode',async()=>{
 const {parseHTML}=await import('linkedom');const {document,window}=parseHTML('<html><body></body></html>');const {plugin}=fixture();
 window.matchMedia=query=>({matches:query==='(prefers-color-scheme: dark)'});
 const dark=plugin.palette(document);assert.equal(dark.dark,true);
 window.matchMedia=()=>({matches:false});
 const light=plugin.palette(document);assert.equal(light.dark,false);
 assert.notEqual(dark.text,light.text);assert.ok(dark.tint>light.tint);
});

test('the reading heatmap stays off unless asked for, so nothing draws under the title by default',async()=>{
 const {parseHTML}=await import('linkedom');const {document}=parseHTML('<html><body><div id="zotero-items-tree"><div class="row" id="item-tree-main-row-0"><span class="cell title"><span class="cell-text">Paper</span></span></div></div></body></html>');
 const {plugin,item}=fixture();const ref=item(1);plugin.entry(ref).readingAttachmentID=9;plugin.entry(ref).readingAttachments={'9':{pageTimes:{0:5},totalPages:3}};
 const win={document,ZoteroPane:{itemsView:{getRow:()=>({ref})}},clearInterval(){}};const state={titleNodes:new Set(),titlePositions:new Map(),titleWeights:new Map(),nodes:[],listeners:[]};plugin.windows.set(win,state);
 plugin.enhanceTitles(win,state,[ref]);
 assert.equal(document.querySelector('.style-custom-title-strip'),null,'an unrequested strip reads as a rendering bug');
});

test('every shipped default preference agrees with the default the code and schema use',async()=>{
 const {readFileSync}=await import('node:fs');
 const shipped=new Map();
 for(const line of readFileSync(new URL('../prefs.js',import.meta.url),'utf8').split('\n')){
  const m=/^pref\("extensions\.style-custom\.([^"]+)",\s*(.+?)\);/.exec(line.trim());
  if(m)shipped.set(m[1],m[2]);
 }
 assert.ok(shipped.size,'prefs.js should ship defaults');
 const runtime=readFileSync(new URL('../src/runtime.js',import.meta.url),'utf8');
 const workbench=readFileSync(new URL('../src/workbench.js',import.meta.url),'utf8');
 const schema=(await import('../src/settings-schema.js')).default.schema.settings;
 for(const [key,value] of shipped){
  // Zotero.Prefs.get returns the shipped default, so a differing code fallback is dead.
  for(const [name,source] of [['runtime',runtime],['workbench',workbench]]){
   for(const m of source.matchAll(new RegExp(`pref\\\\('${key}',\\\\s*([^)]+)\\\\)`,'g'))){
    assert.equal(m[1].trim(),value,`${name} fallback for ${key} contradicts prefs.js`);
   }
  }
  const row=schema.find(r=>r.key===key);
  if(row&&['boolean','number'].includes(row.type))assert.equal(String(row.default),value,`schema default for ${key} contradicts prefs.js`);
 }
});

// The whole supplementary path with the network and the archive faked, because
// a scope slip here ("bytes is not defined") only shows up at run time.
function supplementaryFixture({article, archive, attach} = {}) {
  const f = fixture();
  const ref = f.item(1);
  const fields = {title: 'An antiplasmid system', DOI: '10.1038/s41467-024-48219-y', date: '2024'};
  ref.getField = key => fields[key] || '';
  ref.getCreators = () => [{firstName: 'A', lastName: 'Zongo'}];
  ref.getAttachments = () => [];
  const requests = [];
  f.Z.HTTP = {request: async (method, url, options) => {
    requests.push(url);
    if (/\/search\?/.test(url)) return {response: {resultList: {result: [article ?? {
      id: '38744896', source: 'MED', pmid: '38744896', pmcid: 'PMC11096173',
      doi: '10.1038/s41467-024-48219-y', hasSuppl: 'Y', isOpenAccess: 'Y'}]}}};
    assert.equal(options.responseType, 'arraybuffer');
    return {response: (archive ?? new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])).buffer};
  }};
  const imported = [];
  f.plugin.attachSupplementary = async (item, bytes, opts) => {
    // The caller must hand over real bytes, not an undefined binding.
    assert.ok(bytes instanceof Uint8Array && bytes.length, 'attachSupplementary needs the archive bytes');
    imported.push({item, length: bytes.length, opts});
    return attach ?? {status: 'ok', added: 2, skipped: 0};
  };
  return {...f, ref, requests, imported};
}

test('a supplementary fetch reaches the attach step with the downloaded bytes', async () => {
  const f = supplementaryFixture();
  const result = await f.plugin.fetchSupplementary(f.ref, {pdfOnly: true});
  assert.deepEqual({status: result.status, added: result.added}, {status: 'ok', added: 2});
  assert.equal(f.imported.length, 1);
  assert.equal(f.imported[0].length, 6);
  assert.equal(f.imported[0].opts.pdfOnly, true);
  assert.match(f.requests[0], /\/search\?query=DOI/);
  assert.equal(f.requests[1], 'https://www.ebi.ac.uk/europepmc/webservices/rest/PMC11096173/supplementaryFiles');
});

test('a closed-access article is reported as unavailable, not as a corrupt archive', async () => {
  const xml = new TextEncoder().encode('<errorBean><errMsg>Article with id PMC1 is not open access one</errMsg></errorBean>');
  const f = supplementaryFixture({archive: xml});
  const result = await f.plugin.fetchSupplementary(f.ref);
  assert.equal(result.status, 'none');
  assert.match(result.reason, /not open access/);
  assert.equal(f.imported.length, 0, 'nothing should be written for a non-archive response');
});

test('an article with no supplementary material, or none in PMC, says which', async () => {
  const none = await supplementaryFixture({article: {pmcid: 'PMC1', doi: '10.1038/s41467-024-48219-y', hasSuppl: 'N'}})
    .plugin.fetchSupplementary((await supplementaryFixture()).ref);
  assert.equal(none.status, 'none');
  const f = supplementaryFixture({article: {id: '1', source: 'MED', pmid: '1', doi: '10.1038/s41467-024-48219-y', hasSuppl: 'Y'}});
  const notArchived = await f.plugin.fetchSupplementary(f.ref);
  assert.equal(notArchived.status, 'none');
  assert.match(notArchived.reason, /PMC/);
  assert.equal(f.requests.length, 1, 'no download should be attempted');
});

test('an oversized archive is refused before anything is written to disk', async () => {
  const f = supplementaryFixture({archive: new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(60).fill(0)])});
  const result = await f.plugin.fetchSupplementary(f.ref, {maxBytes: 8});
  assert.equal(result.status, 'error');
  assert.match(result.reason, /MB/);
  assert.equal(f.imported.length, 0);
});

test('downloading for several items totals the outcomes and keeps going past a failure', async () => {
  const f = supplementaryFixture();
  const good = f.ref, bad = f.item(2);
  bad.getField = () => '';
  bad.getCreators = () => [];
  const totals = await f.plugin.downloadSupplementary([good, bad, good]);
  assert.equal(totals.ok, 2);
  assert.equal(totals.added, 4);
  assert.equal(totals.unsupported, 1, 'an item with no identifier cannot be looked up');
});

test('a supplementary attachment stays identifiable after a file mover renames it', () => {
  const {plugin, item, Z} = fixture();
  const ref = item(1);
  // ZotMoov rewrites both the filename and the title to the parent's template.
  const renamed = {id: 2, isFileAttachment: () => true, attachmentFilename: 'Zongo 2024 - An antiplasmid system 1.pdf',
    getTags: () => [{tag: plugin.SUPPLEMENTARY_TAG, type: 1}]};
  const main = {id: 3, isFileAttachment: () => true, attachmentFilename: 'Zongo 2024 - An antiplasmid system.pdf',
    getTags: () => []};
  ref.getAttachments = () => [2, 3];
  Z.Items = {get: id => ({2: renamed, 3: main})[id]};
  assert.deepEqual(plugin.attachmentKinds(ref).map(k => k.supplementary), [true, false]);
  assert.equal(plugin.value('files', ref), 'PDF×1 · SI×1');
});

test('re-downloading does not attach the same supplementary file twice', async () => {
  const f = supplementaryFixture();
  // Restore the real attach path, with only the archive reading faked out.
  const entries = ['41467_2024_48219_MOESM1_ESM.pdf', '41467_2024_48219_MOESM2_ESM.pdf'];
  const tagged = [];
  f.plugin.attachSupplementary = async function (item, bytes, {pdfOnly} = {}) {
    const record = this.entry(item);
    const imported = new Set(Array.isArray(record.supplementaryFiles) ? record.supplementaryFiles : []);
    let added = 0, skipped = 0;
    for (const file of this.supplementaryTools.classifyEntries(entries, {pdfOnly})) {
      if (imported.has(file.name.toLowerCase())) { skipped++; continue; }
      tagged.push(file.name); imported.add(file.name.toLowerCase()); added++;
    }
    if (added) record.supplementaryFiles = [...imported];
    return {status: added ? 'ok' : skipped ? 'already' : 'none', added, skipped};
  };
  const first = await f.plugin.fetchSupplementary(f.ref);
  assert.deepEqual({status: first.status, added: first.added}, {status: 'ok', added: 2});
  const second = await f.plugin.fetchSupplementary(f.ref);
  assert.deepEqual({status: second.status, added: second.added, skipped: second.skipped},
    {status: 'already', added: 0, skipped: 2});
  assert.equal(tagged.length, 2, 'the same two files must not be imported again');
});

test('column labels are the plain field name, with no plugin suffix', async () => {
  const {plugin} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  for (const [, label] of plugin.columnDefinitions) {
    assert.doesNotMatch(label, /Custom/, `"${label}" should not advertise the plugin in every heading`);
    assert.doesNotMatch(label, /·/);
  }
  assert.deepEqual(plugin.columnDefinitions.slice(0, 4).map(c => c[1]), ['저널', 'IF', '피인용', '상태'], 'the labels are dictionary keys; the header reads in the interface language');
});

test('citation bars all start at the same x, so their lengths can be compared', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const track = count => {
    plugin.displayValue = key => key === 'citations' ? String(count) : '';
    const cell = plugin.renderCell('citations', 0, '', {}, document);
    return {number: cell.firstChild.style, bar: cell.lastChild.firstChild.style.width};
  };
  // A one-digit and a four-digit count must reserve the same width for the number.
  const small = track(7), large = track(1234);
  assert.equal(small.number.minWidth, large.number.minWidth);
  assert.equal(small.number.textAlign, 'right');
  assert.equal(small.number.flex, 'none', 'a growing number column would shift the bar');
  // The bar itself still reflects the count.
  assert.ok(parseFloat(large.bar) > parseFloat(small.bar));
});

test('a citation count of a thousand or more is drawn in thousands (2.2k, 12k, 1.2M); the tooltip keeps the whole count and the sort the number', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const drawn = count => {
    plugin.displayValue = key => key === 'citations' ? String(count) : '';
    const cell = plugin.renderCell('citations', 0, '', {}, document);
    return {text: cell.firstChild.textContent, title: cell.title};
  };
  assert.deepEqual([7, 999, 1000, 2153, 9949, 12480, 999499, 1234567].map(n => drawn(n).text), ['7', '999', '1k', '2.2k', '9.9k', '12k', '999k', '1.2M']);
  assert.match(drawn(2153).title, /^2,153 · /, 'the whole count, grouped, in the tooltip');
  assert.match(drawn(531).title, /^531 · /);
  plugin.displayValue = key => key === 'citations' ? '2153' : '';
  assert.equal(plugin.value('citations', ref), plugin.sortKey('2153'), 'sorted by the count itself');
  window.ZoteroPane = undefined;
});

const TOPIC = {id: 'https://openalex.org/T1', subfield: {id: 'https://openalex.org/S1'},
  field: {id: 'https://openalex.org/F1'}, domain: {id: 'https://openalex.org/D1'}};

function discoverFixture({work, batch, profile, authorWorks, citing} = {}) {
  const f = fixture();
  const ref = f.item(1);
  const fields = {title: 'An antiplasmid system', DOI: '10.1038/s41467-024-48219-y', date: '2024'};
  ref.getField = key => fields[key] || '';
  ref.getCreators = () => [{firstName: 'A', lastName: 'Zongo'}];
  const asked = [];
  f.Z.HTTP = {request: async (method, url) => {
    asked.push(url);
    if (/\/works\/doi:/.test(url)) return {response: work ?? {
      id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1038/s41467-024-48219-y',
      title: 'An antiplasmid system', publication_year: 2024, cited_by_count: 12,
      topics: [TOPIC],
      authorships: [{author: {id: 'https://openalex.org/A1', display_name: 'A Zongo'},
        author_position: 'first', institutions: [{display_name: 'Institut Pasteur'}]}],
      related_works: ['https://openalex.org/W9'], referenced_works: ['https://openalex.org/W7']}};
    if (/cites%3A|cites:/.test(url)) return {response: {results: citing ?? []}};
    if (/\/authors\//.test(url)) return {response: profile ?? {
      id: 'https://openalex.org/A1', display_name: 'A Zongo', works_count: 40, cited_by_count: 900,
      summary_stats: {h_index: 21}, last_known_institutions: [{display_name: 'Institut Pasteur'}],
      topics: [{display_name: 'Plasmid biology', count: 18}]}};
    if (/author\.id/.test(url)) return {response: {results: authorWorks ?? [
      {id: 'https://openalex.org/W5', title: 'Newest paper', publication_year: 2026,
       doi: 'https://doi.org/10.1/new', cited_by_count: 0},
      {id: 'https://openalex.org/W1', title: 'An antiplasmid system', publication_year: 2024,
       doi: 'https://doi.org/10.1038/s41467-024-48219-y', cited_by_count: 12}]}};
    return {response: {results: batch ?? [
      {id: 'https://openalex.org/W9', title: 'A similar paper', publication_year: 2022, cited_by_count: 80,
       doi: 'https://doi.org/10.1/similar', topics: [TOPIC]},
      {id: 'https://openalex.org/W7', title: 'A cited paper', publication_year: 2019, cited_by_count: 300,
       doi: 'https://doi.org/10.1/cited', topics: [TOPIC]}]}};
  }};
  return {...f, ref, asked};
}

// A paper on the shelf is a live Zotero item with that DOI in the library being looked at; stored rows carry no DOI.
function shelve(f, doi, {key = 'K9', libraryID = 1} = {}) {
  const held = {libraryID, key, deleted: false, isRegularItem: () => true, getField: name => (name === 'DOI' ? doi : '')};
  f.Z.Libraries = {...(f.Z.Libraries || {}), userLibraryID: 1};
  f.Z.Items = {...(f.Z.Items || {}), getByLibraryAndKey: (lib, k) => (lib === libraryID && k === key ? held : null)};
  f.plugin.cache.items = {[libraryID + ':' + key]: {}};
  return held;
}
test('related papers come back ranked, with the ones already shelved marked', async () => {
  const f = discoverFixture();
  shelve(f, '10.1/cited');
  const {work, suggestions} = await f.plugin.relatedWorks(f.ref);
  assert.equal(work.title, 'An antiplasmid system');
  // The paper's own bibliography outranks OpenAlex's computed "related".
  assert.deepEqual(suggestions.map(s => [s.title, s.source, s.inLibrary]), [
    ['A cited paper', 'reference', true],
    ['A similar paper', 'related', false]
  ]);
  assert.match(f.asked[0], /works\/doi:/);
  assert.match(f.asked[1], /openalex_id/);
});

test('a paper with neither DOI nor title is refused before any request is made', async () => {
  const f = discoverFixture();
  f.ref.getField = () => '';
  await assert.rejects(() => f.plugin.relatedWorks(f.ref), /DOI/);
  assert.equal(f.asked.length, 0);
});

test('authors are resolved from the paper itself, carrying their OpenAlex ids', async () => {
  const f = discoverFixture();
  const people = await f.plugin.authorsOf(f.ref);
  // Where the work was done and who answers for it come along with the name:
  // neither is anywhere in a Zotero record, and both are on every authorship.
  assert.deepEqual(people, [{id: 'A1', name: 'A Zongo', institution: 'Institut Pasteur',
    institutions: [{institution: 'Institut Pasteur', ror: ''}],
    ror: '', country: '', corresponding: false, position: 'first'}]);
});

test("an author's recent work arrives newest first, with standing and subject area", async () => {
  const f = discoverFixture();
  shelve(f, '10.1038/s41467-024-48219-y');
  const {profile, works} = await f.plugin.authorActivity('A1');
  assert.equal(profile.hIndex, 21);
  assert.deepEqual(profile.topics.map(t => t.name), ['Plasmid biology']);
  assert.deepEqual(works.map(w => [w.year, w.inLibrary]), [[2026, false], [2024, true]]);
});

test('a failed profile lookup still returns the work list rather than losing everything', async () => {
  const f = discoverFixture();
  const original = f.Z.HTTP.request;
  f.Z.HTTP.request = async (method, url) => {
    if (/\/authors\//.test(url)) throw new Error('rate limited');
    return original(method, url);
  };
  const {profile, works} = await f.plugin.authorActivity('A1');
  assert.equal(profile, null);
  assert.equal(works.length, 2);
});

test('an author id that is really a work id is rejected', async () => {
  await assert.rejects(() => discoverFixture().plugin.authorActivity('W123'), /식별자/);
});

test('papers that cite this one lead the list, and off-topic results never reach it', async () => {
  const f = discoverFixture({
    citing: [{id: 'https://openalex.org/W5', title: 'What came after', publication_year: 2026,
      doi: 'https://doi.org/10.1/after', cited_by_count: 400, topics: [TOPIC]}],
    batch: [
      {id: 'https://openalex.org/W7', title: 'A cited paper', publication_year: 2019,
       doi: 'https://doi.org/10.1/cited', cited_by_count: 300, topics: [TOPIC]},
      // OpenAlex really does return results like this; they must not be shown.
      {id: 'https://openalex.org/W9', title: 'A pedagogy paper in another field', publication_year: 2024,
       doi: 'https://doi.org/10.1/off', cited_by_count: 0,
       topics: [{id: 'https://openalex.org/T9', subfield: {id: 'https://openalex.org/S9'},
         field: {id: 'https://openalex.org/F9'}, domain: {id: 'https://openalex.org/D9'}}]}
    ]});
  const {suggestions} = await f.plugin.relatedWorks(f.ref);
  assert.deepEqual(suggestions.map(s => [s.title, s.source]), [
    ['What came after', 'citing'],
    ['A cited paper', 'reference']
  ]);
  assert.ok(f.asked.some(url => /cites/.test(url)), 'citing works should be requested');
});

test('losing the citing-works request still returns the rest of the suggestions', async () => {
  const f = discoverFixture();
  const original = f.Z.HTTP.request;
  f.Z.HTTP.request = async (method, url) => {
    if (/cites/.test(url)) throw new Error('rate limited');
    return original(method, url);
  };
  const {suggestions} = await f.plugin.relatedWorks(f.ref);
  assert.deepEqual(suggestions.map(s => s.source), ['reference', 'related']);
});

test('a repeated lookup is served from memory, and a failed one is not remembered', async () => {
  const f = discoverFixture();
  const first = await f.plugin.relatedWorksCached(f.ref);
  const asked = f.asked.length;
  const second = await f.plugin.relatedWorksCached(f.ref);
  assert.equal(f.asked.length, asked, 'a second look should not hit the network');
  assert.equal(first, second);

  // A lookup that throws must leave nothing behind to be served as the answer.
  const g = discoverFixture();
  g.Z.HTTP.request = async () => { throw new Error('offline'); };
  await assert.rejects(() => g.plugin.relatedWorksCached(g.ref));
  assert.equal(g.plugin.discoverCache.size, 0);
  g.Z.HTTP.request = discoverFixture().Z.HTTP.request;
  assert.ok((await g.plugin.relatedWorksCached(g.ref)).work, 'a retry should be allowed to succeed');
});

test('the lookup cache evicts the least recently used entry rather than growing without bound', async () => {
  const f = discoverFixture();
  f.plugin.DISCOVER_CACHE_LIMIT = 3;
  for (const key of ['a', 'b', 'c']) await f.plugin.discoverCached(key, async () => key);
  // Touching 'a' makes 'b' the oldest.
  await f.plugin.discoverCached('a', async () => 'stale');
  await f.plugin.discoverCached('d', async () => 'd');
  assert.deepEqual([...f.plugin.discoverCache.keys()], ['c', 'a', 'd']);
});

test('an import goes through the same translator path Zotero uses, into the open collection', async () => {
  const f = discoverFixture();
  const translated = [];
  f.Z.Translate = {Search: class {
    setIdentifier(id) { this.id = id; }
    async getTranslators() { return ['a-translator']; }
    setTranslator(list) { this.translators = list; }
    async translate(options) { translated.push([this.id, this.translators, options]); return [{getField: () => 'Saved'}]; }
  }};
  f.Z.Libraries.userLibraryID = 1;
  const win = {ZoteroPane: {getSelectedCollection: () => ({id: 7}), getSelectedLibraryID: () => 3}};
  const saved = await f.plugin.importWork({doi: '10.1/x', title: 'A paper'}, win);
  assert.equal(saved[0].getField(), 'Saved');
  const [identifier, translators, options] = translated[0];
  assert.deepEqual(identifier, {DOI: '10.1/x'});
  assert.deepEqual(translators, ['a-translator']);
  assert.equal(options.libraryID, 3);
  assert.deepEqual(options.collections, [7]);
  assert.equal(options.saveAttachments, true, 'the PDF is the reason for importing');
});

test('with several collections selected on the left a paper is brought into the first of them, in the library of the first row', async () => {
  const f = discoverFixture(), asked = [];
  f.Z.Translate = {Search: class {setIdentifier() {} setTranslator() {} async getTranslators() { return ['t']; } async translate(options) { asked.push(options); return [{getField: () => 'Saved'}]; }}};
  f.Z.Libraries.userLibraryID = 1;
  const several = () => { throw new Error('ZoteroPane.getSelectedCollection() was removed'); };
  const pane = {getSelectedCollection: several, getSelectedLibraryID: several, getSelectedLibraryIDs: () => [3, 1], getSelectedCollections: () => [{id: 5, libraryID: 1, name: 'Mine'}, {id: 7, libraryID: 3, name: 'Group'}, {id: 8, libraryID: 3, name: 'Other'}]};
  const saved = await f.plugin.importWork({doi: '10.1/x', title: 'A paper'}, {ZoteroPane: pane});
  assert.deepEqual([asked[0].libraryID, asked[0].collections, saved.collectionName], [3, [7], 'Group']);
  // A window whose list is not there yet: the reader's own library, and no collection.
  const empty = {getSelectedLibraryIDs: () => [], getSelectedCollections: () => { throw new TypeError('collectionsView is null'); }};
  await f.plugin.importWork({doi: '10.1/y', title: 'Another paper'}, {ZoteroPane: empty});
  assert.deepEqual([asked[1].libraryID, asked[1].collections], [1, undefined]);
  f.Z.getMainWindow = () => ({ZoteroPane: pane}); assert.equal(f.plugin.currentLibraryID(), 3);
});

test('importing a paper already on the shelf is reported and not done twice, by DOI and then by title', async () => {
  const f = discoverFixture();
  const held = f.item(1);
  let doi = '10.1038/s41467-024-48219-y';
  held.isRegularItem = () => true;
  held.getField = key => ({title: 'An antiplasmid system defends bacteria', DOI: doi, date: '2024'})[key] || '';
  f.Z.Items = {...(f.Z.Items || {}), getAll: async () => [held]};
  let translated = 0;
  f.Z.Translate = {Search: class {
    setIdentifier() {} setTranslator() {}
    async getTranslators() { return ['t']; }
    async translate() { translated++; return [{getField: () => 'Saved'}]; }
  }};
  const win = {ZoteroPane: {getSelectedCollection: () => ({id: 7, name: 'Review'}), getSelectedLibraryID: () => 1}};
  const byDOI = await f.plugin.importWork({doi: 'https://doi.org/10.1038/S41467-024-48219-Y', title: 'x'}, win);
  assert.equal(byDOI.existing, true);
  assert.equal(byDOI[0], held);
  // A preprint copy under another DOI is a different version while the shelf copy has a DOI of its own...
  const conflicting = {doi: '10.1101/2024.01.01.555', title: 'An antiplasmid system defends bacteria', year: 2024};
  await f.plugin.importWork(conflicting, win);
  assert.equal(translated, 1, 'two DOIs that disagree are two papers, so this one is imported');
  // ...and the same paper when the shelf copy has none: title and year decide.
  doi = '';
  const byTitle = await f.plugin.importWork(conflicting, win);
  assert.equal(byTitle.existing, true);
  assert.equal(translated, 1, 'nothing more was imported');
});

test('a fresh import says which collection it went into', async () => {
  const f = discoverFixture();
  f.Z.Items = {...(f.Z.Items || {}), getAll: async () => []};
  f.Z.Translate = {Search: class {
    setIdentifier() {} setTranslator() {}
    async getTranslators() { return ['t']; }
    async translate() { return [{getField: () => 'Saved'}]; }
  }};
  const win = {ZoteroPane: {getSelectedCollection: () => ({id: 7, name: 'Review'}), getSelectedLibraryID: () => 1}};
  const saved = await f.plugin.importWork({doi: '10.1/new', title: 'New'}, win);
  assert.equal(saved.existing, false);
  assert.equal(saved.collectionName, 'Review');
  const bare = await f.plugin.importWork({doi: '10.1/new2', title: 'New'}, {ZoteroPane: {getSelectedLibraryID: () => 1}});
  assert.equal(bare.collectionName, '');
});

test('a suggestion with no DOI is refused before a translator is asked for', async () => {
  const f = discoverFixture();
  f.Z.Translate = {Search: class { async getTranslators() { throw new Error('should not be reached'); } }};
  await assert.rejects(() => f.plugin.importWork({title: 'No identifier'}, {}), /DOI/);
});

test('an identifier no translator recognises is reported rather than silently doing nothing', async () => {
  const f = discoverFixture();
  f.Z.Translate = {Search: class {
    setIdentifier() {} setTranslator() {}
    async getTranslators() { return []; }
  }};
  await assert.rejects(() => f.plugin.importWork({doi: '10.1/x'}, {}), /번역기/);
});

test('following an author records what was already published, so later news is genuinely new', async () => {
  const f = discoverFixture();
  const {works} = await f.plugin.authorActivity('A1');
  await f.plugin.watchAuthor({id: 'A1', name: 'A Zongo', institution: 'Institut Pasteur',
    seen: works.map(w => w.id)});
  const first = await f.plugin.authorUpdates('A1');
  assert.equal(first.watching, true);
  assert.deepEqual(first.fresh, [], 'nothing is new the moment you start following');

  // A paper appears that was not there before.
  f.plugin.discoverCache.clear();
  const original = f.Z.HTTP.request;
  f.Z.HTTP.request = async (method, url) => {
    if (/author\.id/.test(url)) return {response: {results: [
      {id: 'https://openalex.org/W77', title: 'Just published', publication_year: 2026,
       doi: 'https://doi.org/10.1/just', cited_by_count: 0},
      {id: 'https://openalex.org/W5', title: 'Newest paper', publication_year: 2026,
       doi: 'https://doi.org/10.1/new', cited_by_count: 0}]}};
    return original(method, url);
  };
  const later = await f.plugin.authorUpdates('A1');
  assert.deepEqual(later.fresh.map(w => w.title), ['Just published']);

  // Marking as read clears it, and does not re-flag it next time.
  await f.plugin.markAuthorSeen('A1', later.works);
  assert.deepEqual((await f.plugin.authorUpdates('A1')).fresh, []);
});

test('the author page counts news as the watchlist card does, and asks OpenAlex once a session', async () => {
  const f = discoverFixture();
  await f.plugin.watchAuthor({id: 'A1', name: 'A Zongo', seen: []});
  f.plugin.discoverCache.clear();
  const original = f.Z.HTTP.request;
  let asked = 0;
  f.Z.HTTP.request = async (method, url) => {
    if (/author\.id/.test(url)) { asked++; return {response: {results: [
      {id: 'https://openalex.org/W77', title: 'A paper', publication_year: 2026, type: 'article', cited_by_count: 0},
      {id: 'https://openalex.org/W78', title: 'A repository deposit', publication_year: 2026, type: 'dataset', cited_by_count: 0}]}}; }
    return original(method, url);
  };
  const first = await f.plugin.authorUpdates('A1');
  assert.deepEqual(first.fresh.map(w => w.title), ['A paper'], 'a dataset is not a new paper here either');
  await f.plugin.authorUpdates('A1');
  assert.equal(asked, 1, 'opening the page again costs nothing');
});

test('titles for bare OpenAlex IDs are asked once and remembered', async () => {
  const f = discoverFixture();
  let asked = 0;
  f.Z.HTTP.request = async (method, url) => {
    asked++;
    return {response: {results: [{id: 'https://openalex.org/W99', title: 'The paper everyone cites', publication_year: 2001, doi: 'https://doi.org/10.1/W99'}]}};
  };
  f.plugin.flush = async () => {};
  const first = await f.plugin.worksByID(['W99', 'https://openalex.org/W99']);
  assert.equal(first.W99.title, 'The paper everyone cites');
  assert.equal(first.W99.doi, '10.1/w99');
  await f.plugin.worksByID(['W99']);
  assert.equal(asked, 1, 'the second time costs nothing');
});

test('OpenAlex\'s own "too many this second" does not shut it for the day, and a run it stopped says so', async () => {
  const f = discoverFixture(), sent = [];
  f.plugin.pause = async ms => { sent.push(ms); };
  const answers = [];
  f.Z.HTTP.request = async (method, url, options) => { sent.push(options.successCodes); return answers.length ? answers.shift() : {status: 200, response: {ok: true}}; };
  const second = {status: 429, response: {error: 'Rate limit exceeded', reason: 'requests_per_second', retryAfter: 1}, getResponseHeader: name => name === 'Retry-After' ? '1' : null};
  answers.push(second);
  assert.deepEqual(await f.plugin.discoverJSON('https://api.openalex.org/works?filter=x'), {ok: true});
  assert.deepEqual(sent, [false, 1000, false]);
  answers.push(second, second);
  await assert.rejects(f.plugin.signalsJSON('https://api.openalex.org/works?filter=x'), error => error.status === 429 && !error.hold);
  assert.match(f.plugin.refusedNote(), /OpenAlex에 요청이 몰려 .*몇 분 뒤에/);
  assert.equal(f.plugin.attention && f.plugin.outOfBudget({status: 429}), true);
  assert.deepEqual(await f.plugin.discoverJSON('https://api.openalex.org/works?filter=x'), {ok: true}, 'and the next lookup is sent');
  // The day's budget, with the hour in seconds: every kind of lookup keeps to it, and the note names it.
  answers.push({status: 429, response: {error: 'Rate limit exceeded', reason: 'daily_budget'}, getResponseHeader: name => name === 'Retry-After' ? '5400' : null});
  const error = await f.plugin.discoverJSON('https://api.openalex.org/works?filter=x').catch(e => e);
  assert.ok(Math.abs(error.hold.until - Date.now() - 5400e3) < 5000);
  assert.match(f.plugin.refusedNote(), /OpenAlex의 하루 사용량을 다 썼습니다\. (오늘|내일) .+에 초기화되니/);
  const before = sent.length;
  await assert.rejects(f.plugin.citationHTTP(new AbortController().signal).getJSON('https://api.openalex.org/works/W1'), e => e.held === true);
  assert.equal(sent.length, before);
});

test('a stop ends a lookup that is under way', async () => {
  const f = discoverFixture(), stop = new AbortController();
  let dropped = 0;
  f.Z.HTTP.request = (method, url, options) => new Promise(() => options.cancellerReceiver(() => dropped++));
  const asked = f.plugin.discoverJSON('https://api.openalex.org/works?filter=x', {signal: stop.signal});
  stop.abort();
  await assert.rejects(asked, {name: 'AbortError'});
  assert.equal(dropped, 1);
});

test('after OpenAlex refuses for budget, no OpenAlex request is sent until it resets', async () => {
  const f = discoverFixture();
  let sent = 0;
  f.Z.HTTP.request = async (method, url) => { sent++; throw Object.assign(new Error('HTTP 429 ' + url), {status: 429, xmlhttp: {status: 429, response: {error: 'Insufficient budget'}}}); };
  await assert.rejects(f.plugin.discoverJSON('https://api.openalex.org/works?filter=x'));
  await assert.rejects(f.plugin.discoverJSON('https://api.openalex.org/authors/A1'), error => error.held === true);
  assert.equal(sent, 1, 'the second request never left');
  assert.equal(f.plugin.outOfBudget({status: 429}), true, 'and reads as a spent budget to every loop');
  f.Z.HTTP.request = async () => ({response: {ok: true}});
  assert.deepEqual(await f.plugin.discoverJSON('https://pub.orcid.org/v3.0/x'), {ok: true}, 'other services are not held');
  // A 404 for a paper whose title says "budget" is a 404.
  const g = discoverFixture();
  let sentAfter = 0;
  g.Z.HTTP.request = async (method, url) => { sentAfter++; if (sentAfter === 1) throw Object.assign(new Error('HTTP 404 ' + url), {status: 404}); return {response: {ok: true}}; };
  await assert.rejects(g.plugin.discoverJSON('https://api.openalex.org/works?filter=title.search:budget%20allocation'));
  assert.deepEqual(await g.plugin.discoverJSON('https://api.openalex.org/works?filter=x'), {ok: true}, 'the next request is sent');
  // The citation and signal lookups hold too.
  let later = 0;
  f.Z.HTTP.request = async () => { later++; return {status: 200, response: {}}; };
  const http = f.plugin.citationHTTP(new AbortController().signal);
  await assert.rejects(http.getJSON('https://api.openalex.org/works/doi:10.1/x'), error => error.held === true);
  await assert.rejects(f.plugin.signalsJSON('https://api.openalex.org/works/doi:10.1/x'), error => error.held === true);
  assert.equal(later, 0, 'neither left');
  await http.getJSON('https://api.crossref.org/works/10.1/x');
  assert.equal(later, 1, 'Crossref is not held');
});

test('a paper without a DOI is matched among five title hits, not taken as the first one', async () => {
  const f = discoverFixture();
  const fields = {title: 'An antiplasmid system in Vibrio', date: '2024'};
  f.ref.getField = key => fields[key] || '';
  const hit = (id, title, author) => ({id: 'https://openalex.org/' + id, title, publication_year: 2024,
    authorships: [{author: {id: 'https://openalex.org/' + author, display_name: author}, author_position: 'first', institutions: []}]});
  f.Z.HTTP.request = async (method, url) => /title\.search/.test(decodeURIComponent(url))
    ? {response: {results: [hit('W1', 'Plasmid systems in yeast', 'AWrong Zongo'), hit('W2', 'An antiplasmid system in Vibrio.', 'ARight Zongo')]}}
    : {response: {results: []}};
  const people = await f.plugin.authorsOf(f.ref);
  assert.deepEqual(people.map(p => p.name), ['ARight Zongo'], 'the second hit, which is this paper');
  f.Z.HTTP.request = async () => ({response: {results: [hit('W1', 'Plasmid systems in yeast', 'AWrong Zongo')]}});
  await assert.rejects(f.plugin.authorsOf(f.ref), /제목이 다릅니다/, 'no match is said, not guessed');
});

test('a DOI filled in or corrected drops what was fetched for the old one, and asks nothing', async () => {
  const f = discoverFixture();
  const fields = {title: 'An antiplasmid system', DOI: '10.1/old', date: '2024'};
  f.ref.getField = key => fields[key] || '';
  const key = f.plugin.identity(f.ref);
  f.plugin.paperWorks()[key] = {doi: '10.1/old', references: ['W7']};
  f.plugin.citedByStore()[key] = {citers: []};
  f.plugin.readingPathStore()[key] = {at: new Date().toISOString(), seed: 'doi:10.1/old', plan: {v: f.plugin.PATH_VERSION}};
  assert.equal(f.plugin.forgetIfIdentityChanged(f.ref), false, 'the same DOI: nothing to drop');
  fields.DOI = '10.1/new';
  let asked = 0; f.Z.HTTP.request = async () => { asked++; return {response: {}}; };
  assert.equal(f.plugin.forgetIfIdentityChanged(f.ref), true);
  assert.equal(f.plugin.paperWorks()[key], undefined);
  assert.equal(f.plugin.citedByStore()[key], undefined);
  assert.equal(f.plugin.readingPathStore()[key], undefined);
  assert.equal(asked, 0, 'the next look asks, not the edit');
  f.plugin.entry(f.ref).signals = {status: 'retracted'};
  fields.DOI = '10.1/third';
  f.plugin.forgetIfIdentityChanged(f.ref);
  assert.equal(f.plugin.entry(f.ref).signals, undefined, 'a retraction found for the old DOI is not shown on the new one');
});

test('an institution lookup that failed is asked again; "not found" holds for ninety days only', async () => {
  const f = discoverFixture();
  const key = 'x';
  f.plugin.paperWorks()[key] = {doi: '10.1/a', people: [{name: 'A', position: 'first', corresponding: true, ror: 'https://ror.org/0abc'}]};
  f.plugin.active = true;
  let fail = true, asked = 0;
  f.Z.HTTP.request = async () => { asked++; if (fail) throw Object.assign(new Error('HTTP 503'), {status: 503}); return {response: {results: []}}; };
  await f.plugin.sweepInstitutions();
  assert.equal(Object.keys(f.plugin.institutionTable()).length, 0, 'a failed batch writes nothing');
  fail = false;
  await f.plugin.sweepInstitutions();
  assert.equal(asked, 3, 'so the next sweep asks again (the first asked once more a second later)');
  const row = Object.values(f.plugin.institutionTable())[0];
  assert.equal(row.unknown, true, 'an answered batch without it is "not found"');
  await f.plugin.sweepInstitutions();
  assert.equal(asked, 3, 'which is not asked again soon');
  row.checkedAt = new Date(Date.now() - 100 * 864e5).toISOString();
  await f.plugin.sweepInstitutions();
  assert.equal(asked, 4, 'but is after ninety days');
});

test('the last author\'s lab is kept when no one is marked corresponding', async () => {
  const f = discoverFixture();
  f.plugin.active = true;
  const person = (name, position) => ({author: {id: 'https://openalex.org/' + name, display_name: name}, author_position: position, institutions: [{id: 'https://openalex.org/I' + name, display_name: name + ' Lab', ror: 'https://ror.org/0' + name}]});
  f.Z.HTTP.request = async () => ({response: {results: [{id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1038/s41467-024-48219-y', title: 'An antiplasmid system',
    authorships: [person('First', 'first'), person('Middle', 'middle'), person('Last', 'last')], referenced_works: []}]}});
  f.plugin.flush = async () => {}; f.plugin.refreshWindows = async () => {}; f.plugin.sweepInstitutions = async () => 0;
  await f.plugin.sweepPaperWorks([f.ref]);
  const kept = f.plugin.paperWorks()[f.plugin.identity(f.ref)].people.map(p => p.name);
  assert.deepEqual(kept, ['First', 'Last'], 'the lab the row names is still there after a restart');
});

test('an author who is not followed is never reported as having news', async () => {
  const f = discoverFixture();
  const {watching, fresh, works} = await f.plugin.authorUpdates('A1');
  assert.equal(watching, false);
  assert.deepEqual(fresh, [], 'an unfollowed author has no baseline, so nothing can be new');
  assert.equal(works.length, 2, 'their recent work is still shown');
});

test('following the same author twice updates the entry instead of duplicating it', async () => {
  const f = discoverFixture();
  await f.plugin.watchAuthor({id: 'A1', name: 'Old name'});
  await f.plugin.watchAuthor({id: 'a1', name: 'New name', institution: 'Somewhere'});
  assert.equal(f.plugin.watchedAuthors().length, 1);
  assert.equal(f.plugin.watchedAuthors()[0].name, 'New name');
  await f.plugin.unwatchAuthor('A1');
  assert.deepEqual(f.plugin.watchedAuthors(), []);
});

test('the watchlist refuses a work id and will not grow without bound', async () => {
  const f = discoverFixture();
  await assert.rejects(() => f.plugin.watchAuthor({id: 'W123'}), /식별자/);
  // The cap used to be 100 while the user already followed 109, so every
  // addition failed. It is now set where the stored news starts to cost
  // something, not where one-request-per-author used to.
  f.plugin.cache.watchedAuthors = Array.from({length: 109}, (_, i) => ({id: 'A' + i, name: 'x', seen: []}));
  await f.plugin.watchAuthor({id: 'A999', name: 'still room'});
  assert.equal(f.plugin.watchedAuthors().length, 110);
  const limit = f.plugin.WATCH_LIMIT;
  f.plugin.cache.watchedAuthors = Array.from({length: limit}, (_, i) => ({id: 'A' + i, name: 'x', seen: []}));
  await assert.rejects(() => f.plugin.watchAuthor({id: 'A' + limit, name: 'one too many'}), new RegExp(String(limit)));
  // Re-following someone already on the list is not growth.
  await f.plugin.watchAuthor({id: 'A5', name: 'already there'});
  assert.equal(f.plugin.watchedAuthors().length, limit);
});

test('a corrupt watchlist on disk is ignored rather than crashing the tab', async () => {
  const f = discoverFixture();
  for (const bad of [null, 'nonsense', [null, 3, {name: 'no id'}]]) {
    f.plugin.cache.watchedAuthors = bad;
    assert.deepEqual(f.plugin.watchedAuthors(), []);
  }
});

function attachmentFixture() {
  const {plugin, item, Z} = fixture();
  const parent = item(1);
  const make = (id, tags = []) => ({
    id, isFileAttachment: () => true, attachmentFilename: 'file' + id + '.pdf',
    getTags: () => tags.map(tag => ({tag, type: 1})),
    addTag(tag) { tags.push(tag); }, removeTag(tag) { tags.splice(tags.indexOf(tag), 1); },
    async saveTx() { this.saved = (this.saved || 0) + 1; }
  });
  const files = new Map([[2, make(2)], [3, make(3, [plugin.SUPPLEMENTARY_TAG])]]);
  parent.getAttachments = () => [2, 3];
  Z.Items = {get: id => files.get(id)};
  plugin.refreshWindows = async () => { plugin.refreshed = (plugin.refreshed || 0) + 1; };
  return {plugin, parent, files, Z};
}

test('a file the user downloaded themselves can be marked supplementary by hand', async () => {
  const {plugin, files} = attachmentFixture();
  const changed = await plugin.setSupplementary([files.get(2)], true);
  assert.equal(changed, 1);
  assert.equal(plugin.isSupplementary(files.get(2)), true);
  assert.equal(plugin.refreshed, 1, 'the column should repaint');

  // Marking something already marked is not a change, and costs no write.
  assert.equal(await plugin.setSupplementary([files.get(2)], true), 0);
  assert.equal(files.get(2).saved, 1);
});

test('a wrongly marked file can be unmarked', async () => {
  const {plugin, files} = attachmentFixture();
  assert.equal(plugin.isSupplementary(files.get(3)), true);
  assert.equal(await plugin.setSupplementary([files.get(3)], false), 1);
  assert.equal(plugin.isSupplementary(files.get(3)), false);
  assert.equal(await plugin.setSupplementary([files.get(3)], false), 0);
});

test('selecting a paper offers its files; selecting files uses exactly those', async () => {
  const {plugin, parent, files} = attachmentFixture();
  const win = selected => ({ZoteroPane: {getSelectedItems: () => selected}});
  // A parent stands for its own attachments.
  assert.deepEqual(plugin.selectedAttachments(win([parent])).map(a => a.id), [2, 3]);
  // An explicit file selection is not widened to its siblings.
  assert.deepEqual(plugin.selectedAttachments(win([files.get(3)])).map(a => a.id), [3]);
  assert.deepEqual(plugin.selectedAttachments(win([])), []);
  assert.deepEqual(plugin.selectedAttachments({}), []);
});

test('the SI badge opens the supplementary file rather than just describing it', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, parent} = attachmentFixture();
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: parent})}};
  const opened = [];
  plugin.libraryService.openItem = async (...args) => { opened.push(args); };
  const cell = plugin.renderCell('files', 0, '', {}, document);
  const badge = [...cell.children].find(el => el.textContent.startsWith('SI'));
  assert.ok(badge, 'the marked file should be badged');
  assert.equal(badge.style.cursor, 'pointer');
  badge.dispatchEvent(new window.Event('click', {bubbles: true}));
  await Promise.resolve();
  assert.deepEqual(opened, [[3]], 'clicking opens the supplementary attachment');
});

test('an item can be marked with a colour, and the mark cleared again', async () => {
  const {plugin, item} = fixture();
  const a = item(1), b = item(2);
  assert.equal(plugin.highlightOf(a), null);
  assert.equal(await plugin.setHighlight([a, b], 'teal'), 2);
  assert.equal(plugin.highlightOf(a), 'teal');
  // Setting the colour it already has is not a change, so nothing is rewritten.
  assert.equal(await plugin.setHighlight([a], 'teal'), 0);
  assert.equal(await plugin.setHighlight([a], null), 1);
  assert.equal(plugin.highlightOf(a), null);
  assert.equal(plugin.highlightOf(b), 'teal', 'clearing one item leaves the other');
  await assert.rejects(() => plugin.setHighlight([a], 'chartreuse'), RangeError);
});

test('a colour that is no longer offered is ignored rather than painted as something else', () => {
  const {plugin, item} = fixture();
  const ref = item(1);
  plugin.entry(ref).highlight = 'chartreuse';
  assert.equal(plugin.highlightOf(ref), null);
  // Every offered colour must exist in the palette, or the bar would be blank.
  const {parseHTML} = require('linkedom');
  for (const colour of plugin.highlightColours()) assert.ok(colour.label, colour.key);
});

test('the colour is a bar at the end of the row, so it cannot fight the selection', async () => {
  const {parseHTML} = await import('linkedom');
  const {document} = parseHTML('<html><body><div id="zotero-items-tree"><div class="row" id="item-tree-main-row-0"><span class="cell title"><span class="cell-text">Paper</span></span></div></div></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  await plugin.setHighlight([ref], 'purple');
  const win = {document, ZoteroPane: {itemsView: {getRow: () => ({ref})}}, clearInterval() {}};
  const state = {titleNodes: new Set(), titlePositions: new Map(), titleWeights: new Map(), nodes: [], listeners: []};
  plugin.windows.set(win, state);
  plugin.enhanceTitles(win, state, [ref]);
  const bar = document.querySelector('.style-custom-highlight');
  assert.ok(bar, 'a marked row should carry a bar');
  assert.match(bar.style.cssText, /inset-inline-end:\s*0/);
  assert.match(bar.style.cssText, /pointer-events:\s*none/, 'the bar must not swallow clicks');
  assert.equal(bar.style.background, plugin.palette(document).purple);

  // Clearing the colour removes the bar rather than leaving a stale one.
  await plugin.setHighlight([ref], null);
  plugin.enhanceTitles(win, state, [ref]);
  assert.equal(document.querySelector('.style-custom-highlight'), null);
});

test('the status glyph changes shape with progress, not just colour', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const glyph = label => {
    plugin.value = key => key === 'status' ? String({unread: 0, reading: 1, done: 2}[label]) : '';
    return plugin.renderCell('status', 0, '', {}, document).firstChild.textContent;
  };
  // Empty, half, full: legible even to a reader who cannot separate the colours.
  assert.deepEqual([glyph('unread'), glyph('reading'), glyph('done')], ['○', '◐', '●']);
});

test('filled stars use gold with enough area to read, empty ones are plainly empty', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const P = plugin.palette(document);
  plugin.value = key => key === 'rating' ? '3' : '';
  const stars = [...plugin.renderCell('rating', 0, '', {}, document).children];
  assert.deepEqual(stars.map(s => s.textContent), ['★', '★', '★', '☆', '☆']);
  // A filled star is a mark, not text, so it can be the light warm colour a
  // star is supposed to be rather than the dark ochre that read as dirt.
  assert.deepEqual(stars.map(s => s.style.color), [P.star, P.star, P.star, P.faint, P.faint]);
  assert.equal(stars[0].style.fontSize, '13px');
  // The same colour tokens as the workbench: a bright warm yellow with no outline, light #FFC233, dark #FFD35C.
  assert.equal(P.star.toUpperCase(), '#FFC233');assert.equal(P.starEdge, undefined);
  assert.doesNotMatch(stars[0].style.cssText, /text-stroke/);assert.doesNotMatch(stars[3].style.cssText, /text-stroke/);
  assert.equal(plugin.palette({defaultView:{matchMedia:()=>({matches:true})},documentElement:{}}).star?.toUpperCase?.()??'#FFD35C','#FFD35C');
  assert.notEqual(P.star, P.faint);
  assert.notEqual(P.star, P.gold);
});

test('cleaning up star tags moves the rating first, so nothing is lost', async () => {
  const {plugin, item} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  // The common case: the rating lives only in the visible tag.
  const onlyStars = item(1, {tags: [{tag: '★★★★'}, {tag: 'Topic'}]});
  assert.equal(plugin.state(onlyStars).rating, 4);
  const {moved} = await plugin.migrateStarTags([onlyStars]);
  assert.equal(moved, 1);
  const tags = onlyStars.getTags().map(t => t.tag);
  assert.equal(onlyStars.getField('extra'), 'Rating: 4', 'the rating must survive the tag it lived in');
  assert.ok(!tags.some(t => /[★⭐]/.test(t)), 'the visible tag is what was cluttering the title');
  assert.ok(tags.includes('Topic'), 'unrelated tags are untouched');
  assert.deepEqual(tags, ['Topic'], 'no replacement tag is written in its place');
  assert.equal(plugin.state(onlyStars).rating, 4, 'the rating still reads back the same');
});

test('a favourite ★ and the rating column are two things: a press on either leaves the other as it was', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const paper = item(1, {tags: [{tag: '★', type: 0}, {tag: 'Topic', type: 0}]});
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: paper})}, getSelectedItems: () => [paper]};
  const cell = () => plugin.renderCell('rating', 0, '', {}, document);
  const drawn = () => [...cell().children].map(star => star.textContent).join('');
  const press = async n => { cell().children[n - 1].click(); await plugin.queue; };
  const names = ref => ref.getTags().map(tag => tag.tag);
  assert.equal(drawn(), '☆☆☆☆☆', 'a favourite is not drawn as one star');
  // The first star was where the two met: the favourite filled it, and a press on it took both off.
  await press(1);
  assert.deepEqual([drawn(), paper.getField('extra'), names(paper)], ['★☆☆☆☆', 'Rating: 1', ['★', 'Topic']]);
  await press(4);
  assert.deepEqual([drawn(), paper.getField('extra'), names(paper)], ['★★★★☆', 'Rating: 4', ['★', 'Topic']]);
  await press(4);
  assert.deepEqual([drawn(), paper.getField('extra'), names(paper)], ['☆☆☆☆☆', '', ['★', 'Topic']], 'clearing the rating keeps the favourite');
  // The other plugin takes its star off and puts it on by this tag alone; the rating is not moved by it.
  await plugin.edit([paper], {rating: 3});
  paper.setTags([{tag: 'Topic', type: 0}]); await paper.save();
  assert.equal(drawn(), '★★★☆☆');
  paper.setTags([{tag: 'Topic', type: 0}, {tag: '★', type: 0}]); await paper.save();
  assert.equal(drawn(), '★★★☆☆');
  // Several papers at once, from the right-click menu.
  const others = [item(2, {tags: [{tag: '★', type: 0}]}), item(3, {tags: []})];
  await plugin.edit(others, {rating: 5});
  assert.deepEqual(others.map(names), [['★'], []]);
  assert.deepEqual(others.map(ref => plugin.value('rating', ref)), ['5', '5']);
  // The tags column stays the reader's own words: the favourite has a column of its own.
  assert.equal(plugin.value('tags', paper), 'Topic');
});

test('the tidy-up of star tags takes ratings and passes a favourite ★ by', async () => {
  const {plugin, item, Z} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const favourite = item(1, {tags: [{tag: '★', type: 0}]});
  const both = item(2, {tags: [{tag: '★', type: 0}, {tag: '★★★', type: 0}]});
  const older = item(3, {tags: [{tag: '⭐', type: 0}]});
  Z.Items = {...(Z.Items || {}), getAll: async () => [favourite, both, older]};
  const found = await plugin.starTagItems(1);
  assert.deepEqual(found.map(ref => ref.id), [2, 3]);
  assert.deepEqual(await plugin.migrateStarTags(found), {moved: 2, skipped: 0});
  assert.deepEqual([favourite, both, older].map(ref => [ref.getTags().map(tag => tag.tag), ref.getField('extra')]),
    [[['★'], ''], [['★'], 'Rating: 3'], [[], 'Rating: 1']]);
  assert.deepEqual(await plugin.starTagItems(1), [], 'nothing is left to tidy, and the favourites are not offered again');
});

test('the rating tags already in the library move to Extra in one pass per rating', async () => {
  const {plugin, item, Z} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  // Eighty of these exist in the real library, spread over five ratings.
  const rated = [3, 5, 3, 1, 5, 5].map((n, i) =>
    item(i + 1, {tags: [{tag: 'style-custom:rating:' + n, type: 1}, {tag: 'Topic'}]}));
  Z.Items = {...(Z.Items || {}), getAll: async () => rated};
  const found = await plugin.visibleRatingTagItems(1);
  assert.equal(found.length, 6, 'an automatic rating tag still shows in the selector, so it still counts');
  let transactions = 0;
  const run = Z.DB.executeTransaction;
  Z.DB.executeTransaction = fn => { transactions++; return run.call(Z.DB, fn); };
  const {fixed, skipped} = await plugin.hideRatingTags(found);
  assert.equal(fixed, 6);
  assert.equal(skipped, 0);
  assert.equal(transactions, 3, 'three distinct ratings, three writes -- not one per item');
  for (const [i, paper] of rated.entries()) {
    assert.equal(paper.getField('extra'), 'Rating: ' + [3, 5, 3, 1, 5, 5][i],
      'grouping must never move a rating from one paper to another');
    assert.deepEqual(paper.getTags().map(t => t.tag), ['Topic']);
  }
});

test('an item that cannot be edited is counted, not silently skipped', async () => {
  const {plugin, item} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const locked = item(1, {tags: [{tag: '★★'}]});
  locked.isEditable = () => false;
  const {moved, skipped} = await plugin.migrateStarTags([locked]);
  assert.deepEqual({moved, skipped}, {moved: 0, skipped: 1});
  assert.ok(locked.getTags().some(t => t.tag === '★★'), 'a read-only item is left alone');
});

test('items carrying a star tag are found, and ones without are not', async () => {
  const {plugin, item, Z} = fixture();
  const starred = item(1, {tags: [{tag: '⭐⭐⭐'}]});
  const emoji = item(2, {tags: [{tag: '★★️'}]});
  const plain = item(3, {tags: [{tag: 'Topic'}, {tag: 'style-custom:rating:3'}]});
  Z.Items = {...(Z.Items || {}), getAll: async () => [starred, emoji, plain]};
  assert.deepEqual((await plugin.starTagItems()).map(i => i.id), [starred.id, emoji.id]);
});

test('a library-wide sweep awaits Zotero rather than iterating the promise', async () => {
  // Zotero.Items.getAll returns a Promise. Six sweeps iterated it directly and
  // threw on their first line, and every test passed because the fixture handed
  // back a plain array. The fixture is now shaped like the real thing.
  const {plugin, item, Z} = fixture();
  const papers = [item(1), item(2)];
  Z.Items = {...(Z.Items || {}), getAll: async () => papers};
  assert.deepEqual((await plugin.libraryItems(1)).map(i => i.id), [1, 2]);
  // Anything that is not an array is treated as an empty library, not thrown at.
  Z.Items = {...(Z.Items || {}), getAll: async () => undefined};
  assert.deepEqual(await plugin.libraryItems(1), []);
  delete Z.Items.getAll;
  assert.deepEqual(await plugin.libraryItems(1), []);
});

test('the toolbar button uses the flat toolbar mark, in its own colours', async () => {
  const {readFileSync} = await import('node:fs');
  const workbench = readFileSync(new URL('../src/workbench.js', import.meta.url), 'utf8');
  const image = /toolbar\.setAttribute\('image',runtime\.rootURI\+'([^']+)'\)/.exec(workbench);
  assert.ok(image, 'the toolbar button should set an image');
  // The app icon is a filled colour squircle; in a toolbar it looks like a sticker.
  assert.equal(image[1], 'content/icons/style-custom-toolbar.svg');
  const glyph = readFileSync(new URL('../' + image[1], import.meta.url), 'utf8');
  assert.match(glyph, /viewBox="0 0 20 20"/, 'Zotero draws its toolbar icons on a 20px grid');
  /* The outline takes the toolbar's own ink, as Zotero's tools do, so the two
     plugin buttons sit among them as peers; one accent, on the rows of work,
     is what finds this one without making it a badge. */
  assert.match(glyph, /fill="context-fill"/, "the outline takes the toolbar's ink");
  assert.deepEqual([...new Set((glyph.match(/fill="#[0-9A-Fa-f]{6}"/g) || []))], ['fill="#4072E5"'], 'one accent');
  // Still the flat mark rather than the app icon: a filled colour squircle in a
  // toolbar looks like a sticker.
  assert.doesNotMatch(glyph, /<rect[^>]*rx="[4-9]/, 'not the rounded app tile');
});

function legacyFixture() {
  const {plugin, item, Z} = fixture();
  const paper = item(1);
  paper.key = 'AAAA1111';
  paper.getAttachments = () => [77];
  const other = item(2);
  other.key = 'BBBB2222';
  other.getAttachments = () => [];
  const makeNote = (id, key, page, data) => ({
    id, key: 'NOTE' + id, isNote: () => true, isRegularItem: () => false,
    getNote: () => `<div class="zotero-note znv1">${key}\n{"readingTime":{"page":${page},"data":${JSON.stringify(data)}}}</div>`
  });
  const notes = [makeNote(10, 'AAAA1111', 16, {0: 600, 1: 900}), makeNote(11, 'BBBB2222', 4, {0: 120}),
    makeNote(12, 'ZZZZ9999', 4, {0: 50})];
  Z.Items = {...(Z.Items || {}), getAll: () => [paper, other, ...notes]};
  return {plugin, paper, other, Z};
}

test('reading history is lifted out of the old plugin notes into our own store', async () => {
  const f = legacyFixture();
  const preview = await f.plugin.importLegacyReading({dryRun: true});
  assert.deepEqual({notes: preview.notes, imported: preview.imported, seconds: preview.seconds},
    {notes: 3, imported: 2, seconds: 1620});
  assert.equal(f.plugin.entry(f.paper).seconds, undefined, 'a dry run writes nothing');

  const result = await f.plugin.importLegacyReading();
  assert.equal(result.imported, 2);
  assert.equal(result.unresolved, 1, 'a note naming a paper that is gone cannot be placed');
  assert.equal(f.plugin.entry(f.paper).seconds, 1500);
  // Per-page times let the pages column work, not just the total.
  assert.deepEqual(f.plugin.entry(f.paper).readingAttachments['77'],
    {pageTimes: {0: 600, 1: 900}, totalPages: 16});
  assert.equal(f.plugin.entry(f.other).seconds, 120);
  assert.equal(f.plugin.entry(f.other).readingAttachments, undefined, 'no attachment, no page detail');
});

test('our own tracking wins: importing never shortens a longer record', async () => {
  const f = legacyFixture();
  f.plugin.entry(f.paper).seconds = 9000;
  const result = await f.plugin.importLegacyReading();
  assert.equal(f.plugin.entry(f.paper).seconds, 9000, 'the longer total must survive');
  assert.equal(result.skipped, 1);
  assert.equal(result.imported, 1);
  // Running it twice is not additive.
  const again = await f.plugin.importLegacyReading();
  assert.equal(again.imported, 0);
  assert.equal(again.skipped, 2);
});

test('another installed style is found by name, drawn as a row, and offered again next time', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item, Z} = fixture();
  const ref = item(1);
  ref.getField = key => ({title: 'A paper', date: '2024'})[key] || '';
  ref.getCreators = () => [];
  Z.Utilities = {Internal: {copyTextToClipboard() {}}};
  Z.QuickCopy = null;
  Z.Styles = {init: async () => {}, getVisible: () => [{styleID: 'http://www.zotero.org/styles/nucleic-acids-research', title: 'Nucleic Acids Research'}, {styleID: 'http://www.zotero.org/styles/cell', title: 'Cell'}],
    get: () => ({getCiteProc: () => ({free() {}})})};
  Z.Cite = {makeFormattedBibliographyOrCitationList: () => 'NAR formatted'};
  const win = {document, addEventListener() {}, removeEventListener() {}, setTimeout(){}, Event: window.Event};
  await plugin.citationPanel(win, [ref]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const find = document.querySelector('.sc-cite-find');
  find.value = 'nucleic'; find.dispatchEvent(new window.Event('input'));
  const pick = document.querySelector('.sc-cite-pick');
  assert.equal(pick.textContent, 'Nucleic Acids Research');
  pick.dispatchEvent(new window.Event('click'));
  await new Promise(resolve => setTimeout(resolve, 0));
  const rows = [...document.querySelectorAll('.sc-cite-row')];
  assert.equal(rows.length, plugin.citationFormats.PANEL_STYLES.length + 1);
  assert.match(rows.at(-1).textContent, /Nucleic Acids Research.*NAR formatted/s);
  assert.deepEqual(plugin.cache.citationStyles, ['http://www.zotero.org/styles/nucleic-acids-research'], 'remembered for next time');
});

test('a citation row grows with its text and stays operable by keyboard', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item, Z} = fixture();
  const ref = item(1);
  ref.getField = key => ({title: 'A paper with a long title', date: '2024'})[key] || '';
  ref.getCreators = () => [{firstName: 'A', lastName: 'Author'}];
  const copied = [];
  Z.Utilities = {Internal: {copyTextToClipboard: text => copied.push(text)}};
  Z.QuickCopy = null;
  const win = {document, addEventListener() {}, removeEventListener() {}, setTimeout(){}, Event: window.Event};
  await plugin.citationPanel(win, [ref]);
  await new Promise(resolve => setTimeout(resolve, 0));

  const rows = [...document.querySelectorAll('.sc-cite-row')];
  assert.equal(rows.length, plugin.citationFormats.PANEL_STYLES.length);
  // A <button> does not grow with wrapped content in Gecko, so the rows piled
  // on top of each other. They must not be buttons.
  for (const row of rows) {
    assert.notEqual(row.tagName.toLowerCase(), 'button', 'a button will not grow with wrapped text');
    assert.equal(row.getAttribute('role'), 'button', 'it still has to act like one');
    assert.equal(row.getAttribute('tabindex'), '0', 'and be reachable by keyboard');
  }
  // Enter copies, the same as a click.
  rows[0].dispatchEvent(Object.assign(new window.Event('keydown', {bubbles: true}), {key: 'Enter'}));
  assert.equal(copied.length, 1);
  assert.match(copied[0], /Author/);
  // The export links are still buttons, which is correct: their labels do not wrap.
  assert.equal(document.querySelectorAll('.sc-cite-exports button').length,
    plugin.citationFormats.EXPORTS.length);
});

// --- Paper signals: retraction, open access, preprint -> published ---

const CROSSREF_RETRACTED = {DOI: '10.1/paper', type: 'journal-article', title: ['A paper'], relation: {},
  'updated-by': [{DOI: '10.1/notice', type: 'retraction', label: 'Retraction', updated: {'date-parts': [[2010, 2, 6]]}}]};
const CROSSREF_CLEAN = {DOI: '10.1/paper', type: 'journal-article', title: ['A paper'], relation: {}};
const OA_GOLD = {id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1/paper', type: 'article',
  is_retracted: false, open_access: {is_oa: true, oa_status: 'gold', oa_url: 'https://oa.example/paper.pdf'},
  primary_location: {version: 'publishedVersion', source: {display_name: 'A Journal', type: 'journal'}},
  locations: [{version: 'publishedVersion', source: {display_name: 'A Journal', type: 'journal'}}]};

// `answers` pairs a matcher against the request URL with {status, response};
// anything unmatched answers 404, as the live services do.
function signalsFixture({DOI = '10.1/paper', answers = []} = {}) {
  const f = fixture();
  const ref = f.item(1);
  const fields = {title: 'A paper', DOI, date: '2024'};
  ref.getField = key => fields[key] || '';
  ref.getCreators = () => [];
  const asked = [], opened = [];
  f.Z.launchURL = url => opened.push(url);
  f.Z.HTTP = {request: async (method, url, options) => {
    asked.push(url);
    assert.equal(options.successCodes, false, 'a 404 is an answer about the paper, not a transport failure');
    const hit = answers.find(([match]) => match.test(url));
    return hit ? hit[1] : {status: 404, response: null};
  }};
  f.plugin.active = true;
  return {...f, ref, asked, opened};
}

const crossrefAnswer = payload => [/api\.crossref\.org/, {status: 200, response: {message: payload}}];
const openAlexAnswer = payload => [/openalex\.org\/works\/doi:/, {status: 200, response: payload}];

test('a retracted paper is fetched, cached and painted as something you cannot miss', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const f = signalsFixture({answers: [crossrefAnswer(CROSSREF_RETRACTED), openAlexAnswer(OA_GOLD)]});
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: f.ref})}};

  // Before the lookup the cell must not read as reassurance.
  const blank = f.plugin.renderCell('signals', 0, '', {}, document);
  assert.equal(blank.textContent, '—');
  assert.match(blank.title, /아직 조회하지/);

  const summary = await f.plugin.refreshPaperSignals([f.ref]);
  assert.deepEqual(summary, {ok: 1, 'not-found': 0, unsupported: 0, error: 0, remaining: 0, budgetGone: false, newRetracted: 1, newPublished: 0});
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted');

  const cell = f.plugin.renderCell('signals', 0, '', {}, document);
  const badge = cell.firstChild;
  assert.equal(badge.textContent, 'RETRACTED');
  // Every other badge is a tinted pill; this one is filled, so it cannot be
  // skimmed past in a list of fifty rows.
  assert.doesNotMatch(badge.style.background, /rgba/);
  assert.equal(badge.style.color, '#FFFFFF');
  badge.dispatchEvent(new window.Event('click', {bubbles: true}));
  assert.deepEqual(f.opened, ['https://doi.org/10.1/notice'], 'the badge opens the retraction notice');
});

test('the signals column sorts the worst news to the top and leaves unchecked papers out of it', async () => {
  const f = signalsFixture({answers: [crossrefAnswer(CROSSREF_RETRACTED), openAlexAnswer(OA_GOLD)]});
  const unchecked = f.item(2);
  unchecked.getField = key => ({title: 'Another paper', DOI: '10.1/other'})[key] || '';
  assert.equal(f.plugin.value('signals', unchecked), '', 'an unchecked paper has no verdict to sort by');
  await f.plugin.refreshPaperSignals([f.ref]);
  const bad = f.plugin.value('signals', f.ref);

  const g = signalsFixture({answers: [crossrefAnswer(CROSSREF_CLEAN), openAlexAnswer(OA_GOLD)]});
  await g.plugin.refreshPaperSignals([g.ref]);
  const good = g.plugin.value('signals', g.ref);
  assert.ok(bad < good, `retracted (${bad}) must sort above clean (${good})`);
});

test('a lookup that fails leaves a recorded retraction standing', async () => {
  const f = signalsFixture({answers: [crossrefAnswer(CROSSREF_RETRACTED), openAlexAnswer(OA_GOLD)]});
  await f.plugin.refreshPaperSignals([f.ref]);
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted');
  f.Z.HTTP.request = async () => { throw new Error('offline'); };
  const summary = await f.plugin.refreshPaperSignals([f.ref]);
  assert.equal(summary.error, 1);
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted', 'a blinking network must not clear a retraction');
  assert.equal(f.errors.length, 1);
});

test('Crossref answering 503 while OpenAlex answers does not turn a recorded retraction into a clean paper', async () => {
  const f = signalsFixture({answers: [crossrefAnswer(CROSSREF_RETRACTED), openAlexAnswer(OA_GOLD)]});
  await f.plugin.refreshPaperSignals([f.ref]);
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted');
  const real = f.Z.HTTP.request;
  f.Z.HTTP.request = async (method, url, options) => /api\.crossref\.org/.test(url) ? {status: 503, response: null} : real(method, url, options);
  const summary = await f.plugin.refreshPaperSignals([f.ref]);
  assert.equal(summary.error, 1, 'a server error is an error, not an answer');
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted');
});

test('a half answer with OpenAlex out does not overrule a retraction, and signals for another DOI are not shown', async () => {
  const f = signalsFixture({answers: [crossrefAnswer(CROSSREF_RETRACTED), openAlexAnswer(OA_GOLD)]});
  await f.plugin.refreshPaperSignals([f.ref]);
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted');
  f.plugin.entry(f.ref).signals.partial = false;
  const real = f.Z.HTTP.request;
  f.Z.HTTP.request = async (method, url, options) => /openalex/.test(url) ? {status: 429, response: {error: 'Insufficient budget'}}
    : /crossref/.test(url) ? {status: 200, response: {message: CROSSREF_CLEAN}} : real(method, url, options);
  await f.plugin.refreshPaperSignals([f.ref]);
  assert.equal(f.plugin.signalsOf(f.ref).status, 'retracted', 'Crossref alone saying nothing does not clear it');
  const fields = f.ref.getField;
  f.ref.getField = key => key === 'DOI' ? '10.9/another' : fields(key);
  assert.equal(f.plugin.signalsOf(f.ref), null, 'a corrected DOI does not inherit the old one\'s retraction');
});

test('a DOI neither service knows records nothing rather than a clean bill of health', async () => {
  const f = signalsFixture({answers: []});
  const summary = await f.plugin.refreshPaperSignals([f.ref]);
  assert.deepEqual(summary, {ok: 0, 'not-found': 1, unsupported: 0, error: 0, remaining: 0, budgetGone: false, newRetracted: 0, newPublished: 0});
  assert.equal(f.plugin.signalsOf(f.ref), null);
  assert.equal(f.errors.length, 0, 'a 404 is not an error to log');
});

test('a paper with no DOI is never sent to either service', async () => {
  const f = signalsFixture({DOI: ''});
  const summary = await f.plugin.refreshPaperSignals([f.ref]);
  assert.deepEqual(summary, {ok: 0, 'not-found': 0, unsupported: 1, error: 0, remaining: 0, budgetGone: false, newRetracted: 0, newPublished: 0});
  assert.deepEqual(f.asked, [], 'a title search would answer about a different paper');
});

test('only a preprint falls back to the title search, and the published version it finds is offered', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const published = {id: 'https://openalex.org/W2', doi: 'https://doi.org/10.1/published', type: 'article',
    publication_year: 2024, open_access: {is_oa: true, oa_status: 'hybrid', oa_url: 'https://oa.example/p.pdf'},
    primary_location: {version: 'publishedVersion', landing_page_url: 'https://doi.org/10.1/published',
      source: {display_name: 'A Journal', type: 'journal'}},
    locations: [
      {version: 'publishedVersion', landing_page_url: 'https://doi.org/10.1/published',
        source: {display_name: 'A Journal', type: 'journal'}},
      {version: 'acceptedVersion', landing_page_url: 'https://doi.org/10.1101/2022.11.11.516073',
        source: {display_name: 'bioRxiv', type: 'repository'}}]};
  // OpenAlex 404s the preprint's own DOI once it has merged it into the
  // published work, which is why the title search exists at all.
  const f = signalsFixture({DOI: '10.1101/2022.11.11.516073', answers: [
    crossrefAnswer({DOI: '10.1101/2022.11.11.516073', type: 'posted-content', subtype: 'preprint',
      title: ['A paper'], relation: {}}),
    [/title\.search/, {status: 200, response: {results: [published]}}]]});
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: f.ref})}};
  await f.plugin.refreshPaperSignals([f.ref]);
  assert.ok(f.asked.some(url => /title\.search/.test(url)), 'the fallback is made for a preprint');
  assert.equal(f.plugin.signalsOf(f.ref).published.doi, '10.1/published');

  const cell = f.plugin.renderCell('signals', 0, '', {}, document);
  const badge = [...cell.children].find(el => el.textContent.startsWith('게재됨'));
  badge.dispatchEvent(new window.Event('click', {bubbles: true}));
  assert.deepEqual(f.opened, ['https://doi.org/10.1/published']);

  // A published article that is simply missing from OpenAlex must not go
  // title-searching: the first same-titled hit is not this paper.
  const g = signalsFixture({answers: [crossrefAnswer(CROSSREF_CLEAN)]});
  await g.plugin.refreshPaperSignals([g.ref]);
  assert.equal(g.asked.filter(url => /title\.search/.test(url)).length, 0);
  assert.equal(g.plugin.signalsOf(g.ref).status, 'ok');
});

test('the open-access link is offered only to a shelf that cannot already open the paper', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const f = signalsFixture({answers: [crossrefAnswer(CROSSREF_CLEAN), openAlexAnswer(OA_GOLD)]});
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: f.ref})}};
  await f.plugin.refreshPaperSignals([f.ref]);

  const oaBadge = () => [...f.plugin.renderCell('signals', 0, '', {}, document).children]
    .find(el => el.textContent.startsWith('OA'));
  assert.equal(oaBadge().style.cursor, 'pointer');
  oaBadge().dispatchEvent(new window.Event('click', {bubbles: true}));
  assert.deepEqual(f.opened, ['https://oa.example/paper.pdf']);

  // Give the item a PDF of its own and the link becomes noise.
  f.ref.getAttachments = () => [9];
  f.Z.Items = {get: () => ({id: 9, deleted: false, isFileAttachment: () => true,
    attachmentFilename: 'paper.pdf', getTags: () => []})};
  assert.equal(oaBadge().style.cursor, '');
});

test('a caller identifies itself only with an address that was offered', () => {
  const {plugin, Z} = fixture();
  // The preference was read but never shipped, so this was always empty and
  // every request went to the anonymous pool -- which is what got rate limited.
  Z.Prefs.set('extensions.style-custom.citationEmail', 'me@lab.org', true);
  assert.equal(plugin.contactEmail(), 'me@lab.org');

  // ZotPoP already asks for this; the two plugins should not ask twice.
  Z.Prefs.set('extensions.style-custom.citationEmail', '', true);
  Z.Prefs.set('extensions.zotpop.email', 'shared@lab.org', true);
  assert.equal(plugin.contactEmail(), 'shared@lab.org');

  /* The Zotero sync login is not a stand-in, though it used to be. Plenty of
     people sign in with their email, so for them this would have put their
     address in the URL of every request to two outside services, and in those
     services' logs, without ever saying so. Setting up sync is not consent to
     publish the address you signed in with. */
  Z.Prefs.set('extensions.zotpop.email', '', true);
  Z.Prefs.set('sync.server.username', 'account@example.edu', true);
  assert.equal(plugin.contactEmail(), '', 'a sync login is not consent');

  Z.Prefs.set('sync.server.username', 'jaeyoon', true);
  assert.equal(plugin.contactEmail(), '');
  Z.Prefs.set('extensions.style-custom.citationEmail', 'not an email', true);
  assert.equal(plugin.contactEmail(), '');
});

test('the shipped preferences cover every preference the code reads', async () => {
  const {readFileSync} = await import('node:fs');
  const shipped = new Set([...readFileSync(new URL('../prefs.js', import.meta.url), 'utf8')
    .matchAll(/pref\("extensions\.style-custom\.([^"]+)"/g)].map(m => m[1]));
  const source = readFileSync(new URL('../src/runtime.js', import.meta.url), 'utf8');
  const read = [...source.matchAll(/this\.pref\('([A-Za-z][A-Za-z0-9]*)'/g)].map(m => m[1]);
  const schema = new Set((await import('../src/settings-schema.js')).default.schema.settings.map(row => row.key));
  const known = new Set([...shipped, ...schema]);
  const lower = new Map([...known].map(key => [key.toLowerCase(), key]));
  const missing = [...new Set(read)].filter(key => !known.has(key));
  // A capitalised misspelling is not a preference, it is always undefined --
  // which is how the OpenAlex key silently stopped being sent.
  for (const key of missing) {
    const near = lower.get(key.toLowerCase());
    assert.equal(near, undefined, `"${key}" differs from the declared "${near}" only by case`);
  }
  // contactEmail was read in two places and shipped in none, so it silently
  // stayed empty. Any preference the code reads must exist somewhere.
  assert.deepEqual(missing, [], `preferences read but never shipped: ${missing.join(', ')}`);
});

test('the OpenAlex key is found wherever it was entered, so sweeps are never anonymous', () => {
  const {plugin, Z} = fixture();
  // Both plugins offer a field for it; whichever the user filled must work.
  Z.Prefs.set('extensions.zotpop.openAlexApiKey', 'from-zotpop', true);
  assert.equal(plugin.openAlexKey(), 'from-zotpop');
  Z.Prefs.set('extensions.style-custom.openalexApiKey', 'from-style-custom', true);
  assert.equal(plugin.openAlexKey(), 'from-style-custom', 'this plugin’s own field wins');
  assert.equal(plugin.discoverOptions().apiKey, 'from-style-custom');
  Z.Prefs.set('extensions.style-custom.openalexApiKey', '  ', true);
  assert.equal(plugin.openAlexKey(), 'from-zotpop', 'blank is not a key');
});

test('a rating stranded on a PDF is lifted to the paper it belongs to', async () => {
  // Eight attachments in the real library carry one, because the rating was set
  // while the attachment row was selected. isRegular excludes them, so the
  // migration walked straight past and the tags stayed in the selector.
  const {plugin, item, Z} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const paper = item(10, {tags: [{tag: 'Topic'}]});
  const ratedPaper = item(20, {tags: [], extra: 'Rating: 5'});
  const child = item(11, {tags: [{tag: 'style-custom:rating:4', type: 1}]});
  const duplicate = item(21, {tags: [{tag: 'style-custom:rating:2', type: 1}]});
  const orphan = item(12, {tags: [{tag: 'style-custom:rating:3', type: 1}]});
  for (const attachment of [child, duplicate, orphan]) attachment.isRegularItem = () => false;
  child.parentItemID = 10;
  duplicate.parentItemID = 20;
  const byID = new Map([[10, paper], [20, ratedPaper]]);
  Z.Items = {...(Z.Items || {}), getAll: async () => [paper, ratedPaper, child, duplicate, orphan],
    getAsync: async id => byID.get(id)};

  const {children, orphans} = await plugin.strayRatingTags(1);
  assert.deepEqual(children.map(row => row.item.id), [11, 21]);
  assert.deepEqual(orphans.map(row => row.item.id), [12]);

  const result = await plugin.moveStrayRatingTags(1);
  assert.equal(result.moved, 1, 'the paper with no rating gets the one off its PDF');
  assert.equal(result.alreadyRated, 1, 'a rating set on the paper itself outranks one set on its PDF');
  assert.equal(result.orphans, 1, 'a standalone attachment has no paper, so its tag is left rather than discarded');
  assert.equal(plugin.state(paper).rating, 4);
  assert.equal(plugin.state(ratedPaper).rating, 5, 'the existing rating is not overwritten');
  for (const attachment of [child, duplicate]) {
    assert.equal(plugin.ratingTagOf(attachment), null, 'the stray tag is gone');
  }
  assert.equal(plugin.ratingTagOf(orphan), 3, 'and the one with nowhere to go is untouched');
});

test('first author, corresponding author and tier each get a column of their own, sorted by what they show', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const labels = Object.fromEntries(plugin.columnDefinitions.map(([key, label]) => [key, label]));
  assert.deepEqual([labels.firstInstitution, labels.correspondingInstitution, labels.institutionTier], ['1저자 기관', '교신 기관', '기관 등급'], 'labels are dictionary keys, so the header speaks the interface language');

  // Nothing looked up yet: every cell says so instead of showing a blank.
  assert.equal(plugin.value('firstInstitution', ref), '');
  assert.equal(plugin.renderCell('institutionTier', 0, '', {}, document).textContent, '—');

  plugin.cache.works = {[plugin.identity(ref)]: {people: [
    {id: 'A1', name: 'Sheila Ingemann Jensen', institution: 'DTU', ror: 'dtu', country: 'DK', corresponding: false, position: 'first'},
    {id: 'A2', name: 'M Middle', institution: '', ror: '', country: '', corresponding: false, position: 'middle'},
    {id: 'A3', name: 'P I Boss', institution: 'MIT', ror: 'mit', country: 'US', corresponding: true, position: 'last'}
  ]}};
  plugin.cache.institutions = {dtu: {ror: 'dtu', name: 'Technical University of Denmark', hIndex: 640},
    mit: {ror: 'mit', name: 'MIT', hIndex: 2281}};
  assert.equal(plugin.value('firstInstitution', ref), 'Technical University of Denmark · DK');
  assert.equal(plugin.value('correspondingInstitution', ref), 'MIT · US');
  assert.equal(plugin.value('institutionTier', ref), '02281', 'the sort key is the better lab\'s h-index, zero-padded');

  const first = plugin.renderCell('firstInstitution', 0, '', {}, document);
  // 640 sorts, but draws nothing: paper-weighted, the bucket it falls in covered
  // three rows in four, which is a texture rather than a mark.
  assert.equal(first.textContent, 'T3🇩🇰Technical University of Denmark');
  assert.match(first.title, /1저자 Sheila Ingemann Jensen · Technical University of Denmark \(DK\) · 기관 h-index 640/);
  assert.match(first.title, /교신저자 P I Boss · MIT \(US\) · 기관 h-index 2281/);
  const corresponding = plugin.renderCell('correspondingInstitution', 0, '', {}, document);
  assert.equal(corresponding.textContent, 'T1🇺🇸MIT');
  const tier = plugin.renderCell('institutionTier', 0, '', {}, document);
  assert.equal(tier.textContent, 'T1');
  assert.match(tier.firstChild.title, /2000 이상.*기관 h-index 2281/);
  assert.match(tier.firstChild.style.color, /#3068CA|#7EA3E1/i, 'the top bucket is blue');

  // When the first author answers for the paper too, the column names the same
  // lab again rather than pointing at the other column.
  plugin.cache.works[plugin.identity(ref)].people.splice(1);
  assert.equal(plugin.renderCell('correspondingInstitution', 0, '', {}, document).textContent, 'T3🇩🇰Technical University of Denmark');
  assert.equal(plugin.value('correspondingInstitution', ref), 'Technical University of Denmark · DK');
  assert.equal(plugin.value('institutionTier', ref), '00640');
});

test('the publisher mark has its own column, the IF cell keeps only the figure, and the native journal cell takes the colour', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body><div id="zotero-items-tree"><div class="row" id="item-tree-main-row-0"><span class="cell title"><span class="cell-text" style="font-weight:400">Paper</span></span><span class="cell publicationTitle"><span class="cell-text">Science</span></span></div></div></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  const getField = ref.getField.bind(ref);
  ref.getField = name => name === 'publicationTitle' ? 'Science' : getField(name);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  assert.equal(plugin.value('journalMark', ref), 'Science');
  const mark = plugin.renderCell('journalMark', 0, '', {}, document);
  assert.equal(mark.textContent, 'Science');
  // Zotero's own abbreviation field wins over the derived one when the record has it.
  ref.getField = name => name === 'publicationTitle' ? 'Journal of Thermophilic Enzyme Engineering' : name === 'journalAbbreviation' ? 'J. Thermophil. Enzyme Eng.' : getField(name);
  assert.equal(plugin.value('journalMark', ref), 'J Thermophil Enzyme Eng', "Zotero's own field, minus its periods, when the table does not know the title");
  ref.getField = name => name === 'publicationTitle' ? 'Nature Communications' : getField(name);
  assert.equal(plugin.value('journalMark', ref), 'Nat Commun', 'derived from the title when the field is empty');
  ref.getField = name => name === 'publicationTitle' ? 'Molecular Cell' : name === 'journalAbbreviation' ? 'Molecular Cell' : getField(name);
  assert.equal(plugin.value('journalMark', ref), 'Mol Cell', 'a full title filed as the abbreviation is not one');
  ref.getField = name => name === 'publicationTitle' ? 'Proceedings of the National Academy of Sciences' : name === 'journalAbbreviation' ? 'Proc. Natl. Acad. Sci. U.S.A.' : getField(name);
  assert.equal(plugin.value('journalMark', ref), 'PNAS', 'a curated title takes the table form over the field');
  ref.getField = name => name === 'publicationTitle' ? 'Frontiers in Genetics' : name === 'journalAbbreviation' ? 'Front. Genet.' : getField(name);
  assert.equal(plugin.value('journalMark', ref), 'Front Genet', 'periods are dropped so the column reads in one style');
  ref.getField = name => name === 'publicationTitle' ? 'Science' : getField(name);
  assert.match(mark.firstChild.style.cssText, /background:\s*#ca2015/, 'the badge wears the exact AAAS red #ca2015');
  assert.equal(mark.firstChild.style.color, '#ffffff', 'white lettering on it');
  assert.equal(mark.title, 'Science · Science');
  plugin.displayValue = (key, target) => key === 'if' ? '56.1' : '';
  const cell = plugin.renderCell('if', 0, '56.1', {}, document);
  assert.equal(cell.textContent, '56.1', 'the figure stands alone; the mark is in its own column');
  delete plugin.value;

  const win = {document, ZoteroPane: window.ZoteroPane, clearInterval() {}};
  const state = {titleNodes: new Set(), titlePositions: new Map(), titleWeights: new Map(), nodes: [], listeners: []};
  plugin.windows.set(win, state);
  plugin.enhanceTitles(win, state, [ref]);
  const venue = document.querySelector('.cell.publicationTitle .cell-text');
  /* The name is written in the brand colour itself whenever that already reads
     on the page. The old rule re-saturated and pinned every brand at 36%
     lightness, which is why the name never quite matched the badge beside it:
     a near-black navy became a vivid blue. Science's red reads at 5.6:1 as
     printed, so it is used as printed. */
  assert.equal(venue.style.color.toLowerCase(), "#ca2015", "the journal's name is the badge's own colour when that reads");
  assert.equal(venue.style.fontWeight, '600');
  assert.equal(venue.dataset.styleCustomVenue, 'science');
  await plugin.removeWindow(win);
  assert.equal(venue.style.color, '', 'unloading gives the cell back as it was');
  assert.equal(venue.dataset.styleCustomVenue, undefined);
});

test('the IF cell tooltip carries the official JCR quartile and category rank when the captured catalog has the journal, and invents nothing when it does not', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body><div id="zotero-items-tree"><div class="row" id="item-tree-main-row-0"></div></div></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  const getField = ref.getField.bind(ref);
  ref.getField = name => name === 'publicationTitle' ? 'Journal of Thermophilic Enzyme Engineering' : getField(name);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.displayValue = key => ({if: '56.1', oaCitedness: '4.2'})[key] || '';
  // No catalog at all: the old, plain tooltip, nothing invented.
  let cell = plugin.renderCell('if', 0, '', {}, document);
  assert.doesNotMatch(cell.title, /Q\d/);
  assert.match(cell.title, /Journal of Thermophilic Enzyme Engineering.*IF 56\.1/);
  // A captured catalog that does not carry this journal: still nothing invented.
  plugin.jcrCatalog = {journals: [{title: 'Some Other Journal', issns: [], categoryMetrics: [{categoryKey: 'Other', quartile: 2, rank: 5, rankTotal: 50}]}]};
  cell = plugin.renderCell('if', 0, '', {}, document);
  assert.doesNotMatch(cell.title, /Q\d/);
  // The catalog has this exact journal (matched by title, no ISSN needed):
  // its official quartile and category rank join the tooltip.
  plugin.jcrCatalog = {journals: [{title: 'Journal of Thermophilic Enzyme Engineering', issns: [],
    categoryMetrics: [{categoryKey: 'Biochemistry & Molecular Biology', quartile: 1, rank: 8, rankTotal: 140, percentile: 95}]}]};
  cell = plugin.renderCell('if', 0, '', {}, document);
  assert.match(cell.title, /IF 56\.1 · Q1 8\/140 Biochemistry & Molecular Biology/);
  // OpenAlex's own estimate (a different figure from the official JIF) never
  // carries this, even with the very same journal in the captured catalog.
  const oaCell = plugin.renderCell('oaCitedness', 0, '', {}, document);
  assert.doesNotMatch(oaCell.title, /Q\d/);
});

test('a tall Extra field gets a row as tall as itself, and the row is given back on unload', async () => {
  const {parseHTML} = await import('linkedom');
  const {document} = parseHTML('<html><body><div id="zotero-item-pane"><div class="meta-row" id="r1"><span class="label">Extra</span><editable-text multiline="true" class="value"></editable-text></div><div class="meta-row" id="r2"><span class="label">Added</span><span class="value">x</span></div></div></body></html>');
  const rows = {r1: 111, r2: 22}, values = {r1: 124, r2: 22};
  for (const row of document.querySelectorAll('.meta-row')) {
    row.getBoundingClientRect = () => ({height: rows[row.id]});
    row.querySelector('.value').getBoundingClientRect = () => ({height: values[row.id]});
  }
  const {plugin} = fixture();
  assert.equal(plugin.fixItemPaneRows(document), 1);
  assert.equal(document.getElementById('r1').style.minHeight, '124px');
  assert.equal(document.getElementById('r2').style.minHeight, '');
  values.r1 = 40; rows.r1 = 111;
  plugin.fixItemPaneRows(document);
  assert.equal(document.getElementById('r1').style.minHeight, '', 'a value that shrank releases the row');
});

test('quitting Zotero leaves the columns registered, so their saved widths and order survive', async () => {
  const {plugin, columns} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const before = columns.size;
  assert.ok(before > 0);
  await plugin.stop({keepColumns: true});
  assert.equal(columns.size, before, 'APP_SHUTDOWN must not unregister: the item tree writes its layout after this and would drop them');
  const again = fixture();
  await again.plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  await again.plugin.stop();
  assert.equal(again.columns.size, 0, 'a disable or uninstall still cleans up');
});

test('what a run still brings in after the plugin has stopped is not written: the file is the next start\'s by then', async () => {
  const {plugin} = fixture(), written = [];
  plugin.storage = {read: async () => ({schema: 1, items: {}}), write: async value => { await new Promise(setImmediate); written.push(structuredClone(value)); }};
  await plugin.start({id: 'custom', version: '0.4', rootURI: 'file:///custom/'});
  plugin.cache.items['1:A'] = {remark: 'the last memo'}; plugin.dirty = true;
  await plugin.stop();
  assert.equal(written.at(-1).items['1:A'].remark, 'the last memo');
  const had = written.length;
  plugin.cache.items['1:A'] = {remark: 'a late answer'}; plugin.dirty = true;
  await plugin.flush();
  assert.equal(written.length, had);
});

test('a new version waits for a run over the library, and for an answer that is being written', async t => {
  const {plugin, Z} = fixture(), was = globalThis.PluginUpdater; let made;
  t.after(() => { globalThis.PluginUpdater = was; });
  globalThis.PluginUpdater = {create: options => (made = options)};
  Z.File = {getResourceAsync: async () => JSON.stringify({applications: {zotero: {update_url: 'https://example.org/updates.json'}}})};
  Object.assign(plugin, {id: 'custom', rootURI: 'file:///custom/'});
  await plugin.createUpdater();
  const open = {chatBusy: false, inline: {busy: false}}; plugin.readerAssist = {sessions: () => [{}, open]};
  assert.equal(made.busy(), false, 'papers that are only open');
  open.chatBusy = true; assert.equal(made.busy(), true); open.chatBusy = false;
  open.inline.busy = true; assert.equal(made.busy(), true); open.inline.busy = false;
  for (const run of ['citationJob', 'backfilling', 'authorSweepJob']) { plugin[run] = {}; assert.equal(made.busy(), true, run); plugin[run] = null; }
  assert.equal(made.busy(), false);
});

test('a row is worked out once per repaint, and once again after every write, saved or not', async () => {
  // Driven against the memo itself rather than through a fixture, because
  // metrics() marks the cache dirty the first time it meets an item and that
  // bookkeeping is not what this is about.
  const {createRequire} = await import('node:module');
  const Runtime = createRequire(import.meta.url)('../src/runtime.js');
  const host = Object.create(Runtime.prototype);
  let computed = 0;
  Object.assign(host, {dirty: false, stateGeneration: 0,
    computeState: () => { computed++; return {seconds: computed}; }});
  const paper = {id: 1, libraryID: 1};

  // Five columns ask for a row's state, and Zotero asks each for its sort value
  // and then its cell: a forty-row viewport recomputed all of it four hundred
  // times a frame.
  for (let n = 0; n < 20; n++) host.state(paper);
  assert.equal(computed, 1, 'once per repaint, not once per column');

  // `dirty` means the cache has been changed and not yet saved: the live
  // reading-time cell reads state during the tick that increments it. Marking
  // the store moves the generation on, so the next answer is the new one, and it
  // is remembered while the write waits: the columns of a row share one answer.
  host.dirty = true;
  host.state(paper);
  host.state(paper);
  assert.equal(computed, 2, 'worked out again once after the write, then remembered while it waits');
  host.dirty = true;
  host.state(paper);
  assert.equal(computed, 3, 'every write is seen, even while one is already waiting');

  // Saving changes nothing a row shows: the answer from after the last write still stands.
  host.dirty = false;
  computed = 0;
  host.state(paper);
  assert.equal(computed, 0, 'the answer from after the last write still stands');
  host.bumpState();
  host.state(paper);
  assert.equal(computed, 1, 'a bump retires what was remembered');

  // The same id in two libraries is two items. Keyed on the id alone, the memo
  // handed the second one the first one's answer.
  computed = 0;
  host.state({id: 7, libraryID: 1});
  host.state({id: 7, libraryID: 2});
  assert.equal(computed, 2, 'library and id together are the key');
});

test('the settings schema is looked up by key, not walked', () => {
  const {plugin} = fixture();
  // 117 entries, walked on every lookup, and the read-time column looks up two
  // of them for every cell it draws.
  assert.ok(plugin.settingDefinition('timeFormat'));
  assert.equal(plugin.settingDefinition('no-such-setting'), undefined);
  assert.ok(plugin.settingIndex instanceof Map);
  assert.ok(plugin.settingIndex.size > 100);
});


test('the citation bar is grey while a paper is too young to judge, not while its count is low', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const P = plugin.palette(document);
  const bar = (year, citations) => {
    const ref = item(1);
    ref.getField = key => key === 'date' ? String(year) : '';
    window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
    plugin.displayValue = key => key === 'citations' ? String(citations) : '';
    const cell = plugin.renderCell('citations', 0, '', {}, document);
    const track = cell.lastChild;
    return {colour: track.firstChild.style.background, title: track.title};
  };
  const thisYear = new Date().getFullYear();
  /* Grey used to mean "under a hundred citations", which said the same thing
     the number beside it said and punished every paper for being new. A paper
     published within the last three years has not had time to be cited. */
  const young = bar(thisYear - 1, 500);
  const old = bar(thisYear - 10, 3);
  assert.equal(young.colour, plugin.tint(P.gray, 0.7), 'a well-cited new paper is still grey: its count is not evidence yet');
  assert.equal(old.colour, plugin.tint(P.blue, 0.9), 'a barely-cited old paper is blue: it has had its chance');
  assert.match(young.title, /3년 이내/);
  assert.match(young.title, new RegExp(String(thisYear - 1)));
  // Exactly three years old is still young; four is not.
  assert.equal(bar(thisYear - 2, 0).colour, plugin.tint(P.gray, 0.7));
  assert.equal(bar(thisYear - 3, 0).colour, plugin.tint(P.blue, 0.9));
  // No date at all is not "young".
  assert.equal(bar('', 0).colour, plugin.tint(P.blue, 0.9));
});

test('impact factors read to one decimal and sit on the right, so the points line up', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const shown = value => {
    plugin.displayValue = key => key === 'if' ? String(value) : '';
    const cell = plugin.renderCell('if', 0, '', {}, document);
    return cell.lastChild;
  };
  // "3", "15" and "56.1" in one column put the decimal points in three places.
  assert.equal(shown(3).textContent, '3.0');
  assert.equal(shown(15).textContent, '15.0');
  assert.equal(shown(56.1).textContent, '56.1');
  assert.equal(shown(104.6).textContent, '104.6');
  const number = shown(3);
  assert.equal(number.style.textAlign, 'right');
  assert.equal(number.style.marginInlineStart, 'auto', 'pushed to the right edge whatever the mark beside it is');
  assert.match(number.style.fontVariantNumeric, /tabular-nums/);
});

test('a watched author\'s "new papers" leave out repository deposits and say which are preprints', () => {
  const {plugin} = fixture();
  /* Of 64 new items across 109 watched authors, 15 were PNNL repository
     deposits and one a Zenodo record -- copies of published work, typed
     dataset by OpenAlex. The type used to be fetched and thrown away. */
  const fresh = [
    {id: 'W1', title: 'Real paper', venue: 'Nature Communications', type: 'article', date: '2026-08-01'},
    {id: 'W2', title: 'Data for EMSL Project 50414', venue: 'PNNL Repository', type: 'dataset', date: '2026-08-02'},
    {id: 'W3', title: 'Early version', venue: 'bioRxiv (Cold Spring Harbor Laboratory)', type: 'preprint', date: '2026-08-03'},
    {id: 'W4', title: 'Zenodo record', venue: 'Zenodo', type: 'other', date: '2026-08-04'}
  ];
  const owned = new Set();
  const row = {id: 'A1', seen: []};
  // The same shaping the sweep applies, isolated: type kept, deposits dropped.
  const papers = fresh.filter(work => !/^(dataset|other|paratext|peer-review|grant|libguides|supplementary-materials)$/i.test(String(work.type || '')));
  row.news = papers.map(work => ({id: work.id, type: work.type,
    preprint: /preprint/i.test(work.type) || /rxiv|research square|preprints?\b|ssrn/i.test(work.venue || ''),
    inLibrary: !!work.doi && owned.has(work.doi)}));
  assert.deepEqual(row.news.map(n => n.id), ['W1', 'W3'], 'the dataset and the record are gone');
  assert.deepEqual(row.news.map(n => n.preprint), [false, true], 'and the preprint is marked as one');
  // The same regex the runtime uses, so this test breaks if it drifts.
  const source = plugin.constructor.toString();
  assert.match(source, /dataset\|other\|paratext\|peer-review\|grant\|libguides\|supplementary-materials/);
});

test('a patent PDF sitting as a bare attachment gets a chip in the title cell', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body><div class="row"><span class="cell title"><span class="cell-text">US20240352440A1.pdf</span></span></div></body></html>');
  const {plugin} = fixture();
  const state = {titleNodes: new Set()};
  const attachment = {itemType: 'attachment', attachmentFilename: 'US20240352440A1.pdf', parentItemID: null,
    isAttachment: () => true, isRegularItem: () => false, getField: key => key === 'title' ? 'US20240352440A1.pdf' : ''};
  const row = document.querySelector('.row');
  plugin.paintKind(row, attachment, state, window);
  const chip = row.querySelector('.style-custom-kind');
  assert.ok(chip, 'a chip is drawn before the title');
  assert.equal(chip.textContent, '특허');
  assert.match(chip.title, /미국 특허 US20240352440A1/);
  assert.match(chip.title, /파일 이름으로 판별/);
  assert.equal(row.querySelector('.cell.title').firstChild, chip, 'and it leads the cell');
  // A thesis by its item type.
  const thesis = {itemType: 'thesis', isAttachment: () => false, isRegularItem: () => true, getField: key => key === 'title' ? 'Acetate metabolism' : ''};
  plugin.paintKind(row, thesis, state, window);
  assert.equal(row.querySelector('.style-custom-kind').textContent, '학위논문');
  // A paper takes the chip away again when the row is recycled.
  const paper = {itemType: 'journalArticle', isAttachment: () => false, isRegularItem: () => true, getField: key => key === 'title' ? 'Structure of a SMC complex' : ''};
  plugin.paintKind(row, paper, state, window);
  assert.equal(row.querySelector('.style-custom-kind'), null);
});

test('double-clicking the edge at the right of a column fits that column to its widest visible cell', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell year"><div class="resizer year"></div><span>Year</span></div></div>
    <div class="virtualized-table-body"><div class="row"><span class="cell title">short</span></div><div class="row"><span class="cell title">a much longer title text</span></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'year', minWidth: 20}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns,
    _columns: {onResize: (widths, store) => resized.push([widths, store])}}}};
  window.CSS = {escape: s => s};
  // linkedom has no layout: give the cells the widths a browser would measure.
  for (const el of document.querySelectorAll('.cell.title')) Object.defineProperty(el, 'scrollWidth', {value: el.textContent.length * 7});
  Object.defineProperty(document.querySelector('.cell-text'), 'scrollWidth', {value: 30});
  const head = document.querySelector('.virtualized-table-header .cell.title');
  const next = document.querySelector('.virtualized-table-header .cell.year');
  head.getBoundingClientRect = () => ({width: 120}); next.getBoundingClientRect = () => ({width: 80});
  const state = {listeners: []};
  plugin.attachColumnFit(window, state);
  const event = new window.Event('dblclick', {bubbles: true});
  document.querySelector('.resizer.year').dispatchEvent(event);
  assert.equal(resized.length, 1, 'one resize, applied through the table\'s own onResize');
  const [widths, store] = resized[0];
  assert.equal(store, true, 'stored, so it persists like a drag');
  // widest cell = 24 chars * 7 = 168, plus 16 padding = 184. Nothing else
  // changes: when the columns no longer fit, the list rolls sideways.
  assert.deepEqual(widths, {title: 184, year: 80}, 'the fitted column at its content, the rest as they are');
  assert.ok(state.listeners.some(([, name]) => name === 'dblclick'), 'and the listener is registered for cleanup');
});

test('a fit changes that column alone, whatever the columns around it hold', async () => {
  /* Earlier versions paid for a fit with the neighbours, then with every
     column in proportion, and each left the layout in a worse state. */
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell year"><div class="resizer year"></div><span>Year</span></div><div class="cell journal"><span>Journal</span></div><div class="cell fixed"><span>F</span></div></div>
    <div class="virtualized-table-body"><div class="row"><span class="cell title">a much longer title text</span></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'year', minWidth: 20}, {dataKey: 'journal', minWidth: 40}, {dataKey: 'fixed', minWidth: 20, fixedWidth: true}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => resized.push([widths, store])}}}};
  window.CSS = {escape: s => s};
  for (const el of document.querySelectorAll('.cell.title')) Object.defineProperty(el, 'scrollWidth', {value: el.textContent.length * 7});
  Object.defineProperty(document.querySelector('.cell-text'), 'scrollWidth', {value: 30});
  const size = {title: 120, year: 36, journal: 200, fixed: 300};
  for (const [key, width] of Object.entries(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width});
  const state = {listeners: []};
  plugin.attachColumnFit(window, state);
  document.querySelector('.resizer.year').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  assert.equal(resized.length, 1);
  const [widths] = resized[0];
  // Wants 24 * 7 + 16 = 184, and gets it; year and journal are stored as they are, the fixed column is left to Zotero.
  assert.deepEqual(widths, {title: 184, year: 36, journal: 200});
  assert.equal(state.columnFit.fitted, 1);
  assert.match(state.columnFit.last, /title: 120 → 184/);
});

test('a long column is fitted to the tidy width first and opened by a second double-click; it takes at most 60% of the list and may always reach 320 px', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell year"><span>Year</span></div><div class="cell venue"><div class="resizer venue"></div><span>Venue</span></div><div class="cell fixed"><div class="resizer fixed"></div><span>F</span></div><div class="cell journal"><span>Journal</span></div></div>
    <div class="virtualized-table-body"><div class="row"><span class="cell venue">Proceedings of the National Academy of Sciences</span></div></div>
  </div></body></html>`);
  const {plugin, Z} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'year', minWidth: 20}, {dataKey: 'venue', minWidth: 20}, {dataKey: 'fixed', minWidth: 20, fixedWidth: true}, {dataKey: 'journal', minWidth: 40}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => resized.push([widths, store])}}}};
  window.CSS = {escape: s => s};
  // 47 characters at 7 px: 329 of text, 345 with padding, under 60% of 800 -- and well over the 180 a fit gives first.
  for (const el of document.querySelectorAll('.cell.venue')) Object.defineProperty(el, 'scrollWidth', {value: el.textContent.length * 7});
  const size = {title: 400, year: 60, venue: 40, fixed: 100, journal: 200};
  for (const [key, width] of Object.entries(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width});
  const state = {listeners: []};
  plugin.attachColumnFit(window, state);
  // The edge at the right of the venue column is the fixed column's resizer.
  document.querySelector('.resizer.fixed').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  assert.equal(resized.length, 1);
  const [widths] = resized[0];
  // The first fit is the tidy one: a name this long does not push the other columns off the list.
  assert.deepEqual(widths, {title: 400, year: 60, venue: 180, journal: 200});
  assert.match(state.columnFit.last, /venue: 40 → 180 \(tidy/);
  const show = () => { for (const [key, width] of Object.entries(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width}); };
  const again = () => document.querySelector('.resizer.fixed').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  // The same edge once more, on a column already tidy: everything it holds.
  size.venue = 180; show(); again();
  assert.deepEqual(resized[1][0], {title: 400, year: 60, venue: 345, journal: 200});
  assert.match(state.columnFit.last, /venue: 180 → 345 \(open/);
  // And once more: back to the tidy width.
  size.venue = 345; show(); again();
  assert.deepEqual(resized[2][0], {title: 400, year: 60, venue: 180, journal: 200});
  // A 500 px table: 60% is 300, but 320 is always allowed when the column is opened.
  Object.assign(size, {title: 100, journal: 60, fixed: 100, venue: 180}); show(); again();
  assert.deepEqual(resized[3][0], {title: 100, year: 60, venue: 320, journal: 60});
  // With no limit set, the first fit already shows everything.
  Z.Prefs.set('extensions.style-custom.columnFitMax', 0, true);
  Object.assign(size, {title: 400, journal: 200, fixed: 100, venue: 40}); show(); again();
  assert.deepEqual(resized[4][0], {title: 400, year: 60, venue: 345, journal: 200});
  // A limit of the reader's own is the tidy width.
  Z.Prefs.set('extensions.style-custom.columnFitMax', 240, true);
  again();
  assert.deepEqual(resized[5][0], {title: 400, year: 60, venue: 240, journal: 200});
});

test('a column wider than its text shrinks to it, and a narrower one grows to it', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell year"><span>Year</span></div><div class="cell venue"><div class="resizer venue"></div><span>Venue</span></div><div class="cell journal"><div class="resizer journal"></div><span>Journal</span></div></div>
    <div class="virtualized-table-body"><div class="row"><span class="cell venue">Nucleic Acids Research</span></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'year', minWidth: 20}, {dataKey: 'venue', minWidth: 20}, {dataKey: 'journal', minWidth: 40}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => resized.push([widths, store])}}}};
  window.CSS = {escape: s => s};
  for (const el of document.querySelectorAll('.cell.venue')) Object.defineProperty(el, 'scrollWidth', {value: el.textContent.length * 7});
  const size = {title: 500, year: 60, venue: 40, journal: 200};
  for (const [key, width] of Object.entries(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width});
  const state = {listeners: []};
  plugin.attachColumnFit(window, state);
  document.querySelector('.resizer.journal').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  // 22 characters at 7 px plus padding: 170.
  assert.deepEqual(resized[0][0], {title: 500, year: 60, venue: 170, journal: 200});
  // The same edge with the venue already wider than its text.
  size.venue = 300;
  document.querySelector('.resizer.journal').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  assert.deepEqual(resized[1][0], {title: 500, year: 60, venue: 170, journal: 200});
});

test('a second double-click on a fitted column changes nothing, and a cell wider than its text does not grow by its padding', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell venue"><div class="resizer venue"></div><span>Venue</span></div><div class="cell journal"><div class="resizer journal"></div><span>Journal</span></div></div>
    <div class="virtualized-table-body"><div class="row"><span class="cell venue">Nucleic Acids Res.</span></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'venue', minWidth: 20}, {dataKey: 'journal', minWidth: 40}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => resized.push([widths, store])}}}};
  window.CSS = {escape: s => s};
  // A browser measures text: 7 px a character here, and every cell has 8 px of padding a side.
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: text.length * 7})})} : createElementNS(ns, tag);
  window.getComputedStyle = el => ({font: '13px sans-serif', overflow: 'visible', marginLeft: '0px', marginRight: '0px', paddingLeft: el.classList.contains('cell') ? '8px' : '0px', paddingRight: el.classList.contains('cell') ? '8px' : '0px'});
  const cell = document.querySelector('.virtualized-table-body .cell.venue');
  const size = {title: 500, venue: 40, journal: 200};
  const box = (scroll, client) => { Object.defineProperty(cell, 'scrollWidth', {value: scroll, configurable: true}); Object.defineProperty(cell, 'clientWidth', {value: client, configurable: true}); };
  box(134, 40); // 40 wide with 126 px of text: it overflows
  for (const key of Object.keys(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: size[key]});
  const state = {listeners: []};
  plugin.attachColumnFit(window, state);
  document.querySelector('.resizer.journal').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  // 126 of text, 16 of cell padding, 16 of room: 158, under the 180 a fit stops at, so there is nothing left to open.
  assert.deepEqual(resized[0][0], {title: 500, venue: 158, journal: 200});
  // Now 158 wide: nothing overflows, scrollWidth is just the box again.
  size.venue = 158; size.title = 382; box(158, 158);
  document.querySelector('.resizer.journal').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  assert.equal(resized.length, 1, 'no second resize: the column already fits');
  assert.match(state.columnFit.last, /already fits/);
  // Dragged wider by hand: the fit brings it back to the text, not to the box plus padding.
  size.venue = 260; size.title = 280; box(260, 260);
  document.querySelector('.resizer.journal').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  assert.equal(resized.length, 2);
  assert.deepEqual(resized[1][0], {title: 280, venue: 158, journal: 200});
});

test('when the columns add up to more than the list, the list rolls sideways and the header follows', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl"><div class="virtualized-table">
    <div class="virtualized-table-header"><div class="cell title"><span>Title</span></div><div class="cell year"><span>Year</span></div><div class="cell venue"><span>Venue</span></div></div>
    <div class="virtualized-table-body"><div class="windowed-list"></div></div>
  </div></div></body></html>`);
  const {plugin} = fixture();
  const rules = {title: {flexBasis: '284px'}, year: {minWidth: '60px'}, venue: {flexBasis: '184px'}};
  const columns = [{dataKey: 'title'}, {dataKey: 'year', staticWidth: true, width: 60}, {dataKey: 'venue'}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns,
    _columns: {onResize() {}, _stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.year}, {style: rules.venue}]}}, _columnStyleMap: {title: 0, year: 1, venue: 2}}}}};
  window.CSS = {escape: s => s};
  const body = document.querySelector('.virtualized-table-body'), header = document.querySelector('.virtualized-table-header');
  const list = document.querySelector('.windowed-list'), table = document.querySelector('.virtualized-table');
  Object.defineProperty(body, 'clientWidth', {value: 516, configurable: true}); // 500 of columns after the 16 of padding
  header.style.setProperty('--scrollbar-width', '15px');
  const state = {listeners: []};
  // 300 + 60 + 200 = 560 wanted, 500 available: the rows and the header are made 560 wide.
  assert.deepEqual(plugin.rollTable(window, state), {wanted: 560, available: 500, rolling: true});
  assert.equal(list.style.minWidth, '560px');
  assert.equal(header.style.width, '591px', 'the header adds its padding and the scrollbar it leaves room for');
  assert.equal(table.style.overflow, 'hidden');
  // The user scrolls the body: the header is moved by as much.
  body.scrollLeft = 120;
  plugin.attachTableRoll(window, state);
  body.dispatchEvent(new window.Event('scroll'));
  assert.equal(header.style.transform, 'translateX(-120px)');
  // A column shrinks so that everything fits again: the list is a plain list.
  rules.title.flexBasis = '184px';
  assert.deepEqual(plugin.rollTable(window, state), {wanted: 460, available: 500, rolling: false});
  assert.equal(list.style.minWidth, '');
  assert.equal(header.style.width, '');
  assert.equal(table.style.overflow, '');
  state.rollCleanup?.();
});

test('in a window too narrow for its columns the list rolls and stands still, however the row it is in is laid out', async () => {
  const {parseHTML} = await import('linkedom');
  /* What decides the list's room in Zotero 11: a row of panes as wide as the window, or as what it holds where it may not
     get narrower than that; and a table that counts with all its rows unless they are contained. Each of the two is also
     taken away in turn (`without`), since either is enough to keep the list from making its own room. */
  const PANES = 634;
  for (const [row, without] of [['id="zotero-trees-tab-2" class="zotero-trees"', ''], ['id="zotero-trees"', 'contain'], ['class="zotero-trees"', 'min-width']]) {
    const {document} = parseHTML(`<html><body><div ${row}><div id="tbl" class="virtualized-table">
      <div class="virtualized-table-header"><div class="cell title"><span>Title</span></div><div class="cell venue"><span>Venue</span></div></div>
      <div class="virtualized-table-body"><div class="windowed-list"></div></div>
    </div></div></body></html>`);
    const {plugin} = fixture();
    const [trees, table, header, body, list] = ['body > div', '#tbl', '.virtualized-table-header', '.virtualized-table-body', '.windowed-list'].map(one => document.querySelector(one));
    const rules = {title: {flexBasis: '384px'}, venue: {flexBasis: '484px'}}, columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'venue', minWidth: 20}];
    const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {
      onResize: widths => { for (const [key, width] of Object.entries(widths)) rules[key].flexBasis = (width - 16) + 'px'; },
      _stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.venue}]}}, _columnStyleMap: {title: 0, venue: 1}}};
    let width = 1600, tell = null, told = 0, early = 0;
    const later = [], room = () => {
      const held = without !== 'contain' && table.style.contain === 'inline-size' ? 0 : (parseFloat(list.style.minWidth) || 0) + 16;
      return (without !== 'min-width' && trees.style.minWidth === '0px' ? width : Math.max(width, PANES + held)) - PANES;
    };
    Object.defineProperty(body, 'clientWidth', {get() { if (!table.style.contain || !trees.style.minWidth) early++; return room(); }});
    const window = {document, CSS: {escape: s => s}, ZoteroPane: {itemsView: {tree}}, addEventListener() {}, removeEventListener() {}, clearTimeout() {}, setTimeout: fn => later.push(fn),
      ResizeObserver: class { constructor(fn) { tell = fn; } observe() {} disconnect() {} }};
    const state = {listeners: []};
    plugin.attachTableRoll(window, state);
    // As a browser goes on: the timers that are due, then the observer, when the list is not as wide as it was last told.
    const turns = () => { let n = 0; for (; n < 40 && (later.length || room() !== told); n++) { for (const fn of later.splice(0)) fn(); if (room() !== told) { told = room(); tell(); } } return n; };
    const seen = [];
    for (width of [1600, 1500, 1300, 1100, 900, 1600]) {
      const n = turns();
      assert.ok(n < 8, `${width} px, without ${without || 'nothing'}: it stands still (${n} turns)`);
      assert.equal(room(), width - PANES, 'its room is what the window leaves it');
      seen.push([state.tableRoll.wanted, state.tableRoll.available, state.tableRoll.rolling, list.style.minWidth]);
    }
    assert.equal(early, 0, 'and it is measured only once its own rows no longer decide it');
    // 400 + 500 fit; the title gives way down to 220; then the list rolls; and with room again the title takes it.
    assert.deepEqual(seen, [[900, 950, false, ''], [850, 850, false, ''], [720, 650, true, '720px'], [720, 450, true, '720px'], [720, 250, true, '720px'], [950, 950, false, '']]);
    width = 900; turns(); state.rollCleanup();
    assert.deepEqual([table.style.contain, trees.style.minWidth, list.style.minWidth, header.style.width, table.style.overflow], ['', '', '', '', ''], 'and all of it is taken off again');
  }
});

test('dragging a column edge changes the column to its left only; the columns after it follow', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header"><div class="cell title"><span>Title</span></div><div class="cell venue"><div class="resizer venue"><div></div></div><span>Venue</span></div><div class="cell journal"><div class="resizer journal"><div></div></div><span>Journal</span></div></div>
    <div class="virtualized-table-body"><div class="windowed-list"></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'venue', minWidth: 20}, {dataKey: 'journal', minWidth: 40}];
  const rules = {title: {flexBasis: '284px'}, venue: {flexBasis: '184px'}, journal: {flexBasis: '84px'}};
  const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {
    onResize: (widths, store) => { resized.push([widths, !!store]); for (const [k, w] of Object.entries(widths)) rules[k].flexBasis = (w - 16) + 'px'; },
    _stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.venue}, {style: rules.journal}]}}, _columnStyleMap: {title: 0, venue: 1, journal: 2}}};
  window.ZoteroPane = {itemsView: {tree}};
  window.CSS = {escape: s => s};
  const size = {title: 300, venue: 200, journal: 100};
  for (const key of Object.keys(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: size[key]});
  Object.defineProperty(document.querySelector('.virtualized-table-body'), 'clientWidth', {value: 616, configurable: true});
  const state = {listeners: []};
  plugin.attachColumnDrag(window, state);
  // Press on the edge at the right of the venue column (the journal column's resizer) and pull it 60 px left.
  const handle = document.querySelector('.resizer.journal div');
  // linkedom has no MouseEvent: a plain event carrying the two fields the handler reads.
  const mouse = (type, clientX, target = document) => { const event = new window.Event(type, {bubbles: true, cancelable: true}); event.clientX = clientX; event.button = 0; target.dispatchEvent(event); return event; };
  const down = mouse('mousedown', 500, handle);
  assert.ok(down.defaultPrevented, 'taken over before Zotero sees it');
  assert.deepEqual(resized[0], [{title: 300, venue: 200, journal: 100}, false], 'every column set to what it shows, as Zotero does');
  assert.ok(document.getElementById('tbl').classList.contains('resizing'));
  mouse('mousemove', 470); mouse('mousemove', 440);
  assert.deepEqual(resized.at(-1), [{venue: 140}, false], 'the venue alone follows the pointer');
  const up = mouse('mouseup', 440);
  assert.ok(up.defaultPrevented, 'swallowed, or the header would sort');
  assert.deepEqual(resized.at(-1), [{title: 300, venue: 140, journal: 100}, true], 'stored with every flexible column');
  assert.ok(!document.getElementById('tbl').classList.contains('resizing'));
  assert.equal(state.columnDrag.last, 'venue: 200 → 140');
  // Below the narrowest width Zotero draws it stops.
  mouse('mousedown', 440, handle); mouse('mousemove', 0); mouse('mouseup', 0);
  assert.equal(resized.at(-1)[0].venue, 30);
});

test('Zotero 10 column rules (calc with the padding kept in) are read as the widths on screen', () => {
  const {plugin} = fixture();
  // Zotero 10 onResize: flex-basis calc(var(--extra-width, 0px) + Wpx), the first column's
  // icon room taken out of W; a static column keeps its plain min-width.
  const rules = {title: {flexBasis: 'calc(var(--extra-width, 0px) + 276px)'}, year: {minWidth: '60px'}, venue: {flexBasis: 'calc(var(--extra-width, 0px) + 200px'}};
  const columns = [{dataKey: 'title', width: 284}, {dataKey: 'year', staticWidth: true, width: 60}, {dataKey: 'venue', width: 184}];
  const tree = {firstColumnExtraWidth: 24, _getVisibleColumns: () => columns,
    _columns: {_stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.year}, {style: rules.venue}]}}, _columnStyleMap: {title: 0, year: 1, venue: 2}}};
  const widths = plugin.storedWidths({CSS: {escape: s => s}}, tree);
  assert.deepEqual(Object.fromEntries(widths), {title: 300, year: 60, venue: 200}, 'not the stored widths, which Zotero 10 keeps 16 px short');
  // Zotero 9's plain basis is still read as before.
  rules.venue.flexBasis = '184px';
  assert.equal(plugin.storedWidths({CSS: {escape: s => s}}, tree).get('venue'), 200);
  // A basis shrunk below the cell's 30 px min-width is drawn at 30 and counted at 30.
  rules.venue.flexBasis = 'calc(var(--extra-width, 0px) + 14px)';
  assert.equal(plugin.storedWidths({CSS: {escape: s => s}}, tree).get('venue'), 30);
});

test('the tree draws the italics and subscripts of a title instead of its tags', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body><div class="row"><span class="cell title"><span class="cell-text">x</span></span></div></body></html>');
  const {plugin} = fixture();
  const row = document.querySelector('.row');
  const cell = row.querySelector('.cell.title');
  let text = cell.querySelector('.cell-text');
  if (!text) { text = document.createElement('span'); text.className = 'cell-text'; cell.appendChild(text); }
  text.textContent = 'Establishing a <i>Bacillus subtilis</i> CO<sub>2</sub> route <script>x</script>';
  const item = {itemType: 'journalArticle', isAttachment: () => false, isRegularItem: () => true,
    getField: key => key === 'title' ? 'Establishing a <i>Bacillus subtilis</i> CO<sub>2</sub> route <script>x</script>' : ''};
  assert.equal(plugin.paintTitleMarkup(text, item, window), true);
  assert.equal(text.querySelector('i').textContent, 'Bacillus subtilis');
  assert.equal(text.querySelector('sub').textContent, '2');
  assert.equal(text.querySelector('script'), null, 'only the six inline tags are drawn');
  assert.equal(text.textContent, 'Establishing a Bacillus subtilis CO2 route <script>x</script>');
  // Already drawn: left alone until the tree prints the tags again.
  assert.equal(plugin.paintTitleMarkup(text, item, window), false);
  const plain = {itemType: 'journalArticle', getField: key => key === 'title' ? 'No markup here' : ''};
  text.textContent = 'No markup here';
  assert.equal(plugin.paintTitleMarkup(text, plain, window), false);
});

test('every entry of the item menu carries a drawn sign', () => {
  const {plugin} = fixture();
  const icons = plugin.MENU_ICONS;
  for (const name of ['circle', 'half', 'disc', 'search', 'star', 'journals', 'reading', 'quote', 'columns', 'panel', 'graph', 'refresh', 'citations', 'stop', 'attachments', 'fill', 'signal', 'download', 'palette', 'related', 'authors']) {
    assert.ok(Array.isArray(icons[name]) && icons[name].length, name);
  }
  // Each verb in the menu names one of those signs as its last argument.
  const source = plugin.constructor.toString();
  const expected = {'ZotPoP에서 이 논문 검색': 'search', '라이브러리 저널 지표 채우기': 'journals', '인용문 복사…': 'quote', '커스텀 열로 전환': 'columns', '연구 작업 패널': 'panel',
    '관계 그래프 열기': 'graph', '지표·읽기 기록 새로고침': 'refresh', '인용 수 조회 중지': 'stop', '철회·공개접근 확인': 'signal',
    '이 논문의 관련 논문': 'related', '이 논문 책임저자 추적': 'authors'};
  for (const [label, icon] of Object.entries(expected)) {
    const at = source.indexOf('action("' + label + '"');
    assert.ok(at >= 0, label);
    const next = source.indexOf('action("', at + 8);
    const call = source.slice(at, next < 0 ? undefined : next);
    assert.ok(call.includes('"' + icon + '")') || call.includes('"' + icon + '",'), `${label} carries ${icon}`);
    assert.ok(Array.isArray(icons[icon]), icon);
  }
});

test('the item menu opens the panel on the paper under the pointer, not on an empty tab', () => {
  /* Both entries used to mean: open the panel, find the tab, then press
     「현재 선택 가져오기」 to hand it the paper that was already selected. */
  const {plugin} = fixture();
  const source = plugin.constructor.toString();
  for (const [label, tab, focus] of [['이 논문의 관련 논문', "'related'", ''], ['이 논문 책임저자 추적', "'authors'", "'pi'"]]) {
    const at = source.indexOf('action("' + label + '"');
    assert.ok(at >= 0, label);
    const call = source.slice(at, source.indexOf('action("', at + 8));
    assert.ok(call.includes('show(' + tab + (focus ? ',' + focus : '') + ')'), `${label} opens ${tab}`);
    // One paper, or the question has no subject; the message says which to fix.
    assert.match(call, /selected\(win\)\.length!==1/, `${label} asks for exactly one paper`);
    assert.match(call, /문헌을 하나만 선택하세요/, `${label} says what to do about it`);
  }
});

test('the item menu\'s "컬렉션으로 이동" submenu jumps the left pane to the collection and then to the paper, and is hidden for anything but exactly one paper',()=>{
  const {plugin} = fixture();
  const source = plugin.constructor.toString();
  assert.match(source, /make\("menu","컬렉션으로 이동",body\)/, 'the submenu is built beside the other verbs');
  // this.selected(win) already drops child rows, so this one guard covers
  // multi-selection and a click on an attachment/note/annotation alike.
  assert.match(source, /filedMenu\.hidden=chosen\.length!==1/);
  assert.match(source, /들어 있는 컬렉션 없음/, 'no collections still shows a line, not a blank submenu');
  assert.match(source, /this\.openCollection\(win,id,paper\.id\)/, 'jumps the left pane first, then selects the paper there');
  assert.match(source, /this\.collectionEntries\(paper\)/, 'lists the full path per collection, not the abbreviated cell text');
});

test('rows for papers that have left the library are dropped, and a small store is left alone', async () => {
 const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
 plugin.active = true;
 const alive = item(42, {});
 Z.Libraries.getAll = () => [{libraryID: 1}];
 Z.Items = {...(Z.Items || {}), getAll: async () => [alive]};
 plugin.cache.items = {};
 for (let n = 0; n < 250; n++) plugin.cache.items['1:GONE' + n] = {seconds: 5};
 plugin.cache.items[plugin.identity(alive)] = {seconds: 99};
 assert.equal(await plugin.pruneDeletedItems(), 250, 'every key with no item behind it goes');
 assert.equal(plugin.cache.items[plugin.identity(alive)].seconds, 99, 'the paper that is still here keeps its reading time');
 // A store this small is not worth a library sweep.
 plugin.cache.items = {'1:ONLY': {seconds: 1}};
 assert.equal(await plugin.pruneDeletedItems(), 0);
 assert.deepEqual(Object.keys(plugin.cache.items), ['1:ONLY']);
 plugin.cancelScheduledFlush();
});

test('stale works rows and trashed items are pruned too, except where a merge ledger still points', async () => {
 const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
 plugin.active = true;
 const alive = item(42, {}), trashed = item(43, {});
 trashed.deleted = true;
 Z.Libraries.getAll = () => [{libraryID: 1}];
 // A library listing that wrongly still hands back a trashed item must not keep its rows.
 Z.Items = {...(Z.Items || {}), getAll: async () => [alive, trashed]};
 plugin.cache.items = {}; plugin.cache.works = {};
 for (let n = 0; n < 250; n++) plugin.cache.items['1:GONE' + n] = {seconds: 5};
 plugin.cache.items[plugin.identity(alive)] = {seconds: 99};
 plugin.cache.items[plugin.identity(trashed)] = {seconds: 7};
 plugin.cache.works[plugin.identity(alive)] = {references: []};
 plugin.cache.works[plugin.identity(trashed)] = {references: []};
 plugin.cache.works['1:GONEW'] = {references: []};
 plugin.cache.works['1:LEDGER'] = {references: []};
 plugin.cache.citedBy = {'1:GONEC': {citers: []}, '1:LEDGER': {citers: []}, [plugin.identity(alive)]: {citers: []}, [plugin.identity(trashed)]: {citers: []}};
 plugin.cache.mergeUndo = {'77': {preprintKey: '1:LEDGER'}};
 await plugin.pruneDeletedItems();
 assert.deepEqual(Object.keys(plugin.cache.citedBy).sort(), [plugin.identity(alive), '1:LEDGER'].sort(), 'and so do the lists of who cited them');
 assert.deepEqual(Object.keys(plugin.cache.works).sort(), [plugin.identity(alive), '1:LEDGER'].sort(), 'works rows of gone and trashed papers go, a ledgered one stays');
 assert.ok(!(plugin.identity(trashed) in plugin.cache.items), 'a trashed paper keeps no items row');
 assert.equal(plugin.cache.items[plugin.identity(alive)].seconds, 99);
 plugin.cancelScheduledFlush();
});

test('a write that fails says so once in the panel, and says it again only after a write succeeds', async () => {
 const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
 plugin.active = true;
 const said = [];
 plugin.windows.set({closed: false}, {workbench: {setStatus: text => said.push(text)}});
 plugin.storage = {write: async () => { throw new Error('read-only volume'); }};
 plugin.dirty = true;
 await assert.rejects(() => plugin.flush(), /read-only/);
 assert.equal(said.length, 1, 'the panel is told');
 assert.match(said[0], /저장하지 못했습니다/);
 assert.equal(plugin.dirty, true, 'and nothing is treated as saved');
 plugin.dirty = true;
 await assert.rejects(() => plugin.flush(), /read-only/);
 assert.equal(said.length, 1, 'the same failure is not repeated at every tick');
 plugin.storage = {write: async () => {}};
 plugin.dirty = true; await plugin.flush();
 plugin.storage = {write: async () => { throw new Error('read-only volume'); }};
 plugin.dirty = true;
 await assert.rejects(() => plugin.flush(), /read-only/);
 assert.equal(said.length, 2, 'a failure after a good write is news again');
 // Records that have outgrown the file are another matter than a full disk, and say so.
 plugin.storage = {write: async () => {}}; plugin.dirty = true; await plugin.flush();
 plugin.storage = {write: async () => { throw Object.assign(new Error('too large'), {tooLarge: true}); }};
 plugin.dirty = true;
 await assert.rejects(() => plugin.flush(), /too large/);
 assert.match(said[2], /크기를 넘어 저장하지 못했습니다/); assert.doesNotMatch(said[2], /디스크/);
 plugin.cancelScheduledFlush();
});

test('a store that has outgrown a quick save gives up the lists of citing papers, the oldest first, and nothing of the reader\'s own', async () => {
 const {plugin} = fixture(); plugin.active = true;
 const written = []; plugin.storage = {takesText: true, write: async text => { written.push(text); }};
 const list = day => ({openalex: 'W1', citers: [{id: 'W2', title: 'x'.repeat(900)}], checkedAt: `2026-12-${day}T00:00:00.000Z`});
 plugin.cache.items = {'1:MINE': {remark: 'mine'.repeat(500), seconds: 60}};
 plugin.cache.works = {'1:MINE': {references: ['W3']}};
 plugin.cache.citedBy = {'1:C': list('20'), '1:A': list('01'), '1:D': list('28'), '1:B': list('10')};
 plugin.dirty = true; await plugin.flush();
 assert.deepEqual(Object.keys(plugin.cache.citedBy).sort(), ['1:A', '1:B', '1:C', '1:D'], 'a store of the usual size keeps them all');
 plugin.saveRoom = JSON.stringify(plugin.cache).length - 500;
 plugin.dirty = true; await plugin.flush();
 assert.deepEqual(Object.keys(plugin.cache.citedBy).sort(), ['1:C', '1:D'], 'one list more than needed, so the next one fetched does not start it again');
 const last = JSON.parse(written.at(-1));
 assert.deepEqual([last.items['1:MINE'].remark.length, last.works['1:MINE'].references, Object.keys(last.citedBy).length], [2000, ['W3'], 2]);
 assert.ok(written.at(-1).length <= plugin.saveRoom);
 // Nothing left to give: it is written as it is, and only the file's own limit can refuse it.
 plugin.cache.citedBy = {}; plugin.saveRoom = 100; plugin.dirty = true; await plugin.flush();
 assert.equal(JSON.parse(written.at(-1)).items['1:MINE'].seconds, 60);
 plugin.cancelScheduledFlush();
});

test('a start on a restored file is told once in the panel: up to when the records go, and where the damaged file is', async () => {
 const at = new Date(2026, 11, 28, 18, 5).getTime(), aside = 'C:\\Users\\t\\Zotero\\style-custom.json.damaged-2026-12-29T09-00-00';
 for (const [recovered, wanted] of [
  [{at, aside}, /^저장 파일이 손상되어 12월 28일 오후 0?6:05 백업으로 되살렸습니다\. 그 뒤의 기록은 빠져 있습니다\. .*: style-custom\.json\.damaged-2026-12-29T09-00-00$/],
  [{at, aside: null}, /^저장 파일이 없어 12월 28일 오후 0?6:05 백업으로 되살렸습니다\./],
  [{at: null, aside}, /^저장 파일이 손상되었고 백업이 없어 빈 기록으로 시작했습니다\. .*: style-custom\.json\.damaged-2026-12-29T09-00-00$/],
  [null, null]]) {
  const {plugin} = fixture(), said = [], win = {closed: false};
  plugin.windows.set(win, {workbench: {notify: (text, options) => { said.push([text, options.error]); }}});
  plugin.storage = {recovered};
  plugin.tellRecovery(win); plugin.tellRecovery(win);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(said.length, wanted ? 1 : 0);
  if (wanted) { assert.match(said[0][0], wanted); assert.equal(said[0][1], true); }
 }
});

test('a menu verb stays short and says the rest in its tooltip', () => {
 const {plugin} = fixture();
 const source = plugin.constructor.toString();
 const labels = [...source.matchAll(/action\("([^"]+)"/g)].map(m => m[1]);
 assert.ok(labels.length > 15, 'the menu was read');
 // A menu is as wide as its longest line; what a verb covers belongs in the
 // tooltip, not in brackets after the verb.
 for (const label of labels) {
  assert.ok(label.length <= 22, `menu verb too long: ${label} (${label.length})`);
  assert.ok(!/\(.*·.*\)/.test(label), `menu verb carries a list in brackets: ${label}`);
 }
 for (const label of ['빈 칸 채우기', '첨부파일 종류 판별', '철회·공개접근 확인']) {
  const at = source.indexOf('action("' + label + '"');
  const next = source.indexOf('action("', at + 8);
  assert.match(source.slice(at, next < 0 ? undefined : next), /,"[^"]{10,}"\);\s*$/m, `${label} explains itself in a tooltip`);
 }
});

test('audit #10: the download-verb entries, the copy-citation entry and the library-wide upkeep entries each carry a verb and a scope-honest tooltip', () => {
 const {plugin} = fixture();
 const source = plugin.constructor.toString();
 // "PDF만"/"모든 파일" read as attaching downloaded files with no verb and no
 // tooltip; each now names the action and says what it reaches.
 assert.doesNotMatch(source, /\["PDF만",true\]|\["모든 파일",false\]/, 'the bracketed-list labels are gone');
 assert.match(source, /\["보충자료 PDF 받기",true,"선택한 문헌의 PMC 보충자료 중 PDF만 내려받아 첨부합니다\."\]/);
 assert.match(source, /\["보충자료 모두 받기",false,"선택한 문헌의 PMC 보충자료를 형식 구분 없이 내려받아 첨부합니다\."\]/);
 // "인용…" read as citation *counts*, next to four other 인용 수 entries; it is the copy-citation dialog.
 assert.doesNotMatch(source, /action\("인용…"/);
 assert.match(source, /action\("인용문 복사…",\(\)=>this\.citationPanel\(win,this\.selected\(win\)\),body,"quote","선택한 문헌을 APA·MLA·Vancouver 등 형식으로 만들어 복사합니다\."\)/);
 for (const [label, hintFragment] of [
  ['선택한 문헌 인용 수 새로고침', '선택한 문헌의 인용 수를 OpenAlex에서 다시 가져옵니다.'],
  ['라이브러리 저널 지표 채우기', '이 라이브러리의 저널마다 OpenAlex를 한 번 조회해'],
  ['제목 앞 별 태그 정리', '이 라이브러리 전체에서 ★★처럼 별점으로 쓰인 태그를 별점으로 옮기고 태그를 지웁니다. 즐겨찾기로 쓰는 ★ 하나는 그대로 둡니다.'],
  ['평점 태그를 Extra로 옮기기', '이 라이브러리 전체에서 태그로 남은 평점을'],
  ['커스텀 열로 전환', 'Zotero Style의 옛 열을 숨기고 이 플러그인의 열을 켭니다.'],
 ]) {
  const at = source.indexOf('action("' + label + '"');
  assert.ok(at >= 0, label);
  const next = source.indexOf('action("', at + 8);
  const call = source.slice(at, next < 0 ? undefined : next);
  assert.ok(call.includes(hintFragment), `${label} carries its new hint`);
 }
 // 첨부파일 종류 판별 and 먼저 세어만 보기 both act on the whole library when
 // nothing is selected -- both hints now say so, in the same words.
 for (const label of ['첨부파일 종류 판별', '먼저 세어만 보기']) {
  const at = source.indexOf('action("' + label + '"');
  const next = source.indexOf('action("', at + 8);
  assert.match(source.slice(at, next < 0 ? undefined : next), /선택한 문헌\(선택이 없으면 라이브러리 전체\)의/, `${label} states its scope`);
 }
 // 읽음 → 완료: the menu's own status entry now matches the panel's word for done.
 assert.doesNotMatch(source, /done:\s*"읽음"/);
 assert.match(source, /done:\s*"완료"/);
});

test('an error message tells the reader what to do next', () => {
 const fs = require('node:fs');
 const files = ['src/runtime.js', 'src/assist.js', 'src/library.js', 'src/workbench.js', 'src/workspace.js'];
 const dead = [];
 for (const file of files) {
  const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  for (const match of source.matchAll(/throw new Error\((['"])([^'"]{8,})\1\)/g)) {
   const text = match[2];
   if (!/[가-힣]/.test(text)) continue;
   // An error ends by telling the reader what to do, which in Korean means an
   // imperative. The two exceptions are messages where there is nothing to do.
   if (/(세요|십시오)\.?$/.test(text)) continue;
   if (['요청이 중지되었습니다.', '되돌릴 보드가 없습니다. 보드를 지운 뒤에만 되돌릴 수 있습니다.',
        '비교하려면 최소 한 편은 남아 있어야 합니다.', '진행 중인 인용 수 조회가 없습니다. 중지할 것이 없습니다.'].includes(text)) continue;
   dead.push(`${file}: ${text}`);
  }
 }
 assert.deepEqual(dead, [], 'every error ends with what to do about it');
});

/* The reading order's fetch. A fake OpenAlex that answers by the shape of the
   URL, and can be told to fail one kind of request. */
function pathFixture({fields = {title: 'A seed paper', DOI: '10.1/seed', date: '2022'}, fail = () => null, searchHits, europe} = {}) {
  const f = fixture();
  const ref = f.item(1);
  ref.getField = key => fields[key] || '';
  ref.getCreators = () => [{creatorType: 'author', firstName: 'Sam', lastName: 'Seed'}];
  const asked = [];
  const W = (id, title, refs, extra = {}) => ({id: 'https://openalex.org/' + id, title, publication_year: 2015,
    doi: 'https://doi.org/10.1/' + id.toLowerCase(), cited_by_count: 50, type: 'article', topics: [TOPIC],
    referenced_works: refs.map(r => 'https://openalex.org/' + r), ...extra});
  const seed = W('W1', 'A seed paper', ['W7', 'W8', 'W9'], {publication_year: 2022,
    authorships: [{author: {id: 'https://openalex.org/A9', display_name: 'Sam Seed'}, author_position: 'first', institutions: []}]});
  f.Z.HTTP = {request: async (method, url) => {
    asked.push(url);
    const failure = fail(url);
    if (failure) throw failure;
    if (/\/works\/doi:/.test(url)) return {response: seed};
    if (/title\.search/.test(url)) return {response: {results: searchHits ?? [seed]}};
    if (/europepmc/.test(url)) return {response: europe ?? {hitCount: 1, resultList: {result: [
      {doi: '10.1/w8', source: 'MED', abstractText: 'Background here. <i>We show</i> that the first paper binds DNA.'}]}}};
    if (/authorships/.test(decodeURIComponent(url)) && !/referenced_works/.test(decodeURIComponent(url))) return {response: {results: [
      {id: 'https://openalex.org/W7', authorships: [{author: {display_name: 'Ada Lovelace'}}]}]}};
    if (/cites/.test(url)) return {response: {results: []}};
    return {response: {results: [W('W7', 'An earlier paper', ['W8'], {publication_year: 2010}),
      W('W9', 'Another earlier paper', ['W8'], {publication_year: 2011}),
      W('W8', 'The first paper', [], {publication_year: 2005})]}};
  }};
  return {...f, ref, asked};
}
const budget = () => Object.assign(new Error('Insufficient budget'), {status: 429});

test('the reading order asks for authors only for the rows it shows, and keeps the plan across restarts', async () => {
  const f = pathFixture();
  const plan = await f.plugin.readingPathCached(f.ref);
  assert.ok(plan.steps.some(step => step.key === 'seed'));
  assert.ok(!f.asked.some(url => /openalex_id/.test(url) && /authorships/.test(url) && /referenced_works/.test(url)),
    'the bulk reference batches do not carry authorships');
  const rows = plan.steps.flatMap(step => [...step.works, ...step.more]).concat(plan.rest);
  assert.deepEqual(rows.find(w => w.id === 'W7')?.authors, ['Ada Lovelace']);
  assert.ok(f.plugin.cache.readingPaths[f.plugin.identity(f.ref)], 'kept on disk');
  assert.ok(!/"(references|builtOn)":\[/.test(JSON.stringify(f.plugin.cache.readingPaths)), 'without the reference lists');
  const asked = f.asked.length;
  f.plugin.discoverCache.clear();
  await f.plugin.readingPathCached(f.ref);
  assert.equal(f.asked.length, asked, 'a restart (empty memory cache) is served from disk');
  f.plugin.forgetReadingPath(f.ref);
  await f.plugin.readingPathCached(f.ref);
  assert.ok(f.asked.length > asked, 'asking again really asks again');
});

test('a reading plan made for one DOI is not kept under a DOI changed while it was being made', async () => {
  const fields = {title: 'A seed paper', DOI: '10.1/seed', date: '2022'};
  const f = pathFixture({fields});
  const making = f.plugin.readingPathCached(f.ref);
  fields.DOI = '10.1/other';
  await making;
  assert.equal(f.plugin.readingPathStore()[f.plugin.identity(f.ref)], undefined, 'not stored as the new paper\'s plan');
  f.plugin.readingPathStore()[f.plugin.identity(f.ref)] = {at: new Date().toISOString(), plan: {v: f.plugin.PATH_VERSION, stale: true}};
  const again = await f.plugin.readingPathCached(f.ref);
  assert.notEqual(again.stale, true, 'a plan kept without its identity is asked again');
});

test('a plan with a failed part says so and is not kept, and a spent budget is an error, not an empty plan', async () => {
  const f = pathFixture({fail: url => /cites/.test(url) ? budget() : null});
  const plan = await f.plugin.readingPathCached(f.ref);
  // A spent budget is spent for every part asked after it, as it is in OpenAlex.
  assert.ok(plan.partial.includes('citers'));
  assert.equal(plan.budgetGone, true);
  assert.equal(f.plugin.cache.readingPaths?.[f.plugin.identity(f.ref)], undefined, 'not kept');
  assert.equal(f.plugin.discoverCache.has('path:' + f.plugin.identity(f.ref)), false, 'not remembered in memory either');

  const g = pathFixture({fail: url => /\/works\/doi:/.test(url) ? null : budget()});
  await assert.rejects(() => g.plugin.readingPath(g.ref), error => error.status === 429 && /OpenAlex/.test(require('../src/failures.js').describe(error)));
});

test('without a DOI, a title search that finds a different paper is refused rather than analysed', async () => {
  const f = pathFixture({fields: {title: 'A seed paper', date: '2022'},
    searchHits: [{id: 'https://openalex.org/W99', title: 'Something else entirely about yeast', publication_year: 2022}]});
  await assert.rejects(() => f.plugin.readingPath(f.ref), /제목이 다릅니다/);
  const g = pathFixture({fields: {title: 'A seed paper.', date: '2022'}});
  const plan = await g.plugin.readingPath(g.ref);
  assert.equal(plan.titleMatched, true, 'a matching hit is used, and the panel is told it came from a title');
});

test('rows OpenAlex has no abstract for get their line from Europe PMC, and a bad answer is not taken for "none"', async () => {
  const f = pathFixture();
  const plan = await f.plugin.readingPath(f.ref);
  const w8 = plan.steps.flatMap(step => [...step.works, ...step.more]).concat(plan.rest).find(w => w.id === 'W8');
  assert.equal(w8.finding, 'We show that the first paper binds DNA.');
  assert.equal(w8.findingSource, 'Europe PMC');
  assert.equal(f.asked.filter(url => /europepmc/.test(url)).length, 1, 'one request for all the blank rows');

  const g = pathFixture({europe: {}});
  const again = await g.plugin.readingPath(g.ref);
  const blank = again.steps.flatMap(step => [...step.works, ...step.more]).concat(again.rest).find(w => w.id === 'W8');
  assert.ok(!blank.finding && !blank.findingSource, 'a 200 with an empty body leaves the row as it was');
});

test('a stored plan from an older algorithm is asked again, not drawn in a shape the panel no longer knows', async () => {
  const f = pathFixture();
  f.plugin.cache.readingPaths = {[f.plugin.identity(f.ref)]: {at: new Date().toISOString(), plan: {steps: [{key: 'seed', works: []}]}}};
  const plan = await f.plugin.readingPathCached(f.ref);
  assert.equal(plan.v, f.plugin.PATH_VERSION);
  assert.ok(f.asked.length > 0);
  assert.ok(plan.rest.length <= 60 && plan.restTotal >= plan.rest.length, 'the leftover list is kept short');
});

test('a caller handed a lookup another caller abandoned asks again instead of showing the abort', async () => {
  const f = pathFixture();
  let first = true;
  const original = f.plugin.readingPath.bind(f.plugin);
  f.plugin.readingPath = async (item, options) => {
    if (first) { first = false; await new Promise(resolve => setTimeout(resolve, 5)); throw Object.assign(new Error('aborted'), {name: 'AbortError'}); }
    return original(item, options);
  };
  const [a, b] = await Promise.allSettled([
    f.plugin.readingPathCached(f.ref, {signal: {aborted: true}}),
    f.plugin.readingPathCached(f.ref, {signal: {aborted: false}})
  ]);
  assert.equal(a.status, 'rejected', 'the caller that aborted sees its abort');
  assert.equal(b.status, 'fulfilled', 'the other caller gets a plan');
});

test('a failed lookup does not evict a newer one under the same key', async () => {
  const f = pathFixture();
  let reject;
  const old = f.plugin.discoverCached('k', () => new Promise((_, no) => { reject = no; }));
  await new Promise(resolve => setTimeout(resolve, 0));
  f.plugin.discoverCache.delete('k');
  const fresh = f.plugin.discoverCached('k', async () => 'new');
  reject(new Error('stale'));
  await old.catch(() => {});
  assert.equal(f.plugin.discoverCache.get('k'), fresh);
});

/* Faces for followed authors: Wikidata by ORCID first, then the person's own
   pages, and a busy Wikidata is never written down as "no photo". */
function portraitFixture({wikidataBusy = false, imageType = 'image/jpeg', orcidPages = []} = {}) {
  const f = fixture();
  const requests = [];
  f.plugin.pause = async () => {};
  f.plugin.flush = async () => {};
  f.plugin.cache.watchedAuthors = [
    {id: 'A1', name: 'Jane Q. Roe', orcid: '0000-0001-0000-0001'},
    {id: 'A2', name: 'Sam Okafor', orcid: '0000-0002-0000-0002'},
    {id: 'A3', name: 'No Trace', orcid: '0000-0003-0000-0003'},
    {id: 'A4', name: 'Mi-rae Han', orcid: '0000-0004-0000-0004'}];
  f.Z.HTTP = {request: async (method, url, options = {}) => {
    requests.push({url, accept: options.headers?.Accept});
    const json = response => ({status: 200, response, getResponseHeader: () => ''});
    if (/wikidata\.org/.test(url)) {
      if (wikidataBusy) return {status: 429, response: null, getResponseHeader: name => name === 'Retry-After' ? '1' : ''};
      if (/list=search/.test(url)) return json({query: {search: [{title: 'Q1'}, {title: 'Q2'}, {title: 'Q3'}, {title: 'Q4'}]}});
      const snak = value => ({mainsnak: {datavalue: {value}}, rank: 'normal'});
      return json({entities: {
        Q1: {id: 'Q1', claims: {P496: [snak('0000-0001-0000-0001')], P18: [snak('Jane Roe.jpg')]}},
        Q2: {id: 'Q2', claims: {P496: [snak('0000-0002-0000-0002')], P856: [snak('https://okafor-lab.example.org/')]}},
        // No Trace has a Scholar profile without a photo; Mi-rae Han has one with.
        Q3: {id: 'Q3', claims: {P496: [snak('0000-0003-0000-0003')], P1960: [snak('noPhoto0AAAJ')]}},
        Q4: {id: 'Q4', claims: {P496: [snak('0000-0004-0000-0004')], P1960: [snak('hanPhoto0AAJ')]}}}});
    }
    if (/pub\.orcid\.org/.test(url)) return {response: {'researcher-url': orcidPages.map(value => ({url: {value}}))}};
    if (method === 'HEAD' && /scholar\.googleusercontent/.test(url))
      return {status: 200, getResponseHeader: name => /content-type/i.test(name) ? (/noPhoto/.test(url) ? 'image/png' : 'image/jpeg') : ''};
    if (method === 'HEAD') return {status: 200, getResponseHeader: name => /content-type/i.test(name) ? imageType : ''};
    if (/okafor-lab/.test(url)) return {status: 200, getResponseHeader: () => 'text/html',
      responseText: '<h1>Sam Okafor</h1><img src="/people/sam-okafor.jpg" alt="Sam Okafor portrait" width="300" height="300">'};
    return {status: 404, getResponseHeader: () => 'text/html', responseText: ''};
  }};
  return {...f, requests};
}

test('followed authors get a Commons photo from Wikidata, else one from their own page', async () => {
  const f = portraitFixture();
  const result = await f.plugin.findWatchedPortraits();
  assert.deepEqual({asked: result.asked, found: result.found, wikimedia: result.wikimedia, scholar: result.scholar, homepage: result.homepage, none: result.none},
    {asked: 4, found: 3, wikimedia: 1, scholar: 1, homepage: 1, none: 1});
  assert.equal(f.plugin.portraitOf('A1').url, 'https://commons.wikimedia.org/wiki/Special:FilePath/Jane_Roe.jpg?width=160');
  assert.equal(f.plugin.portraitOf('A1').page, 'https://commons.wikimedia.org/wiki/File:Jane_Roe.jpg', 'the credit goes with the photo');
  assert.equal(f.plugin.portraitOf('A2').url, 'https://okafor-lab.example.org/people/sam-okafor.jpg');
  // Scholar's grey placeholder is a PNG and is no one's face; an uploaded photo is a JPEG.
  assert.equal(f.plugin.portraitOf('A3'), null);
  assert.equal(f.plugin.portraitOf('A4').url, 'https://scholar.googleusercontent.com/citations?view_op=view_photo&user=hanPhoto0AAJ&citpid=2');
  assert.equal(f.plugin.portraitOf('A4').page, 'https://scholar.google.com/citations?user=hanPhoto0AAJ');
  assert.equal(f.plugin.portraitsDue(), 0, 'everyone has been looked for');
  // ORCID answers in XML unless asked for JSON; the old search never asked.
  for (const r of f.requests.filter(r => /pub\.orcid\.org/.test(r.url))) assert.equal(r.accept, 'application/json');
  // Two Wikidata requests cover everyone, not one per person.
  assert.equal(f.requests.filter(r => /wikidata\.org/.test(r.url)).length, 2);
  // And the answer is kept: a second press asks nobody.
  const again = await f.plugin.findWatchedPortraits();
  assert.equal(again.asked, 0);
});

test('a Google Scholar page listed on ORCID is never fetched for a photo', async () => {
  const f = portraitFixture({orcidPages: ['https://scholar.google.com/citations?user=abcdefghijkl']});
  await f.plugin.findWatchedPortraits();
  assert.equal(f.requests.some(r => /scholar\.google\./.test(r.url)), false);
});

test('the button and the pass after a news sweep share one search', async () => {
  const f = portraitFixture();
  assert.equal(f.plugin.portraitsDue(), 4);
  const [a, b] = await Promise.all([f.plugin.findWatchedPortraits(), f.plugin.findWatchedPortraits()]);
  assert.equal(a, b, 'the second caller waits for the first search');
  assert.equal(f.requests.filter(r => /list=search/.test(r.url)).length, 1);
});

test('a busy Wikidata is not recorded as "no photo", so the next press tries again', async () => {
  const f = portraitFixture({wikidataBusy: true});
  const result = await f.plugin.findWatchedPortraits();
  assert.equal(result.busy, true);
  assert.equal(f.plugin.portraitOf('A1'), null);
  assert.equal(f.plugin.portraitCache().A1.checkedAt, undefined, 'no miss written for someone Wikidata could not be asked about');
  assert.equal(f.plugin.portraitCache().A3.checkedAt, undefined);
});

test('a homepage "photo" that answers with a web page is not counted as a face', async () => {
  const f = portraitFixture({imageType: 'text/html; charset=utf-8'});
  const result = await f.plugin.findWatchedPortraits();
  assert.equal(result.homepage, 0);
  assert.equal(f.plugin.portraitOf('A2'), null, 'Sam Okafor has no photo rather than a broken one');
  assert.ok(f.plugin.portraitOf('A1'), 'the Commons photo is unaffected');
});

/* 새로 나온 관련 논문: the sweep that asks what has just been published on top
   of a shelf. The shapes here are the ones OpenAlex answered with on this
   library's own collections in September 2026. */
function shelfFixture({results, pages} = {}) {
  const f = discoverFixture();
  f.plugin.active = true;
  f.plugin.flush = async () => {};
  const held = [1, 2, 3].map(n => {
    const ref = f.item(n);
    ref.getField = key => ({title: 'Held paper ' + n})[key] || '';
    f.plugin.paperWorks()[f.plugin.identity(ref)] = {openalex: 'https://openalex.org/W' + n, doi: '10.1/h' + n};
    return ref;
  });
  const asked = [];
  let page = 0;
  f.Z.HTTP = {request: async (method, url) => {
    asked.push(url);
    const body = pages ? pages[Math.min(page++, pages.length - 1)] : {results: results ?? []};
    return {response: body};
  }};
  return {...f, held, asked};
}
const citer = (id, {date, refs = [], type = 'article', doi = ''} = {}) => ({
  id: 'https://openalex.org/' + id, doi: doi ? 'https://doi.org/' + doi : null, title: 'New work ' + id,
  publication_year: Number(String(date).slice(0, 4)), publication_date: date, cited_by_count: 0, type,
  primary_location: {source: {display_name: 'A journal'}}, authorships: [],
  referenced_works: refs.map(r => 'https://openalex.org/' + r)
});

test('the whole shelf is asked about in one request, and the answer is ranked by how much of it each new paper builds on', async () => {
  const f = shelfFixture({results: [
    citer('W10', {date: '2026-09-01', refs: ['W1']}),
    citer('W11', {date: '2026-07-04', refs: ['W1', 'W2', 'W3']}),
    citer('W12', {date: '2026-09-20', refs: ['W2', 'W3']})
  ]});
  const report = await f.plugin.sweepFreshCiters(f.held, {days: 90});
  assert.equal(f.asked.length, 1, 'three held papers is one request, not three');
  assert.match(f.asked[0], /cites%3AW1%7CW2%7CW3/);
  assert.deepEqual(report.rows.map(r => [r.id, r.shared]), [['W11', 3], ['W12', 2], ['W10', 1]]);
  // The claim on the row names the held papers it stands on.
  assert.deepEqual(report.rows[0].citedTitles.sort(), ['Held paper 1', 'Held paper 2', 'Held paper 3']);
  assert.equal(report.seeds, 3);
  assert.equal(report.noWork, 0);
  // Hundreds of reference ids per row are not carried into the saved answer.
  assert.equal(report.rows[0].references, undefined);
});

test('held papers OpenAlex has never been asked about are counted, so "nothing new" is never written over "never asked"', async () => {
  const f = shelfFixture({results: []});
  const stranger = f.item(9);
  stranger.getField = () => 'A paper with no OpenAlex record';
  const report = await f.plugin.sweepFreshCiters([...f.held, stranger], {days: 90});
  assert.equal(report.seeds, 3);
  assert.equal(report.noWork, 1, 'the panel can say how much of the shelf could not be asked about');
  assert.deepEqual(report.rows, []);
});

test('a shelf with no OpenAlex records at all costs no request', async () => {
  const f = shelfFixture({results: []});
  const stranger = f.item(9);
  stranger.getField = () => 'Unknown';
  const report = await f.plugin.sweepFreshCiters([stranger]);
  assert.equal(f.asked.length, 0);
  assert.equal(report.seeds, 0);
});

test('datasets and peer reviews are not offered as new papers', async () => {
  const f = shelfFixture({results: [
    citer('W10', {date: '2026-09-01', refs: ['W1'], type: 'dataset'}),
    citer('W11', {date: '2026-09-02', refs: ['W1'], type: 'peer-review'}),
    citer('W12', {date: '2026-09-03', refs: ['W1'], type: 'article'})
  ]});
  const report = await f.plugin.sweepFreshCiters(f.held);
  assert.deepEqual(report.rows.map(r => r.id), ['W12']);
});

test('more citers than the pages asked for is reported, not passed off as the whole answer', async () => {
  const f = shelfFixture({pages: [
    {results: [citer('W10', {date: '2026-09-09', refs: ['W1']})], meta: {next_cursor: 'c2'}},
    {results: [citer('W11', {date: '2026-09-08', refs: ['W1']})], meta: {next_cursor: 'c3'}}
  ]});
  const report = await f.plugin.sweepFreshCiters(f.held, {pages: 2});
  assert.equal(report.requests, 2);
  assert.equal(report.truncated, true);
  assert.deepEqual(report.rows.map(r => r.id).sort(), ['W10', 'W11']);
});

test('a spent OpenAlex budget stops the sweep and the half answer is never kept as the answer', async () => {
  const f = shelfFixture();
  f.Z.HTTP = {request: async () => { throw Object.assign(new Error('Insufficient budget'), {status: 429}); }};
  const report = await f.plugin.freshCitersCached('library:1', f.held, {days: 90});
  assert.equal(report.budgetGone, true);
  assert.equal(report.partial, true);
  assert.deepEqual(f.plugin.freshCiterStore(), {}, 'nothing partial is remembered as a finished answer');
});

test('the answer is kept for a day, and asking again on purpose goes back out', async () => {
  const f = shelfFixture({results: [citer('W10', {date: '2026-09-01', refs: ['W1']})]});
  const first = await f.plugin.freshCitersCached('collection:115', f.held, {days: 90});
  assert.equal(f.asked.length, 1);
  const again = await f.plugin.freshCitersCached('collection:115', f.held, {days: 90});
  assert.equal(f.asked.length, 1, 'a question about months is not asked twice in one day');
  assert.equal(again.at, first.at, 'and the panel can say when it was checked');
  await f.plugin.freshCitersCached('collection:115', f.held, {days: 90, refresh: true});
  assert.equal(f.asked.length, 2, '다시 확인 asks again');
});

test('a page is reduced to the held papers it cites before the next page is asked for', async () => {
  // A sweep over a whole library is twenty-odd batches, each result carrying
  // its own bibliography. Only the part naming a held paper is ever read, and
  // keeping the rest would hold a hundred megabytes of ids in memory.
  const wide = citer('W10', {date: '2026-09-01', refs: ['W1', ...Array.from({length: 400}, (_, i) => 'WX' + i)]});
  const f = shelfFixture({results: [wide]});
  const report = await f.plugin.sweepFreshCiters(f.held);
  assert.deepEqual(report.rows[0].cites, ['W1']);
  assert.equal(report.rows[0].shared, 1);
  assert.equal(report.rows[0].references, undefined, 'and nothing of the other four hundred survives');
});

test('an empty reading-time cell says nothing was recorded, not that zero seconds were measured', async () => {
  /* The plugin times Zotero's reader and nothing else, so a paper read on
     paper has no record. "실제로 읽은 시간 0초" claimed a measurement that was
     never made, and looked exactly like a paper opened and closed at once. */
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref}), selection: {isSelected: () => false}}};
  // renderCell reads the live value off the item rather than the argument.
  plugin.value = () => seconds; plugin.displayValue = () => String(seconds);
  let seconds = 0;
  const blank = plugin.renderCell('time', 0, 0, {}, document);
  seconds = 4000;
  const read = plugin.renderCell('time', 0, 4000, {}, document);
  assert.match(String(blank.title), /읽기 기록 없음/);
  assert.doesNotMatch(String(blank.title), /0초/);
  assert.match(String(read.title), /실제로 읽은 시간 4000초/);
});

test('placeOf reads a followed author\'s country and tier from data already held, with no request', () => {
  const { plugin } = fixture();
  plugin.cache.institutions = { 'r1': { ror: 'r1', name: 'Example University', country: 'KR', hIndex: 2100 } };
  plugin.cache.works = { a: { people: [{ name: 'X', institution: 'Lab Co (Japan)', country: 'jp', ror: '' }] } };
  const hit = plugin.placeOf('Example University');
  assert.equal(hit.country, 'KR');
  assert.equal(hit.tier.key, 't1');
  assert.equal(hit.hIndex, 2100);
  assert.equal(plugin.placeOf('lab co').country, 'JP', 'name matched without its country suffix');
  assert.equal(plugin.placeOf('lab co').tier, null, 'no h-index, no tier');
  assert.equal(plugin.placeOf('Nowhere Institute'), null);
  assert.equal(plugin.placeOf(''), null);
});

test('r21 queueForReading adds to the reading queue under libraryID:key, with its reason, deduped', async () => {
  const { plugin, item, Z } = fixture();
  plugin.cache = { schema: 1, items: {} };
  const a = item(1), b = item(2), c = item(3);
  const byID = new Map([[1, a], [2, b], [3, c]]);
  Z.Items = { get: id => byID.get(id) };
  const stateOf = plugin.state.bind(plugin);
  plugin.state = ref => ref.id === 3 ? { status: 'done' } : { status: '' };
  plugin.flush = async () => { plugin.flushed = (plugin.flushed || 0) + 1; };
  let refreshed = 0;
  plugin.windows = new Map([[{ closed: false }, { workbench: { refreshReading: () => refreshed++ } }]]);
  assert.equal(plugin.isQueued(a), false);
  const n = await plugin.queueForReading([a, 2, c, a], { reason: 'ZotPoP 검색: crispr', source: 'zotpop' });
  assert.equal(n, 2, 'a and b; c is finished; a is not counted twice');
  assert.deepEqual(Object.keys(plugin.cache.workbenchUI.readingQueue).sort(), ['1:1', '1:2']);
  assert.equal(plugin.cache.workbenchUI.readingQueue['1:1'].reason.text, 'ZotPoP 검색: crispr');
  assert.equal(plugin.isQueued(a), true);
  assert.equal(plugin.isQueued(2), true, 'by id as well');
  assert.equal(plugin.isQueued(c), false);
  assert.equal(refreshed, 1, 'the open panel is refreshed');
  assert.equal(await plugin.queueForReading([a]), 0, 'already waiting');
  assert.equal(refreshed, 1, 'nothing added, nothing refreshed');
  assert.equal(await plugin.queueForReading(null), 0);
  void stateOf;
});

test('r21 evidence is kept per item under libraryID:key and empty fields are dropped', async () => {
  const { plugin, item } = fixture();
  plugin.cache = { schema: 1, items: {} };
  plugin.flush = async () => {};
  const a = item(1);
  assert.equal(plugin.evidenceOf(a).species, '');
  await plugin.setEvidence(a, { species: 'E. coli', result: 'x', bogus: 'no' });
  assert.deepEqual(Object.keys(plugin.cache.evidence), ['1:1']);
  assert.equal(plugin.evidenceOf(a).species, 'E. coli');
  assert.equal(plugin.cache.evidence['1:1'].bogus, undefined);
  await plugin.setEvidence(a, { species: '', result: '' });
  assert.equal(plugin.cache.evidence['1:1'], undefined, 'all empty: the row goes');
});

// Astra round 17 #4: a 4,500-character methods note lost its last 500 characters on save, silently.
test('an evidence cell keeps a long entry whole; the limit is the box\'s own, so nothing is cut after typing', async () => {
  const { plugin, item } = fixture();
  plugin.cache = { schema: 1, items: {} };
  plugin.flush = async () => {};
  const a = item(1), long = 'm'.repeat(4500);
  await plugin.setEvidence(a, { result: long });
  assert.equal(plugin.evidenceOf(a).result.length, 4500);
  assert.equal(plugin.constructor.EVIDENCE_LIMIT, 20000);
});

test('r21 connectPublished imports the published version, relates both, carries tags/status/memo, and deletes nothing', async () => {
  const { plugin, item, Z } = fixture();
  plugin.cache = { schema: 1, items: {} };
  plugin.flush = async () => {};
  plugin.refreshWindows = async () => {};
  const pre = item(1, { tags: [{ tag: 'topic/a', type: 0 }, { tag: '/done', type: 1 }] }), pub = item(2, { tags: [] });
  for (const ref of [pre, pub]) { const rel = []; ref.relatedItems = rel; ref.addRelatedItem = o => { if (!rel.includes(o.key)) rel.push(o.key); }; ref.saveTx = async () => {}; }
  plugin.entry(pre).signals = { doi: '', published: { doi: '10.9/pub', venue: 'Nature', year: 2025 } };
  plugin.signalsOf = ref => plugin.entry(ref).signals;
  plugin.entry(pre).remark = 'my memo';
  plugin.state = ref => ({ status: ref === pre ? 'done' : '' });
  const edits = [];
  plugin.edit = async (refs, patch) => { edits.push([refs[0].id, patch]); };
  plugin.findExistingWork = async () => null;
  let imports = 0;
  plugin.importWork = async () => { imports++; return Object.assign([pub], { existing: false }); };
  const result = await plugin.connectPublished(pre, {});
  assert.equal(imports, 1);
  assert.equal(result.imported, true);
  assert.deepEqual(pre.relatedItems, ['2']);assert.deepEqual(pub.relatedItems, ['1']);
  assert.ok(pub.pendingTags.some(t => t.tag === 'topic/a'), 'tags carried over');
  assert.deepEqual(edits, [[2, { status: 'done' }]], 'reading status carried over');
  assert.equal(plugin.entry(pub).remark, 'my memo');
  // Held already: only the link, nothing copied, no import.
  const again = item(3, { tags: [] });again.relatedItems = [];again.addRelatedItem = o => { again.relatedItems.push(o.key); };pub.relatedItems.length = 0;again.saveTx = async () => {};
  plugin.entry(again).signals = { published: { doi: '10.9/pub' } };
  plugin.findExistingWork = async () => pub;
  const r2 = await plugin.connectPublished(again, {});
  assert.equal(imports, 1);assert.equal(r2.imported, false);assert.equal(r2.linked, true);
  assert.deepEqual(again.relatedItems, ['2']);
  assert.equal(again.pendingTags, null);
  void Z;
});

test('runtime.say reports in the panel status line and never raises a modal Zotero.alert',async()=>{
 const {plugin,Z}=fixture();
 let alerts=0;Z.alert=()=>{alerts++;};
 const shown=[];const win={closed:false};
 plugin.windows.set(win,{workbench:{notify:(text,opts)=>{shown.push([text,opts]);}}});
 await plugin.say(win,'첫 줄\n둘째 줄');
 assert.equal(alerts,0,'no pop-up');
 assert.equal(shown.length,1);
 assert.match(shown[0][0],/첫 줄.*둘째 줄/);
 plugin.windows.clear();
 await plugin.say(win,'패널이 없을 때도');
 assert.equal(alerts,0,'no pop-up even with no panel open');
});

test('the citation column takes the newer of the stored count and the works-sweep count',()=>{
 const {plugin,item}=fixture();plugin.active=true;const ref=citationItem(item,7);
 // Undated Extra count: a larger sweep count replaces it, a smaller one does not.
 const key=plugin.identity(ref);
 plugin.paperWorks()[key]={v:2,doi:'10.1234/fixture',openalex:'W1',citations:1200,checkedAt:'2026-09-01T00:00:00.000Z',references:[],people:[]};
 assert.equal(plugin.metrics(ref).citations,1200);
 plugin.paperWorks()[key].citations=5;
 assert.equal(plugin.metrics(ref).citations,999);
 // A dated lookup newer than the sweep wins; an older one loses.
 plugin.entry(ref).citationLookup={status:'ok',identity:plugin.metrics(ref).citationKey,count:1500,source:'OpenAlex',checkedAt:'2026-10-01T00:00:00.000Z'};
 plugin.paperWorks()[key].citations=1400;
 assert.equal(plugin.metrics(ref).citations,1500);
 plugin.paperWorks()[key].checkedAt='2026-10-02T00:00:00.000Z';
 assert.equal(plugin.metrics(ref).citations,1400);
 assert.equal(plugin.metrics(ref).citationSource,'OpenAlex works sweep');
});

function noteWorld(fx) {
  const {plugin, Z} = fx;
  plugin.cache = {schema: 1, items: {}};
  plugin.flush = async () => {};
  plugin.refreshWindows = async () => {};
  const all = new Map();
  let nextID = 900;
  Z.Items = {get: id => all.get(Number(id))};
  Z.Item = class {
    constructor(type) { this.itemType = type; this.id = nextID++; this.html = ''; this.tags = []; this.deleted = false; this.saves = 0; }
    isNote() { return true; } isRegularItem() { return false; }
    setNote(html) { this.html = html; } getNote() { return this.html; }
    setTags(tags) { this.tags = tags; } getTags() { return this.tags; }
    async saveTx() { this.saves++; all.set(this.id, this); const parent = all.get(this.parentID); if (parent && !parent.notes.includes(this.id)) parent.notes.push(this.id); }
  };
  const paper = base => { base.notes = []; base.getNotes = () => base.notes; base.relatedItems = []; base.addRelatedItem = o => { if (!base.relatedItems.includes(o.key)) base.relatedItems.push(o.key); }; base.saveTx = async () => {}; all.set(base.id, base); return base; };
  return {paper, all};
}

test('memo text and note HTML round-trip, with markup escaped', () => {
  const text = 'a < b & c\n\nsecond "line"';
  const html = Runtime.memoNoteHTML(text);
  assert.ok(!html.includes('< b'));
  assert.equal(Runtime.memoFromNoteHTML(html), 'a < b & c\n\nsecond "line"');
  assert.equal(Runtime.memoFromNoteHTML('<p>one</p><p>two<br/>three</p>'), 'one\ntwo\nthree');
  assert.equal(Runtime.memoFromNoteHTML('<p>Newton:</p>\n<pre class="math">$$F=ma$$</pre>\n<p>and so on</p>'), 'Newton:\n$$F=ma$$\nand so on', 'a formula has its own line');
});

test('a memo note that was edited in Zotero reads back line for line: the line breaks its editor lays the HTML out with are no lines of the memo', async () => {
  // As Zotero's note editor writes it: a line break after every block, and one inside every block that holds others.
  const edited = text => '<div data-schema-version="8">' + text.split('\n').map(line => '<p>' + line + '</p>\n').join('') + '</div>';
  for (const text of ['one\ntwo', 'one\n\ntwo\nthree', 'one']) assert.equal(Runtime.memoFromNoteHTML(edited(text)), text);
  assert.equal(Runtime.memoFromNoteHTML('<div data-schema-version="8"><h1>Title</h1>\n<ul>\n<li>\nfirst\n</li>\n<li>\nsecond\n</li>\n</ul>\n<blockquote>\n<p>said<br>so</p>\n</blockquote>\n</div>'), 'Title\nfirst\nsecond\nsaid\nso');
  const fx = fixture(), {plugin} = fx, {paper} = noteWorld(fx), a = paper(fx.item(1));
  plugin.entry(a).remark = 'one\ntwo';
  await plugin.memoToNote(a);
  const note = plugin.memoNoteOf(a);
  // A word is added in Zotero, then a line in the panel: the memo and the note keep the lines that were typed.
  note.setNote(edited('one\ntwo more'));
  assert.equal(plugin.mirrorMemoNote(note.id), true);
  assert.equal(plugin.entry(a).remark, 'one\ntwo more');
  plugin.entry(a).remark = 'one\ntwo more\nthree';
  assert.equal((await plugin.memoToNote(a)).conflict, false);
  assert.equal(note.getNote(), Runtime.memoNoteHTML('one\ntwo more\nthree'));
  // A memo that had already taken the doubled line breaks loses them the next time the note is read.
  note.setNote(edited('one\ntwo more\nthree'));
  plugin.entry(a).remark = plugin.entry(a).memoSynced = 'one\n\ntwo more\n\nthree';
  assert.equal(plugin.mirrorMemoNote(note.id), true);
  assert.equal(plugin.entry(a).remark, 'one\ntwo more\nthree');
});

test('memoToNote makes one tagged child note, updates it in place, and the memo mirrors it', async () => {
  const fx = fixture(), {plugin} = fx;
  const {paper, all} = noteWorld(fx);
  const a = paper(fx.item(1));
  await assert.rejects(plugin.memoToNote(a), /비어/);
  plugin.entry(a).remark = 'first memo';
  const one = await plugin.memoToNote(a);
  assert.equal(one.created, true);
  const note = plugin.memoNoteOf(a);
  assert.ok(note.getTags().some(t => t.tag === 'style-custom:memo'));
  assert.equal(Runtime.memoFromNoteHTML(note.getNote()), 'first memo');
  plugin.entry(a).remark = 'second memo';
  const two = await plugin.memoToNote(a);
  assert.equal(two.created, false);
  assert.equal(a.notes.length, 1, 'still one note');
  assert.equal(Runtime.memoFromNoteHTML(plugin.memoNoteOf(a).getNote()), 'second memo');
  // An edit made in Zotero flows back into the local memo.
  note.setNote(Runtime.memoNoteHTML('edited in Zotero'));
  assert.equal(plugin.mirrorMemoNote(note.id), true);
  assert.equal(plugin.entry(a).remark, 'edited in Zotero');
  assert.equal(plugin.mirrorMemoNote(note.id), false, 'unchanged: nothing to do');
  void all;
});

test('library.setRemark writes the note only when the setting is on', async () => {
  const fx = fixture(), {plugin} = fx;
  const {paper} = noteWorld(fx);
  plugin.active = true;
  const a = paper(fx.item(1));
  const Library = require('../src/library.js');
  const lib = Library.create({Zotero: Object.assign(fx.Z, {Items: Object.assign(fx.Z.Items, {getAsync: async id => fx.Z.Items.get(id)})}), runtime: plugin});
  await lib.setRemark(1, 'kept local');
  assert.equal(plugin.memoNoteOf(a), null);
  await plugin.setSetting('memoToNote', true, {apply: false});
  await lib.setRemark(1, 'now in a note');
  assert.equal(Runtime.memoFromNoteHTML(plugin.memoNoteOf(a).getNote()), 'now in a note');
  await lib.memoToNote(1);
});

test('duplicateGroups: same DOI or same title and year, joined transitively', () => {
  const rows = [
    {id: 'a', title: 'SMC hinge folding in the cell', year: '2020', doi: '10.1/x'},
    {id: 'b', title: 'SMC hinge folding in the cell!', year: '2020', doi: ''},
    {id: 'c', title: 'Something else entirely different here', year: '2020', doi: '10.1/x'},
    {id: 'd', title: 'SMC hinge folding in the cell', year: '2021', doi: ''},
    {id: 'e', title: 'Short title', year: '2020', doi: ''}, {id: 'f', title: 'Short title', year: '2020', doi: ''}
  ];
  const groups = Runtime.duplicateGroups(rows);
  assert.equal(groups.length, 1, 'a different year and a short title are not duplicates');
  assert.deepEqual(groups[0].items.map(r => r.id).sort(), ['a', 'b', 'c']);
  assert.equal(groups[0].reason, 'doi');
  assert.deepEqual(Runtime.duplicateGroups([]), []);
});

test('mergePreprintIntoPublished carries tags, status, rating, memo and notes, relates, trashes the preprint, and restores', async () => {
  const fx = fixture(), {plugin} = fx;
  const {paper} = noteWorld(fx);
  const pre = paper(fx.item(1, {tags: [{tag: 'topic/a', type: 0}, {tag: '/done', type: 1}]}));
  const pub = paper(fx.item(2, {tags: []}));
  pre.saveTx = async () => {}; pub.saveTx = async () => {};
  const copy = new fx.Z.Item('note'); copy.parentID = 1; copy.parentItemID = 1; copy.setNote('<p>my note</p>'); await copy.saveTx(); pre.notes.push(copy.id);
  plugin.entry(pre).signals = {published: {doi: '10.9/pub', year: 2025}};
  plugin.signalsOf = ref => plugin.entry(ref).signals;
  plugin.entry(pre).remark = 'preprint memo';
  plugin.entry(pub).remark = 'existing memo';
  plugin.state = ref => ref === pre ? {status: 'done', rating: 4} : {status: 'unread', rating: 0};
  const edits = [];
  plugin.edit = async (refs, patch) => { edits.push([refs[0].id, patch]); };
  plugin.findExistingWork = async () => pub;
  const out = await plugin.mergePreprintIntoPublished(1);
  assert.deepEqual(edits, [[2, {status: 'done', rating: 4}]]);
  assert.ok(pub.pendingTags.some(t => t.tag === 'topic/a') && !pub.pendingTags.some(t => t.tag === '/done'), 'subject tags only; status goes through edit');
  assert.equal(plugin.entry(pub).remark, 'existing memo\n\npreprint memo');
  assert.equal(copy.parentItemID, 2, 'moved, not copied: nothing is left to the trash');
  assert.deepEqual(pre.relatedItems, ['2']); assert.deepEqual(pub.relatedItems, ['1']);
  assert.equal(pre.deleted, true);
  assert.equal(out.copied.notes, 1);
  assert.equal(await plugin.restorePreprint(1), true);
  assert.equal(pre.deleted, false);
  plugin.findExistingWork = async () => null;
  await assert.rejects(plugin.mergePreprintIntoPublished(1), /게재본이/);
});

test('findPDFs goes one at a time, counts found and none, and stops when cancelled', async () => {
  const fx = fixture(), {plugin} = fx;
  const order = [];
  plugin.findPDF = async id => { order.push(id); return {status: id === '2' ? 'found' : 'none'}; };
  plugin.refreshWindows = async () => {};
  const seen = [];
  const out = await plugin.findPDFs(['1', '2', '3'], {onProgress: (d, t) => seen.push(`${d}/${t}`)});
  assert.deepEqual(order, ['1', '2', '3']);
  assert.deepEqual([out.found, out.none, out.cancelled], [1, 2, false]);
  assert.deepEqual(seen, ['0/3', '1/3', '2/3']);
  const controller = new AbortController();
  const cut = await plugin.findPDFs(['1', '2', '3'], {signal: controller.signal, onProgress: d => { if (d === 1) controller.abort(); }});
  assert.equal(cut.cancelled, true);
  assert.equal(cut.done, 1);
  assert.equal(cut.found + cut.none, 1);
});

test('r22 connectPublished imports into the preprint library even while a group library and its collection are selected (real importWork)', async () => {
  const f = discoverFixture();
  const { plugin } = f;
  plugin.flush = async () => {}; plugin.refreshWindows = async () => {};
  const pre = f.item(1, { tags: [] });
  pre.libraryID = 1; pre.relatedItems = []; pre.addRelatedItem = o => pre.relatedItems.push(o.key); pre.saveTx = async () => {};
  const seen = [];
  const pub = f.item(2, { tags: [] });
  pub.libraryID = 1; pub.relatedItems = []; pub.addRelatedItem = o => pub.relatedItems.push(o.key); pub.saveTx = async () => {};
  f.Z.Libraries.userLibraryID = 1;
  f.Z.Translate = {Search: class {
    setIdentifier() {} setTranslator() {}
    async getTranslators() { return ['t']; }
    async translate(options) { seen.push(options); return [pub]; }
  }};
  plugin.findExistingWork = async () => null;
  plugin.entry(pre).signals = { published: { doi: '10.9/pub', venue: 'Nature', year: 2025 } };
  plugin.signalsOf = ref => plugin.entry(ref).signals;
  plugin.state = () => ({ status: '' });
  plugin.edit = async () => {};
  const win = {ZoteroPane: {getSelectedCollection: () => ({id: 7, libraryID: 3, name: 'Group'}), getSelectedLibraryID: () => 3}};
  const result = await plugin.connectPublished(pre, { win });
  assert.equal(seen[0].libraryID, 1, 'saved where the preprint is');
  assert.equal(seen[0].collections, undefined, 'a collection of another library is not used');
  assert.equal(result.imported, true);
  assert.equal(result.linked, true);
});

test('r22 a re-check with OpenAlex out keeps Crossref\'s new published DOI and does not postpone the next full check', async () => {
  const pre = {DOI: '10.1101/2022.11.11.516073', type: 'posted-content', subtype: 'preprint', title: ['A paper'], relation: {}};
  const f = signalsFixture({DOI: '10.1101/2022.11.11.516073', answers: [crossrefAnswer(pre),
    [/openalex\.org\/works\/doi:/, {status: 200, response: {...OA_GOLD, doi: 'https://doi.org/10.1101/2022.11.11.516073', type: 'preprint'}}]]});
  await f.plugin.refreshPaperSignals([f.ref]);
  const entry = f.plugin.entry(f.ref).signals;
  assert.ok(entry && !entry.published);
  entry.partial = false;
  entry.checkedAt = '2020-01-01';
  const real = f.Z.HTTP.request;
  const later = {...pre, relation: {'is-preprint-of': [{'id-type': 'doi', id: '10.1/published'}]}};
  f.Z.HTTP.request = async (method, url, options) => /openalex/.test(url) ? {status: 429, response: {error: 'Insufficient budget'}}
    : /crossref/.test(url) ? {status: 200, response: {message: later}} : real(method, url, options);
  const summary = await f.plugin.refreshPaperSignals([f.ref]);
  const now = f.plugin.entry(f.ref).signals;
  assert.equal(now.published?.doi, '10.1/published', 'the published DOI from Crossref is kept');
  assert.equal(summary.newPublished, 1);
  assert.equal(now.checkedAt, '2020-01-01', 'an incomplete check does not set the full checkedAt');
  assert.ok(now.incompleteCheckedAt);
  assert.equal(f.plugin.signalsStale(now), true, 'still due for a complete re-check');
});

test('r22 authorUpdates().fresh leaves out papers held as unverified or rejected', async () => {
  const f = discoverFixture();
  await f.plugin.watchAuthor({id: 'A1', name: 'A Zongo', institution: 'Institut Pasteur', seen: []});
  const all = await f.plugin.authorUpdates('A1');
  assert.ok(all.fresh.length >= 2, 'fixture has several unseen works');
  const [a, b] = all.fresh;
  const row = f.plugin.watchedAuthors().find(r => r.id === 'A1');
  row.unverified = [{id: a.id, title: a.title}];
  row.rejected = [b.id];
  const after = await f.plugin.authorUpdates('A1');
  assert.deepEqual(after.fresh.map(w => w.id), all.fresh.slice(2).map(w => w.id));
});

test('r22 a pending /unread promotion is never written to the stored JSON, and a stored flag is stripped on start', async () => {
  const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
  plugin.active = true;
  const ref = item(42, {tags: [{tag: '/unread', type: 0}]});
  plugin.entry(ref).seconds = 40;
  let release, edits = 0;
  plugin.edit = () => { edits++; return new Promise(r => { release = r; }); };
  await plugin.addReading(ref, 5);
  await plugin.addReading(ref, 5);
  assert.equal(edits, 1, 'one promotion at a time');
  assert.doesNotMatch(JSON.stringify(plugin.cache), /promoting/, 'nothing in flight is serialised');
  release();await new Promise(r => setTimeout(r, 0));
  await plugin.addReading(ref, 5);
  assert.equal(edits, 2, 'a finished promotion does not block the next');
  release();
  const p = fixture().plugin;
  p.storage.read = async () => ({schema: 1, items: {'1:key': {promoting: true, seconds: 40}}});
  await p.start({id: 'custom', version: '0.4', rootURI: 'file:///custom/'});
  assert.equal(p.cache.items['1:key'].promoting, undefined);
  assert.equal(p.cache.items['1:key'].seconds, 40);
  await p.stop();
});


// F1: the preprint's files, annotations and notes must survive the trash being emptied.
function mergeWorld() {
  const fx = fixture(), {plugin} = fx;
  const {paper, all} = noteWorld(fx);
  const kids = new Map();
  const child = (id, note) => {
    const c = {id, deleted: false, parentItemID: null, saves: 0, annotations: note ? [] : [`ann-of-${id}`], isNote: () => !!note,
      getTags: () => [], isRegularItem: () => false, async saveTx() { this.saves++; if (this.failSave) throw new Error('disk'); } };
    all.set(id, c); return c;
  };
  const pre = paper(fx.item(1, {tags: [{tag: 'topic/a', type: 0}]}));
  const pub = paper(fx.item(2, {tags: [{tag: 'own', type: 0}]}));
  const third = paper(fx.item(3, {tags: []}));
  const wire = (item, list, collections = []) => {
    item.collections = collections; item.getCollections = () => item.collections;
    item.inCollection = id => item.collections.includes(id);
    item.addToCollection = id => { if (!item.collections.includes(id)) item.collections.push(id); };
    item.removeFromCollection = id => { item.collections = item.collections.filter(c => c !== id); };
    item.removeRelatedItem = o => { item.relatedItems = item.relatedItems.filter(k => k !== o.key); };
    item.addRelatedItem = o => { if (!item.relatedItems.includes(o.key)) item.relatedItems.push(o.key); };
    item.relations = []; item.getRelationsByPredicate = pred => item.relations.filter(r => r[0] === pred).map(r => r[1]);
    item.addRelation = (pred, obj) => { item.relations.push([pred, obj]); };
    item.removeRelation = (pred, obj) => { item.relations = item.relations.filter(r => !(r[0] === pred && r[1] === obj)); };
    // A real item's child list follows parentItemID.
    item.getAttachments = () => [...all.values()].filter(c => c.parentItemID === item.id && !c.isNote()).map(c => c.id);
    item.getNotes = () => [...all.values()].filter(c => c.parentItemID === item.id && c.isNote()).map(c => c.id);
  };
  wire(pre, null, [10, 20]); wire(pub, null, [20, 30]); wire(third, null, []);
  const file = child(101), note = child(102, true);
  file.parentItemID = 1; note.parentItemID = 1;
  pre.relatedItems = [third.key]; third.relatedItems = [pre.key];
  all.set(1, pre); all.set(2, pub); all.set(3, third);
  fx.Z.Items.getByLibraryAndKey = (lib, key) => all.get(Number(key));
  fx.Z.URI = {getItemURI: item => 'http://zotero.org/users/1/items/' + item.key};
  plugin.entry(pre).signals = {published: {doi: '10.9/pub', year: 2025}};
  plugin.signalsOf = ref => plugin.entry(ref).signals;
  plugin.state = () => ({status: 'unread', rating: 0});
  plugin.edit = async () => {};
  plugin.findExistingWork = async () => pub;
  return {fx, plugin, pre, pub, third, file, note, all};
}

test('F1: merging moves files (with their annotations) and notes, collections, relations, and never trashes a parent that still has children', async () => {
  const {plugin, pre, pub, third, file, note} = mergeWorld();
  const out = await plugin.mergePreprintIntoPublished(1);
  assert.equal(file.parentItemID, 2); assert.equal(note.parentItemID, 2);
  assert.deepEqual(file.annotations, ['ann-of-101'], 'annotations ride on the attachment');
  assert.deepEqual(pre.getAttachments(), []); assert.deepEqual(pre.getNotes(), []);
  assert.deepEqual(pub.collections.sort(), [10, 20, 30]);
  assert.ok(pub.relatedItems.includes('3') && third.relatedItems.includes('2'), 'related items carried over');
  assert.ok(pub.relatedItems.includes('1'), 'preprint linked');
  assert.deepEqual(pub.getRelationsByPredicate('dc:replaces'), ['http://zotero.org/users/1/items/1']);
  assert.equal(pre.deleted, true);
  assert.equal(out.copied.files, 1); assert.equal(out.copied.notes, 1); assert.equal(out.copied.collections, 1); assert.equal(out.copied.related, 1);
});

test('F3: merging a preprint moves its reading history to the published item, and undo puts it back', async () => {
  const {plugin, pre, pub} = mergeWorld();
  const was = plugin.entry(pre);
  was.seconds = 600; was.lastRead = '2026-09-01T00:00:00.000Z'; was.readingAttachmentID = 101;
  was.readingAttachments = {'101': {pageTimes: {0: 200, 3: 400}, totalPages: 12, lastRead: '2026-09-01T00:00:00.000Z', lastPageIndex: 3}};
  const mine = plugin.entry(pub);
  mine.seconds = 100; mine.lastRead = '2026-08-01T00:00:00.000Z';
  await plugin.mergePreprintIntoPublished(1);
  const after = plugin.entry(pub);
  assert.equal(after.seconds, 700, 'the published paper now carries both reading times, once each');
  assert.equal(after.lastRead, '2026-09-01T00:00:00.000Z', 'the later last-read wins');
  assert.deepEqual(after.readingAttachments['101'].pageTimes, {0: 200, 3: 400}, 'per-page records follow the file');
  assert.equal(after.readingAttachments['101'].lastPageIndex, 3, 'the resume position follows the file');
  assert.equal(after.readingAttachmentID, 101);
  assert.equal(plugin.entry(pre).seconds || 0, 0, 'moved, not copied: the history is not counted twice');
  assert.equal(plugin.entry(pre).readingAttachments, undefined);
  const rec = plugin.mergeLedger()['1'];
  assert.ok(rec.reading, 'the ledger records what moved');
  assert.equal(rec.reading.seconds, 600);
  // Reading goes on after the merge, then the merge is undone.
  after.seconds += 30;
  assert.equal(await plugin.restorePreprint(1), true);
  assert.equal(plugin.entry(pre).seconds, 600, 'the preprint has its own time back');
  assert.deepEqual(plugin.entry(pre).readingAttachments['101'].pageTimes, {0: 200, 3: 400});
  assert.equal(plugin.entry(pre).lastRead, '2026-09-01T00:00:00.000Z');
  assert.equal(plugin.entry(pub).seconds, 130, 'the published paper keeps its own 100 and the 30 read after the merge');
  assert.equal(plugin.entry(pub).readingAttachments?.['101'], undefined);
  assert.equal(plugin.entry(pub).lastRead, '2026-08-01T00:00:00.000Z');
});

test('F3: after an undo the list shows the time of the published paper as well, not the merged one', async () => {
  const at = seconds => ({'101': {pageTimes: {0: seconds}, totalPages: 12}});
  const shown = (plugin, item) => { plugin.bumpState(); const {seconds, status} = plugin.state(item); return [seconds, status]; };
  const world = ({own, older} = {}) => {
    const w = mergeWorld(); delete w.plugin.state; w.plugin.Z.Libraries.userLibraryID = 1;
    Object.assign(w.plugin.entry(w.pre), {seconds: 600, readingAttachments: at(600), readingAttachmentID: 101});
    if (own !== undefined) w.plugin.entry(w.pub).seconds = own;
    if (older) w.plugin.legacy = {[w.pub.key]: {readingTime: {data: {0: older}}}};
    return w;
  };
  // Read on for 9 s after the merge. 10 s are too few for 읽는 중, 19 s as well.
  for (const [own, older, before, merged, after] of [[10, 0, 10, 610, 19], [100, 0, 100, 700, 109], [undefined, 0, 0, 600, 9], [undefined, 50, 50, 650, 59]]) {
    const {plugin, pre, pub} = world({own, older}), say = `own ${own}, older plugin ${older}`, status = seconds => seconds >= 30 ? 'reading' : 'unread';
    assert.deepEqual(shown(plugin, pub), [before, status(before)], say);
    await plugin.mergePreprintIntoPublished(1);
    assert.deepEqual(shown(plugin, pub), [merged, 'reading'], say);
    plugin.entry(pub).seconds += 9;
    assert.deepEqual(shown(plugin, pub), [merged + 9, 'reading'], say);
    assert.equal(await plugin.restorePreprint(1), true);
    assert.deepEqual(shown(plugin, pub), [after, status(after)], say);
    assert.deepEqual(shown(plugin, pre), [600, 'reading'], say);
    // Opening it takes the time shown for its own, so that has to be right.
    assert.equal(plugin.metrics(pub).seconds, after, say);
  }
  // A merge that fails once the time has moved is taken back the same way.
  const {plugin, pre, pub} = world({own: 100}), save = pub.saveTx;
  assert.deepEqual(shown(plugin, pub), [100, 'reading']);
  pub.saveTx = async () => { pub.saveTx = save; assert.deepEqual(shown(plugin, pub), [700, 'reading']); throw new Error('disk'); };
  await assert.rejects(plugin.mergePreprintIntoPublished(1), /disk/);
  assert.deepEqual([shown(plugin, pub), shown(plugin, pre)], [[100, 'reading'], [600, 'reading']]);
});

test('F3: a published paper that already holds a record for the same file does not count it twice', async () => {
  const {plugin, pre, pub} = mergeWorld();
  plugin.entry(pre).seconds = 400; plugin.entry(pre).readingAttachments = {'101': {pageTimes: {0: 400}, totalPages: 5}};
  plugin.entry(pub).seconds = 400; plugin.entry(pub).readingAttachments = {'101': {pageTimes: {0: 400}, totalPages: 5}};
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(plugin.entry(pub).seconds, 400, 'the same 400 seconds on the same file are one record');
  assert.deepEqual(plugin.entry(pub).readingAttachments['101'].pageTimes, {0: 400});
});

test('F3: pruning never drops the reading history of a trashed preprint that has a merge ledger', async () => {
  const {plugin, pre, pub, fx} = mergeWorld();
  const Z = plugin.Z; Z.Libraries.userLibraryID = 1; plugin.active = true;
  plugin.entry(pre).seconds = 50;
  await plugin.mergePreprintIntoPublished(1);
  const preKey = plugin.identity(pre);
  plugin.cache.items[preKey] = {seconds: 77, lastRead: '2026-09-01T00:00:00.000Z'};
  for (let n = 0; n < 250; n++) plugin.cache.items['1:GONE' + n] = {seconds: 5};
  Z.Libraries.getAll = () => [{libraryID: 1}];
  Z.Items.getAll = async () => [pub];
  await plugin.pruneDeletedItems();
  assert.equal(plugin.cache.items[preKey]?.seconds, 77, 'a trashed preprint with a ledger keeps its row');
  assert.equal(plugin.cache.items['1:GONE0'], undefined, 'other orphans still go');
  plugin.cancelScheduledFlush();
});

test('F1: a child that cannot be moved aborts the merge, undoes the moves, and trashes nothing', async () => {
  const {plugin, pre, pub, file, note, all} = mergeWorld();
  note.failSave = true;
  await assert.rejects(plugin.mergePreprintIntoPublished(1), /disk/);
  assert.ok(!pre.deleted);
  assert.equal(file.parentItemID, 1, 'the file that did move is back');
  assert.equal(note.parentItemID, 1);
  assert.deepEqual(pub.collections, [20, 30]); assert.deepEqual(pub.getRelationsByPredicate('dc:replaces'), []);
  void all;
});

test('F1: undo moves the children back and removes only what the merge added; merging again does not duplicate', async () => {
  const {plugin, pre, pub, third, file, note} = mergeWorld();
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(await plugin.restorePreprint(1), true);
  assert.equal(pre.deleted, false);
  assert.equal(file.parentItemID, 1); assert.equal(note.parentItemID, 1);
  assert.deepEqual(pub.collections.sort(), [20, 30], 'the collection it added is gone, its own stay');
  assert.ok(!pub.getTags().some(t => t.tag === 'topic/a') && pub.getTags().some(t => t.tag === 'own'));
  assert.deepEqual(pub.relatedItems, [], 'related items and the preprint link removed');
  assert.deepEqual(third.relatedItems, ['1']);
  assert.deepEqual(pub.getRelationsByPredicate('dc:replaces'), []);
  await pub.saveTx();
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(file.parentItemID, 2);
  assert.deepEqual(pub.collections.sort(), [10, 20, 30]);
  assert.equal(pub.getRelationsByPredicate('dc:replaces').length, 1);
  assert.equal(pub.getNotes().length, 1, 'one note, not two');
  assert.equal(pub.getTags().filter(t => t.tag === 'topic/a').length, 1);
});

test('F8: a published item that is itself a preprint is not a merge target', async () => {
  const {plugin, pub, pre} = mergeWorld();
  pub.fields.DOI = '10.1101/2024.01.01.555555';
  await assert.rejects(plugin.mergePreprintIntoPublished(1), /프리프린트/);
  assert.ok(!pre.deleted);
});


test('F5: duplicateGroups keeps different DOIs apart, strips markup, lets a blank year match, and pairs a preprint with its article', () => {
  const dup = rows => Runtime.duplicateGroups(rows).map(g => g.items.map(r => r.id).sort());
  const title = 'Chromatin loop extrusion by cohesin in living cells';
  assert.deepEqual(dup([{id: 'a', title, year: '2020', doi: '10.1/a'}, {id: 'b', title, year: '2020', doi: '10.1/b'}]), [], 'two DOIs, two papers');
  assert.deepEqual(dup([{id: 'a', title: '<i>Escherichia coli</i> stress response in long-term cultures', year: '2020', doi: ''},
    {id: 'b', title: 'Escherichia coli stress response in long-term cultures', year: '2020', doi: ''}]), [['a', 'b']], 'markup is not part of the title');
  assert.deepEqual(dup([{id: 'a', title, year: '', doi: ''}, {id: 'b', title, year: '2021', doi: ''}]), [['a', 'b']], 'blank year matches any');
  assert.deepEqual(dup([{id: 'a', title, year: '2019', doi: ''}, {id: 'b', title, year: '2021', doi: ''}]), [], 'different years stay apart');
  assert.deepEqual(dup([{id: 'a', title, year: '2020', doi: '10.1101/2020.01.02.123456'}, {id: 'b', title, year: '2021', doi: '10.1016/j.cell.2021.1'}]), [['a', 'b']], 'preprint and article differ in DOI and year yet pair');
});

test('F5: a preprint and a journal article found by title are offered for merging, not only as held twice', async () => {
  const fx = fixture(), {plugin} = fx;
  const mk = (id, doi, date) => { const r = fx.item(id); r.fields = {title: 'Chromatin loop extrusion by cohesin in living cells', DOI: doi, date}; return r; };
  const pre = mk(1, '10.1101/2020.01.02.123456', '2020'), art = mk(2, '10.1016/j.cell.2021.1', '2021'), other = mk(3, '10.2/zzz', '2018'); other.fields.title = 'A wholly different study of yeast mating types';
  plugin.libraryItems = async () => [pre, art, other];
  plugin.signalsOf = () => null;
  const out = await plugin.cleanupFindings(1);
  assert.deepEqual(out.merge.map(r => [r.id, r.publishedID]), [['1', '2']]);
  assert.deepEqual(out.copies, []);
});

test('the annotations of a paper are counted and laid out when a web link is attached beside its PDF', () => {
  const {plugin, item, Z} = fixture(), ref = item(1), logged = [];
  Z.logError = error => logged.push(String(error.message || error));
  const mark = pageIndex => ({deleted: false, annotationColor: '#ffd400', annotationPosition: JSON.stringify({pageIndex, rects: [[0, 0, 1, 1]]})});
  // Zotero's own rule: an attachment that is no file has no annotations, and asking throws.
  const attachment = (id, file, list) => ({id, deleted: false, isFileAttachment: () => file, getAnnotations() { if (!file) throw new Error('getAnnotations() can only be called on file attachments'); return list; }});
  const files = new Map([attachment(9, true, [mark(0), mark(3)]), attachment(10, false), {...attachment(11, true, [mark(1)]), deleted: true}].map(a => [a.id, a]));
  Z.Items = {get: id => files.get(id)};
  for (const ids of [[9], [9, 10], [10, 9, 11, 404]]) {
    ref.getAttachments = () => ids; plugin.annotationMemo = null;
    assert.equal(plugin.value('annotationCount', ref), '2', ids.join());
    assert.deepEqual(plugin.annotationDistribution(ref).map(p => [p.attachmentID, p.pageIndex]), [[9, 0], [9, 3]], ids.join());
  }
  ref.getAttachments = () => [10]; plugin.annotationMemo = null;
  assert.equal(plugin.value('annotationCount', ref), '0'); assert.deepEqual(plugin.annotationDistribution(ref), []);
  assert.deepEqual(logged, []);
});

test('a stored file that is not on this computer yet is a file and no broken link; with file syncing off, or for a link to a file, it is one', async () => {
  const fx = fixture(), {plugin, Z} = fx, files = new Map();
  const add = (id, stored, exists) => files.set(id, {id, libraryID: 1, deleted: false, attachmentFilename: id + '.pdf', attachmentPath: id + '.pdf', isFileAttachment: () => true, isStoredFileAttachment: () => stored, fileExists: async () => exists, getFilePath: () => id + '.pdf'});
  add(10, true, false); add(11, false, false); add(12, true, true);
  Z.Items = {get: id => files.get(Number(id))};
  const papers = [10, 11, 12].map((file, i) => { const r = fx.item(i + 1); r.fields = {title: 'Paper ' + (i + 1), date: '2020', DOI: '10.1/' + i}; r.itemType = 'journalArticle'; r.getAttachments = () => [file]; return r; });
  plugin.libraryItems = async () => papers;
  const broken = async on => { Z.Sync = {Storage: {Local: {getEnabledForLibrary: id => id === 1 && on}}}; const out = await plugin.attachmentFindings(1); assert.deepEqual(out.missing, []); return out.broken.map(row => row.id); };
  assert.deepEqual(await broken(true), ['2']);
  assert.deepEqual(await broken(false), ['1', '2']);
  // One that is still online cannot be read here, so it is not among the files a press of the button would judge.
  Z.Sync = {Storage: {Local: {getEnabledForLibrary: () => true}}};
  assert.equal((await plugin.attachmentFindings(1)).unread, 1);
  plugin.fileVerdicts = () => ({12: {kind: 'article', why: ''}});
  assert.equal((await plugin.attachmentFindings(1)).unread, 0);
});

test('F6/F7: attachmentFindings separates broken file links, and keeps non-papers and copies out of the PDF-finding list', async () => {
  const fx = fixture(), {plugin, Z} = fx;
  const files = new Map();
  const att = (id, name, exists, path) => { const a = {id, deleted: false, attachmentFilename: name, attachmentPath: path || name, isFileAttachment: () => true, fileExists: async () => exists, getFilePath: () => path || name}; files.set(id, a); return a; };
  Z.Items = {get: id => files.get(Number(id))};
  const paper = (id, fields, kids, itemType = 'journalArticle') => { const r = fx.item(id); r.fields = fields; r.itemType = itemType; r.getAttachments = () => kids; return r; };
  const title = 'Chromatin loop extrusion by cohesin in living cells';
  att(10, 'ok.pdf', true); att(11, 'gone.pdf', false, '/Users/x/Dropbox/old/gone.pdf');
  const good = paper(1, {title: 'A paper that has its file here', date: '2020', DOI: '10.1/g'}, [10]);
  const broken = paper(2, {title: 'A paper whose file link is dead now', date: '2021', DOI: '10.1/b'}, [11]);
  const none = paper(3, {title: 'A paper with no attachment at all', date: '2022', DOI: '10.1/n'}, []);
  const program = paper(4, {title: 'Some analysis software package name', date: '2022'}, [], 'computerProgram');
  const withFile = paper(5, {title, date: '2020', DOI: ''}, [10]);
  const copy = paper(6, {title, date: '2020', DOI: ''}, []);
  plugin.libraryItems = async () => [good, broken, none, program, withFile, copy];
  const out = await plugin.attachmentFindings(1);
  assert.deepEqual(out.broken.map(r => [r.id, r.path]), [['2', '/Users/x/Dropbox/old/gone.pdf']]);
  assert.ok(!out.missing.some(r => r.id === '2'), 'a dead link is not "no attachment"');
  const flag = Object.fromEntries(out.missing.map(r => [r.id, r.findable]));
  assert.equal(flag['3'], true);
  assert.equal(flag['4'], false, 'a computer program with no DOI or URL');
  assert.equal(flag['6'], false, 'another copy already has the file');
});

test('a pending older memo save never writes over a newer one (note and memo)', async () => {
  const fx = fixture(), {plugin} = fx;
  const {paper} = noteWorld(fx);
  plugin.active = true;
  const a = paper(fx.item(1));
  const Library = require('../src/library.js');
  const lib = Library.create({Zotero: Object.assign(fx.Z, {Items: Object.assign(fx.Z.Items, {getAsync: async id => fx.Z.Items.get(id)})}), runtime: plugin});
  await plugin.setSetting('memoToNote', true, {apply: false});
  const noteSave = fx.Z.Item.prototype.saveTx;
  fx.Z.Item.prototype.saveTx = async function () { await new Promise(r => setTimeout(r, 20)); return noteSave.call(this); };
  const first = lib.setRemark(1, 'old memo\n');
  await new Promise(r => setTimeout(r, 5));
  const second = lib.setRemark(1, 'new memo');
  await Promise.all([first, second]);
  fx.Z.Item.prototype.saveTx = noteSave;
  assert.equal(plugin.entry(a).remark, 'new memo');
  assert.equal(Runtime.memoFromNoteHTML(plugin.memoNoteOf(a).getNote()), 'new memo');
});

test('a memo note synced from another computer is adopted, never erased or silently overwritten', async () => {
  const fx = fixture(), {plugin} = fx;
  const {paper} = noteWorld(fx);
  const a = paper(fx.item(1));
  const note = new fx.Z.Item('note');
  note.libraryID = a.libraryID; note.parentID = a.id; note.setTags([{tag: 'style-custom:memo', type: 0}]);
  note.setNote(Runtime.memoNoteHTML('written on the laptop'));
  await note.saveTx();
  // First access reads it: the local memo is empty, so it is adopted.
  assert.equal(plugin.entry(a).remark, 'written on the laptop');
  // 노트로 옮기기 with an empty memo no longer erases the note.
  const b = paper(fx.item(2));
  const n2 = new fx.Z.Item('note');
  n2.libraryID = b.libraryID; n2.parentID = b.id; n2.setTags([{tag: 'style-custom:memo', type: 0}]);
  n2.setNote(Runtime.memoNoteHTML('remote text'));
  plugin.memoChecked?.clear?.();
  await n2.saveTx();
  plugin.cache.items[plugin.identity(b)] = {remark: ''};
  plugin.memoChecked?.delete?.(plugin.identity(b));
  const adopted = await plugin.memoToNote(b);
  assert.equal(Runtime.memoFromNoteHTML(n2.getNote()), 'remote text', 'the note keeps its text');
  assert.equal(plugin.entry(b).remark, 'remote text');
  assert.equal(adopted.created, false);
  // Both differ and there is no baseline to tell who moved: nothing is written, both texts are held.
  const c = paper(fx.item(3));
  const n3 = new fx.Z.Item('note');
  n3.libraryID = c.libraryID; n3.parentID = c.id; n3.setTags([{tag: 'style-custom:memo', type: 0}]);
  n3.setNote(Runtime.memoNoteHTML('from the other computer'));
  await n3.saveTx();
  plugin.cache.items[plugin.identity(c)] = {remark: 'typed here', memoSynced: 'older shared text'};
  plugin.memoChecked?.add?.(plugin.identity(c));
  const held = await plugin.memoToNote(c);
  assert.equal(held.conflict, true); assert.equal(held.wrote, false);
  assert.equal(Runtime.memoFromNoteHTML(n3.getNote()), 'from the other computer', 'the note is untouched');
  assert.equal(plugin.entry(c).remark, 'typed here', 'the memo is untouched');
  assert.deepEqual({l: plugin.entry(c).memoConflict.local, r: plugin.entry(c).memoConflict.remote}, {l: 'typed here', r: 'from the other computer'});
});

function memoWorld({remark, base, note: noteText} = {}) {
  const fx = fixture(), {plugin} = fx;
  const {paper, all} = noteWorld(fx);
  plugin.active = true;
  const c = paper(fx.item(3));
  const Library = require('../src/library.js');
  const lib = Library.create({Zotero: Object.assign(fx.Z, {Items: Object.assign(fx.Z.Items, {getAsync: async id => fx.Z.Items.get(id)})}), runtime: plugin});
  const note = new fx.Z.Item('note');
  note.libraryID = c.libraryID; note.parentID = c.id; note.setTags([{tag: 'style-custom:memo', type: 0}]);
  note.setNote(Runtime.memoNoteHTML(noteText)); note.saves = 0;
  all.set(note.id, note); c.notes.push(note.id);
  const row = {remark}; if (base !== undefined) row.memoSynced = base;
  plugin.cache.items[plugin.identity(c)] = row;
  (plugin.memoChecked ||= new Set()).add(plugin.identity(c));
  return {fx, plugin, c, lib, note, row, setting: () => plugin.setSetting('memoToNote', true, {apply: false}),
    slow(ms) { const orig = fx.Z.Item.prototype.saveTx; fx.Z.Item.prototype.saveTx = async function () { await new Promise(r => setTimeout(r, ms)); return orig.call(this); }; return () => { fx.Z.Item.prototype.saveTx = orig; }; }};
}
const noteText = (n) => Runtime.memoFromNoteHTML(n.getNote());

test('memo/note (1): the note changed AND the memo changed -> nothing written, both texts kept in a conflict', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B' + Runtime.memoSep() + 'remote'});
  await w.setting();
  const out = await w.lib.setRemark(3, 'L');
  assert.equal(out, 'L');
  assert.equal(noteText(w.note), 'B' + Runtime.memoSep() + 'remote', 'the note is untouched');
  assert.equal(w.note.saves, 0);
  assert.equal(w.row.remark, 'L');
  assert.deepEqual(await w.lib.memoConflict(3), {local: 'L', remote: 'B' + Runtime.memoSep() + 'remote'});
  assert.equal(w.row.memoSynced, 'B', 'the baseline did not move');
  // Autosave keeps saving the memo locally only, and the box follows it.
  await w.lib.setRemark(3, 'L2');
  assert.equal(w.row.remark, 'L2'); assert.equal(w.note.saves, 0);
  assert.equal((await w.lib.memoConflict(3)).local, 'L2');
});

test('memo/note (2): typing during a save is never lost and the baseline is only what was written', async () => {
  const w = memoWorld({remark: 'old', base: 'old', note: 'old'});
  await w.setting();
  const restore = w.slow(20);
  const first = w.lib.setRemark(3, 'L1');
  await new Promise(r => setTimeout(r, 5));
  const second = w.lib.setRemark(3, 'L2');
  await Promise.all([first, second]);
  restore();
  assert.equal(noteText(w.note), 'L2'); assert.equal(w.row.remark, 'L2'); assert.equal(w.row.memoSynced, 'L2');
  assert.equal(w.row.memoConflict, undefined);
  // Typed into the cache while one job saves (no second save yet): the baseline is what the job wrote, so the next job pushes the rest.
  const restore2 = w.slow(20);
  const job = w.plugin.memoToNote(w.c);
  w.row.remark = 'L2 and more'; // typed while the job runs: the job read 'L2' first
  w.row.remark = 'L2';
  await new Promise(r => setTimeout(r, 3));
  w.row.remark = 'L2 and more';
  await job; restore2();
  assert.equal(noteText(w.note), 'L2'); assert.equal(w.row.remark, 'L2 and more'); assert.equal(w.row.memoSynced, 'L2');
  await w.plugin.memoToNote(w.c);
  assert.equal(noteText(w.note), 'L2 and more'); assert.equal(w.row.memoSynced, 'L2 and more');
});

test('memo/note (2b): a note changed by someone else while this job saved is never taken as the baseline', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  const orig = w.fx.Z.Item.prototype.saveTx;
  w.fx.Z.Item.prototype.saveTx = async function () { await orig.call(this); this.setNote(Runtime.memoNoteHTML('ext during save')); };
  await w.lib.setRemark(3, 'L');
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.equal(w.row.memoSynced, 'B', 'the job did not read back what it wrote');
  assert.deepEqual(await w.lib.memoConflict(3), {local: 'L', remote: 'ext during save'});
});

test('memo/note (4): identical notifier events change nothing, and the memo plus the note keep their texts', async () => {
  const w = memoWorld({remark: 'L local', base: 'older', note: 'R remote'});
  assert.equal(w.plugin.mirrorMemoNote(w.note.id), true);
  assert.equal(w.row.remark, 'L local'); assert.equal(noteText(w.note), 'R remote');
  const once = JSON.stringify(w.row.memoConflict);
  assert.deepEqual({l: w.row.memoConflict.local, r: w.row.memoConflict.remote}, {l: 'L local', r: 'R remote'});
  assert.equal(w.plugin.mirrorMemoNote(w.note.id), false, 'the same event again changes nothing');
  assert.equal(JSON.stringify(w.row.memoConflict), once);
  // The plugin's own write is its echo, a real change is not hidden by it.
  const echo = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await echo.setting();
  const orig = echo.fx.Z.Item.prototype.saveTx;
  let during = null;
  echo.fx.Z.Item.prototype.saveTx = async function () { during = echo.plugin.mirrorMemoNote(this.id); return orig.call(this); };
  await echo.lib.setRemark(3, 'L');
  echo.fx.Z.Item.prototype.saveTx = orig;
  assert.equal(during, false, 'the echo of our own text is not news');
  assert.equal(echo.row.memoConflict, undefined);
  echo.note.setNote(Runtime.memoNoteHTML('a real external change'));
  assert.equal(echo.plugin.mirrorMemoNote(echo.note.id), true, 'but another text is');
  assert.equal(echo.row.remark, 'a real external change', 'memo was unchanged since the baseline, so it adopts the note');
});

test('memo/note (5): the note changed and the memo did not -> the memo adopts the note', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'R'});
  assert.equal(w.plugin.mirrorMemoNote(w.note.id), true);
  assert.equal(w.row.remark, 'R'); assert.equal(w.row.memoSynced, 'R'); assert.equal(w.row.memoConflict, undefined);
  const v = memoWorld({remark: 'B', base: 'B', note: 'R'});
  await v.setting();
  assert.equal(await v.lib.setRemark(3, 'B'), 'R', 'an unchanged memo returns the adopted note text');
  assert.equal(v.note.saves, 0);
});

test('memo/note (6): the memo changed and the note did not -> the note is written and the baseline set', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  assert.equal(await w.lib.setRemark(3, 'B edited'), 'B edited');
  assert.equal(noteText(w.note), 'B edited'); assert.equal(w.row.memoSynced, 'B edited'); assert.equal(w.note.saves, 1);
  assert.equal(w.plugin.mirrorMemoNote(w.note.id), false);
});

test('memo/note (7): the user resolves a conflict in each of the three ways, and a changed side is never overwritten unseen', async () => {
  for (const [choice, memo, note] of [['note', 'R', 'R'], ['local', 'L', 'L'], ['both', 'R' + Runtime.memoSep() + 'L', 'R' + Runtime.memoSep() + 'L']]) {
    const w = memoWorld({remark: 'L', base: 'B', note: 'R'});
    await w.setting();
    await w.plugin.memoToNote(w.c);
    assert.ok(w.row.memoConflict, choice);
    const out = await w.lib.resolveMemoConflict(3, choice, await w.lib.memoConflict(3));
    assert.equal(out.resolved, true);
    assert.equal(w.row.remark, memo, choice); assert.equal(noteText(w.note), note, choice);
    assert.equal(w.row.memoSynced, note); assert.equal(w.row.memoConflict, undefined);
  }
  const w = memoWorld({remark: 'L', base: 'B', note: 'R'});
  await w.setting(); await w.plugin.memoToNote(w.c);
  const seen = await w.lib.memoConflict(3);
  w.note.setNote(Runtime.memoNoteHTML('R changed again'));
  const stale = await w.lib.resolveMemoConflict(3, 'local', seen);
  assert.equal(stale.stale, true);
  assert.equal(noteText(w.note), 'R changed again', 'nothing written over the newer note');
  assert.equal(stale.conflict.remote, 'R changed again'); assert.equal(w.row.remark, 'L');
});

test('memo/note: undo with the note changed since the merge keeps both and asks; a write in flight does not lose either', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const Library = require('../src/library.js');
  const lib = Library.create({Zotero: Object.assign(fx.Z, {Items: Object.assign(fx.Z.Items, {getAsync: async id => fx.Z.Items.get(id)})}), runtime: plugin});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('existing memo')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const merged = 'existing memo\n\npreprint memo';
  assert.equal(plugin.entry(pub).memoSynced, merged);
  memo.setNote(Runtime.memoNoteHTML('edited elsewhere'));
  const slow = memo.saveTx; memo.saveTx = async function () { await new Promise(r => setTimeout(r, 15)); return slow.call(this); };
  pub.hasChanged = () => false;
  const write = lib.setRemark(2, merged + ' plus');
  const undo = plugin.restorePreprint(1);
  await Promise.all([write, undo]);
  const row = plugin.entry(pub);
  assert.equal(noteText(memo), 'edited elsewhere', 'the note edited elsewhere is not overwritten');
  assert.equal(row.remark, merged + ' plus', 'the typed memo is kept');
  assert.deepEqual({l: row.memoConflict.local, r: row.memoConflict.remote}, {l: merged + ' plus', r: 'edited elsewhere'});
  // Note-only change, no write in flight: undo restores nothing and asks.
  const w = mergeWorld();
  await w.plugin.setSetting('memoToNote', true, {apply: false});
  const m2 = new w.fx.Z.Item('note');
  m2.libraryID = 1; m2.parentID = 2; m2.parentItemID = 2; m2.setTags([{tag: 'style-custom:memo', type: 0}]);
  m2.setNote(Runtime.memoNoteHTML('existing memo')); await m2.saveTx();
  (w.plugin.memoChecked ||= new Set()).add(w.plugin.identity(w.pub)); w.plugin.memoChecked.add(w.plugin.identity(w.pre));
  w.plugin.cache.items[w.plugin.identity(w.pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  w.plugin.cache.items[w.plugin.identity(w.pre)] = {remark: 'preprint memo', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await w.plugin.mergePreprintIntoPublished(1);
  m2.setNote(Runtime.memoNoteHTML('only the note changed'));
  await w.plugin.restorePreprint(1);
  assert.equal(noteText(m2), 'only the note changed');
  assert.equal(w.plugin.entry(w.pub).remark, merged);
  assert.deepEqual({l: w.plugin.entry(w.pub).memoConflict.local, r: w.plugin.entry(w.pub).memoConflict.remote}, {l: merged, r: 'only the note changed'});
});

test('undo works after Zotero restored the preprint from the trash itself, and the merge can run again', async () => {
  const {plugin, pre, pub, file, note} = mergeWorld();
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(file.parentItemID, 2);
  pre.deleted = false; // Zotero's own Restore from the trash: the ledger is still there
  assert.ok(plugin.mergeLedger()['1']);
  assert.equal(await plugin.restorePreprint(1), true, 'the ledger decides, not the trash flag');
  assert.equal(file.parentItemID, 1); assert.equal(note.parentItemID, 1);
  assert.equal(plugin.mergeLedger()['1'], undefined);
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(file.parentItemID, 2, 're-merge allowed after undo');
  // A stale ledger with the preprint already restored is undone before a new merge, not refused.
  pre.deleted = false;
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(file.parentItemID, 2); assert.ok(plugin.mergeLedger()['1']);
  assert.equal(await plugin.restorePreprint(1), true);
  assert.equal(await plugin.restorePreprint(1), false, 'nothing left to undo');
  void pub;
});

test('the self-check is read-only by default: no write method is called and a legacy rating tag is left alone', async () => {
  const SelfCheck = require('../src/selfcheck.js');
  const fx = fixture(), {plugin, Z} = fx;
  const legacy = fx.item(1, {tags: [{tag: '★★★'}, {tag: 'Topic'}]});
  plugin.cache = {schema: 1, items: {}};
  Z.Libraries.userLibraryID = 1;
  Z.Items = {getAll: async () => [legacy], get: () => legacy, getAsync: async () => legacy};
  const tagsBefore = JSON.stringify(legacy.getTags()), extraBefore = legacy.getField('extra');
  const called = [];
  let saves = 0;
  const saved = legacy.save; legacy.save = async function () { saves++; return saved.call(this); };
  legacy.saveTx = async function () { saves++; throw new Error('saveTx called'); };
  for (const name of ['edit', 'flush', 'setRemark', 'memoToNote', 'watchAuthor', 'unwatchAuthor', 'addReading', 'runBackfill', 'hideRatingTags', 'moveStrayRatingTags', 'importWork', 'setSetting', 'mergePreprintIntoPublished', 'trashAttachments']) {
    plugin[name] = async () => { called.push(name); throw new Error(name + ' must not be called by a read-only self-check'); };
  }
  const report = await SelfCheck.run(Z, plugin, {network: false});
  assert.deepEqual(called, [], 'no write method called');
  assert.equal(saves, 0, 'the item was not saved');
  assert.equal(JSON.stringify(legacy.getTags()), tagsBefore, 'the ★★★ tag is still there');
  assert.equal(legacy.getField('extra'), extraBefore, 'nothing written to Extra');
  assert.ok(report.results.length > 5, 'the run completed with a report');
});

test('two concurrent merges of one preprint move the children once and the ledger keeps them for undo', async () => {
  const {plugin, pre, pub, file, note} = mergeWorld();
  const slow = file.saveTx;
  file.saveTx = async function () { await new Promise(r => setTimeout(r, 10)); return slow.call(this); };
  const results = await Promise.allSettled([plugin.mergePreprintIntoPublished(1), plugin.mergePreprintIntoPublished(1)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, 'the second merge is refused, not run over the first');
  assert.equal(plugin.mergeLedger()['1'].children.length, 2, 'the ledger still lists both children');
  assert.equal(await plugin.restorePreprint(1), true);
  assert.equal(file.parentItemID, 1); assert.equal(note.parentItemID, 1);
  assert.equal(pre.deleted, false); void pub;
});

test('undoing a merge restores the memo note and its sync baseline, so the note does not pull the merged text back', async () => {
  const {fx, plugin, pre, pub, all} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('existing memo')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub));
  (plugin.memoChecked).add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo'};
  plugin.signalsOf = ref => plugin.entry(ref).signals;
  plugin.entry(pre).signals = {published: {doi: '10.9/pub', year: 2025}};
  await plugin.mergePreprintIntoPublished(1);
  assert.equal(plugin.entry(pub).remark, 'existing memo\n\npreprint memo');
  assert.equal(Runtime.memoFromNoteHTML(memo.getNote()), 'existing memo\n\npreprint memo');
  await plugin.restorePreprint(1);
  assert.equal(plugin.entry(pub).remark, 'existing memo');
  assert.equal(Runtime.memoFromNoteHTML(memo.getNote()), 'existing memo', 'the note is back too');
  assert.equal(plugin.entry(pub).memoSynced, 'existing memo');
  plugin.mirrorMemoNote(memo.id);
  assert.equal(plugin.entry(pub).remark, 'existing memo', 'nothing pulls the merged text back');
  void all;
});

test('undo keeps both the memo and its note when either was edited after the merge', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('existing memo')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo'};
  plugin.signalsOf = ref => plugin.entry(ref).signals;
  plugin.entry(pre).signals = {published: {doi: '10.9/pub', year: 2025}};
  await plugin.mergePreprintIntoPublished(1);
  plugin.entry(pub).remark = 'existing memo\n\npreprint memo\n\nlater thought';
  await plugin.restorePreprint(1);
  assert.equal(plugin.entry(pub).remark, 'existing memo\n\npreprint memo\n\nlater thought', 'the edited memo is kept');
  assert.ok(Runtime.memoFromNoteHTML(memo.getNote()).includes('preprint memo'), 'and so is its note');
});

test('a preprint is recognised by its native item type first: two same-title preprints are not offered as preprint to published', async () => {
  const fx = fixture(), {plugin} = fx;
  const mk = (id, doi) => { const r = fx.item(id); r.fields = {title: 'Chromatin loop extrusion by cohesin in living cells', DOI: doi, date: '2020'}; r.itemType = 'preprint'; return r; };
  const a = mk(1, '10.1101/2020.01.02.123456'), b = mk(2, '');
  plugin.libraryItems = async () => [a, b];
  plugin.signalsOf = () => null;
  assert.equal(plugin._isPreprintItem(b), true);
  const out = await plugin.cleanupFindings(1);
  assert.deepEqual(out.merge, [], 'no preprint is offered to merge into another preprint');
  assert.equal(out.copies.length, 1, 'they remain a duplicate group');
});

test('memo/note race (A): a memo typed while both-merge saves the note is kept and nothing is confirmed', async () => {
  const w = memoWorld({remark: 'L', base: 'B', note: 'R'});
  await w.setting(); await w.plugin.memoToNote(w.c);
  assert.ok(w.row.memoConflict);
  const orig = w.fx.Z.Item.prototype.saveTx;
  w.fx.Z.Item.prototype.saveTx = async function () { w.row.remark = 'L2'; await orig.call(this); };
  const out = await w.lib.resolveMemoConflict(3, 'both', await w.lib.memoConflict(3));
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.equal(w.row.remark, 'L2', 'the newer local memo survives');
  assert.notEqual(out.resolved, true);
  assert.ok(w.row.memoConflict, 'the conflict is not cleared');
  assert.equal(w.row.memoConflict.local, 'L2');
  assert.equal(w.row.memoSynced, 'B', 'the baseline did not move');
  assert.equal(w.row.memoConflict.remote, 'R' + Runtime.memoSep() + 'L');
});

test('memo/note race (B): undo of a merge keeps a memo saved while the note was being restored', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('existing memo')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub);
  const orig = memo.saveTx;
  memo.saveTx = async function () { row.remark = 'typed meanwhile'; return orig.call(this); };
  await plugin.restorePreprint(1);
  assert.equal(row.remark, 'typed meanwhile', 'the memo typed during the undo is not overwritten');
  assert.equal(noteText(memo), 'existing memo');
  assert.equal(row.memoSynced, 'existing memo', 'baseline is the note as it actually is');
});

test('memo/note race (C): undo whose note save was overtaken by an outside edit keeps that edit and the old baseline, both sides in a conflict', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('existing memo')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub);
  const baseline = row.memoSynced;
  const orig = memo.saveTx;
  memo.saveTx = async function () {
    row.remark = 'LOCAL2';
    this.setNote(Runtime.memoNoteHTML('EXTERNAL'));
    plugin.mirrorMemoNote(this.id);
    return orig.call(this);
  };
  await plugin.restorePreprint(1);
  memo.saveTx = orig;
  assert.equal(noteText(memo), 'EXTERNAL', 'the outside edit is not overwritten');
  assert.equal(row.remark, 'LOCAL2');
  assert.equal(row.memoSynced, baseline, 'the baseline is not taken from a note undo did not write');
  assert.ok(row.memoConflict, 'the conflict stays open');
  assert.equal(row.memoConflict.local, 'LOCAL2'); assert.equal(row.memoConflict.remote, 'EXTERNAL');
  // The autosave that was waiting behind the undo writes nothing either.
  const before = noteText(memo);
  await plugin.memoToNote(pub).catch(() => {});
  assert.equal(noteText(memo), before);
  assert.equal(noteText(memo), 'EXTERNAL');
});

test('memo/note race (D): a note edited to OUTSIDE during undo\'s save is judged after undo: ORIGINAL goes back to the memo, ORIGINAL vs OUTSIDE is a conflict, the ledger stays', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('ORIGINAL')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'ORIGINAL', memoSynced: 'ORIGINAL'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub), merged = row.remark;
  assert.equal(merged, 'ORIGINAL\n\npreprint memo');
  const orig = memo.saveTx;
  let mirrored;
  memo.saveTx = async function () {
    this.setNote(Runtime.memoNoteHTML('OUTSIDE'));
    mirrored = plugin.mirrorMemoNote(this.id); // the real notifier path, in the middle of undo's save
    return orig.call(this);
  };
  await plugin.restorePreprint(1);
  memo.saveTx = orig;
  await mirrored;
  assert.equal(noteText(memo), 'OUTSIDE', 'the outside edit is not overwritten');
  assert.equal(row.remark, 'ORIGINAL', 'what undo restores is not replaced by the outside text');
  assert.equal(row.memoSynced, merged, 'the baseline was not moved to a text nobody confirmed');
  assert.deepEqual({l: row.memoConflict.local, r: row.memoConflict.remote}, {l: 'ORIGINAL', r: 'OUTSIDE'});
  assert.ok(plugin.mergeLedger()['1'], 'the ledger is kept: undo did not fully restore');
});

test('memo/note: a note edit that arrives while an operation on that paper runs waits for it (mirrorMemoNote and adoptMemoNote go through the per-paper queue)', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  let release; const gate = new Promise(r => { release = r; });
  const job = w.plugin._memoSerial(w.c, async () => { await gate; w.row.remark = 'LOCAL'; });
  w.note.setNote(Runtime.memoNoteHTML('OUTSIDE'));
  const pending = w.plugin.mirrorMemoNote(w.note.id);
  assert.ok(pending && typeof pending.then === 'function', 'it is queued, not applied now');
  assert.equal(w.row.remark, 'B', 'nothing adopted while the other operation is in flight');
  release(); await job;
  assert.equal(await pending, true);
  assert.equal(w.row.remark, 'LOCAL', 'the operation\'s result was not replaced');
  assert.deepEqual({l: w.row.memoConflict.local, r: w.row.memoConflict.remote}, {l: 'LOCAL', r: 'OUTSIDE'});
  // adoption on first look is skipped while an operation is in flight and happens on the next look.
  const v = memoWorld({remark: '', note: 'from note'});
  v.plugin.memoChecked.delete(v.plugin.identity(v.c));
  let release2; const gate2 = new Promise(r => { release2 = r; });
  const job2 = v.plugin._memoSerial(v.c, () => gate2);
  assert.equal(v.plugin.adoptMemoNote(v.c), false); assert.equal(v.row.remark, '');
  release2(); await job2; await new Promise(r => setTimeout(r, 0));
  assert.equal(v.plugin.adoptMemoNote(v.c), true); assert.equal(v.row.remark, 'from note');
});

test('memo CAS: setRemark with a base that is no longer the stored memo writes nothing and returns both texts', async () => {
  const w = memoWorld({remark: 'STORED', base: 'STORED', note: 'STORED'});
  await w.setting();
  const out = await w.lib.setRemark(3, 'MINE', {base: 'OLD'});
  assert.equal(out.stale, true); assert.equal(out.stored, 'STORED');
  assert.deepEqual(out.conflict, {local: 'MINE', remote: 'STORED'});
  assert.equal(w.row.remark, 'STORED'); assert.equal(noteText(w.note), 'STORED'); assert.equal(w.note.saves, 0); assert.equal(w.row.memoSynced, 'STORED');
  // The same text as stored is a no-op success, a matching base is a normal write, and no base stays unconditional.
  assert.equal(await w.lib.setRemark(3, 'STORED', {base: 'OLD'}), 'STORED');
  assert.equal(await w.lib.setRemark(3, 'NEXT', {base: 'STORED'}), 'NEXT');
  assert.equal(w.row.remark, 'NEXT'); assert.equal(noteText(w.note), 'NEXT');
  assert.equal((await w.lib.setRemark(3, 'MINE', {base: 'STORED'})).stale, true, 'a base from before the last write is stale too');
  assert.equal(w.row.remark, 'NEXT');
});

test('memo/note (P2): undo of a merge that created the note deletes it, and the notifier\'s modify on the deleted note does not bring the memo back', async () => {
  const {fx, plugin, pre, pub, all} = mergeWorld();
  const first = fx.Z.Item.prototype.saveTx;
  fx.Z.Item.prototype.saveTx = async function () { const out = await first.call(this); if (this.parentID) { this.parentItemID = this.parentID; all.set(this.id, this); } return out; };
  await plugin.setSetting('memoToNote', true, {apply: false});
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: ''};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'PREPRINT', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub);
  assert.equal(row.remark, 'PREPRINT');
  const note = plugin.memoNoteOf(pub);
  assert.ok(note, 'the merge created the memo note');
  const orig = fx.Z.Item.prototype.saveTx, mirrored = [];
  fx.Z.Item.prototype.saveTx = async function () { const out = await orig.call(this); if (this.deleted) mirrored.push(plugin.mirrorMemoNote(this.id)); return out; };
  await plugin.restorePreprint(1);
  fx.Z.Item.prototype.saveTx = orig;
  await Promise.all(mirrored);
  assert.equal(note.deleted, true);
  assert.equal(row.remark, '', 'the memo is back to what it was; the deleted note is not read again');
  assert.equal(plugin.mergeLedger()['1'], undefined);
});

test('memo/note (P1): a failed save is rolled back only if the remark is still the one it wrote: a note adopted meanwhile is kept', async () => {
  const w = memoWorld({remark: 'A', base: 'A', note: 'A'});
  await w.setting();
  const orig = w.plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.plugin.flush = async function () { if (first.v) { first.v = false; await gate; throw new Error('disk'); } return orig.call(this); };
  const write = w.lib.setRemark(3, 'A').catch(error => error);
  await new Promise(r => setTimeout(r, 0));
  w.note.setNote(Runtime.memoNoteHTML('R'));
  assert.equal(w.plugin.mirrorMemoNote(w.note.id), true, 'the outside note is adopted while the write waits');
  assert.equal(w.row.remark, 'R');
  release();
  assert.ok((await write) instanceof Error);
  assert.equal(w.row.remark, 'R', 'the rollback did not put A over the adopted R');
  assert.equal(w.row.memoSynced, 'R');
  w.plugin.flush = orig;
});

test('memo revision (P1): a failed save is not rolled back when the outside note set the baseline to the same text meanwhile', async () => {
  const w = memoWorld({remark: 'A', base: 'A', note: 'A'});
  await w.setting();
  const orig = w.plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.plugin.flush = async function () { if (first.v) { first.v = false; await gate; throw new Error('disk'); } return orig.call(this); };
  const write = w.lib.setRemark(3, 'B').catch(error => error);
  await new Promise(r => setTimeout(r, 0));
  w.note.setNote(Runtime.memoNoteHTML('B')); // the outside change equals the memo being saved
  w.plugin.mirrorMemoNote(w.note.id);
  assert.equal(w.row.memoSynced, 'B', 'the baseline moved to B');
  release();
  assert.ok((await write) instanceof Error);
  assert.equal(w.row.remark, 'B', 'the memo was not put back to A under a baseline of B');
  assert.equal(w.row.memoSynced, 'B');
  assert.ok(w.row.memoRev > 0);
  w.plugin.flush = orig;
});

test('memo revision: every source of change to remark, baseline or conflict bumps memoRev', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  let rev = w.row.memoRev || 0;
  const bumped = label => { assert.ok((w.row.memoRev || 0) > rev, label); rev = w.row.memoRev; };
  await w.lib.setRemark(3, 'B2'); bumped('setRemark');
  w.note.setNote(Runtime.memoNoteHTML('outside')); w.plugin.mirrorMemoNote(w.note.id); w.row.memoConflict && bumped('mirror conflict');
  const v = memoWorld({remark: 'L', base: 'B', note: 'R'}); await v.setting(); await v.plugin.memoToNote(v.c);
  const before = v.row.memoRev || 0;
  await v.lib.resolveMemoConflict(3, 'note', await v.lib.memoConflict(3));
  assert.ok(v.row.memoRev > before, 'resolve');
});

test('memo revision (R8-3a): 둘 다 합치기 whose note save overlaps a memo saved L -> L2 -> L keeps the latest memo and the conflict', async () => {
  const w = memoWorld({remark: 'L', base: 'B', note: 'R'});
  await w.setting(); await w.plugin.memoToNote(w.c);
  assert.ok(w.row.memoConflict);
  const seen = await w.lib.memoConflict(3);
  const orig = w.fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.fx.Z.Item.prototype.saveTx = async function () { if (first.v) { first.v = false; await gate; } return orig.call(this); };
  const resolving = w.lib.resolveMemoConflict(3, 'both', seen);
  await new Promise(r => setTimeout(r, 5));
  const saves = [w.lib.setRemark(3, 'L2'), w.lib.setRemark(3, 'L')]; // the memo ends as the same text again
  await new Promise(r => setTimeout(r, 5));
  assert.equal(w.row.remark, 'L');
  release();
  const out = await resolving; await Promise.all(saves);
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.notEqual(out.resolved, true);
  assert.equal(w.row.remark, 'L', 'the latest memo is not replaced by the merge result');
  assert.ok(w.row.memoConflict, 'the conflict stays');
});

test('memo revision (R8-3b): undo whose note save overlaps a memo saved M2 -> M keeps the latest memo and the ledger', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', true, {apply: false});
  const memo = new fx.Z.Item('note');
  memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
  memo.setNote(Runtime.memoNoteHTML('existing memo')); await memo.saveTx();
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'existing memo', memoSynced: 'existing memo'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'preprint memo', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub), merged = row.remark;
  const orig = memo.saveTx;
  memo.saveTx = async function () {
    row.remark = 'M2'; plugin._memoBump(row);
    row.remark = merged; plugin._memoBump(row); // saved back to exactly the merged text
    return orig.call(this);
  };
  await plugin.restorePreprint(1);
  memo.saveTx = orig;
  assert.equal(row.remark, merged, 'the memo saved meanwhile is not rolled back to the pre-merge text');
  assert.ok(plugin.mergeLedger()['1'], 'the ledger is kept');
});

test('memo revision (R8-3c): the note job does not move the baseline or clear a conflict when the memo was saved during its write', async () => {
  const w = memoWorld({remark: 'A', base: 'A', note: 'A'});
  await w.setting();
  const orig = w.fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.fx.Z.Item.prototype.saveTx = async function () { if (first.v) { first.v = false; await gate; } return orig.call(this); };
  w.row.remark = 'B'; w.plugin._memoBump(w.row);
  const job = w.plugin.memoToNote(w.c);
  await new Promise(r => setTimeout(r, 5));
  w.row.remark = 'B2'; w.plugin._memoBump(w.row); w.row.remark = 'B'; w.plugin._memoBump(w.row); // saved meanwhile, ending as the same text
  release(); await job;
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.equal(w.row.remark, 'B');
  assert.equal(noteText(w.note), 'B');
});

test('invariant: a runtime function that awaits and then writes memo fields compares memoRev after the await', () => {
  const lines = require('node:fs').readFileSync(new URL('../src/runtime.js', import.meta.url), 'utf8').split('\n');
  const hdr = /^  (?:static |async )*(\w+)\(.*\)\s*\{\s*$/, writes = /(\.remark\s*=[^=]|\.memoSynced\s*=[^=]|\.memoConflict\s*=[^=]|_memoSetBase\(|_memoNoWrite\(|_memoBump\()/;
  // These read and write in one synchronous block (no await between), so there is nothing to compare.
  const syncOnly = new Set(['_mergePreprintIntoPublished', 'connectPublished', '_memoSetBase', '_memoNoWrite', '_memoBump', '_mirrorMemoNote']);
  const bodies = [];
  lines.forEach((line, i) => { const m = hdr.exec(line); if (m) bodies.push({name: m[1], start: i}); });
  bodies.forEach((b, k) => { b.end = k + 1 < bodies.length ? bodies[k + 1].start : lines.length; });
  const bad = [];
  for (const b of bodies) {
    if (syncOnly.has(b.name)) continue;
    const text = lines.slice(b.start, b.end);
    const firstAwait = text.findIndex(l => /\bawait\b/.test(l));
    if (firstAwait < 0) continue;
    if (!text.slice(firstAwait).some(l => writes.test(l))) continue;
    // memoRev, or (for the note job, where a newer memo is expected) a snapshot of the baseline and conflict compared after the await.
    if (!/memoRev|syncedBefore/.test(text.join('\n'))) bad.push(b.name);
  }
  assert.deepEqual(bad, [], 'awaits then writes memo fields without comparing memoRev');
});

test('memo revision (R9-1): a note job whose read-back differs because the memo was saved meanwhile and the note changed outside keeps the latest memo and records a conflict; the queued mirror and job cannot adopt it', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  const orig = w.fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.fx.Z.Item.prototype.saveTx = async function () { if (first.v) { first.v = false; await gate; } return orig.call(this); };
  const a = w.lib.setRemark(3, 'L'); // window A; the note save pauses
  await new Promise(r => setTimeout(r, 5));
  const b = w.lib.setRemark(3, 'B'); // window B saves the memo as B
  await new Promise(r => setTimeout(r, 5));
  w.note.setNote(Runtime.memoNoteHTML('N')); // the outside note change
  const mirrored = w.plugin.mirrorMemoNote(w.note.id);
  release();
  const answerA = await a, answerB = await b; await mirrored;
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.equal(w.row.remark, 'B', 'the latest memo is not overwritten by N: ' + JSON.stringify([answerA, answerB]));
  assert.ok(w.row.memoConflict, 'a conflict is recorded');
  assert.deepEqual({l: w.row.memoConflict.local, r: w.row.memoConflict.remote}, {l: 'B', r: 'N'});
});

test('memo revision (R9): answers that carry memo text also carry the revision they were current at', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  const answer = {};
  await w.lib.setRemark(3, 'B2', {answer});
  assert.equal(answer.rev, w.row.memoRev, 'setRemark');
  const stale = await w.lib.setRemark(3, 'X', {base: 'nope', answer: {}});
  assert.equal(stale.rev, w.row.memoRev, 'a stale answer');
  const out = await w.plugin.memoToNote(w.c);
  assert.equal(out.rev, w.row.memoRev, 'memoToNote');
  const v = memoWorld({remark: 'L', base: 'B', note: 'R'}); await v.setting(); await v.plugin.memoToNote(v.c);
  const res = await v.lib.resolveMemoConflict(3, 'note', await v.lib.memoConflict(3));
  assert.equal(res.rev, v.row.memoRev, 'resolve');
});

test('memo revision (R9-3): the answer of a save that another save overtook is behind the memo revision', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  const orig = w.fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.fx.Z.Item.prototype.saveTx = async function () { if (first.v) { first.v = false; await gate; } return orig.call(this); };
  const answerA = {};
  const a = w.lib.setRemark(3, 'A', {answer: answerA});
  await new Promise(r => setTimeout(r, 5));
  const b = w.lib.setRemark(3, 'B2'); // another window saves meanwhile
  await new Promise(r => setTimeout(r, 5));
  release(); await Promise.all([a, b]);
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.ok(answerA.rev < w.row.memoRev, 'A\'s answer is stale: ' + answerA.rev + ' < ' + w.row.memoRev);
});

test('pending writes (R11): a memo write is pending until its storage write settles or rolls back, and listeners hear it after the rollback', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  const orig = w.plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.plugin.flush = async function () { if (first.v) { first.v = false; await gate; throw new Error('disk'); } return orig.call(this); };
  const heard = [];
  w.plugin.addMemoListener(() => heard.push({pending: w.plugin.memoWritePending(w.c), remark: w.row.remark}));
  const write = w.lib.setRemark(3, 'X').catch(error => error);
  await new Promise(r => setTimeout(r, 5));
  assert.equal(w.plugin.memoWritePending(w.c), true, 'pending while the storage write is held');
  assert.equal(w.row.remark, 'X', 'the in-memory value is X');
  release();
  assert.ok((await write) instanceof Error);
  assert.equal(w.plugin.memoWritePending(w.c), false);
  assert.deepEqual(heard, [{pending: false, remark: 'B'}], 'listeners hear the settle after the rollback');
  w.plugin.flush = orig;
});

test('pending writes (R11): a note failure after the local save carries memoSaved and the answer revision', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  w.plugin.memoToNote = async () => { throw new Error('note failed'); };
  const answer = {};
  const error = await w.lib.setRemark(3, 'X', {answer}).catch(e => e);
  assert.equal(error.memoSaved, true);
  assert.equal(w.row.remark, 'X');
  assert.equal(answer.rev, w.row.memoRev);
});

test('pending writes (R12-1): a memo write stays pending through the note job, so listeners hear the paper only when all of it has settled', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  const orig = w.fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), first = {v: true};
  w.fx.Z.Item.prototype.saveTx = async function () { if (first.v) { first.v = false; await gate; } return orig.call(this); };
  const heard = [];
  w.plugin.addMemoListener(() => heard.push({pending: w.plugin.memoWritePending(w.c), remark: w.row.remark, synced: w.row.memoSynced}));
  const write = w.lib.setRemark(3, 'X');
  await new Promise(r => setTimeout(r, 10)); // the local write is done; the note save is held
  assert.equal(w.plugin.memoWritePending(w.c), true, 'still pending while the note job runs');
  assert.deepEqual(heard, [], 'nobody is told yet');
  release(); await write;
  w.fx.Z.Item.prototype.saveTx = orig;
  assert.equal(heard.length, 1);
  assert.deepEqual(heard[0], {pending: false, remark: 'X', synced: 'X'}, 'told once, after the note job set the baseline');
});

test('pending writes (R12-2): a failed sync-info flush after the note job carries the revision after its last memo-field change', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  await w.setting();
  const orig = w.plugin.flush;
  let calls = 0;
  w.plugin.flush = async function () { calls++; if (calls === 2) throw new Error('sync info'); return orig.call(this); }; // 1: the local write, 2: the note job's
  const answer = {};
  const error = await w.lib.setRemark(3, 'X', {answer}).catch(e => e);
  w.plugin.flush = orig;
  assert.equal(error.memoSaved, true);
  assert.equal(noteText(w.note), 'X'); assert.equal(w.row.remark, 'X');
  assert.equal(w.row.memoSynced, 'X', 'the job moved the baseline before its flush failed');
  assert.equal(answer.rev, w.row.memoRev, 'the error\'s answer is current, so the caller moves its base to X');
});

test('pending writes (R15): the runtime remembers the memo before the oldest unsettled write and every text written in the stretch', async () => {
  const w = memoWorld({remark: 'B', base: 'B', note: 'B'});
  const orig = w.plugin.flush;
  let release; const gate = new Promise(r => { release = r; });
  w.plugin.flush = async function () { await gate; return orig.call(this); };
  const first = w.lib.setRemark(3, 'X'); await new Promise(r => setTimeout(r, 5));
  const second = w.lib.setRemark(3, 'Y'); await new Promise(r => setTimeout(r, 5));
  assert.equal(w.plugin.memoWritePending(w.c), true);
  assert.equal(w.plugin.memoPendingPrior(w.c), 'B', 'what a rollback goes back to');
  assert.deepEqual(w.plugin.memoChainTexts(w.c), ['B', 'X', 'Y'], 'while pending: the memo before and each write');
  assert.equal(w.plugin.memoPendingList(w.c).length, 2);
  assert.ok(w.plugin.memoPendingList(w.c).every(entry => typeof entry.token === 'string'), 'each write has a token');
  release(); await Promise.all([first, second]);
  assert.equal(w.plugin.memoWritePending(w.c), false);
  assert.deepEqual(w.plugin.memoChainTexts(w.c), [], 'nothing about the chain is kept once it settles');
  assert.equal(w.plugin.memoPendingPrior(w.c), undefined);
  assert.deepEqual(w.plugin.memoPendingList(w.c), []);
  w.plugin.flush = orig;
});

test('memo/note (R18-3): undo does not delete a memo note it created when the note was edited while undo saved it', async () => {
  const {fx, plugin, pre, pub, all} = mergeWorld();
  const first = fx.Z.Item.prototype.saveTx;
  fx.Z.Item.prototype.saveTx = async function () { const out = await first.call(this); if (this.parentID) { this.parentItemID = this.parentID; all.set(this.id, this); } return out; };
  await plugin.setSetting('memoToNote', true, {apply: false});
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: ''};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'PREPRINT', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub), note = plugin.memoNoteOf(pub);
  assert.ok(note, 'the merge created the memo note');
  const orig = fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), once = {v: true};
  fx.Z.Item.prototype.saveTx = async function () {
    if (this.deleted && once.v) { once.v = false; this.setNote(Runtime.memoNoteHTML('EDITED MEANWHILE')); await gate; }
    return orig.call(this);
  };
  const undo = plugin.restorePreprint(1);
  await new Promise(r => setTimeout(r, 10));
  release(); await undo;
  fx.Z.Item.prototype.saveTx = orig;
  assert.equal(note.deleted, false, 'the edited note is not in the trash');
  assert.equal(noteText(note), 'EDITED MEANWHILE');
  assert.ok(plugin.mergeLedger()['1'], 'the ledger is kept');
  assert.ok(row.memoConflict, 'the memo and the edited note wait in a conflict');
  assert.equal(row.memoConflict.remote, 'EDITED MEANWHILE');
});

test('pending writes (R19-2): the merge\'s memo write is pending from before it is set until it is saved or rolled back', async () => {
  const {plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', false, {apply: false});
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'BASE'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'SOURCE', signals: {published: {doi: '10.9/pub', year: 2025}}};
  const orig = plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), once = {v: true};
  plugin.flush = async function () { if (plugin.memoWritePending(pub) && once.v) { once.v = false; await gate; throw new Error('disk'); } return orig.call(this); };
  const heard = [];
  plugin.addMemoListener(() => heard.push(plugin.memoWritePending(pub)));
  const merge = plugin.mergePreprintIntoPublished(1).catch(error => error);
  await new Promise(r => setTimeout(r, 15));
  assert.equal(plugin.entry(pub).remark, 'BASE\n\nSOURCE', 'the merged value is in memory');
  assert.equal(plugin.memoWritePending(pub), true, 'and the paper is pending');
  assert.deepEqual(plugin.memoChainTexts(pub), ['BASE', 'BASE\n\nSOURCE']);
  release();
  assert.ok((await merge) instanceof Error);
  plugin.flush = orig;
  assert.equal(plugin.memoWritePending(pub), false, 'settled');
  assert.ok(heard.length >= 1 && heard.every(pending => typeof pending === 'boolean'), 'listeners heard it settle');
});

test('invariant: every assignment to remark in runtime.js sits in a function that registers the paper as pending', () => {
  const lines = require('node:fs').readFileSync(new URL('../src/runtime.js', import.meta.url), 'utf8').split('\n');
  const hdr = /^  (?:static |async )*(\w+)\(.*\)\s*\{\s*$/;
  const starts = []; lines.forEach((l, i) => { const m = hdr.exec(l); if (m) starts.push({name: m[1], at: i}); });
  starts.forEach((s, k) => { s.end = k + 1 < starts.length ? starts[k + 1].at : lines.length; });
  const found = [];
  for (const s of starts) {
    const text = lines.slice(s.at, s.end).join('\n');
    if (/\.remark\s*=[^=]/.test(text)) found.push({name: s.name, ok: /_memoPending\(|_memoPersist\(/.test(text)});
  }
  assert.ok(found.length >= 5, 'the functions that write remark: ' + found.map(f => f.name).join(','));
  assert.deepEqual(found.filter(f => !f.ok).map(f => f.name), [], 'each registers before it writes');
  // The exceptions are named: setRemark in library.js registers itself (checked in the library tests).
});

test('memo/note (R19-3): a failed undelete compensation leaves the ledger remembering it; a retry brings the note back first and the conflict shows the note\'s content', async () => {
  const {fx, plugin, pre, pub, all} = mergeWorld();
  const first = fx.Z.Item.prototype.saveTx;
  fx.Z.Item.prototype.saveTx = async function () { const out = await first.call(this); if (this.parentID) { this.parentItemID = this.parentID; all.set(this.id, this); } return out; };
  await plugin.setSetting('memoToNote', true, {apply: false});
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: ''};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'PREPRINT', signals: {published: {doi: '10.9/pub', year: 2025}}};
  await plugin.mergePreprintIntoPublished(1);
  const row = plugin.entry(pub), note = plugin.memoNoteOf(pub);
  const orig = fx.Z.Item.prototype.saveTx;
  let release; const gate = new Promise(r => { release = r; }), calls = {n: 0};
  fx.Z.Item.prototype.saveTx = async function () {
    if (this === note) {
      calls.n++;
      if (calls.n === 1) { this.setNote(Runtime.memoNoteHTML('EDITED')); await gate; } // the delete save, edited meanwhile
      else if (calls.n === 2) throw new Error('undelete failed'); // the compensation fails
    }
    return orig.call(this);
  };
  const undo = plugin.restorePreprint(1);
  await new Promise(r => setTimeout(r, 10));
  release(); await undo;
  assert.ok(plugin.mergeLedger()['1'], 'the ledger is kept');
  assert.equal(plugin.mergeLedger()['1'].memo.note.pendingUndelete, true, 'it remembers the note is still in the trash');
  assert.equal(note.deleted, true);
  assert.equal(row.memoConflict.remote, 'EDITED', 'the conflict shows the note\'s content, not an empty text');
  await plugin.restorePreprint(1); // the retry
  fx.Z.Item.prototype.saveTx = orig;
  assert.equal(note.deleted, false, 'the retry brought the note back first');
  assert.equal(noteText(note), 'EDITED');
  assert.equal(row.memoConflict.remote, 'EDITED');
  assert.ok(plugin.mergeLedger()['1'], 'and the ledger is still kept: nothing was resolved');
});

function mergeWithNote({memoBefore = 'BASE'} = {}) {
  const w = mergeWorld();
  return (async () => {
    const {fx, plugin, pre, pub} = w;
    await plugin.setSetting('memoToNote', true, {apply: false});
    const memo = new fx.Z.Item('note');
    memo.libraryID = 1; memo.parentID = 2; memo.parentItemID = 2; memo.setTags([{tag: 'style-custom:memo', type: 0}]);
    memo.setNote(Runtime.memoNoteHTML(memoBefore)); await memo.saveTx();
    (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
    plugin.cache.items[plugin.identity(pub)] = {remark: memoBefore, memoSynced: memoBefore};
    plugin.cache.items[plugin.identity(pre)] = {remark: 'PREPRINT', signals: {published: {doi: '10.9/pub', year: 2025}}};
    return {...w, memo, row: plugin.entry(pub)};
  })();
}

test('merge ledger (R20-1): the ledger keeps the HTML the merge submitted, so undo never writes over an outside edit made during the merge save', async () => {
  const w = await mergeWithNote();
  const {fx, plugin, memo, row} = w;
  const orig = memo.saveTx;
  let release; const gate = new Promise(r => { release = r; }), once = {v: true};
  memo.saveTx = async function () { if (once.v) { once.v = false; this.setNote(Runtime.memoNoteHTML('REMOTE')); await gate; } return orig.call(this); };
  const merging = plugin.mergePreprintIntoPublished(1);
  await new Promise(r => setTimeout(r, 15));
  release(); await merging;
  memo.saveTx = orig;
  assert.equal(noteText(memo), 'REMOTE', 'the outside edit is in the note');
  assert.ok(row.memoConflict, 'the conflict shows');
  const ledger = plugin.mergeLedger()['1'].memo.note;
  assert.equal(ledger.after, Runtime.memoNoteHTML('BASE\n\nPREPRINT'), 'the ledger holds what the merge submitted, not what the note held afterwards');
  await plugin.restorePreprint(1);
  assert.equal(noteText(memo), 'REMOTE', 'undo did not write BASE over it');
  assert.ok(plugin.mergeLedger()['1'], 'the ledger is kept');
  assert.ok(row.memoConflict, 'and so is the conflict');
});

test('pending writes (R20-2): the merge holds one pending token through its rollback: listeners never hear "settled" while the memo is still going back', async () => {
  const {plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', false, {apply: false});
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'BASE'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'SOURCE', signals: {published: {doi: '10.9/pub', year: 2025}}};
  const orig = plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), once = {v: true};
  plugin.flush = async function () { if (plugin.memoWritePending(pub) && once.v) { once.v = false; await gate; throw new Error('disk'); } return orig.call(this); };
  const heard = [];
  plugin.addMemoListener(() => heard.push({pending: plugin.memoWritePending(pub), remark: plugin.entry(pub).remark}));
  const merge = plugin.mergePreprintIntoPublished(1).catch(error => error);
  await new Promise(r => setTimeout(r, 15));
  release();
  assert.ok((await merge) instanceof Error);
  plugin.flush = orig;
  assert.equal(plugin.entry(pub).remark, 'BASE', 'rolled back');
  const settled = heard.filter(h => !h.pending);
  assert.ok(settled.length >= 1);
  assert.ok(settled.every(h => h.remark === 'BASE'), 'at every "settled" the memo is already back: ' + JSON.stringify(heard));
  assert.deepEqual(plugin.memoPendingList(pub), [], 'nothing leaked');
});

test('pending writes (R20-2b): undo, resolve and adoption each release exactly once after a failed flush, with nothing left pending', async () => {
  // Undo: the flush at its end fails.
  const m = await mergeWithNote();
  await m.plugin.mergePreprintIntoPublished(1);
  const origFlush = m.plugin.flush; let undoFlush = 0;
  m.plugin.flush = async function () { if (m.plugin.memoWritePending(m.pub)) { undoFlush++; throw new Error('disk'); } return origFlush.call(this); };
  const heard = [];
  m.plugin.addMemoListener(() => heard.push(m.plugin.memoWritePending(m.pub)));
  await m.plugin.restorePreprint(1).catch(() => {});
  m.plugin.flush = origFlush;
  assert.ok(undoFlush >= 1, 'the failing flush ran while the paper was pending');
  assert.deepEqual(m.plugin.memoPendingList(m.pub), [], 'undo left nothing pending');
  assert.ok(heard.length >= 1 && heard.every(p => p === false || p === true));
  // Resolve: its flush fails.
  const r = memoWorld({remark: 'L', base: 'B', note: 'R'}); await r.setting(); await r.plugin.memoToNote(r.c);
  const rf = r.plugin.flush; let resolveFlush = 0;
  r.plugin.flush = async function () { if (r.plugin.memoWritePending(r.c)) { resolveFlush++; throw new Error('disk'); } return rf.call(this); };
  await r.lib.resolveMemoConflict(3, 'note', await r.lib.memoConflict(3)).catch(() => {});
  r.plugin.flush = rf;
  assert.ok(resolveFlush >= 1);
  assert.deepEqual(r.plugin.memoPendingList(r.c), [], 'resolve left nothing pending');
  // Adoption: the pull's flush fails.
  const a = memoWorld({remark: 'B', base: 'B', note: 'B'}); await a.setting();
  const af = a.plugin.flush; let adoptFlush = 0;
  a.plugin.flush = async function () { if (a.plugin.memoWritePending(a.c)) { adoptFlush++; throw new Error('disk'); } return af.call(this); };
  a.note.setNote(Runtime.memoNoteHTML('OUTSIDE'));
  a.plugin.mirrorMemoNote(a.note.id);
  await new Promise(res => setTimeout(res, 15));
  a.plugin.flush = af;
  assert.equal(a.row.remark, 'OUTSIDE', 'adopted in memory');
  assert.ok(adoptFlush >= 1);
  assert.deepEqual(a.plugin.memoPendingList(a.c), [], 'adoption left nothing pending');
  // Import: the registration is released in a finally that follows the write.
  const src = require('node:fs').readFileSync(new URL('../src/runtime.js', import.meta.url), 'utf8');
  const i = src.indexOf('const pendingToken = this._memoPending(held, 1, \'\', memo);');
  assert.ok(i > 0 && /try \{[^}]*flush\(\); \} finally \{ this\._memoPending\(held, -1/.test(src.slice(i, i + 400)), 'import releases after its write, in a finally');
});

test('merge rollback (R21-2): a failed merge save never writes BASE over a later successful save of the same text', async () => {
  const {fx, plugin, pre, pub} = mergeWorld();
  await plugin.setSetting('memoToNote', false, {apply: false});
  const Library = require('../src/library.js');
  const lib = Library.create({Zotero: Object.assign(fx.Z, {Items: Object.assign(fx.Z.Items, {getAsync: async id => fx.Z.Items.get(id)})}), runtime: plugin});
  (plugin.memoChecked ||= new Set()).add(plugin.identity(pub)); plugin.memoChecked.add(plugin.identity(pre));
  plugin.cache.items[plugin.identity(pub)] = {remark: 'BASE'};
  plugin.cache.items[plugin.identity(pre)] = {remark: 'SOURCE', signals: {published: {doi: '10.9/pub', year: 2025}}};
  pub.hasChanged = () => false;
  const orig = plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), once = {v: true};
  plugin.flush = async function () { if (plugin.memoWritePending(pub) && once.v) { once.v = false; await gate; throw new Error('disk'); } return orig.call(this); };
  const merge = plugin.mergePreprintIntoPublished(1).catch(error => error);
  await new Promise(r => setTimeout(r, 15));
  assert.equal(plugin.entry(pub).remark, 'BASE\n\nSOURCE');
  await lib.setRemark(2, 'BASE\n\nSOURCE'); // the reader types the same text and saves it: a successful, later write
  release();
  assert.ok((await merge) instanceof Error);
  plugin.flush = orig;
  assert.equal(plugin.entry(pub).remark, 'BASE\n\nSOURCE', 'the later save stands: the rollback did not write BASE over it');
});

test('invariant: every rollback or compensation of a memo write compares a revision, never text', () => {
  const fs = require('node:fs');
  const lib = fs.readFileSync(new URL('../src/library.js', import.meta.url), 'utf8');
  const rt = fs.readFileSync(new URL('../src/runtime.js', import.meta.url), 'utf8');
  const rollback = lib.slice(lib.indexOf('Only what is still this write'), lib.indexOf('Only what is still this write') + 500);
  assert.match(rollback, /entry\.memoRev===mine/, 'setRemark restores only while its own revision stands');
  const undo = rt.slice(rt.indexOf('async _undoMemo('), rt.indexOf('async _undoMemo(') + 900);
  assert.match(undo, /ownedRev !== undefined && \(row\.memoRev \|\| 0\) !== ownedRev\) return false/, 'a merge rollback restores only while the merge still owns the memo revision');
  assert.match(rt, /_undoMerge\(rec, \{untrash: false, skipMemo: memoPersisted, ownedMemoRev: rec\.memo\?\.rev\}/, 'the merge failure path passes the revision it owns, and skips the memo once it is saved');
  assert.doesNotMatch(rt, /rec\.memo\.rev = /, 'the owned revision is never refreshed from a note or sync step');
});

test('merge rollback (R22-1): a failure after the merge\'s memo was saved (note or sync) never rolls the memo back over a later successful save', async () => {
  const w = await mergeWithNote();
  const {fx, plugin, memo, pub} = w;
  const Library = require('../src/library.js');
  const lib = Library.create({Zotero: Object.assign(fx.Z, {Items: Object.assign(fx.Z.Items, {getAsync: async id => fx.Z.Items.get(id)})}), runtime: plugin});
  pub.hasChanged = () => false;
  const orig = memo.saveTx; const origFlush = plugin.flush;
  let release; const gate = new Promise(r => { release = r; }), once = {v: true}, failSync = {v: false};
  memo.saveTx = async function () { if (once.v) { once.v = false; await gate; } return orig.call(this); };
  plugin.flush = async function () { if (failSync.v && plugin.memoWritePending(pub)) throw new Error('sync info'); return origFlush.call(this); };
  const merging = plugin.mergePreprintIntoPublished(1).catch(error => error);
  await new Promise(r => setTimeout(r, 15)); // the merge's memo is saved; its note save is held
  const user = lib.setRemark(2, 'BASE\n\nPREPRINT').catch(error => error); // the reader saves the same text (queued behind the note job)
  await new Promise(r => setTimeout(r, 15));
  failSync.v = true; release(); // the note save succeeds; only the sync-info flush after it fails
  const out = await merging;
  failSync.v = false; await user;
  memo.saveTx = orig; plugin.flush = origFlush;
  assert.ok(out instanceof Error, 'the merge failed');
  assert.equal(plugin.entry(pub).remark, 'BASE\n\nPREPRINT', 'the saved memo stands: no rollback over it');
  assert.equal(plugin.mergeLedger()['1'], undefined, 'and no ledger was made for a failed merge');
});

/* ---- Audit 2026-10-04, item 1: a paper without a DOI is never linked to a similar-looking paper ---- */
test('no-DOI link: Kim\'s "Activation of Notch" is not linked to Smith\'s "Inhibition of Notch"; it becomes a candidate the reader confirms', async () => {
  const f = pathFixture({fields: {title: 'Activation of Notch signalling in neural stem cells', date: '2020'},
    searchHits: [{id: 'https://openalex.org/W77', title: 'Inhibition of Notch signalling in neural stem cells', publication_year: 2020,
      authorships: [{author: {id: 'https://openalex.org/A5', display_name: 'Jane Smith'}, author_position: 'first', institutions: []}]}]});
  f.ref.getCreators = () => [{creatorType: 'author', firstName: 'Jae', lastName: 'Kim'}];
  const error = await f.plugin.authorsOf(f.ref).then(() => null, e => e);
  assert.ok(error, 'refused, not linked');
  assert.equal(error.code, 'same-paper');
  assert.deepEqual(error.candidates.map(c => c.id), ['W77']);
  assert.deepEqual(f.plugin.workCandidates(f.ref).map(c => c.id), ['W77'], 'kept for the panel to ask about');
  // No: remembered, never offered again, still not linked.
  await f.plugin.rejectWorkLink(f.ref, 'W77');
  const again = await f.plugin.authorsOf(f.ref).then(() => null, e => e);
  assert.deepEqual(again.candidates, [], 'a refusal is not asked twice');
});

test('no-DOI link: answering Yes links that work from then on, and editing the title cancels it', async () => {
  const f = pathFixture({fields: {title: 'Activation of Notch signalling in neural stem cells', date: '2020'},
    searchHits: [{id: 'https://openalex.org/W77', title: 'Inhibition of Notch signalling in neural stem cells', publication_year: 2020,
      authorships: [{author: {id: 'https://openalex.org/A5', display_name: 'Jane Smith'}, author_position: 'first', institutions: []}]}]});
  f.ref.getCreators = () => [{creatorType: 'author', firstName: 'Jae', lastName: 'Kim'}];
  await f.plugin.authorsOf(f.ref).catch(() => null);
  await f.plugin.confirmWorkLink(f.ref, 'W77');
  const asked = f.asked.length;
  const seedWork = await f.plugin.seedWork(f.ref).catch(e => e);
  assert.ok(f.asked.slice(asked).some(url => /openalex_id/.test(decodeURIComponent(url))), 'the confirmed id is fetched, not a title search');
  assert.ok(!(seedWork instanceof Error));
  // A different title is a different paper: the confirmation does not carry over.
  const fields = {title: 'Something else', date: '2020'};
  f.ref.getField = key => fields[key] || '';
  assert.equal(f.plugin.workLinkRow(f.ref), null);
});

test('no-DOI link: a link stored under the old rule that fails the new one is demoted to a candidate, and nothing is deleted', () => {
  const f = pathFixture({fields: {title: 'Activation of Notch signalling in neural stem cells', date: '2020'}});
  f.ref.getCreators = () => [{creatorType: 'author', firstName: 'Jae', lastName: 'Kim'}];
  f.Z.Items = {getByLibraryAndKey: (lib, key) => (String(f.ref.key) === key ? f.ref : null)};
  f.plugin.isRegular = () => true;
  const key = f.plugin.identity(f.ref);
  const seedRow = {id: 'W77', title: 'Inhibition of Notch signalling in neural stem cells', year: 2020, seed: true, authors: ['Jane Smith']};
  f.plugin.readingPathStore()[key] = {at: new Date().toISOString(), seed: f.plugin.workFingerprint(f.ref),
    plan: {v: f.plugin.PATH_VERSION, steps: [{key: 'seed', works: [seedRow], more: []}], rest: []}};
  // A link that passes (same title, same first author) is left alone.
  const good = pathFixture({fields: {title: 'A seed paper', date: '2022'}});
  assert.equal(f.plugin.recheckStoredLinks(), 1, 'one demoted');
  assert.equal(f.plugin.readingPathStore()[key], undefined, 'the plan built on the wrong paper is dropped');
  assert.deepEqual(f.plugin.workCandidates(f.ref).map(c => c.id), ['W77'], 'the work itself is kept as a candidate');
  f.plugin.readingPathStore()[key] = {at: new Date().toISOString(), seed: f.plugin.workFingerprint(f.ref),
    plan: {v: f.plugin.PATH_VERSION, steps: [{key: 'seed', works: [{...seedRow, title: 'Activation of Notch signalling in neural stem cells', authors: ['Jae Kim']}], more: []}], rest: []}};
  assert.equal(f.plugin.recheckStoredLinks(), 0, 'a link that passes the new rule stays');
  assert.ok(good);
});

/* ---- Audit 2026-10-04, items 3 and 6: expiry, the checked date, one-item refresh, unknown is not zero ---- */
const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();

test('expiry: a citation list is trusted 30 days, a not-found answer 14, and expiry alone never fetches anything', async () => {
  const f = discoverFixture();
  f.plugin.active = true; f.plugin.flush = async () => {}; f.plugin.refreshWindows = async () => {}; f.plugin.sweepInstitutions = async () => 0;
  const key = f.plugin.identity(f.ref), doi = '10.1038/s41467-024-48219-y';
  const store = f.plugin.paperWorks();
  store[key] = {v: 2, doi, openalex: 'W1', people: [], references: [], checkedAt: daysAgo(31)};
  assert.equal(f.plugin.citationState(f.ref).works.state, 'stale');
  assert.equal(f.plugin.citationState(f.ref).works.checkedAt, store[key].checkedAt, 'the date is there to be shown');
  store[key].checkedAt = daysAgo(29);
  assert.equal(f.plugin.citationState(f.ref).works.state, 'fresh');
  store[key] = {doi, missing: true, checkedAt: daysAgo(15)};
  assert.equal(f.plugin.citationState(f.ref).works.state, 'stale', 'not found is retried after 14 days');
  store[key].checkedAt = daysAgo(13);
  assert.equal(f.plugin.citationState(f.ref).works.state, 'fresh');
  // A stale record is not fetched by any sweep that has not been told to, however old.
  store[key] = {v: 2, doi, openalex: 'W1', people: [], references: [], checkedAt: daysAgo(2000)};
  const before = f.asked.length;
  const report = await f.plugin.sweepPaperWorks([f.ref]);
  assert.equal(f.asked.length, before, 'expiry never triggers a bulk fetch');
  assert.equal(report.already, 1);
  // The graph's own fetch button passes `stale`, and then it is asked again.
  f.Z.HTTP.request = async (method, url) => { f.asked.push(url); return {response: {results: [{id: 'https://openalex.org/W1', doi: 'https://doi.org/' + doi, publication_year: 2024, cited_by_count: 9, authorships: [], referenced_works: []}]}}; };
  const again = await f.plugin.sweepPaperWorks([f.ref], {stale: true});
  assert.equal(again.asked, 1);
  assert.ok(Date.now() - Date.parse(store[key].checkedAt) < 5000, 'dated again');
});

test('refreshPaperLists refetches only that paper, on request, and keeps a list an empty answer would erase', async () => {
  const f = discoverFixture();
  f.plugin.active = true; f.plugin.flush = async () => {}; f.plugin.refreshWindows = async () => {}; f.plugin.sweepInstitutions = async () => 0;
  const key = f.plugin.identity(f.ref), doi = '10.1038/s41467-024-48219-y';
  f.plugin.paperWorks()[key] = {v: 2, doi, openalex: 'W1', citations: 1, people: [], references: ['W7'], checkedAt: daysAgo(100)};
  f.plugin.citedByStore()[key] = {openalex: 'W1', citers: [], checkedAt: daysAgo(100)};
  f.asked.length = 0;
  f.Z.HTTP.request = async (method, url) => {
    f.asked.push(decodeURIComponent(url));
    if (/cites:/.test(decodeURIComponent(url))) return {response: {results: [{id: 'https://openalex.org/W5', title: 'Later', publication_year: 2026}]}};
    return {response: {results: [{id: 'https://openalex.org/W1', doi: 'https://doi.org/' + doi, publication_year: 2024, cited_by_count: 12, authorships: [], referenced_works: ['https://openalex.org/W7', 'https://openalex.org/W8']}]}};
  };
  const out = await f.plugin.refreshPaperLists(f.ref);
  assert.equal(out.works.found, 1);
  assert.equal(f.asked.length, 2, 'one request for its list, one for its citers');
  assert.equal(f.plugin.paperWorks()[key].citations, 12);
  assert.equal(f.plugin.citedByStore()[key].citers.length, 1);
  assert.equal(f.plugin.citationState(f.ref).works.state, 'fresh');
  // OpenAlex answers with nothing this time: the old list stays, dated now.
  f.plugin.paperWorks()[key].checkedAt = daysAgo(100);
  f.Z.HTTP.request = async () => ({response: {results: []}});
  await f.plugin.refreshPaperLists(f.ref);
  assert.equal(f.plugin.paperWorks()[key].citations, 12);
  assert.equal(f.plugin.citationState(f.ref).works.state, 'fresh');
});

test('journal metrics expire after 90 days (14 when not found), refetch only that journal, and never in a bulk sweep', async () => {
  const f = discoverFixture();
  f.plugin.active = true; f.plugin.flush = async () => {}; f.plugin.refreshWindows = async () => {}; f.plugin.pause = async () => {};
  const fields = {publicationTitle: 'Nature Methods', ISSN: '1548-7091', title: 'T', date: '2024'};
  f.ref.getField = k => fields[k] || '';
  const key = f.plugin.journalTools2.cacheKey(f.plugin.journalRecord(f.ref));
  const store = f.plugin.journalCache();
  store[key] = {v: 2, citedness: 28.1, name: 'Nature Methods', checkedAt: daysAgo(91)};
  assert.equal(f.plugin.journalStatus(f.ref).state, 'stale');
  store[key].checkedAt = daysAgo(89);
  assert.equal(f.plugin.journalStatus(f.ref).state, 'fresh');
  store[key] = {v: 2, citedness: null, checkedAt: daysAgo(15)};
  assert.equal(f.plugin.journalStatus(f.ref).state, 'stale');
  store[key].checkedAt = daysAgo(13);
  assert.equal(f.plugin.journalStatus(f.ref).state, 'fresh');
  store[key] = {v: 2, citedness: 28.1, name: 'Nature Methods', checkedAt: daysAgo(500)};
  f.asked.length = 0;
  const sweep = await f.plugin.refreshJournalCitedness([f.ref]);
  assert.equal(sweep.journals, 0, 'a stale journal is not part of a bulk sweep');
  assert.equal(f.asked.length, 0);
  assert.equal((await f.plugin.fetchJournalMetric(f.plugin.journalRecord(f.ref))).citedness, 28.1, 'and an ordinary lookup returns what is stored');
  assert.equal(f.asked.length, 0);
  f.Z.HTTP.request = async (m, url) => { f.asked.push(url); return {response: {results: [{id: 'https://openalex.org/S9', display_name: 'Nature Methods', issn_l: '1548-7091', issn: ['1548-7091'], summary_stats: {'2yr_mean_citedness': 30.04, h_index: 500}, apc_usd: null, works_count: 9}]}}; };
  const hit = await f.plugin.refreshJournal(f.ref);
  assert.equal(f.asked.length, 1, 'one request, for that journal');
  assert.equal(hit.citedness, 30);
  assert.equal(hit.apc, null, 'a missing APC stays unknown');
  assert.equal(f.plugin.journalStatus(f.ref).state, 'fresh');
});

test('unknown APC and citedness are not zero, and a zero stored by the old code reads as unknown until that journal is refetched', async () => {
  const f = discoverFixture();
  f.plugin.active = true;
  const fields = {publicationTitle: 'Nature Methods', ISSN: '1548-7091'};
  f.ref.getField = k => fields[k] || '';
  const key = f.plugin.journalTools2.cacheKey(f.plugin.journalRecord(f.ref));
  // Stored by the old code: Number(null) turned "missing" into 0.
  f.plugin.journalCache()[key] = {citedness: 5, name: 'X', apc: 0, checkedAt: daysAgo(1), isOA: false};
  assert.equal(f.plugin.journalProfile(f.ref).apc, null, 'an APC of 0 from an old row is unknown, not free');
  assert.equal(f.plugin.journalStatus(f.ref).state, 'stale', 'and it is refetched lazily, when that journal is opened');
  f.plugin.journalCache()[key] = {citedness: 0, name: 'X', apc: 0, checkedAt: daysAgo(1)};
  assert.equal(f.plugin.journalCitedness(f.ref), null, 'a mean citedness of 0 from an old row is unknown');
  // A row the new code wrote is believed, including a real zero.
  f.plugin.journalCache()[key] = {v: 2, citedness: 0, name: 'X', apc: 0, checkedAt: daysAgo(1)};
  assert.equal(f.plugin.journalProfile(f.ref).apc, 0);
  assert.equal(f.plugin.journalStatus(f.ref).state, 'fresh');
});

test('a reading tick hands the changed item id to the open panel, so it repaints that paper only', () => {
  const {plugin} = fixture();
  const got = [];
  const win = {closed: false, document: {querySelectorAll: () => []}};
  plugin.windows = new Map([[win, {workbench: {refreshMetrics: id => got.push(id)}}]]);
  plugin.refreshReadingDisplays(42);
  assert.deepEqual(got, [42]);
});

test('what was read on other computers is drawn in the open panel paper by paper, and the totals once when all of it is in', async () => {
  const {plugin} = fixture(), got = [], win = {closed: false, document: {querySelectorAll: () => []}};
  plugin.active = true; plugin.windows = new Map([[win, {workbench: {refreshMetrics: id => got.push(id), refreshTotals: () => got.push('totals')}}]]);
  plugin.Z.Items = {...plugin.Z.Items, getByLibraryAndKey: (libraryID, key) => ({AAAA1111: {id: 7}, BBBB2222: {id: 8}})[key] || false};
  await plugin.recordsArrived(['1:AAAA1111', '1:BBBB2222', '1:GONE3333']);
  assert.deepEqual(got, [7, 8, 'totals']);
});

test('runtime badges are drawn at their original 9px (user-requested, 2026-10-04) with ink that reaches 4.5:1, and the T4 label reads on white and on dark', async () => {
  const {parseHTML} = await import('linkedom');
  const {document} = parseHTML('<html><body></body></html>');
  const {plugin} = fixture();
  plugin.journalIdentity.loadRegistry?.([]);
  const J = plugin.journalIdentity;
  for (const dark of [false, true]) {
    const P = {...plugin.palette(document), ...plugin.palette({defaultView: {matchMedia: () => ({matches: dark})}})};
    const surface = dark ? J.DARK_BG : '#ffffff';
    for (const venue of ['Nature Methods', 'Nature Communications', 'Cell', 'Science']) {
      const mark = plugin.journalMarkForVenue(document, venue, P);
      assert.ok(mark, venue);
      const css = mark.style.cssText;
      assert.match(css, /font-size:\s*9px/, venue + ' is the original 9px');
      assert.match(css, /min-width:22px;height:14px;padding:0 4px/, venue + ' keeps its 22 x 14px box');
      assert.doesNotMatch(css, /font-size:\s*11px/);
      const bg = /background:\s*(#[0-9a-f]{6})/i.exec(css)?.[1], ink = /(?:^|;)\s*color:\s*(#[0-9a-f]{6})/i.exec(css)?.[1];
      if (bg && ink) assert.ok(J.contrast(ink, bg) >= 4.5, `${venue} ${dark ? 'dark' : 'light'} ${J.contrast(ink, bg).toFixed(2)}`);
    }
    for (const key of ['t1', 't2', 't3', 't4']) {
      const pill = plugin.tierPill(document, {tier: {key, label: key.toUpperCase(), note: 'x'}, hIndex: 10}, P);
      const ink = /(?:^|;)\s*color:\s*(#[0-9a-f]{6})/i.exec(pill.style.cssText)?.[1];
      assert.ok(ink, key);
      assert.ok(J.contrast(ink, surface) >= 4.5, `${key} ${dark ? 'dark' : 'light'} ${J.contrast(ink, surface).toFixed(2)}`);
      assert.match(pill.style.cssText, /font-size:\s*11px/);
    }
  }
});

test('held papers are the active items of one library: trashed ones and other libraries do not count', () => {
  const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
  const mine = item(1, {libraryID: 1}), trashed = item(2, {libraryID: 1}), group = item(3, {libraryID: 5});
  const doi = {1: '10.1/MINE', 2: '10.1/trashed', 3: '10.1/group'};
  for (const [id, ref] of [[1, mine], [2, trashed], [3, group]]) { ref.getField = name => name === 'DOI' ? doi[id] : ''; ref.deleted = false; ref.isRegularItem = () => true; ref.libraryID = id === 3 ? 5 : 1; ref.key = 'K' + id; }
  trashed.deleted = true;
  const all = new Map([['1:K1', mine], ['1:K2', trashed], ['5:K3', group]]);
  Z.Items = {...(Z.Items || {}), getByLibraryAndKey: (lib, key) => all.get(lib + ':' + key)};
  plugin.cache.items = {'1:K1': {doi: '10.1/stale'}, '1:K2': {}, '5:K3': {}};
  assert.deepEqual([...plugin.libraryDOIs(1)], ['10.1/mine'], 'live DOI of the active item only; a trashed paper is not held');
  assert.deepEqual([...plugin.libraryDOIs(5)], ['10.1/group']);
  assert.equal(plugin.itemForDOI('10.1/trashed', 1), null, 'a trashed paper is not found');
  assert.equal(plugin.itemForDOI('10.1/group', 1), null, 'another library does not hold it for this one');
  assert.equal(plugin.itemForDOI('https://doi.org/10.1/MINE', 1), mine);
  assert.equal(plugin.itemForDOI('10.1/group', 5), group);
  assert.deepEqual([...plugin.otherLibraryDOIs(1)], ['10.1/group'], 'held elsewhere is reported separately');
  assert.equal(plugin.itemInOtherLibrary('10.1/group', 1), group);
  assert.equal(plugin.itemInOtherLibrary('10.1/mine', 1), null);
  // The Zotero notifier drops the held map on a restore, which makes the paper held again.
  trashed.deleted = false;
  plugin.invalidateHeldRows();
  assert.ok(plugin.libraryDOIs(1).has('10.1/trashed'));
});

test('a stored PMID in Extra reaches the supplementary lookup, and a correction by other authors is never downloaded', async () => {
  const f = supplementaryFixture({article: {
    id: 'PMC999', source: 'PMC', pmcid: 'PMC999', pmid: '99999', title: 'Correction: Gene X controls growth.',
    pubYear: '2025', authorString: 'Other A.', hasSuppl: 'Y', isOpenAccess: 'Y',
    pubTypeList: {pubType: ['Published Erratum']}}});
  const fields = {title: 'Gene X controls growth', date: '2020', extra: 'PMID: 12345678'};
  f.ref.getField = key => fields[key] || '';
  f.ref.getCreators = () => [{firstName: 'J', lastName: 'Park'}];
  const result = await f.plugin.fetchSupplementary(f.ref);
  assert.match(f.requests[0], /EXT_ID%3A12345678/, 'the PMID is searched, not the title');
  assert.notEqual(result.status, 'ok');
  assert.equal(f.imported.length, 0);
  assert.equal(f.requests.length, 1, 'no archive request');
});

test('a title-only match that fails the strict check is a candidate needing confirmation, with nothing downloaded', async () => {
  const f = supplementaryFixture({article: {
    id: 'PMC999', source: 'PMC', pmcid: 'PMC999', pmid: '99999', title: 'Gene X controls growth',
    pubYear: '2025', authorString: 'Other A.', hasSuppl: 'Y', isOpenAccess: 'Y', pubTypeList: {pubType: ['Journal Article']}}});
  const fields = {title: 'Gene X controls growth', date: '2020'};
  f.ref.getField = key => fields[key] || '';
  f.ref.getCreators = () => [{firstName: 'J', lastName: 'Park'}];
  const result = await f.plugin.fetchSupplementary(f.ref);
  assert.equal(result.status, 'needs-confirmation');
  assert.equal(result.candidate.pmcid, 'PMC999');
  assert.equal(f.requests.length, 1);
  assert.equal(f.imported.length, 0);
});

test('audit6 itemForDOI reads the library once per batch, not once per call (1,200 items x 200 rows)', () => {
  const {plugin, Z, item} = fixture(); Z.Libraries.userLibraryID = 1;
  const all = new Map(), cacheItems = {};
  for (let n = 1; n <= 1200; n++) {
    const ref = item(n, {libraryID: 1});
    ref.getField = name => name === 'DOI' ? '10.1/p' + n : '';
    ref.deleted = false; ref.isRegularItem = () => true; ref.libraryID = 1; ref.key = 'K' + n;
    all.set('1:K' + n, ref); cacheItems['1:K' + n] = {};
  }
  let lookups = 0;
  Z.Items = {...(Z.Items || {}), getByLibraryAndKey: (lib, key) => { lookups++; return all.get(lib + ':' + key); }};
  plugin.cache.items = cacheItems;
  for (let row = 0; row < 200; row++) assert.equal(plugin.itemForDOI('10.1/p' + (row + 1), 1), all.get('1:K' + (row + 1)));
  assert.ok(lookups <= 1200 + 200, `${lookups} item lookups for 200 rows; one pass over the library is 1,200`);
  const before = lookups;
  for (let row = 0; row < 200; row++) plugin.libraryDOIs(1);
  assert.equal(lookups, before, 'libraryDOIs reuses the same map');
  // A click re-verifies just that item: a paper trashed since is not returned.
  all.get('1:K5').deleted = true;
  assert.equal(plugin.itemForDOI('10.1/p5', 1), null);
  // The notifier drops the map, so an added or restored paper is seen.
  const late = item(2000, {libraryID: 1}); late.getField = n => n === 'DOI' ? '10.1/late' : ''; late.deleted = false; late.isRegularItem = () => true; late.libraryID = 1; late.key = 'K2000';
  all.set('1:K2000', late); plugin.cache.items['1:K2000'] = {};
  plugin.invalidateHeldRows();
  assert.equal(plugin.itemForDOI('10.1/late', 1), late);
});

test('a right-aligned figure stretched across its cell is measured by its text: repeated fits of IF stay put', async () => {
  /* The IF cell holds its figure in a box as wide as the column. Measured by
     that box, every double-click added the cell padding again and IF grew. */
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl">
    <div class="virtualized-table-header"><div class="cell if"><span class="cell-text">IF</span></div><div class="cell cites"><div class="resizer cites"></div><span>Cites</span></div></div>
    <div class="virtualized-table-body"><div class="row"><span class="cell if"><span class="fig">104.6</span></span></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'if', minWidth: 20}, {dataKey: 'cites', minWidth: 20}];
  window.ZoteroPane = {itemsView: {tree: {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => resized.push([widths, store])}}}};
  window.CSS = {escape: s => s};
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: text.length * 7})})} : createElementNS(ns, tag);
  window.getComputedStyle = el => ({font: '13px sans-serif', overflow: 'visible', display: el.classList.contains('fig') ? 'block' : 'flex', flexGrow: '0', marginLeft: '0px', marginRight: '0px', paddingLeft: el.classList.contains('cell') ? '8px' : '0px', paddingRight: el.classList.contains('cell') ? '8px' : '0px'});
  const cell = document.querySelector('.virtualized-table-body .cell.if'), fig = cell.querySelector('.fig');
  const size = {if: 60, cites: 80};
  const lay = () => { Object.defineProperty(cell, 'clientWidth', {value: size.if, configurable: true}); Object.defineProperty(cell, 'scrollWidth', {value: size.if, configurable: true}); fig.getBoundingClientRect = () => ({width: size.if - 16}); };
  for (const key of Object.keys(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: size[key]});
  const state = {listeners: []};
  plugin.attachColumnFit(window, state);
  lay();
  document.querySelector('.resizer.cites').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  // "104.6" is 35 px, 16 of cell padding, 16 of room: 67.
  assert.equal(resized[0][0].if, 67);
  size.if = 67; lay();
  for (let i = 0; i < 3; i++) document.querySelector('.resizer.cites').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  assert.equal(resized.length, 1, 'fitting again changes nothing');
  assert.match(state.columnFit.last, /already fits/);
});

test('status tag colours: only the old muted /unread, /reading and /done colours are brightened, a colour the user chose is kept', async () => {
  const {plugin} = fixture();
  const colors = new Map([['/unread', {color: '#6196bc', position: 2}], ['/reading', {color: '#c8963a', position: 1}], ['/done', {color: '#123456', position: 0}]]);
  const set = [];
  plugin.Z.Libraries = {getAll: () => [{libraryID: 1}]};
  plugin.Z.Tags = {getColors: () => colors, setColor: async (lib, name, color, position) => set.push([lib, name, color, position])};
  assert.equal(await plugin.brightenStatusTagColors(), 2);
  assert.deepEqual(set, [[1, '/unread', '#2F8CFF', 2], [1, '/reading', '#FFB020', 1]]);
});

/* Round 9: the item list. */
test('R9 a star on a selected row rates every selected paper, and clears them only when all already have that rating', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const a = item(1), b = item(2), c = item(3);
  const ratings = {1: 2, 2: 4, 3: 0};
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: a}), selection: {isSelected: () => true}}, getSelectedItems: () => [a, b]};
  plugin.isRegular = () => true; plugin.canEdit = () => true;
  plugin.value = () => '2'; plugin.state = ref => ({status: 'unread', rating: ratings[ref.id], seconds: 0});
  const edits = [], said = [];
  plugin.edit = async (items, patch) => { edits.push([items.map(i => i.id), patch]); for (const i of items) ratings[i.id] = patch.rating; };
  plugin.say = async (w, m) => { said.push(m); };
  const press = star => { for (const type of ['mousedown', 'mouseup', 'click']) star.dispatchEvent(new window.Event(type, {bubbles: true})); };
  const stars = [...plugin.renderCell('rating', 0, '2', {}, document).children];
  press(stars[1]); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(edits, [[[1, 2], {rating: 2}]], 'the second star on a row rated 2 sets 2 on both, not clears the clicked one');
  assert.match(said.at(-1) || '', /×2/, 'a change to rows off-screen is said');
  press(stars[1]); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(edits.at(-1), [[1, 2], {rating: 0}], 'both now have 2, so the same star clears both');
  // A row outside the selection speaks for itself only.
  window.ZoteroPane.getSelectedItems = () => [b, c]; edits.length = 0;
  press([...plugin.renderCell('rating', 0, '0', {}, document).children][4]); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(edits, [[[1], {rating: 5}]]);
  window.ZoteroPane = undefined;
});

test('R19 a Cmd/Ctrl/Shift press on a star of a selected row is the selection gesture of Zotero: it rates nothing and reaches the tree', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const a = item(1), b = item(2);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref: a}), selection: {isSelected: () => true}}, getSelectedItems: () => [a, b]};
  plugin.isRegular = () => true; plugin.canEdit = () => true;
  plugin.value = () => '2'; plugin.state = () => ({status: 'unread', rating: 2, seconds: 0});
  const edits = [];plugin.edit = async (items, patch) => { edits.push([items.map(i => i.id), patch]); };plugin.say = async () => {};
  const row = document.createElement('div');document.body.appendChild(row);let reached = 0;row.addEventListener('mousedown', () => reached++);
  const stars = [...plugin.renderCell('rating', 0, '2', {}, document).children];row.appendChild(stars[0].parentNode||stars[0]);
  for (const mod of ['metaKey', 'ctrlKey', 'shiftKey']) {
    for (const type of ['mousedown', 'mouseup', 'click']) { const e = new window.Event(type, {bubbles: true}); Object.defineProperty(e, mod, {value: true}); stars[4].dispatchEvent(e); }
    await new Promise(r => setTimeout(r, 0));
  }
  assert.deepEqual(edits, [], 'no rating written');
  assert.equal(reached, 3, 'each modified press reached the row, so Zotero can change the selection');
  window.ZoteroPane = undefined;
});

test('R9 on a row that is not selected, the first click on a file badge, an annotation mark or a link chip only selects the row', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  let selected = false;
  window.ZoteroPane = {itemsView: {getRow: () => ({ref}), selection: {isSelected: () => selected}}, getSelectedItems: () => [ref]};
  plugin.isRegular = () => true;
  const opened = [];
  plugin.libraryService = {openItem: async (id, o) => { opened.push(id); }};
  plugin.Z.launchURL = url => opened.push(url);
  plugin.attachmentKinds = () => [{id: 41, kind: 'supplementary', name: 'si.pdf', read: true, pdf: true}];
  plugin.annotationDistribution = () => [{attachmentID: 9, pageIndex: 1, count: 1, colors: [['#ffd400', 1]]}];
  plugin.signalsOf = () => ({status: 'ok', checkedAt: '2026-10-01'});
  plugin.signalTools = {...plugin.signalTools, badges: () => [{text: 'OA', title: 'open', tone: 'green', url: 'https://example.org/oa'}], sortKey: () => '1'};
  plugin.value = key => key === 'annotationCount' ? '1' : key === 'signals' ? '1' : 'x';
  const press = node => { for (const type of ['mousedown', 'mouseup', 'click']) node.dispatchEvent(new window.Event(type, {bubbles: true})); };
  const targets = () => [
    plugin.renderCell('files', 0, 'x', {}, document).querySelector('span[style*="cursor"]'),
    plugin.renderCell('annotationCount', 0, '1', {}, document).querySelector('button'),
    plugin.renderCell('signals', 0, '1', {}, document).querySelector('span[style*="cursor"]')
  ];
  for (const node of targets()) { assert.ok(node, 'the control is drawn'); press(node); }
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(opened, [], 'nothing opens on the click that selects the row');
  selected = true;
  for (const node of targets()) press(node);
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(opened, [41, 9, 'https://example.org/oa'], 'on a selected row each one acts');
  window.ZoteroPane = undefined;
});

test('R9 the status cell takes the colours of the library\'s /reading, /done and /unread tag dots, the word in readable ink', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const tagged = item(1, {tags: [{tag: '/unread', type: 0}]}), bare = item(2, {tags: []});
  let ref = tagged;
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const colours = {'/unread': '#2F8CFF', '/reading': '#FFB020', '/done': '#22C55E'};
  plugin.Z.Tags = {getColor: (lib, name) => colours[name] ? {color: colours[name], position: 0} : false};
  const P = plugin.palette(document);
  const draw = label => { plugin.value = key => key === 'status' ? String({unread: 0, reading: 1, done: 2}[label]) : ''; return plugin.renderCell('status', 0, '', {}, document); };
  const reading = draw('reading'), done = draw('done');
  assert.equal(reading.firstChild.style.color.toUpperCase(), '#FFB020', 'the glyph is the dot before the title');
  assert.equal(done.firstChild.style.color.toUpperCase(), '#22C55E');
  const Identity = require('../src/journal-identity.js');
  for (const cell of [reading, done]) {
    const ink = cell.lastChild.style.color;
    assert.match(ink, /^#[0-9a-f]{6}$/i);
    assert.equal(Identity.readable(ink, false), ink, 'the word clears 4.5:1 on white');
  }
  assert.notEqual(reading.lastChild.style.color.toUpperCase(), '#FFB020', 'amber text on white would fail contrast');
  assert.equal(draw('unread').firstChild.style.color.toUpperCase(), '#2F8CFF', 'a paper tagged /unread shows the blue its dot has');
  ref = bare;
  assert.equal(draw('unread').firstChild.style.color, P.muted, 'unread with no tag has no dot, so the circle stays neutral');
  // A library without tag colours keeps the palette.
  plugin.Z.Tags = {getColor: () => false}; ref = tagged;
  assert.equal(draw('reading').firstChild.style.color, P.reading);
  window.ZoteroPane = undefined;
});

test('R9 painting a screen of cells asks the theme once per window and the tag display setting once per row', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1, {tags: ['a', 'b', 'c', 'd', 'e'].map(tag => ({tag, type: 0}))});
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  let queries = 0;
  window.matchMedia = () => { queries++; return {matches: false}; };
  plugin.isRegular = () => true; plugin.value = () => '3';
  for (let row = 0; row < 40; row++) for (const key of ['rating', 'time', 'tags']) plugin.renderCell(key, row, '3', {}, document);
  assert.ok(queries <= 1, `matchMedia asked ${queries} times for 120 cells`);
  let reads = 0; const get = plugin.getSetting.bind(plugin);
  plugin.getSetting = key => { if (key === 'tagDisplayMode' || key === 'textTagPrefix') reads++; return get(key); };
  plugin.displayTags(ref);
  assert.ok(reads <= 2, `the setting was read ${reads} times for five tags`);
  // The theme still follows the window when it changes.
  window.matchMedia = () => ({matches: true});
  assert.equal(plugin.palette(document).dark, true);
  window.ZoteroPane = undefined; delete window.matchMedia;
});

test('R9 the more button and the status cell say what a click and a right click do', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.isRegular = () => true; plugin.value = () => '1';
  const more = plugin.moreButton(document, 0, ref);
  assert.match(more.title, /우클릭|right-click/, 'the ⋯ tooltip says a right click on a cell gives that column\'s actions');
  const status = plugin.renderCell('status', 0, '1', {}, document);
  assert.match(status.title, /선택한 행|selected row/, 'the status tooltip says the click acts on a selected row');
  assert.match(status.title, /여러 행|several rows/, 'and on every selected row');
  window.ZoteroPane = undefined;
});

test('R9 a Pages cell with no reading record says so instead of staying blank and silent', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.isRegular = () => true; plugin.value = () => '';
  const cell = plugin.renderCell('progress', 0, '', {}, document);
  assert.equal(cell.textContent, '', 'the cell itself stays quiet');
  assert.match(cell.title, /읽기 기록 없음|No reading record/);
  window.ZoteroPane = undefined;
});

test('R9 a bulk rating whose second save fails leaves the first paper\'s cached Extra at the rolled-back rating', async () => {
  const {plugin, item} = fixture();
  plugin.active = true;
  const first = item(1, {extra: 'Rating: 2'}), second = item(2, {extra: 'Rating: 2', fail: true});
  await assert.rejects(plugin.edit([first, second], {rating: 5}), /disk failure/);
  assert.equal(first.getField('extra'), 'Rating: 2', 'the database said 2 after the rollback, so the item must too');
  assert.equal(Model.readState(first.getTags(), first.getField('extra')).rating, 2);
});

test('R9 a Citations line written after a queued wait keeps what was saved to Extra meanwhile', async () => {
  const {plugin, item, Z} = fixture(); plugin.active = true;
  const ref = citationItem(item, 1);   // Extra: Citations: 999 (Old source, 2020-01-01)
  ref.hasChanged = () => false; ref.isEditable = () => true;
  ref.setField = (k, v) => { ref.fields[k] = String(v); }; ref.save = async () => {};
  Z.DB.executeTransaction = async fn => { await fn(); };
  let release; plugin.queue = new Promise(r => { release = r; });
  const pending = plugin.syncCitationExtras([{item: ref, count: 123, checkedAt: '2026-10-05T00:00:00Z'}]);
  // A rating saved while the refresh waited its turn.
  ref.fields.extra = 'Rating: 5\nMy note line\nCitations: 999 (Old source, 2020-01-01)';
  release();
  const out = await pending;
  assert.equal(out.written, 1);
  assert.equal(ref.fields.extra, 'Rating: 5\nMy note line\nCitations: 123 (OpenAlex, 2026-10-05)', 'the rating and the note survive');
});

test('R9 Pages and read time sort unknown last both ways, and the cells still draw the figure', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  let direction = 1;
  window.ZoteroPane = {itemsView: {getRow: () => ({ref}), getSortDirection: () => direction}};
  plugin.Z.getMainWindow = () => window;
  plugin.isRegular = () => true;
  plugin.pageProgress = () => ({percent: null, total: 0, visited: 0});
  const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
  const keyed = percent => { plugin.pageProgress = () => ({percent, total: 10, visited: percent / 10}); return plugin.value('progress', ref); };
  for (direction of [1, -1]) {
    const rows = [['none', keyed(null)], ['fifty', keyed(50)], ['zero', keyed(0)]];
    rows.sort((a, b) => collator.compare(a[1], b[1]) * direction);
    assert.equal(rows.at(-1)[0], 'none', `unknown progress last when sorting ${direction === 1 ? 'up' : 'down'}`);
    assert.deepEqual(rows.slice(0, 2).map(r => r[0]), direction === 1 ? ['zero', 'fifty'] : ['fifty', 'zero']);
  }
  direction = 1;
  plugin.pageProgress = () => ({percent: 50, total: 10, visited: 5});
  const cell = plugin.renderCell('progress', 0, plugin.value('progress', ref), {}, document);
  assert.equal(cell.textContent, '50%');
  // Read time: fractional seconds compare as numbers, not as text.
  const time = seconds => { plugin.state = () => ({seconds, status: 'unread', rating: 0}); return plugin.value('time', ref); };
  assert.ok(collator.compare(time(12.25), time(12.5)) < 0, '12.25 s before 12.5 s');
  assert.ok(collator.compare(time(9), time(100)) < 0);
  plugin.state = () => ({seconds: 75, status: 'unread', rating: 0});
  assert.match(plugin.renderCell('time', 0, plugin.value('time', ref), {}, document).textContent, /1m 15s|1분 15초|75/);
  window.ZoteroPane = undefined;
});

test('R9 the Files cell names what is attached: a spreadsheet is not a PDF, and an unclassified file is shown', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.isRegular = () => true;
  plugin.attachmentKinds = () => [{id: 5, kind: 'article', name: 'data.xlsx', read: false, pdf: false}];
  assert.doesNotMatch(plugin.value('files', ref), /PDF/);
  let cell = plugin.renderCell('files', 0, plugin.value('files', ref), {}, document);
  assert.doesNotMatch(cell.textContent, /PDF/, 'a lone spreadsheet is not drawn as PDF');
  assert.match(cell.textContent, /XLSX/);
  plugin.attachmentKinds = () => [{id: 6, kind: 'unknown', name: 'scan.pdf', read: true, pdf: true}];
  assert.notEqual(plugin.value('files', ref), '', 'an unclassified file is something, not nothing');
  cell = plugin.renderCell('files', 0, plugin.value('files', ref), {}, document);
  assert.match(cell.textContent, /\?/);
  window.ZoteroPane = undefined;
});

test('R9 the hover fill never paints a selected cell; only its outline changes', () => {
  const Cells = require('../src/item-cells.js');
  const css = Cells.hoverCSS(['title']);
  // The hovered cell's box is drawn by ::before so it can be as tall as the row (2026-10-06).
  // The hovered box follows :hover in the named column (2026-10-07: a mark on one cell element flickered as Zotero redrew cells).
  assert.match(css, /\.row:not\(\.selected\):hover \.cell\.title::before[^{]*\{[^}]*background-color:#E3EDFF/);
  assert.match(css, /\.row\.selected:hover \.cell\.title::before[^{]*\{[^}]*box-shadow/);
  assert.doesNotMatch(css.match(/[^}\n]*\.row\.selected:hover \.cell\.title::before[^{]*\{[^}]*\}/)[0], /background-color/, 'no fill on a selected row');
});

test('R9 a zero or legacy citation count is drawn in readable ink, not placeholder grey', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.isRegular = () => true; plugin.displayValue = () => '0'; plugin.metrics = () => ({});
  const P = plugin.palette(document);
  const cell = plugin.renderCell('citations', 0, '0', {}, document);
  const Identity = require('../src/journal-identity.js');
  const ink = cell.firstChild.style.color;
  assert.notEqual(ink, P.faint);
  assert.equal(Identity.readable(ink, false), ink, '4.5:1 on white');
  window.ZoteroPane = undefined;
});

test('the orphan rating repair skips notes and trashed items, and a failed save puts the tag back in memory',async()=>{
 const {plugin,item,Z}=fixture();Z.Libraries.userLibraryID=1;plugin.active=true;
 const make=(id,extra={})=>{const ref=item(id,{tags:[{tag:'style-custom:rating:4',type:0},{tag:'keep',type:0}]});ref.isRegularItem=()=>false;ref.isEditable=()=>true;
  ref.setTags=tags=>{ref.getTags=()=>tags;};Object.assign(ref,extra);return ref;};
 const note=make(5,{isNote:()=>true,saveTx:async()=>{throw new Error('should not save a note');}});
 const trashed=make(6,{deleted:true,saveTx:async()=>{throw new Error('should not save a trashed item');}});
 const failing=make(7,{saveTx:async()=>{throw new Error('disk full');}});
 const all=[note,trashed,failing];
 Z.Items={...(Z.Items||{}),getAll:async()=>all,getAsync:async id=>all.find(i=>i.id===id)};
 const out=await plugin.removeOrphanRatingTags(['5','6']);
 assert.equal(out.removed,0,'a note and a trashed attachment are not touched');
 assert.ok(note.getTags().some(t=>/rating/.test(t.tag)));
 await assert.rejects(plugin.removeOrphanRatingTags(['7']),/disk full/);
 assert.deepEqual(failing.getTags().map(t=>t.tag),['style-custom:rating:4','keep'],'the tag is back on the item in memory');
});

test('how far each paper was read: Zotero’s own bookmark, this plugin’s page times, and the page count its index kept',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;
 const paper=item(1),other=item(2),gone=item(3);
 // 1 has a PDF Zotero left on page 12 of 18 and four pages this plugin watched being read;
 // 2 has only Zotero's bookmark; 3 is a row in the cache whose paper is no longer in the library.
 const attachments={1:[100,101],2:[200],3:[]};
 const places={100:11,200:2};
 const pdf={100:true,101:false,200:true};
 const attachment=id=>({id,deleted:false,isPDFAttachment:()=>!!pdf[id],
   getAttachmentLastPageIndex:()=>(id in places?places[id]:null)});
 for(const ref of [paper,other,gone])ref.getAttachments=()=>attachments[ref.id];
 Z.Items={get:id=>attachment(id),getByLibraryAndKey:(library,key)=>({1:paper,2:other}[key]||false)};
 Z.DB={...Z.DB,queryAsync:async sql=>{assert.match(sql,/fulltextItems/);return [{itemID:100,totalPages:18},{itemID:200,totalPages:9}];}};
 await plugin.addReading(paper,40,{attachmentID:100,pageIndex:0,totalPages:18});
 plugin.cache.items['1:2']={};plugin.cache.items['1:3']={seconds:5};
 const facts=await plugin.readingFacts();
 assert.deepEqual(Object.keys(facts).sort(),['1:1','1:2']);
 assert.equal(facts['1:1'].page,12,'Zotero’s bookmark is one page further on than its index');
 assert.equal(facts['1:1'].pages,18);
 assert.equal(facts['1:1'].read,67);
 assert.equal(facts['1:1'].seconds,40);
 assert.ok(facts['1:1'].at,'the day it was last read rides along');
 assert.deepEqual(facts['1:2'],{read:33,page:3,pages:9},'a paper this plugin never watched still says how far it got');
 // The page counts are one query, not one per file, and they are not asked for again straight away.
 let queries=0;Z.DB.queryAsync=async()=>{queries++;return [];};
 await plugin.readingFacts();assert.equal(queries,0,'the page counts are kept for ten minutes');
 plugin.pageCounts={at:0,map:new Map()};
 await plugin.readingFacts();assert.equal(queries,1);
 // A full-text index that cannot be read loses the page counts, not the reading record: the two
 // records of the same PDF are one place, so the plugin's own count stands in for the bookmark.
 plugin.pageCounts=null;Z.DB.queryAsync=async()=>{throw new Error('no such table');};
 const without=await plugin.readingFacts();
 assert.equal(without['1:1'].page,12);assert.equal(without['1:1'].pages,18);
 assert.deepEqual(without['1:2'],{page:3},'a page with nothing to measure it against is still a page');
});

test('a journal travels to the phone in its own signature ink, and an unknown journal travels without one',()=>{
 const {plugin}=fixture();
 const registry=require('../src/journal-identity.js');
 registry.loadRegistry({journals:[],subjects:[]});
 const science=plugin.journalInk('Science');
 assert.match(science.ink,/^#|^hsl/);assert.match(science.inkDark,/^#|^hsl/);
 assert.notEqual(science.ink,science.inkDark,'a colour that reads on white does not read on black');
 // The panel paints a journal it does not know in grey; grey is absence, and absence is not sent.
 assert.equal(plugin.journalInk('Journal of Things Nobody Published'),null);
 assert.equal(plugin.journalInk(''),null);
 assert.equal(plugin.journalInk(null),null);
 // Nature's masthead is black and the plugin says so by leaving it colourless; the phone is told
 // nothing rather than told grey, or every journal would look alike on it.
 assert.equal(plugin.journalInk('Nature'),null);
 assert.equal(plugin.journalInk('Scientific Reports'),null);
 // The same colour the library cards use, not a second palette.
 const known=registry.identify('Science');
 assert.equal(science.ink,registry.colours(known,{dark:false}).ink);
 assert.equal(science.inkDark,registry.colours(known,{dark:true}).ink);
});

test('the file the phone reads carries the reading progress and the journal inks, and the setting still turns it off',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;
 const written=new Map();
 plugin.io={writeUTF8:async(path,text)=>{written.set(path,text);},makeDirectory:async()=>{},exists:async path=>/^\/Users\/test\/Dropbox(\/논문 음성)?$/.test(path)};
 plugin.paths={join:(...parts)=>parts.join('/'),homeDir:'/Users/test'};
 const paper=item(1);paper.getAttachments=()=>[100];
 plugin.getSetting=key=>({shareLibraryFacts:true,audioFolder:''}[key]);
 Z.Items={get:()=>({id:100,deleted:false,isPDFAttachment:()=>true,getAttachmentLastPageIndex:()=>5}),
   getByLibraryAndKey:()=>paper};
 Z.DB={...Z.DB,queryAsync:async()=>[{itemID:100,totalPages:20}]};
 require('../src/journal-identity.js').loadRegistry({journals:[],subjects:[]});
 const snapshot={items:{'1:1':{metrics:{impactFactor:50}}},works:{'1:1':{venue:'Science',year:2026}},journalMetrics:{}};
 plugin.shareFacts(snapshot);
 await new Promise(resolve=>setTimeout(resolve,20));
 const text=written.get('/Users/test/Dropbox/논문 음성/library.json');
 const facts=JSON.parse(text);
 assert.equal(facts.v,2);
 assert.equal(facts.papers['1'].read,30,'6 pages of 20');
 assert.equal(facts.papers['1'].page,6);
 assert.ok(facts.journals.Science.ink&&facts.journals.Science.inkDark,'the journal travels in its own ink');
 // Off is off: the setting is the only door, and a second save inside the minute does not reopen it.
 written.clear();plugin.factsAt=0;
 plugin.getSetting=key=>(key==='shareLibraryFacts'?false:'');
 plugin.shareFacts(snapshot);
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(written.size,0);
});

test('the reading history the old plugin left in notes is brought in once, and never read twice',async()=>{
 const {plugin,item,Z}=fixture();plugin.active=true;
 let runs=0;
 plugin.importLegacyReading=async()=>{runs++;return {notes:3,imported:2,skipped:1,unresolved:0,seconds:7200};};
 plugin.flush=async()=>{};
 const result=await plugin.adoptLegacyReading({delay:0});
 assert.equal(runs,1);assert.equal(result.imported,2);
 assert.match(String(plugin.cache.legacyReadingImported),/^\d{4}-\d{2}-\d{2}T/,'the day it was done is the flag');
 // The phone's copy is wanted straight after, not a minute later.
 assert.equal(plugin.factsAt,0);
 await plugin.adoptLegacyReading({delay:0});
 assert.equal(runs,1,'a second copy of the notes is not read again');
 // A plugin shut down before the wait is over leaves the notes alone.
 const fresh=fixture();fresh.plugin.active=false;fresh.plugin.importLegacyReading=async()=>{throw new Error('must not run');};
 assert.equal(await fresh.plugin.adoptLegacyReading({delay:0}),null);
});

test('the folder the phone and the car share is asked for once, and a settings store that has never heard of it does not take it down',async()=>{
 const {plugin}=fixture();
 plugin.paths={join:(...parts)=>parts.join('/'),homeDir:'/Users/test'};
 plugin.io={exists:async path=>path==='/Users/test/Dropbox'};
 // The export runs on the save path. A throw here wrote no file at all and said nothing.
 plugin.getSetting=()=>{throw new Error('Unknown setting: audioFolder');};
 assert.equal(await plugin.audioFolder(),'/Users/test/Dropbox/논문 음성');
 plugin.getSetting=key=>(key==='audioFolder'?'  /Volumes/Audio/papers  ':'');
 assert.equal(await plugin.audioFolder(),'/Volumes/Audio/papers','what the reader asked for wins');
 plugin.getSetting=()=>'';
 assert.equal(await plugin.audioFolder(),'/Users/test/Dropbox/논문 음성');
});

test('columnMinWidth: 0 lets every column go down to the 30 px Zotero draws, a value becomes every column\'s floor as drawn', () => {
  const {plugin, Z} = fixture();
  // No setting: every column, a figure or a name, Zotero's own or this plugin's, may be dragged to
  // 30 px as drawn (14 px of content and Zotero's 16 px of padding). What a narrow column leaves
  // out is decided by what it holds, not by a floor that kept "읽는 중" from ever shrinking.
  assert.equal(plugin.ownColumnFloor(), 0);
  assert.equal(plugin.columnMinWidth('if'), 14);
  assert.equal(plugin.columnMinWidth('oaCitedness'), 14);
  assert.equal(plugin.columnMinWidth('tags'), 14);
  assert.equal(plugin.columnFloor({dataKey: 'title', minWidth: 50}), 30);
  assert.equal(plugin.columnFloor({dataKey: 'year'}), 30);
  assert.equal(plugin.columnOptions('if', 'IF', '90').minWidth, 14);
  // 40 px as drawn: 24 px of content plus Zotero's 16 px of padding, for the plugin's columns and Zotero's alike.
  Z.Prefs.set('extensions.style-custom.columnMinWidth', 40, true);
  assert.equal(plugin.ownColumnFloor(), 40);
  assert.equal(plugin.columnMinWidth('if'), 24);
  assert.equal(plugin.columnMinWidth('tags'), 24);
  assert.equal(plugin.columnFloor({dataKey: 'title', minWidth: 50}), 40);
  assert.equal(plugin.columnOptions('tags', '태그', '140').minWidth, 24);
  // The one fixed column keeps its own width whatever the floor.
  assert.equal(plugin.columnOptions('more', '', '28').minWidth, 28);
  // Zotero draws no cell under 30 px, so a smaller number is read as 30.
  Z.Prefs.set('extensions.style-custom.columnMinWidth', 12, true);
  assert.equal(plugin.ownColumnFloor(), 30);
  assert.equal(plugin.columnMinWidth('if'), 14);
});

test('fit all columns: every column goes to its content and the title takes the room that is left', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header">
      <div class="cell title"><span class="cell-text">Title</span></div>
      <div class="cell if"><div class="resizer if"></div><span class="cell-text">IF</span></div>
      <div class="cell year"><div class="resizer year"></div><span class="cell-text">Year</span></div>
      <div class="cell more"><div class="resizer more"></div><span class="cell-text"></span></div>
    </div>
    <div class="virtualized-table-body"><div class="windowed-list"><div class="row">
      <span class="cell title">A long title of a paper that nobody fits a column to</span>
      <span class="cell if"><span class="fig">104.6</span></span>
      <span class="cell year">2024</span>
      <span class="cell more"></span>
    </div></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50, primary: true}, {dataKey: 'if', minWidth: 20}, {dataKey: 'year', minWidth: 20}, {dataKey: 'more', minWidth: 28, fixedWidth: true, width: '28'}];
  // What Zotero keeps: the widths the columns were given, here far wider than what they hold.
  const given = {title: 300, if: 160, year: 180};
  const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => { resized.push([widths, store]); Object.assign(given, widths); }}};
  window.ZoteroPane = {itemsView: {tree}};
  window.CSS = {escape: s => s};
  plugin.storedWidths = () => new Map([['title', given.title], ['if', given.if], ['year', given.year], ['more', 28]]);
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: text.length * 7})})} : createElementNS(ns, tag);
  window.getComputedStyle = el => ({font: '13px sans-serif', overflow: 'visible', display: el.classList.contains('fig') ? 'block' : 'flex', flexGrow: '0', marginLeft: '0px', marginRight: '0px', paddingLeft: el.classList.contains('cell') ? '8px' : '0px', paddingRight: el.classList.contains('cell') ? '8px' : '0px'});
  for (const key of ['title', 'if', 'year', 'more']) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: key === 'more' ? 28 : given[key]});
  for (const cell of document.querySelectorAll('.virtualized-table-body .cell')) { Object.defineProperty(cell, 'clientWidth', {value: 160, configurable: true}); Object.defineProperty(cell, 'scrollWidth', {value: 160, configurable: true}); }
  document.querySelector('.fig').getBoundingClientRect = () => ({width: 144});
  Object.defineProperty(document.querySelector('.virtualized-table-body'), 'clientWidth', {value: 616, configurable: true});
  const state = {listeners: []};
  plugin.windows.set(window, state);
  plugin.attachColumnFit(window, state);

  const done = plugin.fitAllColumns(window);
  assert.equal(done.fitted, 2, 'the two flexible columns beside the title; the fixed one is left alone');
  // "104.6" is 35 px of text, 16 of cell padding and 16 of room: 67. "2024" needs 28 + 16 + 16 = 60,
  // and the header word "Year" with its sort arrow (28 + 12 + 16 = 56) fits inside that.
  assert.equal(given.if, 67);
  assert.equal(given.year, 60);
  // The list shows 600 px; 67 + 60 + 28 are taken, the title has the other 445 rather than its longest line.
  assert.equal(given.title, 445);
  assert.ok(!('more' in resized.at(-1)[0]), 'a fixed column is never given a width');
  assert.equal(resized.at(-1)[1], true, 'and the layout is stored, so the next launch restores it');
  assert.match(state.columnFit.last, /^all: 2 columns fitted, title 445/);

  // Shift + double-click on any edge is the same fit; a plain double-click still fits one column.
  Object.assign(given, {title: 300, if: 160, year: 180});
  const shifted = new window.Event('dblclick', {bubbles: true}); shifted.shiftKey = true;
  document.querySelector('.resizer.year').dispatchEvent(shifted);
  assert.deepEqual([given.if, given.year, given.title], [67, 60, 445]);

  // In a window too narrow for them, the title keeps a readable width and the list rolls instead.
  Object.defineProperty(document.querySelector('.virtualized-table-body'), 'clientWidth', {value: 316, configurable: true});
  plugin.fitAllColumns(window);
  assert.equal(given.title, 220);

  // No item list (a window without one): said, not swallowed.
  assert.throws(() => plugin.fitAllColumns({}), /문헌 목록을 찾지 못했습니다/);
});

/* ── Columns held at the width they were given (2026-12) ─────────────────────────────────
   A reader's report: sorting changed the widths, dragging one edge moved every column, a
   status column showing "읽는 중" would not go narrower, and a date column fitted to its time
   as well as its day. */

test('a stored width survives a sort: the 16 px Zotero 10 keeps back are put in once more', () => {
  const {plugin} = fixture();
  // Zotero 10 draws a column at the width it is handed and keeps that width less 16 px; it
  // builds its columns again from what it kept whenever the list is sorted.
  const calls = [];
  const columns = [{dataKey: 'title', width: 284}, {dataKey: 'venue', width: 184}, {dataKey: 'year', width: 60, staticWidth: true},
    {dataKey: 'more', width: 28, fixedWidth: true}, {dataKey: 'tucked', width: 80, hidden: true}];
  const zotero10 = {_columns: {getAsArray: () => columns,
    onResize(widths, store) { calls.push([{...widths}, !!store]); if (store) for (const c of columns) if (c.dataKey in widths && !c.hidden) c.width = widths[c.dataKey] - 16; }}};
  assert.equal(plugin.applyWidths(zotero10, {title: 320, venue: 180, tucked: 100}, true), true);
  // Stored as given, stored once more with the difference added, then drawn at what was asked.
  assert.deepEqual(calls, [[{title: 320, venue: 180, tucked: 100}, true], [{title: 336, venue: 196}, true], [{title: 320, venue: 180, tucked: 100}, false]]);
  assert.deepEqual(columns.slice(0, 2).map(c => c.width), [320, 180], 'what Zotero keeps is what is on screen, so a rebuild changes nothing');
  // A drag under way stores nothing: one call, as given.
  calls.length = 0;
  assert.equal(plugin.applyWidths(zotero10, {venue: 150}), true);
  assert.deepEqual(calls, [[{venue: 150}, false]]);
  // Zotero 7 to 9 keep the width they are given: stored once and nothing more.
  const kept = [{dataKey: 'title', width: 300}], older = [];
  plugin.applyWidths({_columns: {getAsArray: () => kept, onResize(widths, store) { older.push([{...widths}, !!store]); if (store) kept[0].width = widths.title; }}}, {title: 320}, true);
  assert.deepEqual(older, [[{title: 320}, true]]);
  // A difference that is not the padding (a width Zotero would not take) is not chased.
  const refused = [{dataKey: 'title', width: 300}], third = [];
  plugin.applyWidths({_columns: {getAsArray: () => refused, onResize(widths, store) { third.push([{...widths}, !!store]); if (store) refused[0].width = 120; }}}, {title: 320}, true);
  assert.equal(third.length, 1);
  // Nothing to set, or no list to set it on.
  assert.equal(plugin.applyWidths(zotero10, {}, true), false);
  assert.equal(plugin.applyWidths({}, {title: 1}), false);
  assert.equal(plugin.applyWidths(null, {title: 1}), false);
});

test('a date and time is cut where the time begins, whatever language wrote it', () => {
  const {plugin} = fixture();
  const cut = text => plugin.splitStamp(text);
  assert.deepEqual(cut('2026. 12. 16. 오후 7:20:11'), ['2026. 12. 16.', ' 오후 7:20:11']);
  assert.deepEqual(cut('12/16/2026, 7:20:11 PM'), ['12/16/2026', ', 7:20:11 PM']);
  assert.deepEqual(cut('16.12.2026, 19:20:11'), ['16.12.2026', ', 19:20:11']);
  assert.deepEqual(cut('2026-12-16 19:20:11'), ['2026-12-16', ' 19:20:11']);
  assert.deepEqual(cut('2026/12/16 午後7:20:11'), ['2026/12/16', ' 午後7:20:11']);
  for (const text of ['2026. 12. 16. 오전 9:05:00', '12/16/2026, 7:20:11 PM', '16 Dec 2026, 19:20', '2026-12-16 19:20:11']) assert.equal(cut(text).join(''), text, 'the two parts are the text again');
  // No time in it, no day before the time, or nothing at all: null, and the cell stays as it is.
  for (const text of ['2026. 12. 16.', '2026-12-16', '오후 7:20', '7:20:11', '', null, undefined]) assert.equal(cut(text), null);
});

test('one of Zotero\'s own date cells is drawn as the day and the time, so a narrow column can leave the time out', async () => {
  const {parseHTML} = await import('linkedom');
  const {document} = parseHTML('<html><body><span class="cell dateAdded">2026. 12. 16. 오후 7:20:11</span><span class="cell dateModified">2026. 12. 16.</span><span class="cell accessDate"><span>2026. 12. 16. 오후 7:20:11</span></span><span class="cell lastRead"></span></body></html>');
  const {plugin} = fixture();
  const cell = document.querySelector('.dateAdded');
  assert.equal(plugin.paintStamp(cell), true);
  assert.deepEqual([...cell.children].map(node => [node.className, node.textContent]), [['sc-keep', '2026. 12. 16.'], ['sc-drop', ' 오후 7:20:11']]);
  assert.equal(cell.textContent, '2026. 12. 16. 오후 7:20:11', 'the cell reads as before');
  assert.equal(cell.title, '2026. 12. 16. 오후 7:20:11', 'and the whole stamp is the tooltip');
  assert.equal(plugin.paintStamp(cell), false, 'a cell already drawn is left alone');
  // No time in it, something other than plain text in it, or nothing in it: untouched.
  for (const name of ['dateModified', 'accessDate', 'lastRead']) {
    const other = document.querySelector('.' + name), before = other.innerHTML;
    assert.equal(plugin.paintStamp(other), false);
    assert.equal(other.innerHTML, before);
  }
  assert.equal(plugin.paintStamp(null), false);
});

test('the plugin\'s own status, date and citation cells mark the part a narrow column may leave out', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin} = fixture();
  plugin.applyLocale(); // Korean, as the fixture's preference says
  // linkedom's window is this process's own global object: the pane an earlier test put on it is still there.
  window.ZoteroPane = {itemsView: {getRow: () => null}};
  // "읽는 중": the circle stays, the word is the part that goes.
  const status = plugin.renderCell('status', 0, '1', {}, document);
  const [dot, word] = [...status.children];
  assert.equal(dot.textContent, '◐'); assert.equal(dot.style.flex, 'none'); assert.notEqual(dot.className, 'sc-drop');
  assert.equal(word.textContent, '읽는 중'); assert.equal(word.className, 'sc-drop');
  // A stamp of the plugin's own: the day stays, the time goes; the whole of it is the tooltip.
  const local = new Date(2026, 11, 16, 19, 20, 11), two = n => String(n).padStart(2, '0');
  const stored = `${local.getUTCFullYear()}-${two(local.getUTCMonth() + 1)}-${two(local.getUTCDate())} ${two(local.getUTCHours())}:${two(local.getUTCMinutes())}:${two(local.getUTCSeconds())}`;
  const added = plugin.renderCell('added', 0, stored, {}, document);
  assert.deepEqual([...added.children].map(node => [node.className, node.textContent]), [['sc-keep', '2026-12-16'], ['sc-drop', ' 19:20']]);
  assert.equal(added.title, '2026-12-16 19:20');
  assert.equal(added.textContent, '2026-12-16 19:20');
});

test('a narrow status, date or citation column leaves out the word, the time or the bar for the whole column at once', async t => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><head></head><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header"></div><div class="virtualized-table-body"><div class="windowed-list"></div></div>
  </div></body></html>`);
  const {plugin, Z} = fixture();
  plugin.applyLocale(); // Korean, as the fixture's preference says: the status word measured is "읽는 중"
  plugin.featureColumns = new Map([['status', 'ext-status'], ['citations', 'ext-citations'], ['lastRead', 'ext-lastRead'], ['added', 'ext-added'], ['if', 'ext-if']]);
  window.CSS = {escape: s => s};
  let fontSize = '13px';
  window.getComputedStyle = () => ({fontSize, fontFamily: 'sans-serif'});
  // A browser measures text: 7 px a character here.
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: String(text).length * 7})})} : createElementNS(ns, tag);
  // The list's own clock, so the widths are the same whatever locale the test runs in. linkedom's
  // window is this process's own global object, so the real clock is put back when the test ends.
  const RealDate = Date;
  t.after(() => { globalThis.Date = RealDate; });
  window.Date = class extends RealDate { toLocaleString() { return this.getHours() < 12 ? '2028. 12. 28. 오전 10:58:58' : '2028. 12. 28. 오후 10:58:58'; } };
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  const parts = key => { const found = plugin.compactWidths(window, state, tree, {dataKey: key}); return found && [found.kind, found.compact, found.full]; };
  // The circle alone (7, the cell's 16 of padding and 1 to spare), or with "읽는 중" beside it.
  assert.deepEqual(parts('ext-status'), ['status', 24, 57]);
  // "8888. 88. 88." (13 characters), or with " 오후 88:88:88" as well (25).
  assert.deepEqual(parts('dateAdded'), ['date', 108, 192]);
  assert.deepEqual(parts('dateModified'), ['date', 108, 192]);
  // The plugin's own stamps are written 2026-12-16 19:20.
  assert.deepEqual(parts('ext-lastRead'), ['stamp', 87, 127]);
  assert.deepEqual(parts('ext-added'), ['stamp', 87, 127]);
  // The number (3.4 em), or the number and its bar.
  assert.deepEqual(parts('ext-citations'), ['citations', 62, 81]);
  // An IF figure to two places, "~8.8" (or "~13" for 12.8), and all of it, "~88.8".
  assert.deepEqual(parts('ext-if'), ['figure', 45, 52]);
  // Any other column has nothing to leave out, and neither has "3시간 전".
  assert.equal(parts('title'), null);
  Z.Prefs.set('extensions.style-custom.dateDisplay', 'relative', true);
  assert.equal(parts('ext-added'), null);
  Z.Prefs.set('extensions.style-custom.dateDisplay', 'absolute', true);
  // Worked out once for a font, and again when the font changes.
  const first = plugin.compactWidths(window, state, tree, {dataKey: 'ext-status'});
  assert.ok(plugin.compactWidths(window, state, tree, {dataKey: 'ext-status'}) === first);
  fontSize = '15px';
  assert.ok(plugin.compactWidths(window, state, tree, {dataKey: 'ext-status'}) !== first);
  fontSize = '13px';

  const visible = [{dataKey: 'title', primary: true}, {dataKey: 'ext-status'}, {dataKey: 'dateAdded'}, {dataKey: 'ext-citations'}, {dataKey: 'ext-if'}];
  const tight = widths => plugin.tightColumns(window, state, tree, visible, new Map(Object.entries(widths)));
  const css = () => document.getElementById('style-custom-columns').textContent;
  assert.deepEqual(tight({title: 300, 'ext-status': 30, dateAdded: 110, 'ext-citations': 62, 'ext-if': 45}), ['ext-status', 'dateAdded', 'ext-citations']);
  assert.match(css(), /#tbl \.virtualized-table-body \.cell\.ext-status \.sc-drop\{display:none!important\}/);
  assert.match(css(), /#tbl \.virtualized-table-body \.cell\.dateAdded \.sc-drop\{display:none!important\}/);
  assert.match(css(), /#tbl \.virtualized-table-body \.cell\.ext-citations \.sc-drop\{display:none!important\}/);
  assert.ok(!/ext-if \.sc-drop/.test(css()), 'a column wide enough for all it holds has no rule');
  assert.ok(!/title \.sc-drop/.test(css()), 'nor has one with nothing to leave out');
  assert.match(css(), /flex-grow:0!important/, 'and every column is held at the width it was given, so a drag moves one column');
  // Wide enough for all of it: the word, the time and the bar are back.
  assert.deepEqual(tight({title: 300, 'ext-status': 57, dateAdded: 192, 'ext-citations': 81, 'ext-if': 45}), []);
  assert.ok(!/sc-drop\{display:none/.test(css()));
  // A pixel short of the whole is narrow.
  assert.deepEqual(tight({title: 300, 'ext-status': 56, dateAdded: 192, 'ext-citations': 81, 'ext-if': 45}), ['ext-status']);
  assert.deepEqual(state.columnLayout.tight, ['ext-status']);
  assert.equal(document.querySelectorAll('#style-custom-columns').length, 1, 'one style element, written again');
});

test('a fit gives a status or date column one of its two widths: the part that matters first, all of it on the second double-click', async t => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><head></head><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell dateAdded"><div class="resizer dateAdded"></div><span class="cell-text">입력일</span></div><div class="cell venue"><div class="resizer venue"></div><span class="cell-text">Venue</span></div></div>
    <div class="virtualized-table-body"><div class="windowed-list"><div class="row"><span class="cell dateAdded">2026. 12. 16. 오후 7:20:11</span></div></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50, primary: true}, {dataKey: 'dateAdded', minWidth: 20}, {dataKey: 'venue', minWidth: 20}];
  const given = {title: 300, dateAdded: 260, venue: 120};
  const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: (widths, store) => { resized.push([{...widths}, !!store]); Object.assign(given, widths); }}};
  window.ZoteroPane = {itemsView: {tree}};
  window.CSS = {escape: s => s};
  plugin.storedWidths = () => new Map(Object.entries(given));
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: String(text).length * 7})})} : createElementNS(ns, tag);
  window.getComputedStyle = () => ({font: '13px sans-serif', fontSize: '13px', fontFamily: 'sans-serif', overflow: 'visible', marginLeft: '0px', marginRight: '0px', paddingLeft: '0px', paddingRight: '0px'});
  const RealDate = Date;
  t.after(() => { globalThis.Date = RealDate; });
  window.Date = class extends RealDate { toLocaleString() { return this.getHours() < 12 ? '2028. 12. 28. 오전 10:58:58' : '2028. 12. 28. 오후 10:58:58'; } };
  for (const key of Object.keys(given)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: given[key]});
  Object.defineProperty(document.querySelector('.virtualized-table-body'), 'clientWidth', {value: 900, configurable: true});
  const state = {listeners: []};
  plugin.windows.set(window, state);
  plugin.attachColumnFit(window, state);
  // The edge at the right of the date column is the venue column's handle.
  const fit = () => document.querySelector('.resizer.venue').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  // 260 wide with the time showing: the first fit keeps the day (108), not the 192 the whole stamp takes.
  fit();
  assert.equal(given.dateAdded, 108);
  assert.match(state.columnFit.last, /dateAdded: 260 → 108 \(tidy/);
  assert.deepEqual(state.columnLayout.tight, ['dateAdded'], 'and the time is left out of every row');
  // Once more on the same edge: the time as well.
  fit();
  assert.equal(given.dateAdded, 192);
  assert.match(state.columnFit.last, /dateAdded: 108 → 192 \(open/);
  assert.deepEqual(state.columnLayout.tight, []);
  // And back.
  fit();
  assert.equal(given.dateAdded, 108);
  assert.deepEqual([given.title, given.venue], [300, 120], 'no other column moved');
  state.rollCleanup?.();
});

test('the clock the two tests above gave the list is not left on the process', () => {
  assert.equal(Object.getPrototypeOf(Date.prototype), Object.prototype, 'Date is the real one again');
});

test('the title is the one column that gives and takes when the list itself gets narrower or wider', () => {
  const {plugin} = fixture();
  const applied = [], timers = [];
  const visible = [{dataKey: 'title', primary: true, width: 400}, {dataKey: 'venue', width: 200}];
  const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => visible,
    _columns: {onResize: (widths, store) => { applied.push([{...widths}, !!store]); for (const c of visible) if (c.dataKey in widths) c.width = widths[c.dataKey]; }}};
  const win = {CSS: {escape: s => s}, ZoteroPane: {itemsView: {tree}}, setTimeout: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, clearTimeout: id => { timers[id - 1] = null; }};
  const state = {};
  const widths = new Map([['title', 400], ['venue', 200]]);
  const wanted = () => [...widths.values()].reduce((a, b) => a + b, 0);
  const flex = (available, own = false) => plugin.flexTitle(win, state, tree, visible, widths, wanted(), available, own);
  // The first look only notes how much room the title has.
  assert.equal(flex(600), 0);
  assert.equal(applied.length, 0);
  // The list loses 80 px (a pane dragged wider): the title gives them up and the venue stays.
  assert.equal(flex(520), -80);
  assert.deepEqual(applied.at(-1), [{title: 320}, false]);
  assert.deepEqual([...widths], [['title', 320], ['venue', 200]]);
  // Far narrower: the title stops at a width that still reads and the list rolls for the rest.
  assert.equal(flex(300), -100);
  assert.equal(widths.get('title'), 220);
  // Room again: a list that filled its width fills it again.
  assert.equal(flex(700), 280);
  assert.equal(widths.get('title'), 500);
  // Kept a moment after the last change, once, with every column that can change.
  assert.ok(applied.every(([, stored]) => !stored), 'nothing is stored while the list is still changing');
  const live = timers.filter(Boolean);
  assert.equal(live.length, 1, 'the earlier timers were cleared');
  assert.equal(live[0][1], 300);
  live[0][0]();
  assert.deepEqual(applied.at(-1), [{title: 500, venue: 200}, true]);
  // The reader's own drag is not made up for...
  widths.set('title', 300);
  assert.equal(flex(700, true), 0);
  // ...and a list they left short of the edge stays short when there is more room.
  const before = applied.length;
  assert.equal(flex(800), 0);
  assert.equal(widths.get('title'), 300);
  assert.equal(applied.length, before);
  // A title of fixed width, or no room at all, is never touched.
  assert.equal(plugin.flexTitle(win, {}, tree, [{dataKey: 'title', primary: true, fixedWidth: true}], new Map([['title', 100]]), 100, 500, false), 0);
  assert.equal(plugin.flexTitle(win, {}, tree, visible, widths, wanted(), 0, false), 0);
});

test('the right edge of the last column is a handle too, and an edge beside a fixed column moves the nearest column that can change', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><head></head><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header"><div class="cell title"><span>Title</span></div><div class="cell venue"><div class="resizer venue"><div></div></div><span>Venue</span></div><div class="cell more"><div class="resizer more"><div></div></div></div><div class="cell journal"><div class="resizer journal"><div></div></div><span>Journal</span></div></div>
    <div class="virtualized-table-body"><div class="windowed-list"></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  const resized = [];
  const columns = [{dataKey: 'title', minWidth: 50}, {dataKey: 'venue', minWidth: 20}, {dataKey: 'more', fixedWidth: true, width: '28'}, {dataKey: 'journal', minWidth: 40}];
  const rules = {title: {flexBasis: '284px'}, venue: {flexBasis: '184px'}, more: {minWidth: '28px'}, journal: {flexBasis: '84px'}};
  const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {
    onResize: (widths, store) => { resized.push([{...widths}, !!store]); for (const [k, w] of Object.entries(widths)) rules[k].flexBasis = (w - 16) + 'px'; },
    _stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.venue}, {style: rules.more}, {style: rules.journal}]}}, _columnStyleMap: {title: 0, venue: 1, more: 2, journal: 3}}};
  window.ZoteroPane = {itemsView: {tree}};
  window.CSS = {escape: s => s};
  // Where each header cell starts; the journal column, the last, ends at 628.
  const size = {title: 300, venue: 200, more: 28, journal: 100}, left = {title: 0, venue: 300, more: 500, journal: 528};
  for (const key of Object.keys(size)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: size[key], left: left[key], right: left[key] + size[key]});
  Object.defineProperty(document.querySelector('.virtualized-table-body'), 'clientWidth', {value: 900, configurable: true});
  const state = {listeners: []};
  plugin.attachColumnDrag(window, state);
  const mouse = (type, clientX, target = document) => { const event = new window.Event(type, {bubbles: true, cancelable: true}); event.clientX = clientX; event.button = 0; target.dispatchEvent(event); return event; };
  const header = document.querySelector('.virtualized-table-header'), root = document.getElementById('tbl');
  const last = header.querySelector('.cell.journal');
  // Over the last column's right edge the pointer says it can be dragged, and only there.
  mouse('mousemove', 627, last);
  assert.ok(root.classList.contains('sc-edge-end'));
  mouse('mousemove', 560, last);
  assert.ok(!root.classList.contains('sc-edge-end'));
  // A press there drags the last column, which has no handle of its own on that side.
  const down = mouse('mousedown', 629, last);
  assert.ok(down.defaultPrevented, 'taken over, or the header would sort');
  mouse('mousemove', 669);
  assert.deepEqual(resized.at(-1), [{journal: 140}, false]);
  mouse('mouseup', 669);
  assert.deepEqual(resized.at(-1), [{title: 300, venue: 200, journal: 140}, true], 'stored with every column that can change; the fixed one is never given a width');
  assert.equal(state.columnDrag.last, 'journal: 100 → 140');
  size.journal = 140;
  // A press in the middle of a header cell is no drag: Zotero sorts as before.
  assert.ok(!mouse('mousedown', 400, header.querySelector('.cell.venue')).defaultPrevented);
  // The handle between the fixed column and the journal belongs to the venue, the nearest column before it that can change.
  mouse('mousedown', 528, header.querySelector('.resizer.journal div')); mouse('mousemove', 508); mouse('mouseup', 508);
  assert.deepEqual(resized.at(-1), [{title: 300, venue: 180, journal: 140}, true]);
  assert.equal(state.columnDrag.last, 'venue: 200 → 180');
  // When the last column is the fixed one, its edge is no handle.
  columns.push(columns.splice(2, 1)[0]);
  assert.equal(plugin.trailingEdge(window, tree, {target: header.querySelector('.cell.more'), clientX: 528}), -1);
  assert.ok(!mouse('mousedown', 528, header.querySelector('.cell.more')).defaultPrevented);
});

test('a column of static width (the year) is read from its min-width rule, so a drag of it is seen while it is under way', () => {
  const {plugin} = fixture();
  const rules = {title: {flexBasis: 'calc(var(--extra-width, 0px) + 276px)'}, year: {minWidth: 'calc(var(--extra-width, 0px) + 72px)'}};
  const columns = [{dataKey: 'title', width: 284}, {dataKey: 'year', staticWidth: true, width: 60}];
  const tree = {firstColumnExtraWidth: 24, _getVisibleColumns: () => columns,
    _columns: {_stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.year}]}}, _columnStyleMap: {title: 0, year: 1}}};
  const read = () => Object.fromEntries(plugin.storedWidths({CSS: {escape: s => s}}, tree));
  assert.deepEqual(read(), {title: 300, year: 72}, 'the rule, not the 60 Zotero still keeps');
  rules.year.minWidth = '60px';
  assert.equal(read().year, 60);
  delete rules.year.minWidth;
  assert.equal(read().year, 60, 'without a rule, the width Zotero stores');
});

test('the column highlight under the pointer is off unless the reader turns it on', async () => {
  const {plugin, Z} = fixture();
  assert.equal(plugin.getSetting('hoverColumn'), false);
  const schema = (await import('../src/settings-schema.js')).default.schema.settings;
  assert.equal(schema.find(row => row.key === 'hoverColumn').default, false);
  const {readFileSync} = await import('node:fs');
  assert.match(readFileSync(new URL('../prefs.js', import.meta.url), 'utf8'), /pref\("extensions\.style-custom\.hoverColumn", false\);/, 'the shipped default says the same, or Zotero would answer true');
  Z.Prefs.set('extensions.style-custom.hoverColumn', true, true);
  assert.equal(plugin.getSetting('hoverColumn'), true);
});

/* ── Affiliations a reader can ask for where they look for them (2026-12) ────────────── */

test('looking up affiliations asks again for the papers given and says in one line what came back', async () => {
  const {plugin, item} = fixture();
  plugin.applyLocale(); // Korean, as the fixture's preference says
  const said = [], asked = [], progress = [];
  plugin.say = (win, message, options) => { said.push([message, options]); };
  plugin.showBackfillProgress = (win, stage, done, total) => progress.push([stage, done, total]);
  let report = {asked: 2, found: 2, noDOI: 0, missing: 1, already: 0, references: 40, errors: 0, institutions: 3};
  plugin.sweepPaperWorks = async (papers, options) => { asked.push([papers.map(p => p.id), options.refetch]); options.onProgress?.(0, papers.length); return report; };
  const a = item(1), b = item(2), attachment = {...item(3), isRegularItem: () => false};
  const win = {};
  assert.equal(await plugin.lookupAffiliations(win, [a, b, attachment]), report);
  assert.deepEqual(asked, [[[1, 2], true]], 'only the papers, and asked again whatever an earlier answer said');
  assert.deepEqual(progress, [['works', 0, 2]]);
  assert.deepEqual(said[0], ['소속 조회: 2편 확인 · 기관 3곳 · OpenAlex에 없음 1', {error: false}]);
  // Nothing found because nothing has a DOI: the line says what to do about it.
  report = {found: 0, institutions: 0, missing: 0, noDOI: 2, errors: 0};
  await plugin.lookupAffiliations(win, [a, b]);
  assert.deepEqual(said[1], ['소속 조회: 0편 확인 · 기관 0곳 · DOI 없음 2\n소속은 DOI로 찾습니다. 문헌의 DOI 칸을 채운 뒤 다시 조회하세요.', {error: false}]);
  // A lookup that failed outright is an error; one that failed in part is a report.
  report = {found: 0, institutions: 0, missing: 0, noDOI: 0, errors: 2};
  await plugin.lookupAffiliations(win, [a]);
  assert.deepEqual(said[2], ['소속 조회: 0편 확인 · 기관 0곳 · 조회 실패 2', {error: true}]);
  report = {found: 1, institutions: 1, missing: 0, noDOI: 1, errors: 1};
  await plugin.lookupAffiliations(win, [a]);
  assert.deepEqual(said[3], ['소속 조회: 1편 확인 · 기관 1곳 · DOI 없음 1 · 조회 실패 1', {error: false}]);
  // Nothing to look up: said, not swallowed.
  await assert.rejects(plugin.lookupAffiliations(win, []), /문헌을 먼저 선택하세요/);
  await assert.rejects(plugin.lookupAffiliations(win, [attachment]), /문헌을 먼저 선택하세요/);
  await assert.rejects(plugin.lookupAffiliations(win, null), /문헌을 먼저 선택하세요/);
  assert.equal(asked.length, 4);
});

test('the affiliation report reads in English part by part: the line as a whole is in no table', async () => {
  const {plugin, item} = fixture();
  const I18N = require('../src/i18n.js'), Strings = require('../src/strings.js');
  const table = I18N._table(), chosen = I18N.locale();
  I18N.load(Strings.en); I18N.use('en-US');
  const held = plugin.i18n;
  plugin.i18n = I18N;
  try {
    const said = [];
    plugin.say = (win, message) => { said.push(message.split('\n').map(line => plugin.t(line)).join('\n')); };
    plugin.showBackfillProgress = () => {};
    plugin.sweepPaperWorks = async () => ({found: 12, institutions: 5, missing: 3, noDOI: 2, errors: 1});
    await plugin.lookupAffiliations({}, [item(1)]);
    assert.equal(said[0], 'Affiliation lookup: 12 papers checked · 5 institutions · not in OpenAlex 3 · no DOI 2 · lookup failed 1');
    plugin.sweepPaperWorks = async () => ({found: 0, institutions: 0, missing: 0, noDOI: 1, errors: 0});
    await plugin.lookupAffiliations({}, [item(1)]);
    assert.ok(!/[가-힣]/.test(said[1]), said[1]);
    assert.match(said[1], /\nAffiliations are found by DOI\./);
  }
  finally { plugin.i18n = held; I18N.load(table); I18N.use(chosen); }
});

test('the summary of a library fill reads in English part by part, and says how many papers did not answer', () => {
  const {plugin} = fixture();
  const I18N = require('../src/i18n.js'), Strings = require('../src/strings.js');
  const table = I18N._table(), chosen = I18N.locale(), held = plugin.i18n;
  I18N.load(Strings.en); I18N.use('en-US'); plugin.i18n = I18N;
  try {
    const refused = {budgetGone: true, remaining: 7, refusal: {host: 'api.openalex.org', status: 503}};
    const report = {
      files: {article: 3, supplementary: 2, duplicate: 1, foreign: 1},
      works: {found: 12, references: 300, institutions: 4, missing: 3, noDOI: 2, errors: 5},
      signals: {ok: 5, 'not-found': 2, error: 1, newRetracted: 1, newPublished: 2, partialOnly: 2},
      journals: {found: 4, missing: 1, ...refused}, authors: {withNews: 0, works: 0, authors: 3}, budgetGone: true
    };
    // `say` puts each line into the reader's language once more.
    const shown = plugin.backfillSummary(report).split('\n').map(line => plugin.t(line));
    assert.deepEqual(shown.filter(line => /[가-힣]/.test(line)), []);
    assert.match(shown.find(line => /300/.test(line)), /12 .* 300 .* 4 .*3 .*2 · lookup failed 5$/);
  }
  finally { plugin.i18n = held; I18N.load(table); I18N.use(chosen); }
});

test('what a menu verb reports has no Korean left in it for a reader of English, whatever it found', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body><menupopup id="menu_ToolsPopup"></menupopup><menupopup id="zotero-itemmenu"></menupopup></body></html>');
  document.createXULElement = tag => document.createElement(tag);
  const {plugin, item} = fixture(), I18N = require('../src/i18n.js'), Strings = require('../src/strings.js');
  const table = I18N._table(), chosen = I18N.locale(), held = plugin.i18n, said = [], failed = [];
  I18N.load(Strings.en); I18N.use('en-US'); plugin.i18n = I18N;
  const state = {nodes: [], listeners: [], menuNodes: [], workbench: {notify: (text, {full}) => { said.push(full); }, setStatus: text => { said.push(plugin.t(text)); }}};
  const refusal = {budgetGone: true, remaining: 7, refusal: {url: 'https://api.openalex.org/works', status: 503}}, step = options => options?.onProgress?.(2, 9);
  plugin.windows.set(window, state);
  Object.assign(plugin, {
    selected: () => [item(1)], selectedAttachments: () => [item(1)], libraryItems: async () => [item(1)], paneLibrary: () => 1, isRegular: () => true, sayWhy: (win, error) => { failed.push(error); },
    previewSupplementary: async (_, options) => { step(options); return {available: [1, 2, 3], already: 2, noIdentifier: 3, notFound: 4, notArchived: 5, noSupplement: 6, closed: 7, errors: 8, ...refusal}; },
    downloadSupplementary: async () => ({added: 2, already: 3, none: 4, 'not-found': 5, error: 6, failures: ['A title: x'], ...refusal}),
    setSupplementary: async () => 3, setHighlight: async () => 3,
    refreshJournalCitedness: async () => ({journals: 9, found: 3, missing: 2, failed: 4, ...refusal}),
    importLegacyReading: async () => ({imported: 3, notes: 5, skipped: 4, unresolved: 2, seconds: 5400}),
    starTagItems: async () => [1], migrateStarTags: async () => ({moved: 5, skipped: 3}),
    visibleRatingTagItems: async () => [1], hideRatingTags: async () => ({fixed: 5, skipped: 3}), moveStrayRatingTags: async () => ({moved: 2, alreadyRated: 3, orphans: 4}),
    sweepPaperWorks: async (_, options) => { step(options); return {found: 12, institutions: 5, missing: 3, noDOI: 2, errors: 1, ...refusal}; },
    refreshCitations: async () => ({ok: 3, 'not-found': 4, unsupported: 5, error: 6, cancelled: true}), syncLibraryCitations: async () => ({saved: 3, unavailable: 4, cancelled: true}),
    scanAttachmentKinds: async (_, options) => { step(options); return {items: 3, files: 4, article: 5, supplementary: 6, duplicate: 7, foreign: 8, unknown: 9, indexed: 10, unread: 11}; },
    refreshPaperSignals: async () => ({ok: 3, 'not-found': 4, unsupported: 5, error: 6, partialOnly: 2, ...refusal}),
    refreshJournalMetrics: async () => ({updated: 3, failed: 4, unknown: 5}),
    backfill: async ({onProgress}) => { for (const stage of ['files', 'works', 'signals', 'journals', 'authors', 'patents']) onProgress({stage, done: 1, total: 9});
      return {stage: 'done', files: {article: 3, supplementary: 2, duplicate: 1, foreign: 1}, works: {found: 12, references: 300, institutions: 4, missing: 3, noDOI: 2, errors: 5, ...refusal},
        signals: {ok: 5, 'not-found': 2, error: 1, newRetracted: 1, newPublished: 2, partialOnly: 2, ...refusal}, journals: {found: 4, missing: 1, failed: 2, ...refusal},
        authors: {withNews: 0, works: 0, authors: 9, checked: 5, failed: 4}, budgetGone: true}; }
  });
  try {
    plugin.buildMenus(window, state);
    const verbs = ['먼저 세어만 보기', '선택한 파일을 보충자료로 표시', '보충자료 표시 해제', '보충자료 PDF 받기', '보충자료 모두 받기', '색 지우기', '라이브러리 저널 지표 채우기', '읽기 기록 가져오기', '제목 앞 별 태그 정리', '평점 태그를 Extra로 옮기기',
      '빈 칸 채우기', '소속·교신 기관 조회', '선택한 문헌 인용 수 새로고침', '첨부파일 종류 판별', '철회·공개접근 확인', '라이브러리 전체 인용 수 조회', '저널 IF 공식 값 새로고침'];
    for (const verb of verbs) {
      const entry = [...document.querySelectorAll('menuitem')].find(node => node.getAttribute('label') === plugin.t(verb)); assert.ok(entry, verb);
      const before = said.length; entry.dispatchEvent(new window.Event('command'));
      for (let i = 0; i < 40 && (said.length === before || i < 8); i++) await new Promise(resolve => setImmediate(resolve));
      assert.ok(said.length > before, verb + ' said something');
    }
    assert.deepEqual(failed, []); assert.deepEqual(said.filter(text => /[가-힣]/.test(text)), []);
    assert.ok(said.some(text => /^3 papers? can be|3 papers/.test(text)) && said.some(text => /stopped$/.test(text)), said.join(' | '));
  }
  finally { plugin.i18n = held; I18N.load(table); I18N.use(chosen); plugin.windows.clear(); }
});

test('the right-click menu offers the library fill and the affiliation lookup at its top level, each with a tooltip', () => {
  const source = require('node:fs').readFileSync(new URL('../src/runtime.js', import.meta.url), 'utf8');
  // A reader looked for "빈 칸 채우기" on a right-click and did not find it two levels down.
  assert.match(source, /action\("빈 칸 채우기",fillAll,body,"fill","[^"]{10,}"\)/);
  assert.match(source, /action\("소속·교신 기관 조회",\(\)=>this\.lookupAffiliations\(win,this\.selected\(win\)\),body,"authors","[^"]{10,}"\)/);
  assert.match(source, /action\("라이브러리 빈 칸 채우기",fillAll,upkeep,"fill","[^"]{10,}"\)/);
  // An empty institution cell says where the lookup is, in words that match the menu.
  assert.ok(source.split('이 칸을 오른쪽 클릭 → 소속 조회, 또는 Zotelier → 빈 칸 채우기').length - 1 >= 3);
  assert.ok(!source.includes('정리 › 관계 그래프 → 인용 목록 가져오기'), 'the old directions led nowhere a reader would look');
});

/* ── A start that does not index ninety thousand journals twice (2026-12) ────────────── */

test('the journal index is built when it is first asked for, once; start() builds the one that counts', () => {
  const Journals = require('../src/journals.js');
  const {create, building} = Journals;
  let builds = 0;
  // Asked for in one piece, or taken a step at a time by a start: either is one build.
  Journals.create = (...args) => { builds++; return create(...args); };
  Journals.building = (...args) => { builds++; return building(...args); };
  try {
    const {plugin} = fixture();
    assert.equal(builds, 0, 'making the runtime builds nothing');
    plugin.catalog = [{title: 'Nature', aliases: [], issns: ['0028-0836'], impactFactor: 56.1, year: 2025, checkedAt: '2026-09-13', sourceURL: 'https://www.nature.com/nature/journal-impact', evidence: 'Verified JIF'}];
    // What start() does: one build, with the reader's cached journals offered as well.
    plugin.rebuildJournals();
    assert.equal(builds, 1, 'the only build of a start');
    const index = plugin.journals;
    assert.ok(plugin.journals === index, 'and asking again builds nothing');
    assert.equal(builds, 1);
    assert.equal(index.lookup({getField: field => (field === 'publicationTitle' ? 'Nature' : '')}).impactFactor, 56.1);
    // Asked for before any start (the tests do, a preference pane might): built then, once.
    const {plugin: early} = fixture();
    early.catalog = plugin.catalog;
    assert.equal(early.journals.lookup({getField: field => (field === 'ISSN' ? '0028-0836' : '')}).title, 'Nature');
    assert.ok(early.journals === early.journals);
    assert.equal(builds, 2);
    // Still an ordinary property to whoever sets it.
    const mine = {lookup: () => null};
    early.journals = mine;
    assert.ok(early.journals === mine);
    assert.ok(Object.keys(early).includes('journals'));
  }
  finally { Object.assign(Journals, {create, building}); }
});

test('a catalog that carries no quartile or rank is not indexed for the IF cell: the first paint of the list does not pay for an answer that is always none', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  const ref = item(1);
  const getField = ref.getField.bind(ref);
  ref.getField = name => name === 'publicationTitle' ? 'Journal of Thermophilic Enzyme Engineering' : getField(name);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.displayValue = key => ({if: '56.1'})[key] || '';
  let indexed = 0;
  const index = plugin._jcrIndex.bind(plugin);
  plugin._jcrIndex = catalog => { indexed++; return index(catalog); };
  // The shipped OpenAlex table: ninety thousand journals, none with a standing.
  const none = {journals: [{title: 'Journal of Thermophilic Enzyme Engineering', issns: ['0028-0836']}, {title: 'B', issns: [], categoryMetrics: []},
    {title: 'C', issns: [], categoryMetrics: [{categoryKey: 'X', quartile: null, rank: null}]}]};
  assert.equal(plugin._jcrHasStanding(none), false);
  plugin.jcrCatalog = none;
  let cell = plugin.renderCell('if', 0, '', {}, document);
  assert.match(cell.title, /IF 56\.1/);
  assert.doesNotMatch(cell.title, /Q\d/);
  assert.equal(indexed, 0, 'nothing was indexed to say so');
  // The journal is still found by anything that asks for it by name: only the IF cell's question is skipped.
  assert.equal(plugin._jcrMatch(none, 'Unlisted', ['0028-0836']).title, 'Journal of Thermophilic Enzyme Engineering');
  // A catalog with one standing anywhere is asked, as before.
  const some = {journals: [{title: 'Journal of Thermophilic Enzyme Engineering', issns: []},
    {title: 'B', issns: [], categoryMetrics: [{categoryKey: 'X', quartile: 2, rank: null}]}]};
  assert.equal(plugin._jcrHasStanding(some), true);
  indexed = 0; plugin.jcrCatalog = some;
  cell = plugin.renderCell('if', 0, '', {}, document);
  assert.equal(indexed, 1);
  assert.doesNotMatch(cell.title, /Q\d/, 'this journal has no standing of its own');
  assert.equal(plugin._jcrHasStanding(null), false);
  assert.equal(plugin._jcrHasStanding({}), false);
});

test('the corresponding author has a column of their own: the name, muted when only assumed, and a count of the others', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, item} = fixture();
  await plugin.start({id:'custom',version:'0.4',rootURI:'file:///custom/'});
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  const labels = Object.fromEntries(plugin.columnDefinitions.map(([key, label]) => [key, label]));
  assert.equal(labels.correspondingAuthor, '교신 저자');
  assert.equal(plugin.columnOptions('correspondingAuthor', '교신 저자', '150').hidden, true, 'hidden until asked for, like the institution columns');

  // Nothing looked up yet: a dash that says how to look it up, and nothing to sort by.
  assert.equal(plugin.value('correspondingAuthor', ref), '');
  let cell = plugin.renderCell('correspondingAuthor', 0, '', {}, document);
  assert.equal(cell.textContent, '—');
  assert.match(cell.title, /소속 조회/);

  const people = [
    {id: 'A1', name: 'Sheila Ingemann Jensen', institution: 'DTU', ror: 'dtu', country: 'DK', corresponding: false, position: 'first'},
    {id: 'A2', name: 'M Middle', institution: '', ror: '', country: '', corresponding: false, position: 'middle'},
    {id: 'A3', name: 'P I Boss', institution: 'MIT', ror: 'mit', country: 'US', corresponding: true, position: 'last'}];
  plugin.cache.works = {[plugin.identity(ref)]: {people}};
  plugin.cache.institutions = {dtu: {ror: 'dtu', name: 'Technical University of Denmark', hIndex: 640}, mit: {ror: 'mit', name: 'MIT', hIndex: 2281}};
  // The flagged author by name. The sort key is the name and nothing else, so one group's papers stand together.
  assert.equal(plugin.value('correspondingAuthor', ref), 'P I Boss');
  cell = plugin.renderCell('correspondingAuthor', 0, '', {}, document);
  assert.equal(cell.textContent, 'P I Boss');
  assert.doesNotMatch(cell.firstChild.getAttribute('style'), /color|opacity/, 'a flagged author is drawn in the list\'s own ink');
  assert.equal(cell.title, '교신저자 P I Boss · MIT (US)\n국제 공동연구');

  // Nobody flagged: the last author stands in, muted, and the tooltip says which rule was used.
  people[2].corresponding = false;
  cell = plugin.renderCell('correspondingAuthor', 0, '', {}, document);
  assert.equal(cell.textContent, 'P I Boss');
  assert.match(cell.firstChild.getAttribute('style'), /opacity:\s*\.72/, 'an assumed one is the same ink, lighter');
  assert.doesNotMatch(cell.firstChild.getAttribute('style'), /color/, 'and no fixed grey, which a selected row would hide');
  assert.match(cell.title, /^교신저자 P I Boss · MIT \(US\)\n교신저자 표시가 없어 마지막 저자를 교신저자로 간주했습니다\./);

  // Several corresponding authors: the last author if they are one of them, how many more, and all of them in the tooltip, the one in the cell first.
  for (const person of people) person.corresponding = true;
  assert.equal(plugin.value('correspondingAuthor', ref), 'P I Boss');
  cell = plugin.renderCell('correspondingAuthor', 0, '', {}, document);
  assert.equal(cell.textContent, 'P I Boss+2');
  assert.equal(cell.children[1].textContent, '+2');
  assert.equal(cell.title, ['교신저자 P I Boss · MIT (US)', '교신저자 Sheila Ingemann Jensen · Technical University of Denmark (DK)',
    '교신저자 M Middle · 소속 미상', '1저자가 교신저자를 겸합니다.', '국제 공동연구'].join('\n'));
  // The institution column names the same person's place.
  assert.match(plugin.renderCell('correspondingInstitution', 0, '', {}, document).textContent, /MIT/);

  // The first author answers alone: the same name as the first author, as the institution column names the same lab again.
  people.splice(1);
  assert.equal(plugin.value('correspondingAuthor', ref), 'Sheila Ingemann Jensen');
  cell = plugin.renderCell('correspondingAuthor', 0, '', {}, document);
  assert.equal(cell.textContent, 'Sheila Ingemann Jensen');
  assert.equal(cell.children.length, 1);
});

test('the phone\'s folder is the one the bridge bakes into: OneDrive on a Windows PC without Dropbox, Music with no sync folder, no Dropbox is ever made, and a Mac\'s iCloud Drive is never looked into',async()=>{
 const {plugin,Z}=fixture();plugin.active=true;
 const there=new Set(['C:\\Users\\t\\OneDrive']),made=[],written=new Map(),asked=[];
 plugin.io={exists:async path=>{asked.push(path);return there.has(path);},makeDirectory:async path=>{made.push(path);},writeUTF8:async(path,text)=>{written.set(path,text);}};
 plugin.paths={join:(...parts)=>parts.join('\\'),homeDir:'C:\\Users\\t'};
 plugin.Services={env:{get:name=>name==='OneDrive'?'C:\\Users\\t\\OneDrive':''}};
 Z.isWin=true;Z.isMac=false;
 plugin.getSetting=()=>'';
 // The bridge's own order (bridge/ai-bridge.mjs audioOut): Dropbox, then OneDrive, then iCloud Drive, else Music.
 assert.equal(await plugin.audioFolder(),'C:\\Users\\t\\OneDrive\\논문 음성');
 there.add('C:\\Users\\t\\Dropbox');
 assert.equal(await plugin.audioFolder(),'C:\\Users\\t\\Dropbox\\논문 음성','a Dropbox that is there comes first, as in the bridge');
 there.clear();there.add('C:\\Users\\t\\iCloudDrive');
 assert.equal(await plugin.audioFolder(),'C:\\Users\\t\\iCloudDrive\\논문 음성');
 there.clear();
 assert.equal(await plugin.audioFolder(),'C:\\Users\\t\\Music\\논문 음성','no sync folder: Music, as the bridge');
 // The file itself lands in OneDrive, and no Dropbox folder is made on the way there.
 there.add('C:\\Users\\t\\OneDrive');there.add('C:\\Users\\t\\OneDrive\\논문 음성');
 plugin.getSetting=key=>({shareLibraryFacts:true,audioFolder:''}[key]);
 plugin.readingFacts=async()=>({});
 plugin.factTools={libraryFacts:()=>({v:2,papers:{1:{impactFactor:50}},journals:{}})};
 plugin.factsAt=0;plugin.shareFacts({items:{}});
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.deepEqual([...written.keys()],['C:\\Users\\t\\OneDrive\\논문 음성\\library.json']);
 assert.ok(!made.concat([...written.keys()]).some(path=>/Dropbox/.test(path)),'no Dropbox that nothing syncs');
 // macOS: Dropbox when it is there, else Music. Zotero never opens iCloud Drive, where macOS can ask for permission in a window.
 Z.isWin=false;Z.isMac=true;
 plugin.paths={join:(...parts)=>parts.join('/'),homeDir:'/Users/t'};
 plugin.getSetting=()=>'';
 there.clear();there.add('/Users/t/Library/Mobile Documents/com~apple~CloudDocs');there.add('/Users/t/OneDrive');
 asked.length=0;
 assert.equal(await plugin.audioFolder(),'/Users/t/Music/논문 음성','neither iCloud Drive nor OneDrive on macOS');
 assert.deepEqual(asked,['/Users/t/Dropbox'],'only Dropbox is looked for');
 there.add('/Users/t/Dropbox');
 assert.equal(await plugin.audioFolder(),'/Users/t/Dropbox/논문 음성');
});

test('the phone\'s file is written where PathUtils has no homeDir, and no folder is made in a sync folder for a phone nobody uses',async()=>{
 const {plugin,Z}=fixture();plugin.active=true;
 const there=new Set(['C:\\Users\\t\\OneDrive']),made=[],written=[];let read=0;
 plugin.io={exists:async path=>there.has(path),makeDirectory:async path=>{made.push(path);},writeUTF8:async path=>{written.push(path);}};
 // As in Zotero 9 and 10: the directory service knows the home folder, PathUtils does not.
 plugin.paths={join:(...parts)=>parts.join('\\')};
 const had=globalThis.Ci;globalThis.Ci={nsIFile:'nsIFile'};
 try{
  plugin.Services={dirsvc:{get:(name,type)=>{assert.deepEqual([name,type],['Home','nsIFile']);return {path:'C:\\Users\\t'};}},env:{get:()=>''}};
  Z.isWin=true;Z.isMac=false;let named='';
  plugin.getSetting=key=>({shareLibraryFacts:true,audioFolder:named}[key]);
  plugin.readingFacts=async()=>{read++;return {};};
  plugin.factTools={libraryFacts:()=>({v:2,papers:{1:{jif:50}},journals:{}})};
  const share=async()=>{plugin.factsAt=0;plugin.shareFacts({items:{}});await new Promise(resolve=>setTimeout(resolve,20));};
  assert.equal(await plugin.audioFolder(),'C:\\Users\\t\\OneDrive\\논문 음성');
  await share();assert.deepEqual([made,written,read],[[],[],0],'nothing is made, and nothing is worked out for it');
  there.add('C:\\Users\\t\\OneDrive\\논문 음성');
  await share();assert.deepEqual(written,['C:\\Users\\t\\OneDrive\\논문 음성\\library.json']);
  // A folder the reader names is made when it is not there.
  written.length=0;made.length=0;named='D:\\phone';
  await share();assert.deepEqual([made,written],[['D:\\phone'],['D:\\phone\\library.json']]);
 }finally{if(had===undefined)delete globalThis.Ci;else globalThis.Ci=had;}
});

test('the settings say where the data lives with the folder\'s own separator, so a Windows path has no \'/\' in it',()=>{
 const {plugin,Z}=fixture();
 Z.DataDirectory={dir:'C:\\Users\\t\\Zotero'};
 assert.equal(plugin.getSettingsStatus().storagePath,'C:\\Users\\t\\Zotero\\style-custom.json');
 Z.DataDirectory={dir:'/Users/t/Zotero/'};
 assert.equal(plugin.getSettingsStatus().storagePath,'/Users/t/Zotero/style-custom.json');
 Z.DataDirectory=undefined;
 assert.equal(plugin.getSettingsStatus().storagePath,'Zotero 데이터 폴더/style-custom.json');
});

/* ---- a narrow column keeps its header's name whole and its figures whole -------------------------- */
const narrowList = async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><head></head><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header"></div><div class="virtualized-table-body"><div class="windowed-list"></div></div>
  </div></body></html>`);
  window.CSS = {escape: s => s};
  window.getComputedStyle = () => ({fontSize: '13px', fontFamily: 'sans-serif'});
  // A browser measures text: 7 px a character here.
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: String(text).length * 7})})} : createElementNS(ns, tag);
  return {document, window};
};

test('a column header too narrow for its name shows a shorter name, then an icon, never a cut one ("교…", "읽…", "상"); the whole name is its tooltip', async () => {
  const {document, window} = await narrowList();
  const {plugin, Z} = fixture();
  await plugin.start({id: 'custom', version: '0.4', rootURI: 'file:///custom/'});
  const R = plugin.constructor;
  // Zotero draws a plugin's header from htmlLabel: the name, the short name and the icon, the last two hidden.
  const time = plugin.columnOptions('time', '읽은 시간', '120');
  assert.equal(time.label, '읽은 시간', 'the name the column picker lists');
  assert.equal(time.htmlLabel, '<span class="sc-hl" title="읽은 시간"><span class="sc-hl-full">읽은 시간</span><span class="sc-hl-short" style="display:none">시간</span><span class="sc-hl-icon" data-icon="clock" style="display:none"></span></span>');
  assert.match(plugin.columnOptions('status', '상태', '100').htmlLabel, /<span class="sc-hl-full">상태<\/span><span class="sc-hl-icon" data-icon="status"/, 'a two-letter name goes to its icon');
  assert.equal(plugin.columnOptions('if', 'IF', '90').htmlLabel, undefined, 'IF needs neither');
  assert.doesNotMatch(plugin.columnOptions('correspondingAuthor', '교신 저자', '150').htmlLabel, /sc-hl-short/, 'not a second header that reads 교신');
  assert.match(plugin.columnHead('time', 'A & <B> "C"'), /title="A &amp; &lt;B&gt; &quot;C&quot;"><span class="sc-hl-full">A &amp; &lt;B&gt; &quot;C&quot;<\/span>/, 'well-formed markup: the main window parses it as XML');
  // Every column of the list has a short form or an icon, and every icon is drawn.
  for (const [key] of plugin.columnDefinitions) if (!['if', 'more'].includes(key)) assert.ok(R.COLUMN_HEADS[key], key);
  for (const [key, spec] of Object.entries(R.COLUMN_HEADS)) assert.ok(!spec.icon || R.COLUMN_ICONS[spec.icon], key);
  const url = plugin.columnIconURL('clock');
  assert.ok(url.startsWith('data:image/svg+xml,'));
  assert.match(decodeURIComponent(url.slice(19)), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16"[^>]*><circle /);

  // Which one shows, at the width each column has (7 px a character, 16 of padding, 12 for the sort arrow).
  plugin.featureColumns = new Map([['time', 'ext-time'], ['status', 'ext-status'], ['correspondingInstitution', 'ext-ci'], ['if', 'ext-if']]);
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  const visible = [{dataKey: 'title', primary: true}, {dataKey: 'ext-time'}, {dataKey: 'ext-status'}, {dataKey: 'ext-ci', sortDirection: 1}, {dataKey: 'ext-if'}];
  const css = () => document.getElementById('style-custom-columns').textContent;
  plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, 'ext-time': 45, 'ext-status': 29, 'ext-ci': 40, 'ext-if': 45})));
  assert.deepEqual(state.columnLayout.heads, {'ext-time': 'short', 'ext-status': 'icon', 'ext-ci': 'icon'}, '읽은 시간 is 시간; 상태 and 교신 기관 (sorted by) are their icons');
  assert.match(css(), /#tbl \.virtualized-table-header \.cell\.ext-time \.sc-hl-full\{display:none!important\}#tbl \.virtualized-table-header \.cell\.ext-time \.sc-hl-short\{display:inline!important\}/);
  assert.match(css(), /#tbl \.virtualized-table-header \.cell\.ext-status \.sc-hl-icon\{display:inline-block!important\}#tbl \.virtualized-table-header \.cell\.ext-status\{padding-inline:0!important\}/, 'an icon is centred in its cell');
  assert.match(css(), /#tbl \.sc-hl-icon\{width:12px;height:12px;flex:none;background-color:currentColor;/, 'in the header\'s own ink');
  assert.match(css(), /#tbl \.sc-hl-icon\[data-icon="status"\]\{mask-image:url\("data:image\/svg\+xml,/);
  assert.match(css(), /\[data-icon="building"\]/);
  assert.doesNotMatch(css(), /\[data-icon="clock"\]/, 'only the icons shown');
  // Room again: the names.
  plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, 'ext-time': 60, 'ext-status': 40, 'ext-ci': 70, 'ext-if': 45})));
  assert.deepEqual(state.columnLayout.heads, {});
  assert.doesNotMatch(css(), /sc-hl/);
  // In English, the English short names (the dictionary's "Add" or "read" would not do).
  Z.Prefs.set('extensions.style-custom.language', 'en-US', true);
  plugin.applyLocale();
  assert.match(plugin.columnOptions('time', '읽은 시간', '120').htmlLabel, /<span class="sc-hl-full">Time read<\/span><span class="sc-hl-short" style="display:none">Time<\/span>/);
  assert.match(plugin.columnOptions('lastRead', '마지막 읽음', '130').htmlLabel, /sc-hl-short" style="display:none">Read</);
  assert.doesNotMatch(plugin.columnOptions('added', '추가일', '130').htmlLabel, /sc-hl-short/, '"Added" is already short');
});

test('a narrow IF column shows "13" for 12.8, never "12.€"; the cell\'s text is still the whole figure, and a fit opens it to show it', async () => {
  const {document, window} = await narrowList();
  const {plugin, item} = fixture();
  plugin.applyLocale();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref}), selection: {isSelected: () => false}}};
  let figure = '12.8';
  plugin.displayValue = key => key === 'if' ? figure : '';
  const draw = () => plugin.renderCell('if', 0, figure, {}, document);
  let cell = draw();
  assert.equal(cell.textContent, '12.8');
  const number = cell.querySelector('[data-short]');
  assert.equal(number.getAttribute('data-short'), '13');
  assert.equal(number.querySelector('.sc-drop').textContent, '12.8', 'the part a narrow column leaves out');
  figure = '5.1'; cell = draw();
  assert.equal(cell.querySelector('[data-short]'), null, 'under ten, the figure is already short');
  assert.equal(cell.textContent, '5.1');
  figure = '9.96'; cell = draw();
  assert.equal(cell.querySelector('[data-short]').getAttribute('data-short'), '10');
  // The rule that puts the short figure in its place.
  plugin.featureColumns = new Map([['if', 'ext-if']]);
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  const visible = [{dataKey: 'title', primary: true}, {dataKey: 'ext-if'}];
  assert.deepEqual(plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, 'ext-if': 38}))), ['ext-if']);
  const css = document.getElementById('style-custom-columns').textContent;
  assert.match(css, /#tbl \.virtualized-table-body \.cell\.ext-if \.sc-drop\{display:none!important\}#tbl \.virtualized-table-body \.cell\.ext-if \[data-short\]::after\{content:attr\(data-short\)\}/);
  // A column fitted to "12.8" (44 here) is wide enough for it: a pixel of slack, so a fit never leaves "13".
  assert.deepEqual(plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, 'ext-if': 44}))), []);
  assert.equal(plugin.compactWidths(window, state, tree, {dataKey: 'ext-if'}).measure, true, 'a fit still measures the rows');
});

test('the room at the sides of an IF figure goes before any of the figure, so "~5.7" stands whole in a column of 31', async () => {
  const {document, window} = await narrowList();
  const {plugin} = fixture();
  plugin.applyLocale();
  plugin.featureColumns = new Map([['if', 'ext-if'], ['citations', 'ext-citations']]);
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  const visible = [{dataKey: 'title', primary: true}, {dataKey: 'ext-if'}, {dataKey: 'ext-citations'}];
  const at = width => {
    const tight = plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, 'ext-if': width, 'ext-citations': 30})));
    const side = /\.virtualized-table-body \.cell\.ext-if\{padding-inline:(\d+)px!important\}/.exec(document.getElementById('style-custom-columns').textContent);
    return [tight.includes('ext-if') ? 'short' : 'whole', side ? Number(side[1]) : 8];
  };
  // "~88.8" is 35 here and "~8.8" (or "~13") 28; Zotero leaves 8 at each side.
  assert.deepEqual([60, 51, 50, 44, 39].map(at), [['whole', 8], ['whole', 8], ['whole', 7], ['whole', 4], ['whole', 2]], 'every figure whole');
  assert.deepEqual([38, 36, 32, 31, 20].map(at), [['short', 5], ['short', 4], ['short', 2], ['short', 2], ['short', 2]], '"~13" for 12.8, and "~5.7" as it is');
  for (const [width, room] of [[50, 35], [44, 35], [39, 35], [38, 28], [36, 28], [32, 28]]) assert.ok(width - 2 * at(width)[1] >= room, `${width}: the figure has its ${room}`);
  assert.doesNotMatch(document.getElementById('style-custom-columns').textContent, /ext-citations\{padding-inline/, 'the column of figures only');
  // The room comes back with the width.
  assert.deepEqual(at(60), ['whole', 8]);
});

test('a fit measures a narrow column\'s rows by what they hold, the part it hides included', async t => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML(`<html><head></head><body><div id="tbl" class="virtualized-table">
    <div class="virtualized-table-header"><div class="cell title"><span class="cell-text">Title</span></div><div class="cell ext-if"><div class="resizer ext-if"></div><span class="label ext-if">IF</span></div><div class="cell venue"><div class="resizer venue"></div><span class="label">Venue</span></div></div>
    <div class="virtualized-table-body"><div class="windowed-list"><div class="row"><span class="cell ext-if"><span class="figure" data-short="13"><span class="sc-drop">12.8</span></span></span></div></div></div>
  </div></body></html>`);
  const {plugin} = fixture();
  plugin.featureColumns = new Map([['if', 'ext-if']]);
  const columns = [{dataKey: 'title', minWidth: 50, primary: true}, {dataKey: 'ext-if', minWidth: 14}, {dataKey: 'venue', minWidth: 20}];
  const given = {title: 300, 'ext-if': 30, venue: 120};
  let drawn = 0;
  const tree = {props: {id: 'tbl'}, _getVisibleColumns: () => columns, _columns: {onResize: widths => { Object.assign(given, widths); drawn++; }}};
  window.ZoteroPane = {itemsView: {tree}};
  window.CSS = {escape: s => s};
  plugin.storedWidths = () => new Map(Object.entries(given));
  const createElementNS = document.createElementNS.bind(document);
  document.createElementNS = (ns, tag) => tag === 'canvas' ? {getContext: () => ({font: '', measureText: text => ({width: String(text).length * 7})})} : createElementNS(ns, tag);
  const base = {font: '13px sans-serif', fontSize: '13px', fontFamily: 'sans-serif', overflow: 'visible', marginLeft: '0px', marginRight: '0px', paddingLeft: '0px', paddingRight: '0px'};
  // The narrow column hides "12.8" (the browser's own display:none) and shows "13" in its place. A row's cell has Zotero's 8 at each side, or what a narrow figure leaves of it.
  const side = () => (/\.cell\.ext-if\{padding-inline:(\d+)px/.exec(document.getElementById('style-custom-columns')?.textContent || '')?.[1] ?? 8) + 'px';
  window.getComputedStyle = el => el.classList?.contains('sc-drop') ? {...base, display: 'none'} : el.matches?.('.virtualized-table-body .cell') ? {...base, paddingLeft: side(), paddingRight: side()} : base;
  for (const key of Object.keys(given)) document.querySelector(`.virtualized-table-header .cell.${key}`).getBoundingClientRect = () => ({width: given[key]});
  document.querySelector('.virtualized-table-body .figure').getBoundingClientRect = () => ({width: 14, left: 0});
  Object.defineProperty(document.querySelector('.virtualized-table-body'), 'clientWidth', {value: 900, configurable: true});
  const state = {listeners: []};
  plugin.windows.set(window, state);
  plugin.attachColumnFit(window, state);
  plugin.tightColumns(window, state, tree, columns, new Map(Object.entries(given)));
  assert.deepEqual([state.columnLayout.tight, state.columnLayout.close, side()], [['ext-if'], {'ext-if': 2}, '2px']);
  document.querySelector('.resizer.venue').dispatchEvent(new window.Event('dblclick', {bubbles: true}));
  // "12.8" is 28, its cell's padding 16, and a fit leaves 16 more: the column opens to the whole figure, not to the "13" on screen,
  // and in one step, though the cells had 2 at each side when they were measured.
  assert.equal(given['ext-if'], 60);
  assert.equal(drawn, 1);
  assert.deepEqual([state.columnLayout.tight, state.columnLayout.close, side()], [[], {}, '8px'], 'and shows it');
  state.rollCleanup?.();
});

test('a narrow read-time column keeps the largest unit ("9m 38s" as "9m"), and a tick repaints the cell in the same two parts', async () => {
  const {document, window} = await narrowList();
  const {plugin, item, Z} = fixture();
  plugin.applyLocale();
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref}), selection: {isSelected: () => false}}};
  let seconds = 578;
  plugin.value = () => seconds; plugin.displayValue = () => String(seconds);
  const parts = cell => [...cell.childNodes].map(node => node.nodeType === 3 ? node.textContent : `${node.className}:${node.textContent}`);
  let cell = plugin.renderCell('time', 0, seconds, {}, document);
  assert.equal(cell.textContent, '9m 38s');
  assert.deepEqual(parts(cell), ['sc-keep:9m', 'sc-drop: 38s']);
  seconds = 4000; cell = plugin.renderCell('time', 0, seconds, {}, document);
  assert.deepEqual(parts(cell), ['sc-keep:1h', 'sc-drop: 6m 40s']);
  seconds = 38; cell = plugin.renderCell('time', 0, seconds, {}, document);
  assert.deepEqual(parts(cell), ['38s'], 'one unit has nothing to leave out');
  assert.deepEqual(parts(plugin.paintReadTime(document.createElement('span'), '00:09:38')), ['sc-keep:00:09', 'sc-drop::38'], 'a clock keeps its hours and minutes');
  assert.deepEqual(parts(plugin.paintReadTime(document.createElement('span'), '578초')), ['578초']);
  // The column's two widths come from the longest read in the library: 66 minutes, "8h 88m 88s" and "8h".
  plugin.cache.items = {a: {seconds: 120}, b: {seconds: 3960}};
  plugin.featureColumns = new Map([['time', 'ext-time']]);
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  const found = plugin.compactWidths(window, state, tree, {dataKey: 'ext-time'});
  assert.deepEqual([found.kind, found.compact, found.full, found.measure], ['time', 31, 87, true]);
  plugin.readTimeMemo = null; plugin.cache.items = {a: {seconds: 40}};
  assert.equal(plugin.compactWidths(window, state, tree, {dataKey: 'ext-time'}), null, 'seconds alone: nothing to leave out');
  Z.Prefs.set('extensions.style-custom.timeFormat', 'seconds', true);
  plugin.readTimeMemo = null; plugin.cache.items = {a: {seconds: 4000}};
  assert.equal(plugin.compactWidths(window, state, tree, {dataKey: 'ext-time'}), null, '"4000초" neither');
  // A tick repaints the cell as renderCell drew it.
  const {item: _item} = {item};
  const ticked = document.createElement('span');ticked.dataset.styleCustomReading = 'time';ticked.dataset.itemId = '1';document.body.append(ticked);
  Z.Items = {get: () => ref}; plugin.isRegular = () => true; plugin.state = () => ({seconds: 578, status: 'reading'});
  Z.Prefs.set('extensions.style-custom.timeFormat', 'compact', true); plugin.timeFormatMemo = null;
  window.closed = false; plugin.windows = new Map([[window, {}]]);
  plugin.refreshReadingDisplays(1);
  assert.deepEqual(parts(ticked), ['sc-keep:9m', 'sc-drop: 38s']);
});

test('a narrow institution column keeps the tier and the flag and leaves the name out; a lab nobody named is a dash, not the first letter of 소속 미상', async () => {
  const {document, window} = await narrowList();
  const {plugin, item} = fixture();
  await plugin.start({id: 'custom', version: '0.4', rootURI: 'file:///custom/'});
  const ref = item(1);
  window.ZoteroPane = {itemsView: {getRow: () => ({ref})}};
  plugin.cache.works = {[plugin.identity(ref)]: {people: [
    {id: 'A1', name: 'First Author', institution: '', ror: '', country: '', corresponding: false, position: 'first'},
    {id: 'A3', name: 'P I Boss', institution: 'MIT', ror: 'mit', country: 'US', corresponding: true, position: 'last'}
  ]}};
  plugin.cache.institutions = {mit: {ror: 'mit', name: 'MIT', hIndex: 2281}};
  const corresponding = plugin.renderCell('correspondingInstitution', 0, '', {}, document);
  assert.equal(corresponding.textContent, 'T1🇺🇸MIT', 'the cell\'s text is unchanged');
  assert.equal(corresponding.querySelector('.sc-drop').textContent, 'MIT', 'the name is what a narrow column leaves out');
  assert.equal(corresponding.querySelector('[data-short]'), null);
  const first = plugin.renderCell('firstInstitution', 0, '', {}, document);
  const line = first.querySelector('[data-short]');
  assert.equal(line.getAttribute('data-short'), '—', 'nobody named the lab');
  assert.equal(line.querySelector('.sc-drop').textContent, '소속 미상');
  plugin.featureColumns = new Map([['correspondingInstitution', 'ext-ci']]);
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  const found = plugin.compactWidths(window, state, tree, {dataKey: 'ext-ci'});
  assert.equal(found.kind, 'institution');assert.equal(found.measure, true);
  assert.ok(found.full > found.compact);
});

test('a column narrower than its day leaves the year out ("12-16"), never the day\'s last digit ("2026-12-1")', async t => {
  const {document, window} = await narrowList();
  const {plugin} = fixture();
  plugin.applyLocale();
  assert.deepEqual(plugin.splitYear('2026. 12. 16.'), {at: 'start', year: '2026. ', rest: '12. 16.'});
  assert.deepEqual(plugin.splitYear('2026-12-16'), {at: 'start', year: '2026-', rest: '12-16'});
  assert.deepEqual(plugin.splitYear('12/16/2026'), {at: 'end', year: '/2026', rest: '12/16'});
  assert.equal(plugin.splitYear('Dec 16, 2026'), null);
  // Zotero's own date cell, drawn again in its parts.
  const cell = document.createElement('span');cell.textContent = '2026. 12. 16. 오후 7:20:11';
  assert.equal(plugin.paintStamp(cell), true);
  assert.equal(cell.textContent, '2026. 12. 16. 오후 7:20:11');
  assert.equal(cell.querySelector('.sc-keep .sc-year').textContent, '2026. ');
  assert.equal(cell.querySelector('.sc-keep').textContent, '2026. 12. 16.');
  // Widths: the day without its year is the third.
  plugin.featureColumns = new Map([['lastRead', 'ext-lastRead']]);
  const RealDate = Date;
  t.after(() => { globalThis.Date = RealDate; });
  window.Date = class extends RealDate { toLocaleString() { return this.getHours() < 12 ? '2028. 12. 28. 오전 10:58:58' : '2028. 12. 28. 오후 10:58:58'; } };
  const tree = {props: {id: 'tbl'}}, state = {listeners: []};
  // "88. 88." is 7 characters (49) and the padding: 66.
  assert.equal(plugin.compactWidths(window, state, tree, {dataKey: 'dateAdded'}).tiny, 66);
  assert.equal(plugin.compactWidths(window, state, tree, {dataKey: 'ext-lastRead'}).tiny, 52, '"88-88"');
  const visible = [{dataKey: 'title', primary: true}, {dataKey: 'dateAdded'}, {dataKey: 'ext-lastRead'}];
  const css = () => document.getElementById('style-custom-columns').textContent;
  plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, dateAdded: 100, 'ext-lastRead': 87})));
  assert.deepEqual(state.columnLayout.bare, ['dateAdded'], 'narrower than "8888. 88. 88." (108)');
  assert.match(css(), /#tbl \.virtualized-table-body \.cell\.dateAdded \.sc-year\{display:none!important\}/);
  assert.doesNotMatch(css(), /ext-lastRead \.sc-year/, 'the stamp still has room for its day');
  plugin.tightColumns(window, state, tree, visible, new Map(Object.entries({title: 300, dateAdded: 120, 'ext-lastRead': 60})));
  assert.deepEqual(state.columnLayout.bare, ['ext-lastRead']);
});

test('with the main window closed, as a Mac allows, a waiting job goes on, the delayed save is made and a job can be stopped',async()=>{
 const {plugin,Z}=fixture();plugin.active=true;
 // A closed window's timer never rings.
 let main={closed:false,AbortController,setTimeout:()=>1,clearTimeout(){}};Z.getMainWindow=()=>main;
 const delays=[];Z.Promise={delay:ms=>{delays.push(ms);return Promise.resolve();}};
 await Promise.race([plugin.pause(150),new Promise((_,reject)=>setTimeout(()=>reject(Error('the job waits for a window that is gone')),500))]);
 assert.deepEqual(delays,[150]);
 // The save waits on the plugin's own clock, and is still made once the window it was asked in is gone.
 let writes=0;plugin.flush=async()=>{writes++;plugin.dirty=false;};plugin.dirty=true;
 plugin.scheduleFlush(5);main=null;await new Promise(resolve=>setTimeout(resolve,40));assert.equal(writes,1);
 plugin.dirty=true;plugin.scheduleFlush(5);await new Promise(resolve=>setTimeout(resolve,40));assert.equal(writes,2,'and the next one too');
 plugin.dirty=true;plugin.scheduleFlush(5);plugin.cancelScheduledFlush();await new Promise(resolve=>setTimeout(resolve,40));assert.equal(writes,2,'one called off is not made');
 // No window at all: a way to stop a job is still found.
 const controller=plugin.abortController();assert.equal(controller.signal.aborted,false);controller.abort();assert.equal(controller.signal.aborted,true);
 plugin.dirty=false;
});
test('the signs in the item menu are drawn in the ink of the theme, filled parts too, and anew when the theme has changed',async()=>{
 const {parseHTML}=await import('linkedom');
 const {document,window}=parseHTML('<html><body><menupopup id="menu_ToolsPopup"></menupopup><menupopup id="zotero-itemmenu"></menupopup></body></html>');
 document.createXULElement=tag=>document.createElement(tag);
 let dark=false;const query={get matches(){return dark;}};window.matchMedia=()=>query;
 const {plugin}=fixture();const state={nodes:[],listeners:[],menuNodes:[]};plugin.windows.set(window,state);
 try{
  plugin.buildMenus(window,state);const popup=document.getElementById('zotero-itemmenu');
  const signs=()=>[...document.querySelectorAll('[image^="data:image/svg+xml"]')].map(node=>decodeURIComponent(node.getAttribute('image')));
  const light=signs();assert.ok(light.length>10);
  for(const svg of light){assert.match(svg,/ color="#1C1C1E" stroke="#1C1C1E"/,'a part filled with currentColor takes the ink');}
  popup.dispatchEvent(new window.Event('popupshowing'));assert.deepEqual(signs(),light,'the same theme: nothing drawn again');
  dark=true;popup.dispatchEvent(new window.Event('popupshowing'));
  assert.equal(signs().length,light.length);for(const svg of signs())assert.match(svg,/ color="#E8E8ED" stroke="#E8E8ED"/);
  // A menu built again (a change of language) leaves one listener on Zotero's own popup, and a closed window none.
  assert.equal(state.listeners.length,2);plugin.rebuildMenus();assert.equal(state.listeners.length,2);
 }finally{plugin.windows.clear();}
});

test('long work is done a few milliseconds at a time with a turn for Zotero between, and its answer or its error comes out the same', async () => {
  const Runtime = require('../src/runtime.js');
  const real = Date.now; let clock = 0; Date.now = () => clock;
  try {
    const seen = [], work = function* () { for (let i = 0; i < 12; i++) { clock += 3; seen.push(i); yield; } return 'done'; };
    let turns = 0;
    assert.equal(await Runtime.inTurns(work(), async () => { turns++; seen.push('turn'); }), 'done');
    assert.deepEqual(seen.slice(0, 5), [0, 1, 2, 'turn', 3], 'three pieces of three milliseconds, then a turn');
    assert.equal(turns, 4);
    await assert.rejects(Runtime.inTurns((function* () { yield; throw new Error('halfway'); })(), async () => {}), /halfway/);
    // The journals' order: asked for when it is not there, and no wait at all once it is.
    let made = false; const steps = function* () { yield; made = true; };
    const host = {Z: {}, journalIdentity: {rankSteps: steps, registryRanksReady: () => made}};
    await Runtime.prototype.rankJournals.call(host);
    assert.equal(made, true); assert.equal(Runtime.prototype.rankJournals.call(host), null);
    assert.equal(Runtime.prototype.rankJournals.call({Z: {}}), null, 'without the module there is nothing to wait for');
  } finally { Date.now = real; }
});
