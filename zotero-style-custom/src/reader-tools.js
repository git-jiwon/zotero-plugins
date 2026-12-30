/* Original reader and workspace features. Native APIs verified against Zotero 9's, 10's and 11's
 * omni.ja: reader/reader.js, tabs.js, components/tabBar.js, and components/virtualized-table.js. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.CustomStyleReaderTools=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const CUSTOM_ID='style-custom-palette';
  // Zotero's own colour names, in the reader's language.
  const COLORS={'#ffd400':'노란색','#ff6666':'빨간색','#5fb236':'초록색','#2ea8e5':'파란색','#a28ae5':'보라색','#e56eee':'자홍색','#f19837':'주황색','#aaaaaa':'회색'};
  const copy=value=>JSON.parse(JSON.stringify(value));
  const color=value=>typeof value==='string'&&/^#[\da-f]{6}$/i.test(value)?value.toLowerCase():null;
  function create({Zotero:Z,runtime}){
    const windows=new Map(),detached=new WeakSet();let stopped=false,sequence=0;
    // The reader's own words go through the panel's dictionary: Korean, or English for an English Zotero.
    const t=value=>typeof runtime.t==='function'?runtime.t(value):value;
    const toolbarOwner=(runtime.id||'style-custom')+'/reader-tools-'+Math.random().toString(36).slice(2);
    let toolbarRegistered=false,backlinkRevision=0,backlinkObserver=null;
    const backlinkCache=new Map();let backlinkQueue=Promise.resolve();
    const alive=()=>{if(stopped)throw new Error('Reader tools have stopped');};
    const settings=()=>runtime.cache.readerSettings||{};
    const list=key=>Array.isArray(runtime.cache[key])?runtime.cache[key]:[];
    const persist=async()=>{runtime.dirty=true;await runtime.flush();};
    const nameOf=name=>{if(typeof name!=='string'||!name.trim())throw new Error('A group name is required');return name.trim().slice(0,120);};
    const idOf=()=>`group-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2,8)}`;
    const report=error=>Z.logError?.(error);
    /* A reader tab that has closed leaves what was drawn into it behind as dead objects: reading anything of them
       throws "can't access dead object". The toolbar of one closed PDF tab failed every reader setting after it
       (적용하지 못했습니다: can't access dead object), so what was drawn into a reader is let go of quietly. */
    const dead=value=>{
      if(value===null||(typeof value!=='object'&&typeof value!=='function'))return false;
      try{const C=globalThis.Cu||globalThis.Components?.utils;if(C&&typeof C.isDeadWrapper==='function'&&C.isDeadWrapper(value))return true;void value.constructor;return false;}catch(_){return true;}
    };
    const release=fn=>{try{fn();}catch(error){if(!/dead object/i.test(String(error?.message||error)))report(error);}};
    const connected=node=>{try{return !dead(node)&&node.isConnected!==false;}catch(_){return false;}};
    const enabled=id=>typeof runtime.featureEnabled!=='function'||runtime.featureEnabled(id)!==false;
    const requireFeature=id=>{alive();if(!enabled(id))throw new Error('Reader feature is disabled: '+id);};
    function preference(key,fallback){
      try{const value=typeof runtime.getSetting==='function'?runtime.getSetting(key):runtime.pref?.(key,undefined);return value===undefined?fallback:value;}catch(_){return fallback;}
    }
    function syncPreference(key,value){
      if(typeof runtime.getSetting==='function'&&typeof Z.Prefs?.set==='function'&&preference(key,undefined)!==value)Z.Prefs.set('extensions.style-custom.'+key,value,true);
    }
    function preferredState(state){
      const theme=preference('readerTheme',settings().theme);
      let chosen=enabled('PDFStyles')?(theme==='original'?undefined:theme==='custom'?{background:preference('readerCustomBackground',settings().theme?.background||'#ffffff'),foreground:preference('readerCustomForeground',settings().theme?.foreground||'#252a31')}:theme):undefined;
      // A custom pair saved before the contrast rule, or set through the settings pane, is not painted if it cannot be read: the last readable theme stays.
      const readable=pair=>pair&&typeof pair==='object'&&color(pair.background)&&color(pair.foreground)&&contrast(color(pair.background),color(pair.foreground))>=4.5;
      if(chosen&&typeof chosen==='object'&&!readable(chosen))chosen=readable(state.theme)?state.theme:undefined;
      state.theme=chosen;
      state.margins=enabled('marginAnnotation')&&!!preference('marginEnabled',settings().marginAnnotations===true);
      state.sidebarVisible=enabled('toogleSidebar')?preference('readerSidebar',settings().sidebarVisible):undefined;
      state.verticalTabs=enabled('verticalTabManager')&&!!preference('verticalTabs',settings().verticalTabs===true);
    }
    async function applyPreferences(win){
      alive();attach(win);const state=windows.get(win),prior=JSON.stringify(state.theme);preferredState(state);
      if(prior!==JSON.stringify(state.theme)||!enabled('PDFStyles')){for(const[r,o]of state.themes)restoreTheme(r,o);state.themes.clear();}
      for(const[r,o]of state.sidebars)restoreSidebar(r,o);state.sidebars.clear();
      if(!enabled('backlinks')){for(const header of state.backlinkHeaders)release(()=>header.remove());state.backlinkHeaders.clear();}
      const next={...settings(),marginOptions:{...(settings().marginOptions||{}),...marginOptions()}};if(enabled('marginAnnotation'))next.marginAnnotations=state.margins;if(enabled('verticalTabManager'))next.verticalTabs=state.verticalTabs;if(enabled('PDFStyles')){if(state.theme===undefined)delete next.theme;else next.theme=state.theme;}if(enabled('toogleSidebar')){if(state.sidebarVisible===undefined)delete next.sidebarVisible;else next.sidebarVisible=state.sidebarVisible;}if(JSON.stringify(next)!==JSON.stringify(settings())){runtime.cache.readerSettings=next;runtime.dirty=true;}
      refresh(win,state);redrawToolbars();
    }
    function cloneFor(value,reader){
      const clone=globalThis.Cu?.cloneInto||globalThis.Components?.utils?.cloneInto;
      return clone?clone(value,reader._iframeWindow):copy(value);
    }
    function contrast(a,b){
      const lum=hex=>{const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4);return 0.2126*r+0.7152*g+0.0722*b;};
      const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+0.05)/(y+0.05);
    }
    function palette(theme){
      if(['light','dark','sepia'].includes(theme))return theme;
      if(theme&&typeof theme==='object'&&color(theme.background)&&color(theme.foreground)){
        // Different is not enough: white on #eeeeee "differs" and cannot be read. The same 4.5:1 the panel keeps.
        if(contrast(color(theme.background),color(theme.foreground))<4.5)throw new Error('Text and background need a contrast of at least 4.5:1');
        return {background:color(theme.background),foreground:color(theme.foreground)};
      }
      throw new Error('Choose light, dark, sepia, or a palette with six-digit background and foreground colors');
    }
    function readers(win){return (Z.Reader?._readers||[]).filter(r=>{try{return r._window===win&&r._internalReader&&r._iframeWindow&&!dead(r._internalReader)&&!dead(r._iframeWindow)&&!r._iframeWindow.closed;}catch(_){return false;}});}
    function themeReader(reader,state,theme){
      const core=reader._internalReader;
      if(!['setColorScheme','setLightTheme','setDarkTheme','setCustomThemes'].every(key=>typeof core[key]==='function'))throw new Error('Reader theme API unavailable');
      let original=state.themes.get(reader);
      if(!original){original={scheme:core._state?.colorScheme??null,light:core._state?.lightTheme?.id??null,dark:core._state?.darkTheme?.id??null,owned:{},custom:(core._state?.customThemes||[]).find(t=>t.id===CUSTOM_ID)};state.themes.set(reader,original);}
      const dark=theme==='dark';
      const themeID=typeof theme==='object'?CUSTOM_ID:theme==='light'?null:theme;
      const custom=(core._state?.customThemes||[]).filter(t=>t.id!==CUSTOM_ID);
      if(typeof theme==='object')custom.push({id:CUSTOM_ID,label:'Zotelier',...theme});
      core.setCustomThemes(cloneFor(custom,reader));
      core.setColorScheme(dark?'dark':'light');
      if(dark)core.setDarkTheme(themeID);else core.setLightTheme(themeID);
      original.applied={scheme:dark?'dark':'light',id:themeID};original.owned[dark?'dark':'light']=themeID;
    }
    function restoreTheme(reader,original){
      const core=reader._internalReader;if(!core)return;
      try{
        const state=core._state||{},applied=original.applied;
        for(const field of Object.keys(original.owned))if((state[field+'Theme']?.id??null)===original.owned[field])core[field==='dark'?'setDarkTheme':'setLightTheme'](original[field]);
        const custom=(state.customThemes||[]).filter(t=>t.id!==CUSTOM_ID);if(original.custom)custom.push(original.custom);
        core.setCustomThemes(cloneFor(custom,reader));
        if(state.colorScheme===applied?.scheme)core.setColorScheme(original.scheme);
      }catch(error){report(error);}
    }
    function restoreSidebar(reader,kept){try{if(reader._internalReader?._state?.sidebarOpen===kept.applied)reader._internalReader.toggleSidebar(kept.original);}catch(error){report(error);}}
    function removeCard(node){node._restorePageOverflow?.();node.remove();}
    function removeCards(state){for(const node of state.cards.values())release(()=>removeCard(node));state.cards.clear();state.cardSignature='';}
    function paintCards(win,state){
      const present=new Set();
      if(!state.margins||!enabled('marginAnnotation')){removeCards(state);return;}
      /* Every second, for every open reader: background tabs included, and every
         page filtering every annotation. Now only the reader on screen, and the
         annotations are sorted onto their pages once per pass. */
      const host=tabHost(win),shown=host?.Zotero_Tabs?.selectedID;
      const display=marginDisplay(),options=marginOptions();
      for(const reader of readers(win)){
        if(reader.type!=='pdf')continue;
        if(shown&&reader.tabID&&reader.tabID!==shown)continue;
        const annotations=reader._internalReader._state?.annotations||[];
        const byPage=new Map();
        for(const a of annotations){if(a._hidden||!a.id||display.types[a.type||'highlight']===false)continue;const at=a.position?.pageIndex;if(!Number.isInteger(at))continue;if(!byPage.has(at))byPage.set(at,[]);byPage.get(at).push(a);}
        for(const view of [reader._internalReader._primaryView,reader._internalReader._secondaryView]){
        const doc=view?._iframeWindow?.document;
        if(!doc)continue;
        const pages=[...doc.querySelectorAll('.page[data-page-number]')];
        for(const page of pages){
          const pageIndex=Number(page.getAttribute('data-page-number'))-1;
          if(!Number.isInteger(pageIndex)||pageIndex<0)continue;
          const matching=byPage.get(pageIndex)||[];
          if(!matching.length)continue;
          present.add(page);
          const signature=JSON.stringify([matching,settings().colorLabels,options,display,enabled('showAnnotationColorName')]);
          let aside=state.cards.get(page);
          if(aside?.dataset.signature===signature)continue;
          if(aside)removeCard(aside);aside=doc.createElement('aside');
          // Native PDF pages are overflow:hidden; cards in the page margin
          // require a reversible override. CanvasWrapper retains PDF clipping.
          const overflow=page.style.getPropertyValue('overflow'),priority=page.style.getPropertyPriority('overflow');
          page.style.setProperty('overflow','visible','important');
          aside._restorePageOverflow=()=>{if(page.style.getPropertyValue('overflow')==='visible'){if(overflow)page.style.setProperty('overflow',overflow,priority);else page.style.removeProperty('overflow');}};
          aside.className='style-custom-margin';aside.dataset.signature=signature;aside._ofReader=reader;
          aside.setAttribute('aria-label',t(`${pageIndex+1}쪽 주석`));
          // A page with no room on its left (page-width zoom) takes its cards on the right, where they can be scrolled to.
          const room=Number(page.offsetLeft),side=options.side==='left'&&(!Number.isFinite(room)||room>=options.width+10)?'left':'right';
          aside.style.cssText='position:absolute;'+(side==='left'?'right':'left')+':calc(100% + 10px);top:8px;width:'+options.width+'px;max-height:calc(100% - 16px);overflow:auto;z-index:5;display:flex;flex-direction:column;gap:6px;font:'+display.fontSize+'px system-ui;text-align:start;';
          for(const annotation of matching.slice(0,200)){
            const button=doc.createElement('button'),hex=color(annotation.color)||'#aaaaaa';
            const label=settings().colorLabels?.[hex]||(COLORS[hex]?t(COLORS[hex]):hex);
            // A plain card; the colour is a small square before the label, as in the panel's annotation list, not a bar on the edge.
            button.type='button';button.style.cssText='font:inherit;display:block;text-align:start;padding:8px 8px 8px 24px;border:1px solid GrayText;border-radius:0;background:linear-gradient('+hex+','+hex+') no-repeat 8px 12px / 10px 10px,Canvas;color:CanvasText;white-space:pre-wrap;overflow-wrap:anywhere;cursor:pointer;';
            const parts=[];if(display.showQuote&&annotation.text)parts.push(String(annotation.text));if(display.showComment&&annotation.comment)parts.push(String(annotation.comment));
            const text=parts.join('\n');button.textContent=(enabled('showAnnotationColorName')?label+' · ':'')+(annotation.pageLabel||pageIndex+1)+(text?'\n'+text.slice(0,options.textLimit):'');
            button.addEventListener('click',event=>{event.stopPropagation();Promise.resolve(reader.navigate({annotationID:annotation.id})).catch(report);});
            aside.appendChild(button);
          }
          if(matching.length>200){const note=doc.createElement('span');note.textContent=t(`이 쪽 주석 ${matching.length}개 중 200개`);aside.appendChild(note);}
          page.appendChild(aside);state.cards.set(page,aside);
        }
        }
      }
      for(const [page,node]of state.cards)if(!present.has(page)||!connected(page)){release(()=>removeCard(node));state.cards.delete(page);}
    }
    /* Zotero 11 moves an open PDF to another window with its page and all that was drawn into it, and tells nobody: its
       toolbar is not asked for again. What a window keeps for such a PDF (what it looked like before, its buttons, its
       note headers, its margin cards) goes to the window it is in now, so the one it left does not take it down. */
    function rehome(){
      if(stopped)return;
      for(const[win,state]of [...windows]){
        const held=new Set([...state.themes.keys(),...state.sidebars.keys(),...state.toolbars.keys(),...[...state.backlinkHeaders].map(header=>header.reader),...[...state.cards.values()].map(card=>card._ofReader)]);
        for(const reader of held){
          let to=null;try{to=reader?._window;if(!to||to===win||dead(to)||to.closed)continue;}catch(_){continue;}
          if(detached.has(to)||!readers(to).includes(reader))continue;
          // A window met for the first time takes over what is its own as it is attached.
          if(!windows.has(to))attach(to);
          const there=windows.get(to);if(!there||there===state)continue;
          const theme=state.themes.get(reader),sidebar=state.sidebars.get(reader),toolbar=state.toolbars.get(reader);
          state.themes.delete(reader);state.sidebars.delete(reader);state.toolbars.delete(reader);
          if(theme){if(JSON.stringify(state.theme)===JSON.stringify(there.theme))there.themes.set(reader,theme);else restoreTheme(reader,theme);}
          if(sidebar){if(sidebar.applied===there.sidebarVisible)there.sidebars.set(reader,sidebar);else restoreSidebar(reader,sidebar);}
          if(toolbar){if(there.toolbars.has(reader))release(()=>toolbar.remove());else there.toolbars.set(reader,toolbar);}
          for(const header of [...state.backlinkHeaders])if(header.reader===reader){state.backlinkHeaders.delete(header);there.backlinkHeaders.add(header);if(state.backlinkRevision!==there.backlinkRevision)header.reload();}
          for(const[page,card]of state.cards)if(card._ofReader===reader){state.cards.delete(page);there.cards.set(page,card);}
        }
      }
    }
    function refresh(win,state){
      if(stopped||win.closed)return;
      rehome();
      const available=new Set(readers(win));
      for(const [reader,original]of state.themes)if(!available.has(reader)){restoreTheme(reader,original);state.themes.delete(reader);}
      for(const[reader,original]of state.sidebars)if(!available.has(reader)){restoreSidebar(reader,original);state.sidebars.delete(reader);}
      if(state.theme!==undefined)for(const reader of available)if(!state.themes.has(reader)){
        try{themeReader(reader,state,state.theme);}catch(error){report(error);}
      }
      for(const reader of available)if(state.sidebarVisible!==undefined&&!state.sidebars.has(reader)){
        const core=reader._internalReader;if(typeof core.toggleSidebar==='function'){state.sidebars.set(reader,{original:!!core._state?.sidebarOpen,applied:state.sidebarVisible});core.toggleSidebar(state.sidebarVisible);}
      }
      try{paintCards(win,state);paintRail(win,state);}catch(error){report(error);}
      try{runtime.readerAssist?.sync(win,[...available],tabHost(win)?.Zotero_Tabs?.selectedID);}catch(error){report(error);}
      /* A reader whose toolbar was drawn before this plugin listened (a tab restored at startup) never asked for our
         buttons: Zotero renders the toolbar's custom sections once. They are added the way Zotero adds them, in a
         div.section of their own; a later redraw by Zotero asks the hook again and replaces them. */
      for(const reader of available){
        try{
          const doc=reader._iframeWindow?.document,box=doc?.querySelector('.toolbar .custom-sections');
          if(!box||box.querySelector('.sc-toolbar-group'))continue;
          toolbarHook({reader,doc,append:(...nodes)=>{const section=doc.createElement('div');section.className='section';section.append(...nodes);box.append(section);}});
        }catch(error){report(error);}
      }
      for(const[reader,control]of state.toolbars)if(!available.has(reader)){release(()=>control.remove());state.toolbars.delete(reader);}
      for(const header of state.backlinkHeaders)if(!available.has(header.reader)||!connected(header.node)){release(()=>header.remove());state.backlinkHeaders.delete(header);}
      if(state.backlinkRevision!==backlinkRevision){state.backlinkRevision=backlinkRevision;for(const header of state.backlinkHeaders)header.reload();}
    }
    function attach(win){
      alive();detached.delete(win);if(windows.has(win)){rehome();return windows.get(win).cleanup;}
      const state={themes:new Map(),cards:new Map(),toolbars:new Map(),backlinkHeaders:new Set(),backlinkRevision,sidebars:new Map(),theme:settings().theme,margins:settings().marginAnnotations===true,sidebarVisible:typeof settings().sidebarVisible==='boolean'?settings().sidebarVisible:undefined,verticalTabs:settings().verticalTabs===true};
      const cleanup=()=>{if(!windows.has(win))return;release(rehome);release(()=>state.undockTabs?.());try{runtime.readerAssist?.releaseWindow(win);}catch(e){report(e);}detached.add(win);windows.delete(win);win.clearInterval(state.timer);win.removeEventListener('unload',cleanup);removeCards(state);release(()=>state.rail?.remove());for(const c of state.toolbars.values())release(()=>c.remove());state.toolbars.clear();for(const h of state.backlinkHeaders)release(()=>h.remove());state.backlinkHeaders.clear();for(const[r,s]of state.sidebars)restoreSidebar(r,s);state.sidebars.clear();for(const [r,o]of state.themes)restoreTheme(r,o);state.themes.clear();};
      preferredState(state);state.cleanup=cleanup;windows.set(win,state);dockTabs(win,state);
      state.timer=win.setInterval(()=>refresh(win,state),1000);win.addEventListener('unload',cleanup);refresh(win,state);for(const r of readers(win))r._internalReader._updateState?.({});return cleanup;
    }
    async function applyTheme(win,theme){
      alive();if(theme==='original'){syncPreference('readerTheme','original');attach(win);const state=windows.get(win);state.theme=undefined;for(const[r,o]of state.themes)restoreTheme(r,o);state.themes.clear();const next={...settings()};delete next.theme;runtime.cache.readerSettings=next;await persist();return 'original';}requireFeature('PDFStyles');theme=palette(theme);attach(win);const state=windows.get(win);
      state.theme=theme;for(const reader of readers(win))themeReader(reader,state,theme);
      runtime.cache.readerSettings={...settings(),theme};if(typeof theme==='object'){syncPreference('readerCustomBackground',theme.background);syncPreference('readerCustomForeground',theme.foreground);syncPreference('readerTheme','custom');}else syncPreference('readerTheme',theme);await persist();return copy(theme);
    }
    async function setMarginAnnotations(win,enabled){
      requireFeature('marginAnnotation');attach(win);const state=windows.get(win);state.margins=!!enabled;
      runtime.cache.readerSettings={...settings(),marginAnnotations:!!enabled};syncPreference('marginEnabled',!!enabled);refresh(win,state);await persist();return !!enabled;
    }
    // The reader's own names, sorted out of an older store the first time they are needed: the active palette's names are its, the rest the reader's.
    function labelsByOwner(){
      if(settings().userColorLabels)return {...settings().userColorLabels};
      let owned=settings().paletteColorLabels;
      if(!owned){const active=annotationPalettes().find(p=>p.id===settings().annotationPaletteID);owned=active?Object.fromEntries(paletteEntries(active.entries).map(e=>[e.color,e.label])):{};}
      const user={};for(const[c,l]of Object.entries(settings().colorLabels||{}))if(owned[c]!==l)user[c]=l;
      return user;
    }
    async function setColorLabel(hex,label){
      alive();hex=color(hex);if(!hex)throw new Error('Invalid annotation color');
      const labels={...(settings().colorLabels||{})},user=labelsByOwner();
      if(typeof label==='string'&&label.trim()){labels[hex]=label.trim().slice(0,80);user[hex]=labels[hex];}else{delete labels[hex];delete user[hex];}
      runtime.cache.readerSettings={...settings(),colorLabels:labels,userColorLabels:user};for(const[win,state]of windows)refresh(win,state);await persist();
    }
    function marginOptions(){
      const cached=settings().marginOptions||{},value={width:preference('marginWidth',cached.width),side:preference('marginSide',cached.side),textLimit:preference('marginTextLimit',cached.textLimit)};return {
        width:Number.isInteger(value.width)&&value.width>=160&&value.width<=480?value.width:210,
        side:['left','right'].includes(value.side)?value.side:'right',
        textLimit:Number.isInteger(value.textLimit)&&value.textLimit>=100&&value.textLimit<=5000?value.textLimit:1500
      };
    }
    function marginDisplay(){
      const font=Number(preference('marginFontSize',13));const types={};for(const type of ['highlight','underline','note','image','text','ink'])types[type]=preference('marginShow'+type[0].toUpperCase()+type.slice(1),true)!==false;
      return {fontSize:Number.isFinite(font)?Math.max(11,Math.min(24,font)):13,showQuote:preference('marginShowQuote',true)!==false,showComment:preference('marginShowComment',true)!==false,types};
    }
    async function setMarginOptions(win,patch){
      alive();if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!['width','side','textLimit'].includes(k)))throw new Error('Invalid margin options');
      const value={...marginOptions(),...patch};
      if(!Number.isInteger(value.width)||value.width<160||value.width>480||!['left','right'].includes(value.side)||!Number.isInteger(value.textLimit)||value.textLimit<100||value.textLimit>5000)throw new Error('Margin width must be 160–480, text limit 100–5000, and side left or right');
      if(win.closed)throw new Error('Reader window is closed');attach(win);runtime.cache.readerSettings={...settings(),marginOptions:{...(settings().marginOptions||{}),...value}};for(const[k,v]of Object.entries(value))syncPreference({width:'marginWidth',side:'marginSide',textLimit:'marginTextLimit'}[k],v);
      for(const[w,state]of windows)refresh(w,state);await persist();return copy(value);
    }
    async function resetAppearance(win){
      alive();if(win.closed)throw new Error('Reader window is closed');attach(win);const state=windows.get(win),sidebarOriginal=state.sidebars.values().next().value?.original;
      state.theme=undefined;state.sidebarVisible=undefined;state.margins=false;state.verticalTabs=false;
      for(const[r,original]of state.themes)restoreTheme(r,original);state.themes.clear();
      for(const[r,original]of state.sidebars)restoreSidebar(r,original);state.sidebars.clear();
      removeCards(state);paintRail(win,state);
      const next={...settings(),marginAnnotations:false,verticalTabs:false};delete next.theme;delete next.sidebarVisible;runtime.cache.readerSettings=next;syncPreference('readerTheme','original');syncPreference('marginEnabled',false);syncPreference('verticalTabs',false);if(typeof sidebarOriginal==='boolean')syncPreference('readerSidebar',sidebarOriginal);
      await persist();redrawToolbars();
    }
    function annotationPalettes(){return copy(Array.isArray(settings().annotationPalettes)?settings().annotationPalettes:[]);}
    function paletteEntries(entries){
      if(!Array.isArray(entries)||!entries.length||entries.length>16)throw new Error('A palette needs 1–16 colors');
      const seen=new Set();return entries.map(entry=>{
        const hex=color(entry?.color),label=typeof entry?.label==='string'?entry.label.trim():'';
        if(!hex||!label||label.length>80||seen.has(hex))throw new Error('Palette colors must be unique six-digit colors with short labels');
        seen.add(hex);return {color:hex,label};
      });
    }
    function redrawToolbars(){for(const win of windows.keys())for(const r of readers(win))r._internalReader._updateState?.({});}
    async function saveAnnotationPalette(name,entries){
      requireFeature('annotationColors');name=nameOf(name);entries=paletteEntries(entries);const all=annotationPalettes();if(all.length>=50)throw new Error('At most 50 annotation palettes can be saved');
      const record={id:idOf(),name,entries};runtime.cache.readerSettings={...settings(),annotationPalettes:[...all,record]};await persist();redrawToolbars();return copy(record);
    }
    function activeReader(win){
      const reader=win.Zotero_Tabs?Z.Reader.getByTabID?.(win.Zotero_Tabs.selectedID):readers(win)[0];
      return reader?._window===win?reader:null;
    }
    function setAnnotationColor(win,hex){
      requireFeature('annotationColors');hex=color(hex);if(!hex)throw new Error('Invalid annotation color');
      const reader=activeReader(win),core=reader?._internalReader;
      if(!core||typeof core.setTool!=='function')throw new Error('Select an open document reader first');
      if(core._state?.readOnly)throw new Error('This document is read-only');
      const current=core._state?.tool?.type;
      const type=['highlight','underline','note','image','text','ink'].includes(current)?current:'highlight';
      core.setTool(cloneFor({type,color:hex},reader));return hex;
    }
    async function applyAnnotationPalette(win,id){
      requireFeature('annotationColors');
      /* The names a palette gave its colours are remembered as the palette's,
         so going back to the default colours takes them away again; the
         yellow stayed "Key point" after the palette was gone. Names the
         reader set by hand are kept either way. */
      // Kept apart: the names the reader set by hand, and the names the palette in use gave.
      // A store from before this split: the active palette's own names are its, the rest the reader's.
      const user=labelsByOwner();
      const record=id?annotationPalettes().find(p=>p.id===id):{id:null,entries:Object.entries(COLORS).map(([color,label])=>({color,label:user[color]||t(label)}))};if(!record)throw new Error('Annotation palette not found');
      const entries=paletteEntries(record.entries),reader=activeReader(win);let applied=0;
      if(reader){setAnnotationColor(win,entries[0].color);applied=1;}
      const given={};
      if(id)for(const entry of entries)given[entry.color]=entry.label;
      const colorLabels={...user,...given};
      runtime.cache.readerSettings={...settings(),colorLabels,userColorLabels:user,paletteColorLabels:given};if(id)runtime.cache.readerSettings.annotationPaletteID=id;else delete runtime.cache.readerSettings.annotationPaletteID;
      for(const[w,state]of windows)refresh(w,state);await persist();redrawToolbars();return {id,applied};
    }
    async function deleteAnnotationPalette(id){
      requireFeature('annotationColors');const next={...settings(),annotationPalettes:annotationPalettes().filter(p=>p.id!==id)};
      if(next.annotationPaletteID===id)delete next.annotationPaletteID;
      runtime.cache.readerSettings=next;await persist();redrawToolbars();
    }
    async function setSidebar(win,visible){
      requireFeature('toogleSidebar');attach(win);visible=!!visible;const state=windows.get(win);state.sidebarVisible=visible;
      for(const reader of readers(win)){
        const core=reader._internalReader;if(typeof core.toggleSidebar!=='function')continue;
        const original=state.sidebars.get(reader)?.original??!!core._state?.sidebarOpen;
        state.sidebars.set(reader,{original,applied:visible});core.toggleSidebar(visible);
      }
      runtime.cache.readerSettings={...settings(),sidebarVisible:visible};syncPreference('readerSidebar',visible);await persist();return visible;
    }
    async function setVerticalTabs(win,visible){
      requireFeature('verticalTabManager');attach(win);visible=!!visible;const state=windows.get(win);state.verticalTabs=visible;
      runtime.cache.readerSettings={...settings(),verticalTabs:visible};syncPreference('verticalTabs',visible);paintRail(win,state);await persist();return visible;
    }
    function paintRail(win,state){
      if(!state.verticalTabs||!enabled('verticalTabManager')){release(()=>state.rail?.remove());state.rail=null;state.railSignature='';return;}
      const data=tabs(win),signature=JSON.stringify(data);if(state.rail&&connected(state.rail)&&state.railSignature===signature)return;
      release(()=>state.rail?.remove());state.rail=null;const doc=win.document;if(!doc?.documentElement)return;
      const rail=doc.createElementNS('http://www.w3.org/1999/xhtml','aside');rail.className='style-custom-vertical-tabs';rail.setAttribute('aria-label',t('문서 탭'));
      rail.style.cssText='position:fixed;left:8px;top:82px;bottom:26px;width:172px;z-index:9000;background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:2px;padding:7px;overflow:auto;font:12px system-ui;';
      const make=(tag,text,parent)=>{const n=doc.createElementNS('http://www.w3.org/1999/xhtml',tag);n.textContent=text;parent.appendChild(n);return n;};
      make('strong',t('문서 탭'),rail);const hide=make('button','×',rail);hide.setAttribute('aria-label',t('세로 탭 숨기기'));hide.addEventListener('click',()=>setVerticalTabs(win,false).catch(report));
      for(const tab of data){
        const row=make('div','',rail);row.style.cssText='display:flex;gap:3px;margin-top:5px;';
        const select=make('button',tab.title,row);select.setAttribute('aria-current',tab.selected?'page':'false');select.title=tab.title;
        select.style.cssText='flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:start;padding:6px;';
        select.addEventListener('click',()=>{try{selectTab(win,tab.id);state.railSignature='';paintRail(win,state);}catch(e){report(e);}});
        if(tab.closable){const close=make('button','×',row);close.setAttribute('aria-label',t(`${tab.title} 닫기`));close.addEventListener('click',()=>{try{closeTab(win,tab.id);state.railSignature='';paintRail(win,state);}catch(e){report(e);}});}
      }
      const selected=data.find(t=>t.selected&&t.itemID);
      // One place up or down, no further than its own kind goes.
      const step=by=>{const at=data.findIndex(t=>t.id===selected.id),reach=tabReach(win,selected.id);if(reach)moveTab(win,selected.id,Math.min(reach.last,Math.max(reach.first,at+by)));};
      if(selected){const actions=make('div','',rail);for(const[label,fn]of [['↑',()=>step(-1)],['↓',()=>step(1)],[t('다른 탭 닫기'),()=>closeOtherTabs(win,selected.id)]]){const b=make('button',label,actions);b.setAttribute('aria-label',label==='↑'?t('선택한 탭 위로'):label==='↓'?t('선택한 탭 아래로'):label);b.addEventListener('click',()=>{try{fn();}catch(e){report(e);}});}}
      if(!data.length)make('p',t('열린 문서 탭이 없습니다'),rail);
      doc.documentElement.appendChild(rail);state.rail=rail;state.railSignature=signature;
    }
    function readerContext(win){
      alive();const reader=activeReader(win),attachment=reader&&Z.Items.get(reader.itemID);
      if(win.closed||!reader||!attachment||attachment.deleted)throw new Error('Select an open document reader first');
      const attachmentID=attachment.id,libraryID=attachment.libraryID,parentID=attachment.parentID;
      const parent=parentID?Z.Items.get(parentID):null;
      const current=()=>!stopped&&!win.closed&&!detached.has(win)&&activeReader(win)===reader&&!attachment.deleted
        &&reader.itemID===attachmentID&&Z.Items.get(attachmentID)===attachment&&attachment.libraryID===libraryID&&attachment.parentID===parentID
        &&(!parentID||!!parent&&!parent.deleted&&parent.libraryID===libraryID&&Z.Items.get(parentID)===parent);
      const check=()=>{if(!current())throw new Error('The active reader changed or closed');};
      return {reader,attachment,current,check};
    }
    async function mergeSelectedAnnotations(win,keys){
      requireFeature('reader.mergeAnnotations');const context=readerContext(win),{reader,attachment}=context;
      const selected=keys===undefined?reader._internalReader?._state?.selectedAnnotationIDs:keys;
      if(!Array.isArray(selected)||selected.length<2||selected.length>50||selected.some(key=>typeof key!=='string'||!key)||new Set(selected).size!==selected.length)throw new Error('Select 2–50 distinct annotations');
      if(reader._internalReader?._state?.readOnly)throw new Error('This document is read-only');
      const ids=[];
      for(const key of [...selected]){
        const annotation=await(Z.Items.getByLibraryAndKeyAsync?.(attachment.libraryID,key)??Z.Items.getByLibraryAndKey?.(attachment.libraryID,key));context.check();
        if(!annotation||annotation.deleted||!annotation.isAnnotation?.()||annotation.parentID!==attachment.id||annotation.libraryID!==attachment.libraryID)throw new Error('Selected annotation belongs to another PDF');
        ids.push(annotation.id);
      }
      const service=runtime.libraryService;if(typeof service?.mergeAnnotations!=='function')throw new Error('Annotation merge is unavailable');context.check();
      return service.mergeAnnotations(ids,{isCurrent:context.current});
    }
    function mergeMenuHook({reader,params,append}){
      if(stopped||!enabled('reader.mergeAnnotations')||!reader?._window||typeof append!=='function')return;
      const keys=Array.isArray(params?.ids)?[...params.ids]:[];
      append({label:t('선택한 주석 병합'),disabled:keys.length<2||keys.length>50||!!reader._internalReader?._state?.readOnly,
        onCommand(){if(stopped||activeReader(reader._window)!==reader)return;return mergeSelectedAnnotations(reader._window,keys).catch(error=>{report(error);
          // A refusal says why where the reader is, not only in the log: which notes quote the annotation, or what does not match.
          const f=globalThis.CustomStyleFailures,said=t(f?f.describe(error):String(error?.message||error));
          try{const w=reader._window;if(typeof runtime.say==='function')runtime.say(w,said);else w.alert?.(said);}catch(_){}});}});
    }
    async function attachmentVersions(win){
      requireFeature('reader.attachmentVersionSwitch');const context=readerContext(win),{attachment}=context,parent=attachment.parentID&&Z.Items.get(attachment.parentID);if(!parent||parent.deleted)return [];
      const ids=parent.getAttachments?.(false)||[],result=[];
      for(const id of ids){
        const item=await(Z.Items.getAsync?.(id)??Z.Items.get(id));context.check();
        if(!item||item.deleted||item.parentID!==parent.id||item.libraryID!==attachment.libraryID||!item.isPDFAttachment?.())continue;
        let exists=false;try{exists=await item.fileExists();}catch(_){}context.check();if(!exists||item.deleted||item.parentID!==parent.id||item.libraryID!==attachment.libraryID)continue;
        result.push({id:item.id,parentID:parent.id,title:String(item.getDisplayTitle?.()||item.getField?.('title')||'PDF'),selected:item.id===attachment.id});
      }
      return result;
    }
    async function switchAttachmentVersion(win,id){
      const context=readerContext(win);id=Number(id);if(!Number.isSafeInteger(id)||id<1)throw new Error('Invalid attachment ID');
      const versions=await attachmentVersions(win);context.check();const target=Z.Items.get(id);if(!versions.some(v=>v.id===id)||!target||target.deleted||target.parentID!==context.attachment.parentID||target.libraryID!==context.attachment.libraryID)throw new Error('Choose an available PDF attached to this same paper');
      if(id!==context.attachment.id)await Z.Reader.open(id,undefined,{openInWindow:!win.Zotero_Tabs,window:win});return id;
    }
    function backlinkLookup(annotationID,service){
      const key=String(annotationID),cached=backlinkCache.get(key);if(cached)return cached.promise;
      const revision=backlinkRevision,entry={settled:false};
      const hasConsumer=()=>[...windows.values()].some(state=>[...state.backlinkHeaders].some(h=>String(h.annotationID)===key&&h.current()));
      entry.promise=backlinkQueue.then(async()=>{
        if(stopped||revision!==backlinkRevision||!hasConsumer()){if(backlinkCache.get(key)===entry)backlinkCache.delete(key);return null;}
        return service.backlinks(annotationID,{revision:'reader-'+revision});
      }).catch(error=>{if(backlinkCache.get(key)===entry)backlinkCache.delete(key);throw error;}).finally(()=>{
        entry.settled=true;
        // Bound retained results; never evict an in-flight request and duplicate it.
        for(const[k,value]of backlinkCache){if(backlinkCache.size<=128)break;if(value.settled)backlinkCache.delete(k);}
      });
      backlinkQueue=entry.promise.catch(()=>{});backlinkCache.set(key,entry);return entry.promise;
    }
    function backlinkHook({reader,doc,params,append}){
      const win=reader?._window,key=params?.annotation?.id;
      if(stopped||!enabled('backlinks')||!win||win.closed||detached.has(win)||typeof key!=='string'||!key||!doc||typeof append!=='function')return;
      attach(win);const state=windows.get(win);
      for(const old of state.backlinkHeaders)if(old.reader===reader&&old.key===key){old.remove();state.backlinkHeaders.delete(old);}
      const node=doc.createElement('span'),button=doc.createElement('button'),menu=doc.createElement('div');
      button.type='button';button.textContent=t('노트');button.disabled=true;button.title=t('연결된 노트를 찾는 중');button.setAttribute('aria-label',t('이 주석을 참조한 노트'));node.appendChild(button);
      menu.hidden=true;menu.style.cssText='position:fixed;right:10px;top:80px;z-index:10000;max-width:320px;max-height:50vh;overflow:auto;background:Canvas;color:CanvasText;border:1px solid GrayText;padding:8px;';menu.setAttribute('aria-label',t('주석 역링크'));(doc.body||doc.documentElement).appendChild(menu);
      // The window it stands in is asked for each time: Zotero 11 moves an open PDF between windows with this header in it.
      let active=true;const current=()=>{const at=reader._window;return active&&!stopped&&!!at&&!at.closed&&windows.has(at)&&node.isConnected&&readers(at).includes(reader);};
      const keydown=e=>{if(e.key==='Escape')menu.hidden=true;};doc.addEventListener('keydown',keydown);
      let loadEpoch=0;const record={reader,key,node,current,annotationID:null,remove(){active=false;doc.removeEventListener('keydown',keydown);node.remove();menu.remove();}};state.backlinkHeaders.add(record);append(node);
      button.addEventListener('click',()=>{if(current())menu.hidden=!menu.hidden;});
      function reload(){
      const epoch=++loadEpoch,revision=backlinkRevision,isCurrent=()=>current()&&epoch===loadEpoch&&revision===backlinkRevision;
      button.textContent=t('노트');button.disabled=true;menu.hidden=true;menu.replaceChildren();
      Promise.resolve().then(async()=>{
        const attachment=Z.Items.get(reader.itemID);if(!attachment||attachment.deleted)throw new Error('PDF attachment is unavailable');
        const annotation=await(Z.Items.getByLibraryAndKeyAsync?.(attachment.libraryID,key)??Z.Items.getByLibraryAndKey?.(attachment.libraryID,key));
        if(!isCurrent())return;
        if(!annotation||annotation.deleted||!annotation.isAnnotation?.()||annotation.parentID!==reader.itemID||annotation.libraryID!==attachment.libraryID)throw new Error('Annotation identity no longer matches this PDF');
        const service=runtime.libraryService;if(typeof service?.backlinks!=='function')throw new Error('Annotation backlinks are unavailable');
        record.annotationID=annotation.id;const links=await backlinkLookup(annotation.id,service);if(!isCurrent())return;
        if(links===null)return;const notes=links.filter(link=>link.kind==='note');button.textContent=t(`노트 ${notes.length}`);button.title=t(`이 주석을 참조한 노트 ${notes.length}개`);button.disabled=!notes.length;
        for(const note of notes){const action=doc.createElement('button');action.type='button';action.textContent=String(note.title||t('제목 없는 노트'));action.style.cssText='display:block;text-align:start;width:100%;margin:3px 0;';action.addEventListener('click',()=>{if(current())Promise.resolve().then(()=>{if(current())return service.openItem(note.id);}).catch(report);});menu.appendChild(action);}
      }).catch(error=>{if(isCurrent()){button.textContent=t('노트 확인 불가');button.title=error.message;report(error);}});
      }
      record.reload=reload;reload();
    }
    /* An outline palette, drawn like the reader's own toolbar icons (no text under the button). */
    function styleIcon(doc){
      if(typeof doc.createElementNS!=='function')return null;
      const NS='http://www.w3.org/2000/svg',svg=doc.createElementNS(NS,'svg');if(!svg||typeof svg.setAttribute!=='function')return null;
      for(const[k,v]of [['viewBox','0 0 24 24'],['width','16'],['height','16'],['fill','none'],['stroke','currentColor'],['stroke-width','1.8'],['stroke-linecap','round'],['stroke-linejoin','round'],['aria-hidden','true']])svg.setAttribute(k,v);
      for(const d of ['M12 4a8 8 0 1 0 0 16c1.2 0 1.6-.8 1.2-1.6-.5-1 .1-2.4 1.6-2.4H17a3 3 0 0 0 3-3c0-5-3.6-9-8-9z','M7.5 11.5h.01','M10 7.5h.01','M14.5 7.5h.01']){const path=doc.createElementNS(NS,'path');path.setAttribute('d',d);svg.appendChild(path);}
      return svg;
    }
    /* "여기서부터 듣기" in the reader's own text-selection popup: the reader panel starts at the selected sentence. */
    function selectionHook(event){
      if(stopped)return;
      try{runtime.readerAssist?.selectionPopup?.(event);}catch(e){report(e);}
    }
    /* A reader tab pulled off Zotero's tab bar becomes a window of its own, and a reader window goes back into
       the tab bar. Nothing of it runs until a drag: the tab bar listens for drags only, and a window's way back is one
       button in its toolbar (press it, or drag it onto the tab bar). A window moved by its title bar is moved by Windows
       itself, which tells Zotero that it moved but never where it was let go: docking that would mean guessing from a
       pause, which a drag to the top of the screen (Windows' maximise) would trip, or checking all the time.
       Zotero 11 has windows with tab bars of their own: it tears a tab off, and takes one from another window, itself.
       There only one thing is left to do, a tab let go over a PDF page (see dragend), and it is done with Zotero's own
       function, so there is never a second window for one tab. */
    const TABDOCK='readerTabDock',TABDOCK_TYPE='application/x-style-custom-reader',ZOTERO_TAB='zotero/tab',docking=new WeakSet();
    const tearsOffItself=win=>typeof win.Zotero_Tabs?._onTabTearOff==='function';
    // Whether some window's tab bar took the tab now being dragged.
    let tabTaken=false;
    /* The room the tabs make where a reader window dragged over the bar will land, closed again when it leaves. The bar is
       Zotero's, so these rules stand in a sheet of their own in Zotero's window (the workbench sheet styles the workbench
       alone), put in with the bar's drag listeners and taken out with them. */
    const TABDOCK_CSS='#tab-bar-container[data-sc-tabdock] .tab{transition:margin-inline-start .14s ease-out,margin-inline-end .14s ease-out}'+
      '#tab-bar-container .tab[data-sc-tabdock-gap="before"]{margin-inline-start:32px}#tab-bar-container .tab[data-sc-tabdock-gap="after"]{margin-inline-end:32px}'+
      '@media (prefers-reduced-motion:reduce){#tab-bar-container[data-sc-tabdock] .tab{transition:none}}';
    const readerTab=tab=>!!tab&&tab.id!=='zotero-pane'&&/^reader(?:-|$)/.test(String(tab.type||''))&&Number.isInteger(tab.data?.itemID);
    const windowReader=itemID=>(Z.Reader?._readers||[]).find(r=>{try{return r.itemID===itemID&&!!r._window&&!r._window.closed&&!r._window.Zotero_Tabs;}catch(_){return false;}})||null;
    /* Firefox's rule for a tab let go off its strip: further from the bar than half the bar's height, or out of the
       window. Where it lands does not decide it: the PDF view takes every drag (for its own note dragging), so in a
       window that fills the screen a tab let go over the page would otherwise never come off. Escape keeps it. */
    function offTheBar(win,bar,x,y){
      if(!Number.isFinite(x)||!Number.isFinite(y)||(x===0&&y===0))return false;
      const r=bar.getBoundingClientRect(),oy=Number(win.mozInnerScreenY);
      if(!(r.height>0)||!Number.isFinite(oy))return false;
      const left=Number(win.screenX),right=left+Number(win.outerWidth),top=Number(win.screenY);
      if(right>left&&(x<left||x>right))return true;
      return (Number.isFinite(top)&&y<top)||y>oy+r.bottom+r.height/2;
    }
    // The part of the screen under (x, y) that windows may use, in CSS pixels: Gecko gives desktop pixels (Firefox's tab drop converts the same way).
    function usableScreen(win,x,y){
      try{
        const C=globalThis.Components,manager=C?.classes?.['@mozilla.org/gfx/screenmanager;1']?.getService(C.interfaces.nsIScreenManager);if(!manager)return null;
        const k=Number(win.devicePixelRatio)/Number(win.desktopToDeviceScale),s=Number.isFinite(k)&&k>0?k:1;
        const screen=manager.screenForRect(Math.round(x*s),Math.round(y*s),1,1);if(!screen)return null;
        const a={},b={},c={},d={};screen.GetAvailRectDisplayPix(a,b,c,d);
        const out={left:a.value/s,top:b.value/s,width:c.value/s,height:d.value/s};
        return Object.values(out).every(Number.isFinite)&&out.width>0&&out.height>0?out:null;
      }catch(_){return null;}
    }
    /* The new window opens where the tab was let go, the pointer on its title bar, and stays on that screen. It is placed
       the moment Zotero opens it, before it is drawn: a window given a place before its chrome loads keeps that place
       over the one it remembers, so it never shows at the old place first. */
    function placeNewWindow(win,x,y){
      const S=win.Services||globalThis.Services,ww=S?.ww;let on=false;
      const done=()=>{if(!on)return;on=false;try{ww.unregisterNotification(observer);}catch(_){}};
      const observer={observe(opened,topic){
        if(topic!=='domwindowopened'||!on)return;done();
        try{
          const size=key=>{try{return parseInt(S.xulStore.getValue('chrome://zotero/content/reader.xhtml','pdf-reader',key),10);}catch(_){return NaN;}};
          // The size it opens at: what Zotero's reader window remembers, else the size it is written with.
          let w=size('width'),h=size('height');if(!(w>0))w=1300;if(!(h>0))h=800;
          let left=Math.round(x-160),top=Math.round(y-16);const room=usableScreen(win,x,y);
          if(room){left=Math.round(Math.min(Math.max(left,room.left),Math.max(room.left,room.left+room.width-w)));top=Math.round(Math.min(Math.max(top,room.top),Math.max(room.top,room.top+room.height-h)));}
          opened.moveTo(left,top);
        }catch(error){report(error);}
      }};
      if(ww&&typeof ww.registerNotification==='function')try{ww.registerNotification(observer);on=true;}catch(error){report(error);}
      return done;
    }
    async function tearOff(win,id,x,y){
      alive();const tabs=win.Zotero_Tabs,list=tabs?._tabs||[],index=list.findIndex(t=>t.id===id),tab=list[index];
      if(index<1||!readerTab(tab))return false;
      let hook=null;try{const type=tabs.parseTabType?.(tab.type)?.tabContentType||'reader';if(tabs._hasHook?.(type,'moveToNewWindow'))hook=tabs._getHook(type,'moveToNewWindow');}catch(_){}
      const done=placeNewWindow(win,x,y);
      try{
        // Zotero's own 새 창으로 옮기기: the tab closes and its PDF opens in a window, its split view kept.
        if(typeof hook==='function')await hook(tab,index);
        else{tabs.close(tab.id);await Z.Reader.open(tab.data.itemID,undefined,{openInWindow:true,secondViewState:tab.data.secondViewState});}
      }finally{done();}
      return true;
    }
    // Zotero's main window with its tab bar up, opened when there is none; null when it does not come within ten seconds.
    async function mainWithTabs(reader){
      const now=()=>{const win=Z.getMainWindow?.();return win&&!win.closed&&win.Zotero_Tabs?._tabs?.length&&win.ZoteroPane?.loaded!==false?win:null;};
      if(now()||typeof Z.openMainWindow!=='function')return now();
      Z.openMainWindow();
      const wait=ms=>typeof Z.Promise?.delay==='function'?Z.Promise.delay(ms):new Promise(done=>(reader._window?.setTimeout||setTimeout)(done,ms));
      for(let tries=0;tries<100&&!stopped;tries++){await wait(100);if(now()){await wait(300);return now();}}
      return null;
    }
    /* A reader window back into the tab bar, at index (last when none). The PDF opens at the page it was read at
       (Zotero keeps each PDF's place), and the window stays until the tab has it, so there is no moment with neither. */
    async function dockReader(reader,index){
      alive();if(!reader||docking.has(reader))return false;
      const itemID=reader.itemID;if(!Number.isInteger(itemID))throw new Error('This reader has no item');
      docking.add(reader);
      try{
        // On a Mac Zotero goes on with its main window closed: pressed then, the button brings it back first.
        const main=await mainWithTabs(reader),tabs=main?.Zotero_Tabs;
        if(!tabs||main===reader._window)throw new Error('Zotero\'s main window is not open');
        let second;try{second=reader.getSecondViewState?.()||undefined;}catch(_){}
        const at=Number.isInteger(index)&&index>0?index:undefined,existing=tabs.getTabIDByItemID?.(itemID);let opened=null;
        if(existing){if(at!==undefined)try{tabs.move(existing,at);}catch(_){}tabs.select(existing);}
        else opened=await Z.Reader.open(itemID,undefined,{tabIndex:at,allowDuplicate:true,secondViewState:second});
        if(opened&&opened._initPromise)await Promise.race([Promise.resolve(opened._initPromise).catch(()=>{}),new Promise(done=>(main.setTimeout||setTimeout)(done,4000))]);
        release(()=>reader.close());
        try{main.focus();}catch(_){}
        return true;
      }finally{docking.delete(reader);}
    }
    // Zotero's tab bar: a reader tab let go away from it comes off as a window; a reader window let go on it comes in as a tab.
    function dockTabs(win,state){
      const doc=win.document,bar=doc?.getElementById?.('tab-bar-container');
      if(!bar||!win.Zotero_Tabs||state.undockTabs)return;
      let dragged=null,grab=null,gap=null;
      release(()=>doc.getElementById('style-custom-tabdock')?.remove());
      const sheet=typeof doc.createElementNS==='function'?doc.createElementNS('http://www.w3.org/1999/xhtml','style'):null;
      if(sheet){sheet.id='style-custom-tabdock';sheet.textContent=TABDOCK_CSS;(doc.head||doc.documentElement).appendChild(sheet);}
      const carries=(event,type)=>{try{return Array.from(event.dataTransfer?.types||[]).includes(type);}catch(_){return false;}},ours=event=>carries(event,TABDOCK_TYPE);
      const tabRow=()=>(bar.querySelector('.tabs-wrapper .tabs')||bar).getBoundingClientRect();
      const unmark=()=>{if(gap)release(()=>gap.removeAttribute('data-sc-tabdock-gap'));gap=null;release(()=>bar.removeAttribute('data-sc-tabdock'));};
      // Where a reader let go on the bar goes: before the first tab whose middle is past the pointer, else last.
      const placeAt=x=>{
        const list=win.Zotero_Tabs._tabs||[],rtl=!!Z.rtl;let last=null;
        for(const node of bar.querySelectorAll('.tabs-wrapper .tab[data-id]')){
          const index=list.findIndex(t=>t.id===node.getAttribute('data-id'));if(index<1)continue;
          const r=node.getBoundingClientRect();if(!(r.width>0))continue;last=node;
          if(rtl?x>r.left+r.width/2:x<r.left+r.width/2)return {index,node,side:'before'};
        }
        return {index:list.length,node:last,side:'after'};
      };
      const handlers={
        dragstart(event){
          const node=event.target?.closest?.('.tab[data-id]');dragged=node?node.getAttribute('data-id'):null;tabTaken=false;grab=null;
          if(!node||!tearsOffItself(win))return;
          // Where in its window the tab is held, measured as Zotero does for the place of the window it makes.
          const tab=node.getBoundingClientRect(),row=tabRow();
          grab={x:Number(event.clientX)-tab.left+row.left+win.mozInnerScreenX-win.screenX,y:Number(event.clientY)+win.mozInnerScreenY-win.screenY};
        },
        dragend(event){
          const id=dragged,held=grab;dragged=grab=null;if(!id||stopped||!enabled(TABDOCK))return;
          const x=Number(event.screenX),y=Number(event.screenY);
          if(event.dataTransfer?.mozUserCancelled)return;
          if(tearsOffItself(win)){
            /* Zotero tears off a tab nothing took. The PDF view takes every drag (for its own note dragging), so a tab let
               go over a page, right where most of them are let go, counts as dropped and stays. That one is torn off here,
               by Zotero's own function and by its own measure of how far from the tabs that is. */
            if(event.dataTransfer?.dropEffect==='none'||tabTaken||!held||!Number.isFinite(x)||!Number.isFinite(y)||(x===0&&y===0))return;
            const row=tabRow();
            if(x>win.screenX&&x<win.screenX+win.outerWidth&&y>win.screenY&&y<win.mozInnerScreenY+row.bottom+row.height*1.5)return;
            (win.setTimeout||setTimeout)(()=>{if(stopped||win.closed)return;try{win.Zotero_Tabs._onTabTearOff(id,x-held.x,y-held.y);}catch(error){report(error);}},0);
            return;
          }
          if(!offTheBar(win,bar,x,y))return;
          if(!readerTab((win.Zotero_Tabs._tabs||[]).find(t=>t.id===id)))return;
          // After Zotero's own handler has finished with the drag.
          (win.setTimeout||setTimeout)(()=>{tearOff(win,id,x,y).catch(report);},0);
        },
        dragover(event){
          if(!ours(event)||!enabled(TABDOCK))return;
          // Zotero's own handler would move the last tab it dragged: this drag is ours.
          event.preventDefault();event.stopPropagation();try{event.dataTransfer.dropEffect='move';}catch(_){}
          const at=placeAt(Number(event.clientX));bar.setAttribute('data-sc-tabdock','');
          if(gap!==at.node||!gap||gap.getAttribute('data-sc-tabdock-gap')!==at.side){if(gap)release(()=>gap.removeAttribute('data-sc-tabdock-gap'));gap=at.node;if(gap)gap.setAttribute('data-sc-tabdock-gap',at.side);}
        },
        dragleave(event){if(!ours(event))return;const to=event.relatedTarget;if(to&&typeof bar.contains==='function'&&bar.contains(to))return;unmark();},
        drop(event){
          if(carries(event,ZOTERO_TAB))tabTaken=true;
          if(!ours(event)||!enabled(TABDOCK))return;
          event.preventDefault();event.stopPropagation();const at=placeAt(Number(event.clientX));unmark();
          let itemID=null;try{itemID=JSON.parse(event.dataTransfer.getData(TABDOCK_TYPE)).itemID;}catch(_){}
          const reader=Number.isInteger(itemID)?windowReader(itemID):null;if(reader)dockReader(reader,at.index).catch(report);
        }
      };
      for(const[type,fn]of Object.entries(handlers))bar.addEventListener(type,fn,true);
      state.undockTabs=()=>{unmark();for(const[type,fn]of Object.entries(handlers))release(()=>bar.removeEventListener(type,fn,true));if(sheet)release(()=>sheet.remove());state.undockTabs=null;};
    }
    function dockButton(reader,doc){
      const win=reader._window;
      if(!enabled(TABDOCK)||!win||win.Zotero_Tabs||!Number.isInteger(reader.itemID))return null;
      const main=Z.getMainWindow?.();if(main?main===win||!main.Zotero_Tabs:typeof Z.openMainWindow!=='function')return null;
      const b=doc.createElement('button'),label=t('Zotero 탭으로 넣기');
      b.type='button';b.className='toolbar-button sc-tabdock';b.title=t('Zotero 탭으로 넣기 · 누르거나, Zotero 탭 줄의 놓을 자리로 끌기');
      b.setAttribute('aria-label',label);b.setAttribute('data-opens','tab');b.setAttribute('draggable','true');
      const paint=lineIcon(doc,['M4 10V6.5A2.5 2.5 0 0 1 6.5 4h4A2.5 2.5 0 0 1 13 6.5V10','M4 10h16v7.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z','M12 17v-4','M10 15l2-2 2 2']);
      if(paint)b.appendChild(paint);else b.textContent=label;
      b.addEventListener('click',()=>{dockReader(reader).catch(report);});
      b.addEventListener('dragstart',event=>{try{const dt=event.dataTransfer;dt.setData(TABDOCK_TYPE,JSON.stringify({itemID:reader.itemID}));dt.effectAllowed='move';}catch(error){report(error);}});
      // Let go anywhere but the tab bar: the bar is left as it was.
      b.addEventListener('dragend',()=>{try{const bar=Z.getMainWindow?.()?.document?.getElementById?.('tab-bar-container');if(!bar)return;bar.removeAttribute('data-sc-tabdock');for(const n of bar.querySelectorAll('[data-sc-tabdock-gap]'))n.removeAttribute('data-sc-tabdock-gap');}catch(_){}});
      return b;
    }
    // An outline icon drawn here: a tab over a window and an arrow up into the tab (back into the tab bar).
    function lineIcon(doc,paths){
      if(typeof doc.createElementNS!=='function')return null;
      const NS='http://www.w3.org/2000/svg',svg=doc.createElementNS(NS,'svg');if(!svg||typeof svg.setAttribute!=='function')return null;
      for(const[k,v]of [['viewBox','0 0 24 24'],['width','16'],['height','16'],['fill','none'],['stroke','currentColor'],['stroke-width','1.8'],['stroke-linecap','round'],['stroke-linejoin','round'],['aria-hidden','true']])svg.setAttribute(k,v);
      for(const d of paths){const path=doc.createElementNS(NS,'path');path.setAttribute('d',d);svg.appendChild(path);}
      return svg;
    }
    function toolbarHook({reader,doc,append}){
      if(stopped||!reader?._window||!doc||typeof append!=='function')return;
      const win=reader._window;if(win.closed||detached.has(win))return;attach(win);const state=windows.get(win);
      state.toolbars.get(reader)?.remove();
      // Every button acts on the window the PDF is in when it is pressed: Zotero 11 moves an open PDF between windows with this menu in it.
      const here=()=>reader._window,kept=()=>windows.get(here());
      /* One row of icon buttons like Zotero's own: the reader's toolbar-button is display:flex, so inside an inline
         span they stacked vertically and the label of the last one hung below the toolbar. */
      const container=doc.createElement('span'),button=doc.createElement('button'),menu=doc.createElement('div');
      container.className='sc-toolbar-group';container.style.cssText='display:flex;align-items:center;gap:4px;';
      let assistButtons=null;try{assistButtons=runtime.readerAssist?.mountToolbar({reader,doc,container});}catch(e){report(e);}
      button.type='button';button.className='toolbar-button';button.title=t('Zotelier 리더 도구');button.setAttribute('aria-expanded','false');button.setAttribute('aria-label',t('Zotelier 리더 도구'));
      const paint=styleIcon(doc);if(paint)button.appendChild(paint);else button.textContent=t('스타일');
      // It moves with the reader panel's buttons by a long press, in the order the reader put them.
      button.setAttribute('data-sc-order','tools');
      container.appendChild(button);
      try{assistButtons?.arrange?.();}catch(e){report(e);}
      // A reader in a window of its own has a way back into Zotero's tab bar, first in the row.
      try{const dock=dockButton(reader,doc);if(dock){if(container.firstChild&&typeof container.insertBefore==='function')container.insertBefore(dock,container.firstChild);else container.appendChild(dock);}}catch(e){report(e);}
      menu.hidden=true;menu.setAttribute('aria-label',t('리더 모양과 작업 공간'));
      menu.style.cssText='position:fixed;right:8px;top:42px;z-index:10000;padding:10px;width:235px;max-height:calc(100vh - 58px);overflow:auto;border:1px solid GrayText;border-radius:2px;background:Canvas;color:CanvasText;font:12px system-ui;';
      /* Every action said nothing: a bad palette line, a margin width of 900 or
         a delete with no palette chosen went to the log only. One line at the
         top of the menu now says what happened, in the reader's language. */
      const status=doc.createElement('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.style.cssText='margin:0 0 6px;min-height:1.3em;font:inherit;';menu.appendChild(status);
      const describe=error=>{const f=globalThis.CustomStyleFailures;return t(f?f.describe(error):String(error?.message||error));};
      const settle=promise=>Promise.resolve(promise).then(()=>{status.textContent=t('적용했습니다.');status.dataset.error='false';},error=>{status.textContent=describe(error);status.dataset.error='true';report(error);});
      const action=(label,fn)=>{const b=doc.createElement('button');b.type='button';b.textContent=label;b.style.cssText='display:block;width:100%;text-align:start;margin:3px 0;padding:5px;';b.addEventListener('click',()=>settle(Promise.resolve().then(fn)));menu.appendChild(b);return b;};
      if(enabled('PDFStyles')){for(const theme of ['original','light','dark','sepia'])action(theme==='original'?t('원래 PDF'):theme==='light'?t('밝은 PDF'):theme==='dark'?t('어두운 PDF'):t('세피아 PDF'),()=>applyTheme(here(),theme));
      const bg=doc.createElement('input'),fg=doc.createElement('input');bg.type=fg.type='color';{const saved=settings().theme;const pick=(key,value,fallback)=>color(typeof saved==='object'&&saved?saved[value]:null)||color(preference(key,null))||fallback;bg.value=pick('readerCustomBackground','background','#ffffff');fg.value=pick('readerCustomForeground','foreground','#202d46');}bg.setAttribute('aria-label',t('사용자 배경색'));fg.setAttribute('aria-label',t('사용자 글자색'));menu.appendChild(bg);menu.appendChild(fg);
      action(t('사용자 색 적용'),()=>applyTheme(here(),{background:bg.value,foreground:fg.value}));}
      if(enabled('annotationColors')){const paletteSelect=doc.createElement('select');paletteSelect.setAttribute('aria-label',t('저장한 주석 팔레트'));
      const option=(label,value)=>{const o=doc.createElement('option');o.textContent=label;o.value=value;paletteSelect.appendChild(o);};
      option(t('기본 주석 색'),'');for(const p of annotationPalettes())option(p.name,p.id);paletteSelect.value=settings().annotationPaletteID||'';menu.appendChild(paletteSelect);
      action(t('선택한 팔레트 적용'),()=>applyAnnotationPalette(here(),paletteSelect.value||null));
      const chosen=annotationPalettes().find(p=>p.id===settings().annotationPaletteID);
      const entries=chosen?paletteEntries(chosen.entries):Object.entries(COLORS).map(([hex,label])=>({color:hex,label:settings().colorLabels?.[hex]||t(label)}));
      const colors=doc.createElement('div');colors.setAttribute('aria-label',t('주석 색'));colors.style.cssText='display:flex;gap:4px;flex-wrap:wrap;margin:6px 0;';menu.appendChild(colors);
      for(const entry of entries){const b=doc.createElement('button');b.type='button';b.textContent=entry.label;b.title=entry.label+' '+entry.color;b.setAttribute('aria-label',t(`${entry.label} 주석 색 쓰기`));b.style.cssText='border:1px solid GrayText;padding:5px 5px 5px 20px;background:linear-gradient('+entry.color+','+entry.color+') no-repeat 5px 50% / 10px 10px,Canvas;color:CanvasText;';b.addEventListener('click',()=>{try{setAnnotationColor(here(),entry.color);}catch(e){report(e);}});colors.appendChild(b);}
      const editor=doc.createElement('details'),summary=doc.createElement('summary');summary.textContent=t('색 팔레트 저장');editor.appendChild(summary);menu.appendChild(editor);
      const paletteName=doc.createElement('input');paletteName.placeholder=t('팔레트 이름');paletteName.setAttribute('aria-label',t('새 주석 팔레트 이름'));editor.appendChild(paletteName);
      const paletteText=doc.createElement('textarea');paletteText.setAttribute('aria-label',t('팔레트 색: 한 줄에 #RRGGBB와 이름'));paletteText.value=entries.map(e=>e.color+' '+e.label).join('\n');editor.appendChild(paletteText);
      const save=doc.createElement('button');save.type='button';save.textContent=t('팔레트 저장');save.addEventListener('click',()=>settle(Promise.resolve().then(()=>{
        const values=paletteText.value.split(/\r?\n/).filter(line=>line.trim()).map(line=>{const m=line.trim().match(/^(#[a-f\d]{6})\s+(.+)$/i);if(!m)throw new Error('Each line needs #RRGGBB and a label');return {color:m[1],label:m[2]};});
        return saveAnnotationPalette(paletteName.value,values);
      })));editor.appendChild(save);
      action(t('선택한 팔레트 삭제'),()=>{if(!paletteSelect.value)throw new Error('Choose a saved palette');return deleteAnnotationPalette(paletteSelect.value);});}
      action(t('리더 모양 원래대로'),()=>resetAppearance(here()));
      if(enabled('marginAnnotation')){const margin=doc.createElement('details'),marginTitle=doc.createElement('summary');marginTitle.textContent=t('여백 주석 표시');margin.appendChild(marginTitle);menu.appendChild(margin);
      const options=marginOptions(),width=doc.createElement('input'),side=doc.createElement('select'),limit=doc.createElement('input');
      width.type=limit.type='number';width.min='160';width.max='480';width.value=String(options.width);limit.min='100';limit.max='5000';limit.value=String(options.textLimit);width.setAttribute('aria-label',t('여백 너비'));limit.setAttribute('aria-label',t('주석 글자 수 제한'));side.setAttribute('aria-label',t('여백 위치'));
      for(const value of ['left','right']){const o=doc.createElement('option');o.value=value;o.textContent=value==='left'?t('왼쪽'):t('오른쪽');side.appendChild(o);}side.value=options.side;margin.appendChild(width);margin.appendChild(side);margin.appendChild(limit);
      const saveMargin=doc.createElement('button');saveMargin.type='button';saveMargin.textContent=t('여백 설정 적용');saveMargin.addEventListener('click',()=>settle(setMarginOptions(here(),{width:Number(width.value),side:side.value,textLimit:Number(limit.value)})));margin.appendChild(saveMargin);
      action(t('여백 주석 켜기/끄기'),()=>setMarginAnnotations(here(),!kept()?.margins));}
      if(enabled('toogleSidebar'))action(t('리더 사이드바 켜기/끄기'),()=>setSidebar(here(),!reader._internalReader?._state?.sidebarOpen));
      if(enabled('verticalTabManager'))action(t('세로 탭 켜기/끄기'),()=>setVerticalTabs(here(),!kept()?.verticalTabs));
      if(enabled('reader.mergeAnnotations'))action(t('선택한 주석 병합'),()=>{if(activeReader(here())!==reader)throw new Error('The active reader changed');return mergeSelectedAnnotations(here());});
      if(enabled('reader.attachmentVersionSwitch')){const versions=doc.createElement('div');versions.setAttribute('aria-label',t('첨부 버전'));menu.appendChild(versions);
      action(t('첨부 버전 보기'),async()=>{
        const data=await attachmentVersions(here());if(stopped||here().closed||!menu.isConnected||activeReader(here())!==reader)return;versions.replaceChildren();
        for(const item of data){const b=doc.createElement('button');b.type='button';b.textContent=(item.selected?'✓ ':'')+item.title;b.addEventListener('click',()=>{if(!stopped&&menu.isConnected&&activeReader(here())===reader)switchAttachmentVersion(here(),item.id).catch(report);});versions.appendChild(b);}
        if(!data.length){const text=doc.createElement('span');text.textContent=t('이 컴퓨터에 있는 다른 PDF 버전이 없습니다');versions.appendChild(text);}
      });
      }
      action(t('연구 작업 패널 열기'),()=>{if(typeof runtime.openWorkbench!=='function')throw new Error('Research workspace is unavailable');return runtime.openWorkbench(here());});
      // The menu's own lists (the palettes, the margin side) are drawn in it (select-menu.js).
      const SelectMenu=globalThis.CustomStyleSelectMenu||(typeof require==='function'?require('./select-menu.js'):null),lists=SelectMenu?SelectMenu.attach(menu):null;
      const close=()=>{lists?.close();menu.hidden=true;button.setAttribute('aria-expanded','false');};
      button.addEventListener('click',()=>{lists?.close();menu.hidden=!menu.hidden;button.setAttribute('aria-expanded',String(!menu.hidden));});
      const key=event=>{if(event.key==='Escape')close();};doc.addEventListener('keydown',key);
      (doc.body||doc.documentElement).appendChild(menu);append(container);
      state.toolbars.set(reader,{remove(){release(()=>doc.removeEventListener('keydown',key));release(()=>lists?.destroy());release(()=>assistButtons?.remove());release(()=>container.remove());release(()=>menu.remove());}});
    }
    function tabHost(win){return win.Zotero_Tabs?win:Z.getMainWindow?.()||win;}
    const documentTab=tab=>/^(?:reader|note)(?:-|$)/.test(String(tab?.type||''));
    // Zotero 11 keeps pinned tabs, and the last tab of its last window; a library tab is closed on Zotero's own tab bar.
    function closable(win,tab){const T=win.Zotero_Tabs;return documentTab(tab)&&tab.closable!==false&&(typeof T?.canClose!=='function'||T.canClose(tab.id)!==false);}
    function tabs(win){win=tabHost(win);return(win.Zotero_Tabs?._tabs||[]).map(tab=>({id:tab.id,title:String(tab.title||'Library'),itemID:tab.data?.itemID??null,selected:tab.id===win.Zotero_Tabs.selectedID,closable:closable(win,tab)}));}
    /* The first and the last place a document tab can have. Zotero 9 and 10 keep the library first; in 11 library tabs
       stand anywhere, and pinned tabs stand before the others, each kind moving among its own. */
    function tabReach(win,id){
      win=tabHost(win);const T=win.Zotero_Tabs,all=T?._tabs||[],tab=all.find(t=>t.id===id);
      if(!documentTab(tab)||tab.movable===false)return null;
      if(typeof T._getFirstUnpinnedIndex!=='function')return {first:1,last:all.length-1};
      const pinned=T._getFirstUnpinnedIndex();return tab.pinned?{first:0,last:pinned-1}:{first:pinned,last:all.length-1};
    }
    function selectTab(win,id){alive();win=tabHost(win);if(!tabs(win).some(t=>t.id===id))throw new Error('Tab no longer exists');return win.Zotero_Tabs.select(id);}
    function closeTab(win,id){alive();win=tabHost(win);const tab=(win.Zotero_Tabs?._tabs||[]).find(t=>t.id===id);if(!tab)throw new Error('Tab no longer exists');if(!documentTab(tab))throw new Error('The library tab cannot be closed');if(!closable(win,tab))throw new Error('This tab is pinned, or the last one: Zotero keeps it open');return win.Zotero_Tabs.close(id);}
    function moveTab(win,id,targetIndex){
      alive();win=tabHost(win);if(win.closed)throw new Error('Tab window is closed');
      const current=win.Zotero_Tabs?._tabs||[],index=current.findIndex(t=>t.id===id);
      if(index<0)throw new Error('Tab no longer exists');
      const reach=tabReach(win,id);if(!reach)throw new Error('Only document tabs can be moved');
      if(!Number.isInteger(targetIndex)||targetIndex<reach.first||targetIndex>reach.last)throw new Error('Target index must be a document tab position');
      if(typeof win.Zotero_Tabs.move!=='function')throw new Error('Native tab ordering is unavailable');
      // Native move expects an insertion boundary; our API takes final position.
      if(index!==targetIndex)win.Zotero_Tabs.move(id,targetIndex>index?targetIndex+1:targetIndex);
      for(const[w,state]of windows)paintRail(w,state);return tabs(win);
    }
    function closeOtherTabs(win,keepID){
      alive();win=tabHost(win);if(win.closed)throw new Error('Tab window is closed');
      const current=win.Zotero_Tabs?._tabs||[];
      if(!current.some(t=>t.id===keepID))throw new Error('Tab no longer exists');
      const ids=current.filter(t=>t.id!==keepID&&t.type?.startsWith('reader')&&t.closable!==false&&!t.pinned).map(t=>t.id);
      if(ids.length)win.Zotero_Tabs.close(ids);
      for(const[w,state]of windows)paintRail(w,state);return {closed:ids.length};
    }
    function tabGroups(){return copy(list('tabGroups'));}
    function captureTabs(win){
      win=tabHost(win);if(win.closed)throw new Error('Tab window is closed');const saved=[];
      for(const tab of tabs(win)){
        const native=win.Zotero_Tabs._tabs.find(t=>t.id===tab.id);
        const item=tab.itemID&&Z.Items.get(tab.itemID);if(!native?.type?.startsWith('reader')||!item||item.deleted||!item.isAttachment?.())continue;
        const reader=Z.Reader.getByTabID?.(tab.id),page=reader?._internalReader?._state?.primaryViewStats?.pageIndex;
        saved.push({libraryID:item.libraryID,key:item.key,title:tab.title,selected:tab.selected,...(Number.isInteger(page)&&page>=0?{pageIndex:page}:{})});
      }
      if(!saved.length)throw new Error('Open at least one document tab to save a group');return saved;
    }
    async function saveTabGroup(win,name){
      alive();name=nameOf(name);const group={id:idOf(),name,tabs:captureTabs(win)};
      runtime.cache.tabGroups=[...list('tabGroups'),group];await persist();return copy(group);
    }
    async function renameTabGroup(id,name){
      alive();name=nameOf(name);const group=list('tabGroups').find(g=>g.id===id);if(!group)throw new Error('Tab group not found');
      const updated={...group,name};runtime.cache.tabGroups=list('tabGroups').map(g=>g.id===id?updated:g);await persist();return copy(updated);
    }
    async function updateTabGroup(win,id){
      alive();const group=list('tabGroups').find(g=>g.id===id);if(!group)throw new Error('Tab group not found');
      const updated={...group,tabs:captureTabs(win)};runtime.cache.tabGroups=list('tabGroups').map(g=>g.id===id?updated:g);await persist();return copy(updated);
    }
    async function restoreTabGroup(win,id){
      alive();const origin=win;win=tabHost(win);
      const checkWindow=()=>{alive();if(origin.closed||win.closed)throw new Error('The tab group window was closed');};
      checkWindow();const group=list('tabGroups').find(g=>g.id===id);if(!group)throw new Error('Tab group not found');
      if(!Array.isArray(group.tabs)||group.tabs.some(r=>!r||!Number.isInteger(r.libraryID)||r.libraryID<1||typeof r.key!=='string'||!r.key||r.key.length>64||r.pageIndex!==undefined&&(!Number.isInteger(r.pageIndex)||r.pageIndex<0)))throw new Error('Invalid saved tab group');
      const summary={opened:0,missing:0};let selected;
      for(const reference of group.tabs||[]){
        checkWindow();const item=await(Z.Items.getByLibraryAndKeyAsync?.(reference.libraryID,reference.key)??Z.Items.getByLibraryAndKey?.(reference.libraryID,reference.key));
        checkWindow();if(!item||item.deleted||!item.isAttachment?.()){summary.missing++;continue;}
        const existing=win.Zotero_Tabs?.getTabIDByItemID(item.id);
        const location=Number.isInteger(reference.pageIndex)&&reference.pageIndex>=0?{pageIndex:reference.pageIndex}:undefined;
        // In the window the group was asked for in: Zotero 11 has several.
        if(!existing)await Z.Reader.open(item.id,location,{openInBackground:true,window:win});
        else {
          const reader=Z.Reader.getByTabID?.(existing);
          if(reader){if(location)await reader.navigate(location);}
          else win.Zotero_Tabs.select(existing,false,{location});
        }
        checkWindow();
        if(reference.selected)selected=item.id;summary.opened++;
      }
      const selectedID=selected&&win.Zotero_Tabs?.getTabIDByItemID(selected);if(selectedID)selectTab(win,selectedID);return summary;
    }
    async function deleteTabGroup(id){alive();runtime.cache.tabGroups=list('tabGroups').filter(g=>g.id!==id);await persist();}
    function viewGroups(){return copy(list('viewGroups'));}
    function columns(win){const api=win.ZoteroPane?.itemsView?.tree?._columns;if(!Array.isArray(api?._columns))throw new Error('Open a library item table first');return api;}
    function layout(win){return columns(win)._columns.map((c,i)=>({dataKey:c.dataKey,ordinal:i,hidden:!!c.hidden,width:Math.max(24,Math.min(2000,Number(c.width)||100)),sortDirection:[-1,1].includes(c.sortDirection)?c.sortDirection:0}));}
    async function saveView(win,name){alive();const group={id:idOf(),name:nameOf(name),columns:layout(win)};runtime.cache.viewGroups=[...list('viewGroups'),group];await persist();return copy(group);}
    async function renameView(id,name){
      alive();name=nameOf(name);const group=list('viewGroups').find(g=>g.id===id);if(!group)throw new Error('View group not found');
      const updated={...group,name};runtime.cache.viewGroups=list('viewGroups').map(g=>g.id===id?updated:g);await persist();return copy(updated);
    }
    async function updateView(win,id){
      alive();if(win.closed)throw new Error('View window is closed');const group=list('viewGroups').find(g=>g.id===id);if(!group)throw new Error('View group not found');
      const updated={...group,columns:layout(win)};runtime.cache.viewGroups=list('viewGroups').map(g=>g.id===id?updated:g);await persist();return copy(updated);
    }
    async function applyView(win,id){
      alive();const group=list('viewGroups').find(g=>g.id===id);if(!group)throw new Error('View group not found');
      const api=columns(win);
      if(!['setOrder','toggleHidden','onResize','toggleSort'].every(key=>typeof api[key]==='function'))throw new Error('Column layout API unavailable');
      const seen=new Set(),saved=[];
      for(const c of group.columns||[]){
        if(!c||typeof c.dataKey!=='string'||seen.has(c.dataKey)||!Number.isInteger(c.ordinal)||c.ordinal<0||typeof c.hidden!=='boolean'||!Number.isFinite(c.width)||c.width<24||c.width>2000||![0,1,-1].includes(c.sortDirection))throw new Error('Invalid saved column layout');
        seen.add(c.dataKey);saved.push(c);
      }
      if(saved.filter(c=>c.sortDirection).length>1)throw new Error('Invalid saved column sorting');
      saved.sort((a,b)=>a.ordinal-b.ordinal);
      let target=0;for(const c of saved){const index=api._columns.findIndex(x=>x.dataKey===c.dataKey);if(index<0)continue;if(index!==target)api.setOrder(index,target);target++;}
      const widths={};for(const c of saved){const index=api._columns.findIndex(x=>x.dataKey===c.dataKey);if(index<0)continue;const native=api._columns[index],hidden=c.dataKey==='title'?false:c.hidden;if(!!native.hidden!==hidden)api.toggleHidden(index);if(!native.fixedWidth)widths[c.dataKey]=Math.max(Number(native.minWidth)||24,c.width);}
      api.onResize(widths,true);
      const sort=saved.find(c=>c.sortDirection&&api._columns.some(x=>x.dataKey===c.dataKey));
      if(sort){const index=api._columns.findIndex(c=>c.dataKey===sort.dataKey);if(api._columns[index].sortDirection!==sort.sortDirection){api.toggleSort(index);if(api._columns[index].sortDirection!==sort.sortDirection)api.toggleSort(index);}}
      await win.ZoteroPane.itemsView.refreshAndMaintainSelection();return layout(win);
    }
    // Puts a deleted group back where it was (the undo of 삭제); a group already back is not duplicated.
    async function undeleteView(group,index=-1){alive();const all=list('viewGroups');if(all.some(g=>g.id===group.id))return;const next=[...all];next.splice(index<0||index>next.length?next.length:index,0,copy(group));runtime.cache.viewGroups=next;await persist();}
    async function undeleteTabGroup(group,index=-1){alive();const all=list('tabGroups');if(all.some(g=>g.id===group.id))return;const next=[...all];next.splice(index<0||index>next.length?next.length:index,0,copy(group));runtime.cache.tabGroups=next;await persist();}
    async function deleteView(id){alive();runtime.cache.viewGroups=list('viewGroups').filter(g=>g.id!==id);await persist();}
    function stop(){if(stopped)return;stopped=true;backlinkRevision++;backlinkCache.clear();if(backlinkObserver!==null){Z.Notifier.unregisterObserver(backlinkObserver);backlinkObserver=null;}
      if(toolbarRegistered){
        if(typeof Z.Reader._unregisterEventListenerByPluginID==='function')Z.Reader._unregisterEventListenerByPluginID(toolbarOwner);
        else if(Array.isArray(Z.Reader._registeredListeners))Z.Reader._registeredListeners=Z.Reader._registeredListeners.filter(l=>!hookEntries.some(([,handler])=>l.handler===handler));
        else for(const[type,handler]of hookEntries)Z.Reader.unregisterEventListener?.(type,handler);
        toolbarRegistered=false;
      }
      for(const state of [...windows.values()])state.cleanup();
    }
    if(typeof Z.Notifier?.registerObserver==='function')backlinkObserver=Z.Notifier.registerObserver({notify(event,type,ids){
      if(stopped||type!=='item'||!['add','modify','delete','trash'].includes(event))return;
      if(['delete','trash'].includes(event)||(Array.isArray(ids)?ids:[ids]).some(id=>{const item=Z.Items.get(id);return !item||item.isNote?.()||item.isAnnotation?.();})){backlinkRevision++;backlinkCache.clear();}
    }},['item'],toolbarOwner+'-backlinks');
    const hookEntries=[['renderToolbar',toolbarHook],['renderSidebarAnnotationHeader',backlinkHook],['createAnnotationContextMenu',mergeMenuHook],['renderTextSelectionPopup',selectionHook]];
    if(typeof Z.Reader?.registerEventListener==='function'){for(const[type,handler]of hookEntries)Z.Reader.registerEventListener(type,handler,toolbarOwner);toolbarRegistered=true;}
    return Object.freeze({contrast,attach,dockReader,applyPreferences,applyTheme,resetAppearance,marginOptions,setMarginOptions,setMarginAnnotations,setColorLabel,setSidebar,setVerticalTabs,mergeSelectedAnnotations,attachmentVersions,switchAttachmentVersion,annotationPalettes,saveAnnotationPalette,applyAnnotationPalette,deleteAnnotationPalette,setAnnotationColor,tabs,tabReach,selectTab,closeTab,moveTab,closeOtherTabs,tabGroups,saveTabGroup,renameTabGroup,updateTabGroup,restoreTabGroup,deleteTabGroup,undeleteTabGroup,viewGroups,saveView,renameView,updateView,applyView,deleteView,undeleteView,stop});
  }
  /* A colour without a meaning the reader gave it is still named: Zotero's own
     name for its eight, else the nearest of those with 계열 ("빨간색 계열" for
     #ec2814). Returns {name, near} in Korean; the caller translates. On the
     real library every colour read "이름 없는 색" and only the dot told
     twelve chips apart. */
  function colorName(value){
    const hex=color(value);if(!hex)return null;
    if(COLORS[hex])return {name:COLORS[hex],near:false};
    const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
    const [r,g,b]=rgb(hex),grey=Math.max(r,g,b)-Math.min(r,g,b)<24;
    if(grey)return {name:COLORS['#aaaaaa'],near:true};
    // By hue, the way people tell colours apart: #facd5a is a yellow, though nearer orange by RGB distance.
    const hue=([R,G,B])=>{const max=Math.max(R,G,B),min=Math.min(R,G,B),d=max-min||1;
      const h=max===R?((G-B)/d)%6:max===G?(B-R)/d+2:(R-G)/d+4;return (h*60+360)%360;};
    const mine=hue([r,g,b]);let best=null,dist=Infinity;
    for(const [k,name] of Object.entries(COLORS)){
      if(k==='#aaaaaa')continue;
      const a=Math.abs(hue(rgb(k))-mine),d=Math.min(a,360-a);
      if(d<dist){dist=d;best=name;}
    }
    return best?{name:best,near:true}:null;
  }
  return Object.freeze({create,colorName});
});
