/* Verified journal-level JIF data. This module never infers JIF from citations. */
(function(root) {
  'use strict';
  /* Where a figure is allowed to have come from. openalex.org is here because
     the openly licensed catalogue is built from it; what it publishes is a
     two-year mean citedness and not a JIF, so a record sourced there carries
     metric:"openalex-2yr-mean-citedness" and the lookup gives it under a name
     of its own (`estimate`), never as the record. This list is also what
     parsePage is allowed to re-read, and the plugin already talks to
     api.openalex.org in src/journal-metrics.js. */
  const hosts = /(^|\.)(nature\.com|springer\.com|springernature\.com|academic\.oup\.com|science\.org|pnas\.org|asm\.org|cell\.com|sciencedirect\.com|elsevier\.com|wiley\.com|acs\.org|frontiersin\.org|plos\.org|microbiologyresearch\.org|mdpi\.com|annualreviews\.org|royalsocietypublishing\.org|jmb\.or\.kr|biomedcentral\.com|embopress\.org|clarivate\.com|openalex\.org)$/i;
  // A leading article is not part of a journal's name ("The ISME Journal" is
  // "ISME Journal" in the JCR); the JCR spells out what Zotero abbreviates; and a
  // journal that was renamed is listed only under its current title, so the old
  // title on an old paper is sent to the new one (Biotechnology for Biofuels is
  // now "... and Bioproducts", Journal of General Microbiology is Microbiology).
  const SPELLED={'biotechnology for biofuels':'biotechnology for biofuels and bioproducts','bmc evolutionary biology':'bmc ecology and evolution','molecular and general genetics mgg':'molecular genetics and genomics','molecular and general genetics':'molecular genetics and genomics','journal of general microbiology':'microbiology sgm','european journal of biochemistry':'febs journal','journal of applied bacteriology':'journal of applied microbiology','genome announcements':'microbiology resource announcements','agricultural and biological chemistry':'bioscience biotechnology and biochemistry','biotechnology techniques':'biotechnology letters','standards in genomic sciences':'environmental microbiome','current protocols in molecular biology':'current protocols','bioelectrochemistry and bioenergetics':'bioelectrochemistry','angewandte chemie':'angewandte chemie international edition','acta crystallographica section f structural biology and crystallization communications':'acta crystallographica section f structural biology communications','acta crystallographica section f':'acta crystallographica section f structural biology communications','frontiers in bioscience':'frontiers in bioscience landmark','proceedings of the national academy of sciences':'proceedings of the national academy of sciences of the united states of america','pnas':'proceedings of the national academy of sciences of the united states of america'};
  /* Building the index reads ninety thousand journals, and each title and ISSN was normalised
     three times on the way (the key that drops duplicates, the check, the index itself): most of
     a second of Zotero's start, twice. Inside memoized() an answer is kept for the length of that
     one call and dropped with it, so nothing stays in memory afterwards. */
  let memo=null;
  function memoized(fn) {
    if(memo)return fn();
    memo={plain:new Map(),issn:new Map()};
    try{return fn();}finally{memo=null;}
  }
  // The same for work done a step at a time (a generator): the answers are kept until its last step.
  function* memoizedSteps(work) {
    if(memo)return yield* work;
    memo={plain:new Map(),issn:new Map()};
    try{return yield* work;}finally{memo=null;}
  }
  const atOnce=work=>{for(;;){const step=work.next();if(step.done)return step.value;}};
  const ASCII=/^[\x00-\x7f]*$/;
  function plainOf(value) {
    const raw=String(value || '');
    // Plain ASCII is already in normal form and its letters and digits are a-z and 0-9: the same answer without the Unicode tables.
    if(ASCII.test(raw))return raw.toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim().replace(/^the /,'');
    return raw.normalize('NFKC').toLowerCase().replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ').replace(/^the /,'');
  }
  function plain(value) {
    if(!memo||typeof value!=='string')return plainOf(value);
    let out=memo.plain.get(value);
    if(out===undefined){out=plainOf(value);memo.plain.set(value,out);}
    return out;
  }
  function name(value) { const key=plain(value); return SPELLED[key]||key; }
  /* The year the successor title began, for the titles SPELLED sends to a new
     name and for those below, whose papers are registered with the ISSN of
     today's journal. A paper older than that was published in a different
     journal, so the successor's present IF says nothing about it. Not a rename
     (same journal under a spelling): Angewandte Chemie, Frontiers in Bioscience,
     PNAS. */
  const RENAMES={'journal of general microbiology':1994,'genome announcements':2018,'current protocols in molecular biology':2021,'european journal of biochemistry':2005,'journal of applied bacteriology':1997,'agricultural and biological chemistry':1992,'biotechnology techniques':2000,'biotechnology for biofuels':2022,'bmc evolutionary biology':2021,'molecular and general genetics mgg':2001,'molecular and general genetics':2001,'bioelectrochemistry and bioenergetics':2000,'standards in genomic sciences':2019,
    'bio technology':1996,'bio technology nature publishing company':1996,'biotechnology n y':1996,'nature structural biology':2004,'experientia':1997,
    'international journal of systematic bacteriology':2000,'mircen journal of applied microbiology and biotechnology':1990,
    'european journal of applied microbiology':1984,'european journal of applied microbiology and biotechnology':1984,
    'archiv für mikrobiologie':1974,'zeitschrift für vererbungslehre':2001,'zeitschrift für induktive abstammungs und vererbungslehre':2001,
    'mgg molecular and general genetics':2001};
  // A title as RENAMES has it. The ü is also written u or ue, and Crossref has most of the German titles with the letter broken.
  const former=title=>plain(title).replace(/ f(?:u|ue| )r /,' für ');
  const STOP=new Set(['of','the','and','in','for','on','a','an','de','der','journal']);
  function overlaps(a,b) {
    const tokens=v=>plain(v).split(' ').filter(t=>t.length>=3&&!STOP.has(t));
    const left=tokens(a),right=tokens(b);
    return left.some(x=>right.some(y=>x.startsWith(y)||y.startsWith(x)));
  }
  function issnOf(value) {
    const s=String(value||'').toUpperCase().replace(/[^0-9X]/g,'');
    if(!/^\d{7}[\dX]$/.test(s))return null;
    let sum=s[7]==='X'?10:s.charCodeAt(7)-48;
    for(let i=0;i<7;i++)sum+=(s.charCodeAt(i)-48)*(8-i);
    return sum%11===0?s:null;
  }
  function issn(value) {
    if(!memo||typeof value!=='string')return issnOf(value);
    let out=memo.issn.get(value);
    if(out===undefined){out=issnOf(value);memo.issn.set(value,out);}
    return out;
  }
  /* The same few hosts and the same few dates stand on every record of a catalogue: each is
     judged once. Both tables stay small (a host or a date string per entry) and are capped. */
  const hostVerdicts=new Map(),dateVerdicts=new Map();
  const STRIDE=100;   // rows between two steps of building(): a small part of a millisecond each
  const PIECE=100000;   // characters between two steps of parsing(): about a millisecond
  /* A table of the plugin's from its text, a piece at a time (a generator; the last step gives what JSON.parse gives).
     The build writes each row on a line of its own, and JSON has no bare line break inside a value, so a line holds
     whole rows. A text of any other shape, a reader's own export for one, is taken in one go. */
  function* parsing(text) {
    const open=text.indexOf('[\n{'), end=text.lastIndexOf('}\n]')+1;
    if(open>=0&&end>open)try {
      const key=/"([^"\\]+)":\[$/.exec(text.slice(Math.max(0,open-200),open+1))?.[1];
      const whole=JSON.parse(text.slice(0,open+1)+text.slice(end+1)), rows=key===undefined?whole:whole[key];
      if(Array.isArray(rows)&&!rows.length) {
        for(let from=open+2;from<end;) {
          let to=text.indexOf('\n',from+PIECE);
          if(to<0||to>=end)to=end;
          else if(text[to-1]!==',')throw new SyntaxError('a line that does not end a row');
          for(const row of JSON.parse('['+text.slice(from,to===end?to:to-1)+']'))rows.push(row);
          from=to+1;
          yield;
        }
        return whole;
      }
    } catch(error) {}   // the shape was another one after all; what is wrong with the text, if anything, is said below
    return JSON.parse(text);
  }
  function hostAllowed(host) {
    let out=hostVerdicts.get(host);
    if(out===undefined){out=hosts.test(host);if(hostVerdicts.size>2000)hostVerdicts.clear();hostVerdicts.set(host,out);}
    return out;
  }
  function dateSound(text) {
    let out=dateVerdicts.get(text);
    if(out===undefined){out=/^\d{4}-\d{2}-\d{2}$/.test(text)&&Number.isFinite(Date.parse(text));if(dateVerdicts.size>2000)dateVerdicts.clear();dateVerdicts.set(text,out);}
    return out;
  }
  // An impact factor, from a publisher's own page or a reader's own JCR export. A figure of any other kind says which in `metric`.
  const official=record=>!record.metric;
  function valid(record) { return sound(record,Array.isArray(record.issns)?record.issns.map(issn):null); }
  // codes: the record's ISSNs as issn() reads them, for a caller that needs them again.
  function sound(record,codes) {
    const url=/^https:\/\/([a-z0-9.-]+)(?:\/[^\s]*)?$/i.exec(String(record.sourceURL||''));
    if(!url)return false;
    return typeof record.title==='string' && !!name(record.title) && Array.isArray(record.aliases) && record.aliases.every(a=>typeof a==='string')
      && !!codes && codes.every(Boolean)
      && typeof record.impactFactor==='number' && Number.isFinite(record.impactFactor) && record.impactFactor>=0 && record.impactFactor<1000
      && (record.year===null || Number.isInteger(record.year) && record.year>=2000 && record.year<=new Date().getFullYear())
      && hostAllowed(url[1])
      && dateSound(String(record.checkedAt));
  }
  function create(records=[]) { return memoized(()=>atOnce(building(records))); }
  /* The index, some rows at a time (a generator; the last step gives it). The rows are held as they were given, not
     copied: a second set of ninety thousand records stood in memory for as long as Zotero ran. Nearly every title and
     ISSN names one journal, so a key holds that record itself, and an array only where several share it. */
  function* building(records=[]) {
    const titles=new Map(), ids=new Map(), all=[];
    const put=(map,key,r)=>{
      if(!key)return;
      const held=map.get(key);
      if(held===undefined)map.set(key,r);
      else if(Array.isArray(held))held.push(r);
      else map.set(key,[held,r]);
    };
    const at=(map,key)=>{const held=map.get(key);return held===undefined?[]:Array.isArray(held)?held:[held];};
    for(const r of records) {
      const codes=Array.isArray(r?.issns)?r.issns.map(issn):null;
      if(!sound(r,codes))throw new Error('Invalid verified IF catalog entry: '+r?.title);
      put(titles,name(r.title),r);
      for(const title of r.aliases)put(titles,name(title),r);
      for(const code of codes)put(ids,code,r);
      if(all.push(r)%STRIDE===0)yield;
    }
    // The rows of one journal, or none where what the paper says fits two.
    function oneJournal(matches) {
      let unique=[...new Set(matches)];
      // The JCR export is the authority: when it names the journal, a number read
      // off a publisher page months earlier is not allowed to contradict it.
      const jcr=unique.filter(r=>r.authority==='jcr');if(jcr.length)unique=jcr;
      return new Set(unique.map(r=>name(r.title))).size>1?[]:unique;
    }
    /* One title can name two different journals (Microbiology: Russian 0026-2617
       and the Society's 1465-2080). With no ISSN to decide, records whose ISSNs
       share nothing are not the same journal, so no figure is better than the
       wrong one. A record with no ISSN at all is compatible with any. */
    function apart(rows) {
      const sets=rows.map(r=>new Set(r.issns.map(issn)));
      return sets.some((a,i)=>a.size&&sets.some((b,j)=>j>i&&b.size&&![...a].some(x=>b.has(x))));
    }
    /* Every row that stands for the paper's journal, of either kind of figure. An
       ISSN decides where it is known. A publisher's page prints no ISSN, or one
       of the two, so the rows under the same title come along when they share an
       ISSN with those, or have none, only one journal has that title and the ISSN
       found no figure of that kind (a row of the reader's JCR export stands over
       a publisher's, however either was found). */
    function rowsOf(item) {
      const field=k=>{try{return item.getField(k)||'';}catch(_){return '';}};
      const names=[field('publicationTitle'),field('journalAbbreviation')].filter(Boolean);
      const identifiers=(String(field('ISSN')).match(/\d{4}-?\d{3}[\dXx]/g)||[]).map(issn).filter(Boolean);
      const byIssn=oneJournal(identifiers.flatMap(id=>at(ids,id)));
      if(byIssn.length) {
        const key=name(byIssn[0].title),own=new Set(byIssn.flatMap(r=>r.issns.map(issn)));
        const named=at(titles,key).filter(r=>name(r.title)===key),shared=apart(named);
        return oneJournal([...byIssn,...named.filter(r=>r.issns.length?r.issns.some(code=>own.has(issn(code))):!shared&&!byIssn.some(b=>official(b)===official(r)&&(b.authority==='jcr'||r.authority!=='jcr')))]);
      }
      if(identifiers.some(id=>at(ids,id).length))return [];
      const byName=[...new Set(names.flatMap(title=>at(titles,name(title))))];
      return apart(byName)?[]:oneJournal(byName);
    }
    // One journal's newest figure of a kind; none where two of the same year disagree.
    function newest(rows) {
      if(!rows.length)return null;
      const year=Math.max(...rows.map(r=>r.year||0));const candidates=rows.filter(r=>(r.year||0)===year);
      if(new Set(candidates.map(r=>r.impactFactor)).size>1)return null;
      return candidates.sort((a,b)=>b.checkedAt.localeCompare(a.checkedAt))[0];
    }
    /* The record: the journal's impact factor, from a row that has one. A row of
       OpenAlex's is given beside it as `estimate`, and never in its place. With
       them, what is true about how they were reached: a successor journal (the
       paper's own journal was renamed, or the ISSN led to a journal that shares
       nothing with the name the paper gives), whether the paper is older than
       the rename, in which case there is no figure, and whether the estimate is
       a namesake's: found by the name alone, for a paper with an ISSN that is
       not the row's. */
    function lookupDetail(item) {
      const rows=rowsOf(item),figure=newest(rows.filter(official)),estimate=newest(rows.filter(r=>!official(r)));
      const record=figure||estimate;
      const field=k=>{try{return item.getField(k)||'';}catch(_){return '';}};
      const own=field('publicationTitle'),paperYear=Number((String(field('date')).match(/\b(1[5-9]\d\d|20\d\d)\b/)||[])[1])||null;
      const key=former(own),renamed=Object.prototype.hasOwnProperty.call(RENAMES,key)?RENAMES[key]:null;
      const before=year=>!!(year&&paperYear&&paperYear<year);
      if(!record)return {record:null,estimate:null,successor:null,predates:before(renamed)};
      const codes=(String(field('ISSN')).match(/\d{4}-?\d{3}[\dXx]/g)||[]).map(issn).filter(Boolean),ours=codes.some(id=>rows.some(r=>r.issns.map(issn).includes(id)));
      let successor=null;
      // A table of the reader's own may have the journal by the name it had then: that is the paper's journal.
      if(renamed&&former(record.title)!==key)
        successor={from:own,to:record.title,year:renamed};
      else if(own&&name(own)!==name(record.title)&&![...record.aliases].some(a=>name(a)===name(own))
        &&ours
        &&![record.title,...record.aliases,field('journalAbbreviation')].some(t=>t&&overlaps(own,t)))
        successor={from:own,to:record.title,year:null};
      const predates=before(successor?.year);
      return {record:predates?null:figure,estimate:predates?null:estimate,successor,predates,namesake:!predates&&!ours&&codes.length>0&&!!estimate?.issns.length};
    }
    const lookup=item=>lookupDetail(item).record;
    return {lookup,lookupDetail,records:all};
  }
  function parsePage(html, record, DOMParser) {
    if(!valid(record))return null;
    if (/\.csv(?:[?#]|$)/i.test(record.sourceURL)) {
      const rows=[];let row=[],field='',quoted=false;
      const text=String(html).replace(/^\uFEFF/,'');
      for(let i=0;i<text.length;i++) {
        const c=text[i];
        if(c==='"'){if(quoted && text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
        else if(c===',' && !quoted){row.push(field);field='';}
        else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';}
        else field+=c;
      }
      if(quoted)return null;
      if(field||row.length){row.push(field);rows.push(row);}
      const headers=rows.shift()||[], title=headers.indexOf('journal_title'), metric=headers.indexOf('impact_factor'), yearColumn=headers.indexOf('if_year');
      if(Math.min(title,metric,yearColumn)<0)return null;
      const matches=rows.filter(r=>[record.title,...record.aliases].some(t=>name(r[title])===name(t)));
      if(matches.length!==1)return null;
      const r=matches[0],year=Number(r[yearColumn]),value=r[metric];
      return /^\d+(\.\d+)?$/.test(value||'') && Number.isInteger(year) && year>=Math.max(2000,record.year||0) && year<=new Date().getFullYear()
        ? {impactFactor:Number(value),year}:null;
    }
    if(typeof DOMParser!=='function')return null;
    const doc=new DOMParser().parseFromString(html,'text/html');
    for(const node of doc.querySelectorAll('script,style,nav,footer'))node.remove();
    const clean=value=>String(value||'').replace(/\s+/g,' ').trim();
    // Portfolio metrics tables: select the exact journal row and the two-year JIF column.
    for(const table of doc.querySelectorAll('table')) {
      const rows=[...table.querySelectorAll('tr')];
      const headers=rows[0]?[...rows[0].querySelectorAll('th,td')].map(n=>clean(n.textContent)):[];
      const index=headers.findIndex(h=>/^(journal )?impact factor$/i.test(h));
      if(index<1)continue;
      const row=rows.slice(1).find(row=>[record.title,...record.aliases].some(t=>name(row.querySelector('th,td')?.textContent)===name(t)));
      if(!row)continue;
      let section=table,heading='';
      for(let depth=0;section && depth<5;depth++,section=section.parentElement) {
        let sibling=section.previousElementSibling;
        while(sibling){if(/^H[1-6]$/.test(sibling.tagName)){heading=clean(sibling.textContent);break;}sibling=sibling.previousElementSibling;}
        if(/20\d{2}.*(?:Journal|Citation) Metrics/i.test(heading))break;
      }
      const year=Number(heading.match(/20\d{2}/)?.[0]);
      const value=clean(row.querySelectorAll('th,td')[index]?.textContent);
      if(/^\d+(\.\d+)?$/.test(value) && year>=record.year && year<=new Date().getFullYear())return {impactFactor:Number(value),year};
    }
    // Single-journal pages must identify the journal before reading a labeled JIF.
    const headings=[clean(doc.querySelector('h1')?.textContent),...clean(doc.querySelector('title')?.textContent).split('|')];
    if(![record.title,...record.aliases].some(t=>headings.some(h=>name(h)===name(t))))return null;
    const text=clean(doc.body?.textContent || [...doc.childNodes].map(n=>n.textContent||'').join(' '));
    const patterns=[/(?:^|[^\w-])Journal Impact Factor\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*\((20\d{2})\)/gi,
      /(?:^|[^\w-])(20\d{2})\s+(?:Journal )?Impact Factor\s*[:\-]?\s*(\d+(?:\.\d+)?)/gi];
    const found=[];
    patterns.forEach((pattern,index)=>{
      for(const m of text.matchAll(pattern)) {
        if(/5[ -]?(?:year|yr)\s*$/i.test(text.slice(Math.max(0,m.index-15),m.index)))continue;
        const year=Number(m[index?1:2]),impactFactor=Number(m[index?2:1]);
        if(year>=record.year && year<=new Date().getFullYear() && impactFactor<1000)found.push({year,impactFactor});
      }
    });
    const newest=Math.max(...found.map(r=>r.year));const values=found.filter(r=>r.year===newest);
    return values.length && new Set(values.map(v=>v.impactFactor)).size===1?values[0]:null;
  }
  const api={name,issn,official,valid,create,building,parsing,memoized,memoizedSteps,parsePage,RENAMES};root.CustomStyleJournals=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
