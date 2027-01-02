/* Original, library-scoped workbench data services. UI consumers must use textContent. */
(function(root) {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safe = (fn, fallback='') => { try { return fn() ?? fallback; } catch (_) { return fallback; } };
  const plain = html => String(html || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<\/(?:p|div|li|h[1-6])>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g,(_,c)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",nbsp:' '}[c])).trim();
  const remarkRevisions=new WeakMap();
  // `home` is the window whose work panel this serves; without one, what is opened goes to Zotero's front window.
  function create({Zotero:Z,runtime,window:home=null}) {
    let scope = Z.Libraries.userLibraryID;
    const valid = item => item && !item.deleted && !item.isFeedItem;
    const get = async id => {
      const n=Number(id); if (!Number.isSafeInteger(n)||n<=0) throw new Error('Invalid item ID');
      const item=await Z.Items.getAsync(n); if(!valid(item)) throw new Error('Item is unavailable'); return item;
    };
    const field = (item,key) => String(safe(()=>item.getField(key)));
    const pause = (ms = 0) => Z.Promise?.delay ? Z.Promise.delay(ms) : Promise.resolve();
    const library = id => { const value=Z.Libraries.get(Number(id)); if(!value||value.libraryType==='feed') throw new Error('Library is unavailable');return value; };
    async function all(id=scope) {library(id);return (await Z.Items.getAll(Number(id),false,false)).filter(valid);}
    async function selected(ids,lookup=get) {
      if(ids===undefined||ids===null)return all();
      if(!Array.isArray(ids))throw new TypeError('Item IDs must be an array');
      return Promise.all([...new Set(ids.map(String))].map(lookup));
    }
    /* One read of each item per call: a paper's attachment and an annotation's attachment are the same
       object, and asking Zotero for it once per annotation was most of the cost of reading a library. */
    const memoGet=(cache=new Map())=>id=>{const key=String(id);if(!cache.has(key))cache.set(key,get(id));return cache.get(key);};
    async function children(ids,kind,lookup=get) {
      const input=await selected(ids,lookup), output=new Map();
      const add=item=>{if(valid(item))output.set(item.id,item);};
      for(let i=0;i<input.length;i++) {
        const item=input[i];
        if(kind==='notes') {
          if(item.isNote?.())add(item);
          else if(item.isRegularItem?.())for(const id of item.getNotes())add(await lookup(id));
        } else {
          const attachments=item.isAttachment?.()?[item]:item.isRegularItem?.()?await Promise.all(item.getAttachments().map(lookup)):[];
          if(kind==='annotations'&&item.isAnnotation?.())add(item);
          for(const attachment of attachments) {
            if(kind==='attachments')add(attachment);
            else if(attachment.isFileAttachment?.())for(const annotation of attachment.getAnnotations())add(annotation);
          }
        }
        if(i%100===99)await pause();
      }
      return [...output.values()];
    }
    function guard(items) {
      for(const item of items) {
        if(!valid(item)||!item.isEditable?.()||!library(item.libraryID).editable)throw new Error('Item is read-only');
        if(item.hasChanged?.())throw new Error('Item has unsaved changes; save it before editing');
      }
    }
    async function mutate(items,operation,fields=[]) {
      guard(items);
      const touched=new Map();
      const capture=item=>Object.fromEntries(fields.map(field=>[field,field==='tags'?item.getTags().map(t=>({...t})):JSON.parse(JSON.stringify(item.getRelations()))]));
      const write=async(item,change)=>{
        guard([item]);
        // Capture our normalized result before save() yields to other editors.
        try{change();}finally{touched.set(item,capture(item));}
        return item.save();
      };
      try {return await Z.DB.executeTransaction(async()=>{guard(items);return operation(write);});}
      catch(error) {
        for(const [item,written] of touched) {
          try {
            const latest=capture(item),changes={};
            for(const field of fields) {
              const pairs=value=>field==='tags'?value.map(t=>[t.tag,t]):Object.entries(value).flatMap(([predicate,objects])=>(Array.isArray(objects)?objects:[objects]).map(object=>[JSON.stringify([predicate,object]),{predicate,object}]));
              const before=new Map(pairs(written[field])),after=new Map(pairs(latest[field]));
              changes[field]={removed:new Set([...before.keys()].filter(k=>!after.has(k))),added:[...after].filter(([k,v])=>!before.has(k)||JSON.stringify(before.get(k))!==JSON.stringify(v)).map(([,v])=>v)};
              item._clearChanged(field);
            }
            await item.reload(fields,true);
            // Reapply only differences made after our write. Leave them pending;
            // no edit belonging to another editor is saved by this rollback.
            for(const field of fields) {
              const {removed,added}=changes[field];if(!removed.size&&!added.length)continue;
              if(field==='tags') {
                const replacements=new Set(added.map(t=>t.tag));
                item.setTags([...item.getTags().filter(t=>!removed.has(t.tag)&&!replacements.has(t.tag)),...added]);
              } else {
                const relations={};
                for(const [predicate,objects] of Object.entries(item.getRelations())) {
                  const values=(Array.isArray(objects)?objects:[objects]).filter(object=>!removed.has(JSON.stringify([predicate,object])));
                  if(values.length)relations[predicate]=values;
                }
                for(const {predicate,object} of added){relations[predicate]||=[];if(!relations[predicate].includes(object))relations[predicate].push(object);}
                item.setRelations(relations);
              }
            }
          }catch(reloadError){Z.logError?.(reloadError);}
        }
        throw error;
      }
    }
    async function snapshot(libraryID=scope) {
      library(libraryID);scope=Number(libraryID);
      const items=(await all(scope)).filter(i=>i.isRegularItem?.()), output=[];
      const byKey=new Map(items.map(i=>[i.key,String(i.id)]));
      for(let n=0;n<items.length;n++) {
        const item=items[n],creators=safe(()=>item.getCreators(),[]);
        output.push({id:String(item.id),key:item.key,libraryID:item.libraryID,title:field(item,'title'),year:field(item,'date').match(/\b\d{4}\b/)?.[0]||'',authors:creators.map(c=>[c.firstName,c.lastName||c.name].filter(Boolean).join(' ')).join('; '),venue:field(item,'publicationTitle'),journalAbbr:field(item,'journalAbbreviation'),doi:field(item,'DOI'),issn:field(item,'ISSN'),url:field(item,'url'),tags:safe(()=>item.getTags(),[]).map(t=>t.tag),related:safe(()=>item.relatedItems,[]).map(k=>byKey.get(k)).filter(Boolean),itemType:safe(()=>Z.ItemTypes.getName(item.itemTypeID)),abstract:field(item,'abstractNote')});
        if(n%100===99)await pause();
      }
      return output;
    }
    /* Neighbours are found across every paper that passes the query, and only
       then is the drawing limited. Slicing the library to its first 500 before
       looking for neighbours lost every link of paper #800. When more papers
       qualify than `limit`, the ones kept are `focus` and its neighbours first,
       then the best-connected, so what is drawn is what is linked. */
    /* The inverted indexes behind a graph: for authors and tags, value -> the
       papers carrying it; for related links, paper -> its linked papers. A
       paper's neighbours are read from these, never from the thinned edge list
       that is drawn, which keeps only a spanning star per shared value. */
    function neighbourIndex(filtered,mode) {
      const ids=new Set(filtered.map(i=>String(i.id)));
      if(mode==='related') {
        const adj=new Map();
        const link=(a,b)=>{a=String(a);b=String(b);if(a===b||!ids.has(a)||!ids.has(b))return;(adj.get(a)||adj.set(a,new Set()).get(a)).add(b);(adj.get(b)||adj.set(b,new Set()).get(b)).add(a);};
        for(const row of filtered)for(const id of row.related||[])link(row.id,id);
        return {ids,groups:null,neighbours:id=>[...(adj.get(String(id))||[])],degree:id=>(adj.get(String(id))||new Set()).size};
      }
      const groups=new Map(),member=new Map();
      for(const row of filtered) {
        const id=String(row.id),keys=new Set();
        for(const token of mode==='tags'?row.tags||[]:String(row.authors||'').split(';')) {
          const key=String(token).trim().toLocaleLowerCase();if(!key||keys.has(key))continue;keys.add(key);
          if(!groups.has(key))groups.set(key,[]);groups.get(key).push(id);
        }
        member.set(id,[...keys]);
      }
      return {ids,groups,
        neighbours:id=>{const out=new Set();for(const key of member.get(String(id))||[])for(const other of groups.get(key))if(other!==String(id))out.add(other);return [...out];},
        degree:id=>(member.get(String(id))||[]).reduce((n,key)=>n+groups.get(key).length-1,0)};
    }
    function neighbours(items,{mode='related',query='',focus=null}={}) {
      if(!['related','tags','authors'].includes(mode))throw new Error('Unknown graph mode');
      if(focus===null||focus===undefined)return [];
      const q=String(query).toLocaleLowerCase();
      const filtered=items.filter(i=>!q||[i.title,i.authors,i.venue,...(i.tags||[])].join(' ').toLocaleLowerCase().includes(q));
      return neighbourIndex(filtered,mode).neighbours(focus);
    }
    function graph(items,{mode='related',query='',limit=500,focus=null}={}) {
      if(!['related','tags','authors'].includes(mode))throw new Error('Unknown graph mode');
      const q=String(query).toLocaleLowerCase(),cap=Math.max(1,Number(limit)||500);
      const filtered=items.filter(i=>!q||[i.title,i.authors,i.venue,...(i.tags||[])].join(' ').toLocaleLowerCase().includes(q));
      const index=neighbourIndex(filtered,mode),ids=index.ids,all=[],seen=new Set();
      function edge(a,b) {a=String(a);b=String(b);if(a===b||!ids.has(a)||!ids.has(b))return;const pair=[a,b].sort(),key=pair.join('\0');if(seen.has(key))return;seen.add(key);all.push({source:pair[0],target:pair[1],kind:mode});}
      if(mode==='related')for(const row of filtered)for(const id of row.related||[])edge(row.id,id);
      // A spanning star per shared value keeps dense topic graphs navigable. It is only what is drawn.
      else for(const members of index.groups.values())for(let i=1;i<members.length;i++)edge(members[0],members[i]);
      const centre=focus===null||focus===undefined?null:String(focus);
      const real=centre&&ids.has(centre)?index.neighbours(centre):[];
      let keep=ids;
      if(filtered.length>cap){
        const order=new Map(filtered.map((row,i)=>[String(row.id),i]));
        const rank=(a,b)=>index.degree(b)-index.degree(a)||order.get(a)-order.get(b);
        const chosen=[];
        if(centre&&ids.has(centre)){chosen.push(centre);chosen.push(...real.sort(rank));}
        chosen.push(...[...ids].sort(rank));
        keep=new Set(chosen.slice(0,cap).length?[...new Set(chosen)].slice(0,cap):[]);
      }
      const rows=filtered.filter(i=>keep.has(String(i.id))),nodes=rows.map(i=>({id:String(i.id),label:i.title||'(Untitled)',itemID:String(i.id),kind:'item'}));
      let edges=all.filter(e=>keep.has(e.source)&&keep.has(e.target));
      // The selected paper shows every real link it has among the drawn papers, thinning or not.
      if(centre&&mode!=='related')for(const other of real) {
        if(!keep.has(other))continue;const pair=[centre,other].sort(),key=pair.join('\0');
        if(seen.has(key))continue;seen.add(key);edges.push({source:pair[0],target:pair[1],kind:mode});
      }
      let truncated=filtered.length>rows.length;
      if(edges.length>2000){
        // The focus paper's own links first: they are what an ego view is for.
        if(centre)edges=[...edges.filter(e=>e.source===centre||e.target===centre),...edges.filter(e=>e.source!==centre&&e.target!==centre)];
        edges=edges.slice(0,2000);truncated=true;
      }
      return {nodes,edges,truncated,total:filtered.length};
    }
    function tagTree(items) {
      const roots=new Map();
      for(const item of items) {
        const visited=new Set();
        for(const raw of item.tags||[]) {
          const tag=String(raw);if(!tag||/^style-custom:/.test(tag))continue;
          const parts=tag.startsWith('/')?[tag]:tag.split('/').filter(Boolean);let tree=roots,path='';
          for(const part of parts) {
            path=path?path+'/'+part:part;
            if(!tree.has(part))tree.set(part,{name:part,path,count:0,children:new Map()});
            const node=tree.get(part);if(!visited.has(path)){node.count++;visited.add(path);}tree=node.children;
          }
        }
      }
      const convert=tree=>[...tree.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(n=>({...n,children:convert(n.children)}));return convert(roots);
    }
    // Another plugin stored reading time as notes: 228 of the 233 in this
    // library. They are machine bookkeeping, not writing, so the notes view
    // shows what a person actually wrote.
    const bookkeeping = html => {
      try { return !!runtime?.legacyReading?.isBookkeeping(html); } catch (_) { return false; }
    };
    async function notes(ids) {return (await children(ids,'notes')).map(i=>{const html=safe(()=>i.getNote());return {id:String(i.id),parentID:i.parentID?String(i.parentID):null,title:safe(()=>i.getNoteTitle())||plain(html).split('\n')[0]||'(Untitled)',text:plain(html),html,modified:field(i,'dateModified')};}).filter(note=>!bookkeeping(note.html));}
    /* 노트 있음 / 첨부 PDF 있음 filters: one read of the library gives every
       paper's real notes (not the reading-time bookkeeping) and PDFs, plus the
       first lines of those notes for the 단어 rule, instead of a lookup per paper. */
    async function childCounts(ids) {
      if(Array.isArray(ids)&&!ids.length)return {};
      const wanted=Array.isArray(ids)?new Set(ids.map(Number)):null,out={};
      for(const item of await all()) {
        if(item.parentID==null||(wanted&&!wanted.has(Number(item.parentID))))continue;
        const key=String(item.parentID);
        if(item.isNote?.()) {
          const html=safe(()=>item.getNote());if(bookkeeping(html))continue;
          const row=out[key]||={notes:0,pdfs:0,noteTitles:[]};row.notes++;
          if(row.noteTitles.length<20)row.noteTitles.push(safe(()=>item.getNoteTitle())||plain(html).split('\n')[0]||'');
        } else if(item.isAttachment?.()&&item.attachmentContentType==='application/pdf') {
          (out[key]||={notes:0,pdfs:0,noteTitles:[]}).pdfs++;
        }
      }
      return out;
    }
    async function annotations(ids) {
      const out=[],lookup=memoGet();
      for(const i of await children(ids,'annotations',lookup)) {
        const attachment=await lookup(i.parentID),position=safe(()=>JSON.parse(i.annotationPosition),{});
        out.push({id:String(i.id),key:i.key,parentID:attachment.parentID?String(attachment.parentID):null,attachmentID:String(attachment.id),text:i.annotationText||'',comment:i.annotationComment||'',color:i.annotationColor||'',type:i.annotationType||'',pageLabel:i.annotationPageLabel||'',pageIndex:Number.isInteger(position.pageIndex)&&position.pageIndex>=0?position.pageIndex:null,modified:field(i,'dateModified')});
      }
      return out;
    }
    async function attachments(ids) {const out=[];for(const i of await children(ids,'attachments'))out.push({id:String(i.id),parentID:i.parentID?String(i.parentID):null,title:field(i,'title'),contentType:i.attachmentContentType||'',path:i.isFileAttachment?.()?await i.getFilePathAsync():null,url:field(i,'url')});return out;}
    /* One "주석 n" per row without a request per row: the library's items are
       already read once for backlinks and notes (all() below), so annotations
       ride along in that same read and are grouped by their grandparent --
       the regular item -- rather than fetched one attachment at a time. */
    async function annotationCounts(ids) {
      // The wanted IDs are only compared, never fetched: a thousand papers are one read of the library, not a thousand.
      if(Array.isArray(ids)&&!ids.length)return {};
      const wanted=Array.isArray(ids)?new Set(ids.map(Number)):null;
      const items=await all(),byID=new Map(items.map(i=>[i.id,i]));
      const counts={};
      for(const item of items) {
        if(!item.isAnnotation?.())continue;
        const attachment=byID.get(item.parentID);if(!attachment)continue;
        const parentID=attachment.parentID;if(parentID==null||(wanted&&!wanted.has(Number(parentID))))continue;
        const key=String(parentID);counts[key]=(counts[key]||0)+1;
      }
      return counts;
    }
    function annotationNoteMatch(html,target,attachment,route) {
      const decode=value=>{
        let result=String(value||'');
        for(let n=0;n<2;n++){
          const next=result.replace(/&(?:quot|apos|amp|lt|gt|#(?:x[0-9a-f]+|[0-9]+));/gi,entity=>{
            const named={'&quot;':'"','&apos;':"'",'&amp;':'&','&lt;':'<','&gt;':'>'};if(named[entity.toLowerCase()])return named[entity.toLowerCase()];
            const numeric=entity.slice(2,-1),code=numeric[0].toLowerCase()==='x'?parseInt(numeric.slice(1),16):Number(numeric);return code>0&&code<=0x10ffff?String.fromCodePoint(code):entity;
          });
          result=safe(()=>decodeURIComponent(next),next);if(result===next&&next===value)break;
        }
        return result;
      };
      const attachmentURI=Z.URI.getItemURI(attachment);
      // Inspect attributes rather than arbitrary key-like text in the note body.
      const attributes=Array.from(String(html||'').matchAll(/<[a-z][^>]*>/gi)).flatMap(tag=>Array.from(tag[0].matchAll(/\b(href|data-annotation)\s*=\s*("[^"]*"|'[^']*')/gi)));
      for(const attribute of attributes){
        const value=decode(attribute[2].slice(1,-1));
        if(attribute[1].toLowerCase()==='data-annotation'){
          const data=safe(()=>JSON.parse(value),null);
          if(data&&data.annotationKey===target.key&&data.attachmentURI===attachmentURI)return true;
        }else{
          const link=/^zotero:\/\/(select|open-pdf)\/(library|groups\/\d+)\/items\/([A-Z0-9]+)\/?(?:\?([^#]*))?(?:#.*)?$/.exec(value);
          if(!link||link[2]!==route)continue;
          if(link[1]==='select'&&link[3]===target.key)return true;
          if(link[3]!==attachment.key)continue;
          const parameters=String(link[4]||'').split('&').filter(p=>p.split('=')[0]==='annotation').map(p=>p.slice(p.indexOf('=')+1));
          if(parameters.length===1&&parameters[0]===target.key)return true;
        }
      }
      return false;
    }
    /* The reader asks this once per annotation shown, and each call read every
       note's HTML in the library again. A caller that knows when notes last
       changed passes that as a revision; while it holds, the library's items
       and their note text are read once and reused. */
    let noteSnapshot=null;
    async function backlinks(itemID,options={}) {
      if(runtime?.featureEnabled?.('backlinks')===false)throw new Error('역링크 기능이 꺼져 있습니다. 설정 → Zotelier → 보기에서 켜세요.');
      return findBacklinks(itemID,options);
    }
    // The search itself, without the feature switch: the merge's safety check needs it whether or not the backlinks view is on.
    async function findBacklinks(itemID,{revision,strict=false}={}) {
      const target=await get(itemID),out=[];
      const reuse=revision!=null&&noteSnapshot&&noteSnapshot.libraryID===target.libraryID&&noteSnapshot.revision===revision;
      if(!reuse)noteSnapshot=revision!=null?{libraryID:target.libraryID,revision,items:await all(target.libraryID),html:new Map()}:null;
      const items=noteSnapshot&&revision!=null?noteSnapshot.items:await all(target.libraryID);
      /* A note Zotero has not loaded throws on getNote(); read as "", a note
         quoting the annotation looked like no note at all and a merge went on
         to trash what it quoted. The note is loaded and read again; one that
         still cannot be read is counted, and a caller that must be sure (the
         merge) stops. */
      let unreadable=0;
      const readNote=async item=>{
        try{return item.getNote();}catch(_){}
        try{await item.loadDataType?.('note');return item.getNote();}catch(_){unreadable++;return '';}
      };
      const noteHTML=async item=>{if(!noteSnapshot||revision==null)return readNote(item);if(!noteSnapshot.html.has(item.id))noteSnapshot.html.set(item.id,await readNote(item));return noteSnapshot.html.get(item.id);};
      const keys=new Set([target.key]);if(target.isRegularItem?.())for(const id of target.getAttachments())keys.add((await get(id)).key);
      const route=target.libraryID===Z.Libraries.userLibraryID?'library':'groups/'+safe(()=>Z.Groups.getGroupIDFromLibraryID(target.libraryID),'unavailable');
      const annotationAttachment=target.isAnnotation?.()?await get(target.parentID):null;
      if(annotationAttachment&&annotationAttachment.libraryID!==target.libraryID)throw new Error('Annotation attachment belongs to another library');
      const uris=[target,...items.filter(i=>keys.has(i.key))].map(i=>safe(()=>Z.URI.getItemURI(i))).filter(Boolean);
      for(let n=0;n<items.length;n++) {
        const item=items[n];if(item.id===target.id)continue;
        if(!annotationAttachment&&safe(()=>item.relatedItems,[]).includes(target.key))out.push({id:String(item.id),title:field(item,'title'),kind:'related'});
        if(item.isNote?.()) {
          const html=await noteHTML(item);
          if(annotationAttachment){if(annotationNoteMatch(html,target,annotationAttachment,route))out.push({id:String(item.id),title:safe(()=>item.getNoteTitle()),kind:'note'});if(n%100===99)await pause();continue;}
          const decoded=safe(()=>decodeURIComponent(html),html);
          const links=Array.from(decoded.matchAll(/zotero:\/\/(?:select|open-pdf)\/(library|groups\/\d+)\/items\/([A-Z0-9]+)(?=[/?#"'&\s<]|$)/g)).filter(m=>m[1]===route).map(m=>m[2]);
          if(links.some(k=>keys.has(k))||uris.some(uri=>decoded.includes(uri+'"')||decoded.includes(uri+'&quot;')))out.push({id:String(item.id),title:safe(()=>item.getNoteTitle()),kind:'note',parentTitle:item.parentID?safe(()=>field(Z.Items.get(item.parentID),'title'),''):''});
        }
        if(n%100===99)await pause();
      }
      if(strict&&unreadable)throw new Error(`노트 ${unreadable}개를 읽지 못해 인용 여부를 확인할 수 없습니다. 병합하지 않았습니다. Zotero를 다시 연 뒤 시도하세요.`);
      return out;
    }
    async function createNote(parentID,text) {
      const parent=await get(parentID);if(!parent.isRegularItem?.())throw new Error('A regular parent item is required');guard([parent]);
      const note=new Z.Item('note');note.libraryID=parent.libraryID;note.parentID=parent.id;
      note.setNote('<div>'+String(text??'').split(/\r?\n/).map(line=>'<p>'+escape(line)+'</p>').join('')+'</div>');
      await mutate([parent],()=>note.save());return String(note.id);
    }
    /* A child note from HTML the plugin built itself (every text in it already escaped): the bilingual translation note. */
    async function createNoteHTML(parentID,html) {
      const parent=await get(parentID);if(!parent.isRegularItem?.())throw new Error('A regular parent item is required');guard([parent]);
      const note=new Z.Item('note');note.libraryID=parent.libraryID;note.parentID=parent.id;
      note.setNote(String(html??''));
      await mutate([parent],()=>note.save());return String(note.id);
    }
    /* A child note with a picture in it (an infographic). `write({image,quote})` gives the note's HTML: `image`
       is the <img> Zotero writes for a picture it keeps with a note, `quote` the highlight's words as Zotero quotes them,
       with the link back to their place in the PDF; either is '' where there is none. The picture is an attachment of the
       note, so the note is saved with its words first, and a picture that cannot be kept takes no words with it.
       Returns {id, picture}: whether the picture is in the note. */
    // Zotero puts a picture into a group that takes no files without a word, and that group then no longer syncs.
    const takesFiles=item=>safe(()=>Z.Libraries.get(item.libraryID).filesEditable,true)!==false;
    /* The note may be open already, and what is typed into it is worth more than its pictures: its editor would show the
       text given here in place of its own. The editor saves a second after the last key. A save of its own that waits for the
       database goes in front of ours (the pause lets it begin), and so does what is not saved yet, asked for now; what is
       typed while ours waits is seen in the editor itself: its text is no longer the one it had. Once its own save has been
       asked for, it no longer says that something was typed, so one that is still opening is waited for, three seconds at most. */
    async function keepPictures(note,words,html) {
      const editors=()=>safe(()=>Array.from(Z.Notes._editorInstances),[]).filter(editor=>safe(()=>editor.itemID)===note.id);
      const shows=(editor,changed=false)=>safe(()=>{const data=editor._iframeWindow.wrappedJSObject.getDataSync(changed);return data?String(data.html):null;},null);
      await pause();
      for(let i=0;i<60&&editors().some(editor=>shows(editor)===null);i++)await pause(50);
      const before=new Map();for(const editor of editors()){safe(()=>editor.saveSync());before.set(editor,shows(editor));}
      // One opened since then, or not open yet, has nothing to be compared with: it says itself whether something is typed.
      const typed=()=>editors().some(editor=>typeof before.get(editor)==='string'?shows(editor)!==before.get(editor):shows(editor,true)!==null);
      let ours=false;
      try{
        await Z.DB.executeTransaction(async()=>{
          guard([note]);
          if(note.getNote()!==words||typed())throw new Error('The note was edited while its pictures were being kept');
          ours=true;note.setNote(html);await note.save();
        });
      }catch(error){
        // The note goes back to its words, and not while a save of the editor's is under way.
        if(ours)try{await Z.DB.executeTransaction(async()=>{await note.reload?.(['note'],true);});}catch(cleanup){Z.logError?.(cleanup);}
        throw error;
      }
    }
    async function createPictureNote(parentID,write,{blob=null,width=0,height=0,annotation=null}={}) {
      let quote='',cited='';
      try{
        const tools=Z.EditorInstanceUtilities;
        if(annotation&&typeof tools?.serializeAnnotations==='function'&&typeof Z.Annotations?.toJSON==='function'){
          // As Zotero's own 'add notes from annotations' does it; the memo is what the note says, so it is not said twice.
          const json={...await Z.Annotations.toJSON(annotation),comment:null,attachmentItemID:annotation.parentID,id:annotation.key};
          const {html,citationItems}=tools.serializeAnnotations([json],true);
          quote=String(html||'');cited=quote&&Array.isArray(citationItems)&&citationItems.length?` data-citation-items="${encodeURIComponent(JSON.stringify(citationItems))}"`:'';
        }
      }catch(error){Z.logError?.(error);quote='';cited='';}
      const page=image=>String(write({image,quote})??'').replace(/^<div>/,`<div${cited} data-schema-version="9">`);
      const id=await createNoteHTML(parentID,page(''));
      if(!blob||typeof Z.Attachments?.importEmbeddedImage!=='function')return {id,picture:false};
      let kept=null;
      try{
        const note=await get(id);guard([note]);
        if(!takesFiles(note))return {id,picture:false};
        const words=note.getNote();
        // Outside mutate(): it runs a transaction of its own, which would wait for ours for good.
        kept=await Z.Attachments.importEmbeddedImage({blob,parentItemID:note.id});
        const size=width>0&&height>0?` width="${Math.round(width)}" height="${Math.round(height)}"`:'';
        await keepPictures(note,words,page(`<img alt="" data-attachment-key="${escape(kept.key)}"${size}/>`));
        return {id,picture:true};
      }catch(error){
        Z.logError?.(error);
        // Nothing half done is left: a picture the note does not show is taken away.
        if(kept)try{await kept.eraseTx?.();}catch(cleanup){Z.logError?.(cleanup);}
        return {id,picture:false};
      }
    }
    /* Zotero's unsaved note says its pictures in its text (data:image/…), and a note with a few of them is longer than Zotero syncs.
       Each is kept the way Zotero keeps a note's pictures: an attachment of the note, which the text names. The words are saved
       first, so a picture that cannot be kept takes no words with it; Zotero's own words for a picture that is not there stand in
       its place. */
    const PICTURE=/<img\b[^>]*?\ssrc="data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)"[^>]*>/gi;
    const noPicture=()=>{const key='annotation-image-not-available',said=String(safe(()=>Z.getString(key)));return said===key?'':escape(said);};
    async function saveNote(note,parents) {
      const html=String(note.getNote()||''),found=Array.from(html.matchAll(PICTURE),([,type,data])=>({type,data}));
      if(!found.length||typeof Z.Attachments?.importEmbeddedImage!=='function'){await mutate(parents,()=>note.save());return String(note.id);}
      const page=kept=>{let n=0;return html.replace(PICTURE,tag=>{const picture=kept[n++];return picture?tag.replace(/\ssrc="[^"]*"/i,` data-attachment-key="${escape(picture.key)}"`).replace(/\sclass="[^"]*"/i,''):noPicture();});};
      note.setNote(page([]));await mutate(parents,()=>note.save());
      if(!takesFiles(note))return String(note.id);
      const kept=[],words=note.getNote();
      try{
        guard([note]);
        for(const {type,data} of found){
          let picture=null;
          // Outside mutate(): it runs a transaction of its own, which would wait for ours for good.
          try{picture=await Z.Attachments.importEmbeddedImage({blob:new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type}),parentItemID:note.id});}catch(error){Z.logError?.(error);}
          kept.push(picture);
        }
        if(kept.some(Boolean))await keepPictures(note,words,page(kept));
      }catch(error){
        Z.logError?.(error);
        // Nothing half done is left: a picture the note does not show is taken away.
        for(const picture of kept)try{await picture?.eraseTx?.();}catch(cleanup){Z.logError?.(cleanup);}
      }
      return String(note.id);
    }
    async function noteFromAnnotations(ids) {
      if(!Array.isArray(ids))throw new Error('Select annotations explicitly');
      const input=await selected(ids);if(!input.length||input.some(i=>!i.isAnnotation?.()))throw new Error('Select annotations to extract');
      const atts=await Promise.all(input.map(i=>get(i.parentID))),parents=[...new Set(atts.map(i=>i.parentID))];
      if(parents.length!==1||!parents[0])throw new Error('Annotations must share a regular parent item');
      // The annotations are only read: in a group library those of someone else make a note too.
      const parent=await get(parents[0]);guard([parent]);
      const note=await Z.EditorInstance.createNoteFromAnnotations(input,{parentID:parent.id,noSave:true});note.libraryID=parent.libraryID;note.parentID=parent.id;
      return saveNote(note,[parent]);
    }
    /* 종합 노트: ONE standalone note (no parent) in the papers' library, built
       from several papers' evidence fields and chosen annotations. Each paper
       gets a heading that links back to the item, and each annotation a link
       to its page in the reader. entries: [{id, evidence:[[label,text]],
       annotationIDs:[id]}]. */
    async function synthesisNote(entries,{title='',collectionID}={}) {
      if(!Array.isArray(entries)||!entries.length)throw new Error('Select papers to summarise');
      if(entries.length>200)throw new Error('Select at most 200 papers');
      const papers=[];
      for(const entry of entries){
        const item=await get(entry.id);if(!item.isRegularItem?.())throw new Error('Select regular items');
        const marks=[];
        for(const id of entry.annotationIDs||[]){
          const mark=await get(id);if(!mark.isAnnotation?.())throw new Error('Select annotations to extract');
          const file=await get(mark.parentID);if(file.parentID!==item.id)throw new Error('Annotation belongs to another paper');
          marks.push({mark,file});
        }
        papers.push({item,marks,evidence:(entry.evidence||[]).filter(([,text])=>String(text||'').trim())});
      }
      const libraryID=papers[0].item.libraryID;
      if(papers.some(p=>p.item.libraryID!==libraryID))throw new Error('Select papers in the same library');
      if(!library(libraryID).editable)throw new Error('Item is read-only');
      const route=libraryID===Z.Libraries.userLibraryID?'library':'groups/'+safe(()=>Z.Groups.getGroupIDFromLibraryID(libraryID),'unavailable');
      const para=text=>escape(text).split(/\r?\n/).join('<br/>');
      // The words written into a new note follow the panel's language, like the title the panel passes in.
      const say=text=>{try{return runtime?.t?runtime.t(text):text;}catch(_){return text;}};
      const heading=String(title||'').trim()||say('종합 노트');
      let html=`<h1>${escape(heading)}</h1>`;
      let schemaVersion=9;const citationItems=new Map();
      for(const {item,marks,evidence} of papers){
        const year=field(item,'date').match(/\b\d{4}\b/)?.[0]||'';
        html+=`<h2><a href="zotero://select/${route}/items/${escape(item.key)}">${escape(field(item,'title')||say('제목 없음'))}</a>${year?' ('+year+')':''}</h2>`;
        if(evidence.length)html+='<ul>'+evidence.map(([label,text])=>`<li><b>${escape(label)}</b>: ${para(text)}</li>`).join('')+'</ul>';
        /* Zotero's own serializer, the one the single-paper note uses, so image
           and ink annotations, citation metadata and the quote formatting come
           through exactly as in a note made under one paper. Its answer is an
           unsaved note whose wrapper div is dropped to nest it under the heading. */
        if(marks.length&&typeof Z.EditorInstance?.createNoteFromAnnotations==='function'){
          const native=await Z.EditorInstance.createNoteFromAnnotations(marks.map(m=>m.mark),{parentID:item.id,noSave:true});
          const raw=String(native.getNote()||'').trim();
          const wrapper=raw.match(/^<div([^>]*data-schema-version[^>]*)>([\s\S]*)<\/div>$/);
          // The wrapper carries the citation metadata and the schema version the body was written for: both are kept, not dropped with it.
          if(wrapper){
            const schema=Number(wrapper[1].match(/data-schema-version="(\d+)"/)?.[1]);
            if(Number.isFinite(schema)&&schema>schemaVersion)schemaVersion=schema;
            const encoded=wrapper[1].match(/data-citation-items="([^"]*)"/)?.[1];
            if(encoded){
              try{
                for(const cited of JSON.parse(decodeURIComponent(encoded.replace(/&quot;/g,'"')))){
                  const key=Array.isArray(cited?.uris)&&cited.uris[0]||JSON.stringify(cited);
                  if(!citationItems.has(key))citationItems.set(key,cited);
                }
              }catch(_){}
            }
          }
          html+=wrapper?wrapper[2]:raw;
        }
        for(const {mark,file} of marks){
          const page=safe(()=>JSON.parse(mark.annotationPosition).pageIndex,null),label=String(safe(()=>mark.annotationPageLabel,'')||'')||(Number.isInteger(page)?String(page+1):'');
          const link=`zotero://open-pdf/${route}/items/${escape(file.key)}?${Number.isInteger(page)?'page='+(page+1)+'&amp;':''}annotation=${escape(mark.key)}`;
          if(typeof Z.EditorInstance?.createNoteFromAnnotations!=='function'){
            const text=String(safe(()=>mark.annotationText,'')||''),comment=String(safe(()=>mark.annotationComment,'')||'');
            if(text)html+=`<blockquote><p>${para(text)}</p></blockquote>`;
            if(comment)html+=`<p>${para(comment)}</p>`;
          }
          html+=`<p><a href="${link}">${label?'p.'+escape(label)+' · ':''}${say('주석 열기')}</a></p>`;
        }
      }
      const note=new Z.Item('note');note.libraryID=libraryID;note.setNote(`<div${citationItems.size?` data-citation-items="${encodeURIComponent(JSON.stringify([...citationItems.values()]))}"`:''} data-schema-version="${schemaVersion}">${html}</div>`);
      if(collectionID)note.addToCollection(collectionID);
      return saveNote(note,[]);
    }
    /* A note on one annotation, written where Zotero already keeps one.

       The comment field on an annotation is the memo: it travels with the
       highlight, it shows in the reader, and it syncs. Writing these into a
       separate store would have made a second place to look. */
    const commentRevisions=new Map();
    async function setAnnotationComment(annotationID,text) {
      const annotation=await get(annotationID);
      if(!annotation?.isAnnotation?.())throw new Error('주석이 아닌 항목입니다. 주석을 고른 뒤 다시 실행하세요.');
      guard([annotation]);
      const value=String(text??'');
      const prior=annotation.annotationComment||'';
      if(prior===value)return value;
      const revision=(commentRevisions.get(String(annotationID))||0)+1;
      commentRevisions.set(String(annotationID),revision);
      annotation.annotationComment=value;
      try{await annotation.saveTx({skipSelect:true});}
      catch(error){
        // A failed save must not leave the reader showing text that was never
        // written, and must not undo a later edit that did land.
        // Put back only what this call wrote: an edit made in the reader meanwhile is the newer text and stays.
        if(commentRevisions.get(String(annotationID))===revision&&annotation.annotationComment===value){
          annotation.annotationComment=prior;
        }
        throw error;
      }
      return value;
    }

    /* `options.base` is the stored memo the writer's editor was loaded from (or last confirmed). When the stored memo is
       something else by now, nothing is written: the answer is {stale:true,stored,conflict:{local,remote}} and the writer
       decides. Without a base the write is unconditional (programmatic callers only). */
    async function setRemark(itemID,text,options={}) {
      const item=await get(itemID);guard([item]);if(!runtime?.entry||!runtime.flush)throw new Error('Remark storage is unavailable');
      const stale=runtime.memoStaleWrite?.(item,text,options&&options.base);if(stale)return stale;
      // `options.answer` receives the memo revision the returned text was current at: a caller drops the answer if the memo has moved on since.
      const answer=options&&options.answer&&typeof options.answer==='object'?options.answer:null;
      let answerRev;const done=text=>{if(answer)answer.rev=answerRev;return text;};
      const entry=runtime.entry(item),prior=entry.remark,value=String(text??'');
      const revision=(remarkRevisions.get(entry)||0)+1;remarkRevisions.set(entry,revision);entry.remark=value;runtime.dirty=true;
      // The memo revision right after this write: anything that changes the memo, baseline or conflict later (a note adopted, a newer save, an undo) bumps it.
      const mine=runtime._memoBump?runtime._memoBump(entry):undefined;
      answerRev=mine;
      // Pending covers the whole chain (storage write, then the note job and its adoption): editors do not take this value as the stored memo until all of it has settled.
      const token=runtime._memoPending?.(item,1,prior,value);
      try{
      try{await runtime.flush();}catch(error){
        // An earlier failed save must not undo a later edit from this or another window.
        // Only what is still this write's own is restored: a newer save (revision) or a note adopted meanwhile (remark changed) stays.
        if(remarkRevisions.get(entry)===revision&&(mine===undefined?entry.remark===value:entry.memoRev===mine)){if(prior===undefined)delete entry.remark;else entry.remark=prior;if(runtime._memoBump)runtime._memoBump(entry);runtime.dirty=true;}
        throw error;
      }
      /* "메모를 노트로도 저장": the same text into one tagged child note, so it
         lives in Zotero too. The local memo is already saved when this runs. */
      if(runtime.memoToNote&&runtime.getSetting?.('memoToNote')&&(value.trim()||runtime.memoNoteOf?.(item))){
        let result;
        try{result=await runtime.memoToNote(item,{prior});}catch(error){const failed=new Error('메모는 저장했지만 노트로 옮기지 못했습니다: '+(error&&error.message||error));failed.memoSaved=true;
          // The revision after the job's last memo-field change (when its sync-info flush failed), else this write's: the caller moves its base to the saved text if that is still current.
          if(error&&typeof error.memoRev==='number')answerRev=error.memoRev;
          if(answer)answer.rev=answerRev;throw failed;}
        // The note's newer text was adopted into the memo: the caller's editor, cache and autosave baseline must take it. A conflict returns the submitted text; the conflict itself is read with memoConflict().
        // The job's own answer is current at the revision it took before any later await; a skipped or absent answer stays at this write's revision, which anything newer has moved past.
        if(result&&!result.skipped&&typeof result.rev==='number'&&typeof result.text==='string'){answerRev=result.rev;if(result.adopted||result.text!==value)return done(result.text);}
      }
      return done(value);
      }finally{runtime._memoPending?.(item,-1,undefined,undefined,token);}
    }
    async function memoToNote(itemID) {
      const item=await get(itemID);guard([item]);if(!runtime?.memoToNote)throw new Error('Memo notes are unavailable');
      return runtime.memoToNote(item);
    }
    // The two texts of a memo/note conflict, or null. Nothing is merged for the user.
    async function memoConflict(itemID) {
      const item=await get(itemID);const row=runtime?.entry?.(item);
      return row&&row.memoConflict?{local:String(row.memoConflict.local),remote:String(row.memoConflict.remote)}:null;
    }
    async function resolveMemoConflict(itemID,choice,seen) {
      const item=await get(itemID);guard([item]);if(!runtime?.resolveMemoConflict)throw new Error('Memo notes are unavailable');
      return runtime.resolveMemoConflict(item,choice,{seen});
    }
    async function setTags(ids,tags) {
      if(!Array.isArray(tags)||tags.some(t=>typeof t!=='string'||!t.trim()))throw new TypeError('Tags must be nonempty strings');
      const input=await selected(ids);if(ids==null)throw new Error('Select items explicitly');
      const names=[...new Set(tags.map(t=>t.trim()))];
      return mutate(input,async write=>{for(const item of input)await write(item,()=>{const old=new Map(item.getTags().map(t=>[t.tag,t]));item.setTags(names.map(tag=>old.get(tag)||{tag,type:0}));});return input.length;},['tags']);
    }
    async function addTags(ids,tags) {
      if(!Array.isArray(ids))throw new Error('Select items explicitly');
      if(!Array.isArray(tags)||tags.some(t=>typeof t!=='string'||!t.trim()))throw new TypeError('Tags must be nonempty strings');
      const input=await selected(ids),names=[...new Set(tags.map(t=>t.trim()))];
      return mutate(input,async write=>{for(const item of input)await write(item,()=>{const old=item.getTags(),existing=new Set(old.map(t=>t.tag));item.setTags([...old,...names.filter(t=>!existing.has(t)).map(tag=>({tag,type:0}))]);});return input.length;},['tags']);
    }
    async function removeTags(ids,tags) {
      if(!Array.isArray(ids))throw new Error('Select items explicitly');
      if(!Array.isArray(tags)||tags.some(t=>typeof t!=='string'||!t.trim()))throw new TypeError('Tags must be nonempty strings');
      const input=await selected(ids),names=new Set(tags.map(t=>t.trim())),removed=[];
      // What was taken off, with its type, so 되돌리기 puts back exactly that: an automatic tag stays automatic.
      await mutate(input,async write=>{for(const item of input)await write(item,()=>{const before=item.getTags();for(const tag of before)if(names.has(tag.tag))removed.push({id:String(item.id),tag:tag.tag,type:tag.type||0});item.setTags(before.filter(tag=>!names.has(tag.tag)));});return input.length;},['tags']);
      return {count:input.length,removed};
    }
    // Puts back tags a removal took off, each on its own paper with its own type, and only where it is not back already.
    async function restoreTags(removed) {
      const byItem=new Map();for(const row of Array.isArray(removed)?removed:[]){if(!byItem.has(row.id))byItem.set(row.id,[]);byItem.get(row.id).push(row);}
      if(!byItem.size)return 0;
      const input=await selected([...byItem.keys()]);
      return mutate(input,async write=>{for(const item of input)await write(item,()=>{const now=item.getTags(),have=new Set(now.map(t=>t.tag));item.setTags([...now,...byItem.get(String(item.id)).filter(row=>!have.has(row.tag)).map(row=>({tag:row.tag,type:row.type}))]);});return input.length;},['tags']);
    }
    async function renameTagBranch(ids,from,to,{subtree=true}={}) {
      if(!Array.isArray(ids)||!ids.length)throw new Error('Select items explicitly');
      const name=value=>{
        if(typeof value!=='string'||!value.trim()||value.trim().length>255||/[\r\n]/.test(value))throw new Error('Enter a valid tag name');
        value=value.trim();
        if(value.startsWith('/')||value.startsWith('style-custom:')||/^[★⭐\uFE0F]+$/.test(value))throw new Error('Reading status, rating and favourite tags cannot be renamed');
        if(value.split('/').some(part=>!part))throw new Error('Tag branches cannot contain empty path segments');
        return value;
      };
      from=name(from);to=name(to);const input=await selected(ids);
      if(new Set(input.map(item=>item.libraryID)).size!==1)throw new Error('Select items in the same library');
      const result={updatedItems:0,renamedTags:0,mergedTags:0};
      return mutate(input,async write=>{
        for(const item of input){
          guard([item]);if(from===to)continue;
          const tags=item.getTags(),moves=new Map();
          for(const tag of tags)if(tag.tag===from||(subtree&&tag.tag.startsWith(from+'/'))){const target=to+tag.tag.slice(from.length);if(target.length>255)throw new Error('Renamed tag is too long');moves.set(tag.tag,target);}
          if(!moves.size)continue;
          // Unchanged destination tags retain their metadata/type during a merge.
          const next=new Map(tags.filter(tag=>!moves.has(tag.tag)).map(tag=>[tag.tag,{...tag}]));let merged=0;
          for(const tag of tags)if(moves.has(tag.tag)){const target=moves.get(tag.tag);if(next.has(target))merged++;else next.set(target,{...tag,tag:target});}
          await write(item,()=>item.setTags([...next.values()]));result.updatedItems++;result.renamedTags+=moves.size;result.mergedTags+=merged;
        }
        return result;
      },['tags']);
    }
    async function recolorAnnotations(ids,color) {
      if(runtime?.featureEnabled?.('annotationColors')===false)throw new Error('주석 색상 기능이 꺼져 있습니다. 설정 → Zotelier → 리더에서 켜세요.');
      if(!Array.isArray(ids)||!ids.length)throw new Error('Select annotations explicitly');
      if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw new Error('Use a six-digit annotation color');color=color.toLowerCase();
      const annotations=await selected(ids);
      if(annotations.some(item=>!item.isAnnotation?.())||new Set(annotations.map(item=>item.libraryID)).size!==1)throw new Error('Select annotations in the same library');
      const ancestors=new Map();
      for(const annotation of annotations){
        const attachment=await get(annotation.parentID);
        if(!attachment.isFileAttachment?.()||attachment.libraryID!==annotation.libraryID)throw new Error('Annotation attachment is unavailable in this library');ancestors.set(attachment.id,attachment);
        if(attachment.parentID){const parent=await get(attachment.parentID);if(!parent.isRegularItem?.()||parent.libraryID!==annotation.libraryID)throw new Error('Annotation parent is unavailable in this library');ancestors.set(parent.id,parent);}
        await annotation.loadDataType?.('annotationDeferred');
      }
      const parents=[...ancestors.values()];guard([...annotations,...parents]);
      const fields=['Type','Text','Comment','Color','PageLabel','SortIndex','Position','AuthorName','IsExternal'].map(name=>'annotation'+name);
      const capture=item=>Object.fromEntries(fields.map(field=>[field,item[field]]));const touched=new Map();let updated=0;
      try{return await Z.DB.executeTransaction(async()=>{
        guard([...annotations,...parents]);
        for(const item of annotations){guard([item,...parents]);if(item.annotationColor===color)continue;item.annotationColor=color;touched.set(item,capture(item));await item.save();updated++;}
        return updated;
      });}catch(error){
        for(const [item,written]of touched){try{
          const latest=capture(item),external=fields.filter(field=>latest[field]!==written[field]);
          // Annotation fields share native loaders: snapshot concurrent changes before reload.
          for(const field of fields)item._clearChanged(field);
          await item.reload(['annotation','annotationDeferred'],true);
          for(const field of external)if(latest[field]!==undefined)item[field]=latest[field];
        }catch(reloadError){Z.logError?.(reloadError);}}
        throw error;
      }
    }
    async function mergeAnnotations(ids,{isCurrent}={}) {
      if(runtime?.featureEnabled?.('reader.mergeAnnotations')===false)throw new Error('주석 병합 기능이 꺼져 있습니다. 설정 → Zotelier → 리더에서 켜세요.');
      if(!Array.isArray(ids)||ids.length<2)throw new Error('Select at least two annotations');
      if(isCurrent!==undefined&&typeof isCurrent!=='function')throw new TypeError('Invalid reader guard');
      const current=()=>{if(isCurrent&&!isCurrent())throw new Error('The active reader or selection changed');};current();
      const input=await selected(ids);current();
      if(input.length<2||input.length>50||input.some(item=>!item.isAnnotation?.()))throw new Error('Select 2 to 50 annotations');
      if(new Set(input.map(item=>item.libraryID)).size!==1||new Set(input.map(item=>item.parentID)).size!==1)throw new Error('Annotations must share the same PDF and library');
      const attachment=await get(input[0].parentID);current();
      if(!attachment.isFileAttachment?.()||attachment.attachmentContentType!=='application/pdf'||attachment.libraryID!==input[0].libraryID)throw new Error('Annotations must belong to the same PDF');
      const parents=[attachment];if(attachment.parentID){const parent=await get(attachment.parentID);current();if(!parent.isRegularItem?.()||parent.libraryID!==attachment.libraryID)throw new Error('Annotation parent is unavailable');parents.push(parent);}
      for(const item of input){await item.loadDataType?.('annotationDeferred');current();}
      const fields=['Type','Text','Comment','Color','PageLabel','SortIndex','Position','AuthorName','IsExternal'].map(name=>'annotation'+name);
      const capture=item=>Object.fromEntries([...fields.map(field=>[field,item[field]]),['tags',item.getTags().map(tag=>({...tag}))]]);
      /* The merge keeps the first annotation and trashes the rest. A note that
         quoted one of the rest kept a link to an annotation in the trash, and
         nothing said so. The merge now stops first and names the notes. */
      {
        const page=item=>{try{const p=JSON.parse(item.annotationPosition);return Number.isSafeInteger(p?.pageIndex)?p.pageIndex:1e9;}catch(_){return 1e9;}};
        const first=[...input].sort((a,b)=>page(a)-page(b)||String(a.annotationSortIndex||'').localeCompare(String(b.annotationSortIndex||''))||a.id-b.id)[0];
        const quoting=new Map();
        for(const item of input){if(item===first)continue;for(const link of await findBacklinks(item.id,{strict:true}))if(link.kind==='note')quoting.set(link.id,link.title||'');current();}
        if(quoting.size){const names=[...quoting.values()].map(title=>title||'제목 없는 노트').slice(0,3).join(', ');throw new Error(`병합하면 사라질 주석을 노트 ${quoting.size}개가 인용하고 있어 병합하지 않았습니다(${names}). 노트의 인용을 먼저 정리하세요.`);}
      }
      let survivor=null,written=null,merged;const deleted=[];
      try{merged=await Z.DB.executeTransaction(async()=>{
        current();guard([...input,...parents]);
        if(input.some(item=>item.annotationIsExternal))throw new Error('External annotations cannot be merged');
        const type=input[0].annotationType,color=input[0].annotationColor;
        if(!['highlight','underline'].includes(type)||input.some(item=>item.annotationType!==type))throw new Error('Merge requires the same highlight or underline type');
        if(!/^#[0-9a-f]{6}$/i.test(color)||input.some(item=>String(item.annotationColor).toLowerCase()!==color.toLowerCase()))throw new Error('Merge requires the same annotation color');
        const positions=new Map(),pages=new Map();let rectangleCount=0;
        const addRects=(page,rects)=>{
          if(!Array.isArray(rects)||!rects.length||rects.some(rect=>!Array.isArray(rect)||rect.length!==4||rect.some(n=>typeof n!=='number'||!Number.isFinite(n))||rect[0]>=rect[2]||rect[1]>=rect[3]))throw new Error('Unsupported annotation rectangle geometry');
          rectangleCount+=rects.length;if(rectangleCount>10000)throw new Error('Too many annotation rectangles to merge');
          if(!pages.has(page))pages.set(page,[]);pages.get(page).push(...rects.map(rect=>[...rect]));
        };
        for(const item of input){
          let position;try{position=JSON.parse(item.annotationPosition);}catch(_){throw new Error('Invalid annotation geometry');}
          if(!position||!Number.isSafeInteger(position.pageIndex)||position.pageIndex<0||Object.keys(position).some(key=>!['pageIndex','rects','nextPageRects'].includes(key)))throw new Error('Unsupported annotation geometry');
          positions.set(item,position);
        }
        const ordered=[...input].sort((a,b)=>positions.get(a).pageIndex-positions.get(b).pageIndex||String(a.annotationSortIndex||'').localeCompare(String(b.annotationSortIndex||''))||a.id-b.id);
        for(const item of ordered){const position=positions.get(item);addRects(position.pageIndex,position.rects);if(position.nextPageRects!==undefined)addRects(position.pageIndex+1,position.nextPageRects);}
        const pageIndexes=[...pages.keys()].sort((a,b)=>a-b),firstPage=pageIndexes[0];
        if(pageIndexes.length>2||pageIndexes.at(-1)-firstPage>1)throw new Error('Merge supports one page or two adjacent pages');
        survivor=ordered[0];const position={pageIndex:firstPage,rects:pages.get(firstPage)};if(pages.has(firstPage+1))position.nextPageRects=pages.get(firstPage+1);
        const tags=new Map();for(const item of ordered)for(const tag of item.getTags())if(!tags.has(tag.tag))tags.set(tag.tag,{...tag});
        const text=ordered.map(item=>item.annotationText||'').filter(Boolean).join('\n\n'),comment=ordered.map(item=>item.annotationComment||'').filter(Boolean).join('\n\n');
        if(text.length>1000000||comment.length>1000000)throw new Error('Merged annotation text is too long');
        try{survivor.annotationText=text;survivor.annotationComment=comment;survivor.annotationPosition=JSON.stringify(position);survivor.setTags([...tags.values()]);}finally{written=capture(survivor);}
        await survivor.save();current();
        for(const item of ordered.slice(1)){
          guard([item,...parents]);current();deleted.push(item);item.deleted=true;await item.save();current();
        }
        return String(survivor.id);
      });}catch(error){
        if(survivor&&written){try{
          const latest=capture(survivor),external=fields.filter(field=>latest[field]!==written[field]);
          const before=new Map(written.tags.map(tag=>[tag.tag,tag])),after=new Map(latest.tags.map(tag=>[tag.tag,tag]));
          const removed=new Set([...before.keys()].filter(key=>!after.has(key))),added=[...after].filter(([key,tag])=>!before.has(key)||JSON.stringify(before.get(key))!==JSON.stringify(tag)).map(([,tag])=>tag);
          for(const field of fields)survivor._clearChanged(field);survivor._clearChanged('tags');
          await survivor.reload(['annotation','annotationDeferred','tags'],true);
          for(const field of external)if(latest[field]!==undefined)survivor[field]=latest[field];
          if(removed.size||added.length){const replaced=new Set(added.map(tag=>tag.tag));survivor.setTags([...survivor.getTags().filter(tag=>!removed.has(tag.tag)&&!replaced.has(tag.tag)),...added]);}
        }catch(reloadError){Z.logError?.(reloadError);}}
        for(const item of deleted){try{item._clearChanged('deleted');item._clearChanged('synced');await item.reload(['primaryData'],true);}catch(reloadError){Z.logError?.(reloadError);}}
        if(survivor)try{await attachment.reload?.(['childItems'],true);}catch(reloadError){Z.logError?.(reloadError);}
        throw error;
      }
      // Zotero takes an annotation off an open PDF when it is erased. One that goes to the trash stays drawn there until the PDF is told.
      for(const reader of safe(()=>[...Z.Reader._readers],[]))try{if(reader.itemID===attachment.id)reader.unsetAnnotations?.(deleted.map(item=>item.key))?.catch?.(error=>Z.logError?.(error));}catch(error){Z.logError?.(error);}
      return merged;
    }
    async function relate(ids) {
      if(!Array.isArray(ids)||ids.length<2)throw new Error('Select at least two items');const input=await selected(ids);
      if(input.length<2||input.some(i=>!i.isRegularItem?.())||new Set(input.map(i=>i.libraryID)).size!==1)throw new Error('Select regular items in the same library');
      if(input.length>100)throw new Error('Select at most 100 items to relate');
      return mutate(input,async write=>{for(const item of input)await write(item,()=>{for(const other of input)if(item!==other)item.addRelatedItem(other);});return input.length;},['relations']);
    }
    async function unrelate(ids) {
      if(!Array.isArray(ids)||ids.length<2)throw new Error('Select at least two items');const input=await selected(ids);
      if(input.length<2||input.some(item=>!item.isRegularItem?.())||new Set(input.map(item=>item.libraryID)).size!==1)throw new Error('Select regular items in the same library');
      if(input.length>100)throw new Error('Select at most 100 items to unlink');
      const predicate=Z.Relations.relatedItemPredicate,targets=new Set(input.map(item=>Z.URI.getItemURI(item)));let updated=0;
      return mutate(input,async write=>{
        for(const item of input){guard([item]);const relations=item.getRelations(),value=relations[predicate],objects=Array.isArray(value)?value:value?[value]:[];
          const kept=objects.filter(uri=>!targets.has(uri));if(kept.length===objects.length)continue;
          const next={...relations};if(kept.length)next[predicate]=kept;else delete next[predicate];
          await write(item,()=>item.setRelations(next));updated++;
        }
        return updated;
      },['relations']);
    }
    async function openItem(id,options={}) {
      let item=await get(id);const win=home&&!home.closed&&home.ZoteroPane?home:Z.getMainWindow?.(),pane=win?.ZoteroPane;if(!pane)throw new Error('No Zotero window is available');
      // From Zotero 11 on the library is in tabs, and a window can have none of it.
      const tabbed='libraryView' in pane;
      // Where in it: a page, or an annotation, which the reader knows by its key as annotationID. Without one the reader goes to where the paper was left; an empty place would open it at its first page.
      let location=Number.isInteger(options.pageIndex)&&options.pageIndex>=0?{pageIndex:options.pageIndex}:null;
      // A note is selected in the item pane (no separate note window); the library tab is brought forward to show it, which Zotero 11 does by itself.
      if(item.isNote?.()){if(!tabbed)try{win.Zotero_Tabs?.select?.('zotero-pane');}catch(_){}return pane.selectItem(item.id);}
      if(item.isAnnotation?.()){location={annotationID:item.key};item=await get(item.parentID);}
      let from=pane;
      if(tabbed&&!pane.libraryView?.loaded){
        // Zotero's own way (below) asks the library shown in the window, and there is none: a file that is here is handed to its reader at once, and for anything else a window with a library is asked, or one is opened in this.
        const file=item.isAttachment?.()?item:await item.getBestAttachment?.();
        // (One that is in the reader's Google Drive and not here comes first.)
        if(file)await runtime.googlePDFs?.fetch(win,[file.id]);
        if(file&&file.attachmentLinkMode!==Z.Attachments.LINK_MODE_LINKED_URL&&await file.getFilePathAsync()){
          await Z.FileHandlers.open(file,{location:location||undefined,openInWindow:!!Z.Prefs.get('openReaderInNewWindow'),window:win});
          Z.Notifier.trigger('open','file',file.id);
          return true;
        }
        const other=Z.getMainWindow?.()?.ZoteroPane;
        if(other?.libraryView?.loaded)from=other;else if(pane.libraryView)await pane.waitForLibraryView(pane.libraryView.tabID);else await pane.openLibraryViewForLibrary(item.libraryID);
      }
      // As a double click in Zotero opens it: a file that is not on this computer yet is downloaded first, and one that is gone is said to be.
      return from.viewItems([item],undefined,location?{location}:{});
    }
    /* 컬렉션으로 저장: a new collection named by the reader, with the chosen
       papers in it (the papers stay where they are; a collection only lists
       them). Child items cannot be in a collection and are left out. */
    async function saveToCollection(name,ids) {
      const title=String(name||'').trim();
      if(!title)throw new Error('컬렉션 이름을 입력하세요.');
      const input=(await selected(ids)).filter(item=>item.isRegularItem?.());
      if(!input.length)throw new Error('컬렉션에 담을 문헌을 먼저 선택하세요.');
      guard(input);
      const libraries=new Set(input.map(item=>item.libraryID));
      if(libraries.size!==1)throw new Error('서로 다른 라이브러리의 문헌은 한 컬렉션에 담을 수 없습니다. 한 라이브러리의 문헌만 골라 다시 시도하세요.');
      /* One transaction for the collection and every membership: a failure in
         the middle used to leave a collection holding some of the papers, and a
         retry then made a second one. The database rolls back as a whole; the
         in-memory papers are put back to what they were. */
      const collection=new Z.Collection();collection.libraryID=[...libraries][0];collection.name=title;
      const touched=[];
      try{
        await Z.DB.executeTransaction(async()=>{
          await collection.save();
          for(const item of input){touched.push(item);item.addToCollection(collection.id);await item.save();}
        });
      }catch(error){
        for(const item of touched){
          try{if(collection.id!==undefined)item.removeFromCollection?.(collection.id);item._clearChanged?.('collections');await item.reload?.(['collections'],true);}
          catch(restoreError){Z.logError?.(restoreError);}
        }
        throw error;
      }
      return {id:String(collection.id),name:title,count:input.length};
    }
    async function collectionItems(collectionID,{libraryID,recursive=false}={}) {
      const chosen=Number(libraryID),id=Number(collectionID);
      if(!Number.isSafeInteger(chosen)||chosen<=0)throw new Error('Choose the collection library explicitly');library(chosen);
      if(!Number.isSafeInteger(id)||id<=0)throw new Error('Invalid collection ID');
      if(typeof recursive!=='boolean')throw new TypeError('Recursive collection scope must be boolean');
      const pending=[id],visited=new Set(),items=new Set();
      for(let offset=0;offset<pending.length;offset++){
        const currentID=pending[offset];if(visited.has(currentID))continue;visited.add(currentID);
        const collection=await Z.Collections.getAsync(currentID);
        if(!collection||collection.deleted)throw new Error('Collection is unavailable');
        if(collection.libraryID!==chosen)throw new Error('Collection does not belong to the chosen library');
        await collection.loadDataType?.('childItems');
        for(const item of collection.getChildItems(false,false)||[]){
          if(!valid(item)||!item.isRegularItem?.())continue;
          if(item.libraryID!==chosen)throw new Error('Collection item belongs to another library');items.add(String(item.id));
        }
        if(recursive){
          await collection.loadDataType?.('childCollections');
          for(const child of collection.getChildCollections(false,false)||[])if(!child.deleted)pending.push(child.id);
        }
        if(visited.size%50===0)await pause();
      }
      return [...items];
    }
    async function collections(libraryID=scope) {
      library(libraryID);const output=[];
      for(const collection of Z.Collections.getByLibrary(Number(libraryID),true,false)) {
        const children=collection.getChildItems(false,false)||[];
        const papers=children.filter(i=>valid(i)&&i.isRegularItem?.());
        output.push({id:String(collection.id),name:collection.name,count:papers.length,itemIDs:papers.map(i=>i.id),parentID:collection.parentID?String(collection.parentID):null});
        if(output.length%100===0)await pause();
      }
      return output;
    }
    /* Into the trash, never erased: Zotero's own trash keeps it, and the
       reader restores it there. One save per item, outside any transaction. */
    /* Into the trash, as Zotero does it -- but only what may be changed, and
       a save that fails does not leave the item marked deleted in memory. */
    async function trashItems(ids) {
      // All or none: every item is checked first, and the moves are one transaction, so a refusal halfway leaves nothing half-trashed.
      const items=[];for(const id of ids){const item=await get(id);if(item&&!item.deleted)items.push(item);}
      if(!items.length)return 0;
      guard(items);
      const changed=[];
      try{
        await Z.DB.executeTransaction(async()=>{for(const item of items){item.deleted=true;changed.push(item);await item.save();}});
      }catch(error){
        // The rolled-back rows are read again from the database, so memory agrees with it and a retry is not refused.
        for(const item of changed){try{if(typeof item.reload==='function')await item.reload(['primaryData'],true);else if(item.deleted===true)item.deleted=false;}catch(_){if(item.deleted===true)item.deleted=false;}}
        throw error;
      }
      return items.length;
    }
    return {trashItems,snapshot,graph,neighbours,tagTree,notes,annotations,annotationCounts,childCounts,attachments,backlinks,createNote,createPictureNote,createNoteHTML,noteFromAnnotations,synthesisNote,setRemark,memoToNote,memoConflict,resolveMemoConflict,setTags,addTags,removeTags,restoreTags,renameTagBranch,recolorAnnotations,mergeAnnotations,setAnnotationComment,relate,unrelate,openItem,saveToCollection,collectionItems,collections};
  }
  const api={create};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.CustomStyleLibrary=api;
})(typeof globalThis!=='undefined'?globalThis:this);
