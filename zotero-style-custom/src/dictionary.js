/* The reader's dictionary.

   Text selected in a PDF and a key pressed (D by default, 설정 → 번역·AI → 사전 단축키) looks the selection up: a word
   gets its dictionary form, its pronunciation in IPA, its senses in the reader's language (the one this sentence uses
   first), and example sentences with their translation; the card beside the selection reads the word and each example
   aloud. A phrase is looked up the same way, and an idiom or fixed expression says so with its meaning. A sentence is
   translated at once, as 번역 in the selection popup does it.

   The entry is written by the AI the reader chose for the panel (the local bridge or an address in the settings),
   asked for one JSON object and read here, defensively: no third-party dictionary service is asked anything.

   Text selected in a PDF comes with the page's line breaks in it, and a word broken at the end of a line as
   "quantita-" + "tively". joinSelection gives the words back as they are read: a line-end hyphen that breaks a word is
   taken out (paper-text.js decideHyphen, which keeps "DNA-binding" and "self-assembly"), one that joins a compound
   stays, and every other line break is a space. Every look-up, explanation and translation of a selection reads it so.

   Everything here is pure: the DOM, the AI and the speech are reader-assist.js's. */
(function(root){
 'use strict';
 const need=(name,file)=>{try{return root[name]||(typeof require==='function'?require(file):null);}catch(_){return null;}};
 const clean=text=>String(text==null?'':text).replace(/\s+/g,' ').trim();

 /* ---- the selection as it is read ------------------------------------------------ */
 const LIGATURES={'\uFB00':'ff','\uFB01':'fi','\uFB02':'fl','\uFB03':'ffi','\uFB04':'ffl','\uFB05':'st','\uFB06':'st'};
 // "pre- and post-treatment": a hyphen before one of these is a compound's first half waiting for its second.
 const SUSPENDED=/^(?:and|or|nor|to|than|versus|vs)$/i;
 /* join or keep, for the halves of a word broken at a hyphen: paper-text.js's judgement with the paper's own words when
    the reader has them; without paper-text.js, two lower-case halves long enough to be syllables are one word. */
 function hyphenAction(left,right,words){
  const PT=need('StyleCustomPaperText','./paper-text.js');
  try{if(PT&&typeof PT.decideHyphen==='function')return PT.decideHyphen(left,right,{words:words instanceof Set?words:new Set()}).action==='join'?'join':'keep';}catch(_){}
  return /^[a-z]{2,}$/.test(left)&&/^[a-z]{3,}$/.test(right)?'join':'keep';
 }
 function joinSelection(text,{words=null}={}){
  let s=String(text==null?'':text).replace(/[\uFB00-\uFB06]/g,ch=>LIGATURES[ch]||ch).replace(/\u00AD/g,'').replace(/\r\n?/g,'\n');
  const mend=(m,left,right)=>hyphenAction(left,right,words)==='join'?left+right:left+'-'+right;
  // A hyphen at the end of a line, the word going on at the start of the next.
  s=s.replace(/(\p{L}+)[-\u2010\u2011][ \t]*\n[ \t]*(\p{Ll}[\p{L}'\u2019]*)/gu,mend);
  // The same once a line break has already been made a space ("quantita- tively"); a suspended compound stays.
  s=s.replace(/(\p{L}{2,})[-\u2010\u2011] (\p{Ll}[\p{L}'\u2019]*)/gu,(m,left,right)=>SUSPENDED.test(right)?m:mend(m,left,right));
  return clean(s);
 }
 /* The words a paper uses, for joinSelection: lower case, a hyphenated word as it is and in its halves. */
 function wordsOf(text,max=200000){
  const out=new Set();
  for(const raw of String(text||'').slice(0,max).toLowerCase().split(/[^\p{L}\p{N}'\u2019-]+/u)){
   const w=raw.replace(/^[-'\u2019]+|[-'\u2019]+$/g,'');
   if(w.length<2)continue;
   out.add(w);
  }
  return out;
 }

 /* ---- what was selected ------------------------------------------------------------- */
 const WORD=/[\p{L}\p{N}][\p{L}\p{N}'\u2019\-]*/gu;
 /* 'word' (one word), 'phrase' (a few words, no sentence), 'sentence' (a sentence or more), or null for nothing to
    look up. A phrase is at most PHRASE_MAX words; one that ends a sentence, or has one ending inside it, is a sentence. */
 const PHRASE_MAX=8;
 function classify(text){
  const s=clean(text);if(!s)return null;
  const words=s.match(WORD)||[];
  if(!words.length)return null;
  if(words.length===1)return s.length<=60?'word':'sentence';
  if(words.length>PHRASE_MAX)return 'sentence';
  if(/[.!?\u3002]["'\u201D\u2019)\]]?$/.test(s)||/[.!?;]\s+\p{Lu}/u.test(s))return 'sentence';
  return 'phrase';
 }
 /* The sentence of `context` the selection is in, for the AI to know which sense is meant. '' when it is not there. */
 function sentenceAround(selection,context,max=360){
  const word=clean(selection),text=clean(context);
  if(!word||!text)return '';
  const at=text.toLowerCase().indexOf(word.toLowerCase());if(at<0)return '';
  let start=at,end=at+word.length;
  while(start>0&&!/[.!?]\s/.test(text.slice(start-2,start)))start--;
  const stop=text.slice(end).search(/[.!?](?:\s|$)/);end=stop<0?text.length:end+stop+1;
  let out=text.slice(start,end).trim();
  if(out.length>max){const mid=at-start;out=(mid>max/2?'…':'')+out.slice(Math.max(0,mid-max/2),Math.max(0,mid-max/2)+max).trim()+'…';}
  return out;
 }

 /* ---- the question and the answer ---------------------------------------------------- */
 const LIMIT={headword:80,ipa:80,pos:24,meaning:220,inContext:300,idiomMeaning:300,translation:700,example:320};
 function messages({text,kind='word',context='',language='Korean'}={}){
  const what=kind==='phrase'?'phrase':'word';
  const lang=String(language||'Korean');
  const system='You are a precise, concise bilingual dictionary for a researcher reading a scientific paper. Answer with exactly one JSON object and nothing else: no prose, no Markdown, no code fence.';
  const lines=[
   `Look up this ${what}: "${clean(text).slice(0,300)}"`,
   context?`It is used in this sentence of the paper: "${clean(context).slice(0,400)}"`:'',
   `Write every meaning, explanation and translation in ${lang}; keep the headword and the example sentences in their own language.`,
   'Return this JSON object:',
   '{"headword": the dictionary form (lemma) of the word or phrase,',
   ' "ipa": its pronunciation in IPA between slashes, American English for an English word ("" for a phrase of more than three words),',
   ' "pos": the part of speech as a short English label (noun, verb, adjective, adverb, preposition, conjunction, phrase, idiom),',
   ' "idiom": true when the phrase is an idiom or a fixed expression whose meaning is not the sum of its words, else false,',
   ` "idiomMeaning": the idiom's meaning in ${lang} ("" when it is not an idiom),`,
   ` "translation": for a phrase, its translation in ${lang} ("" for a single word),`,
   ` "inContext": one short line in ${lang}: what it means in the sentence above ("" without a sentence),`,
   ` "meanings": up to four senses in ${lang}, short, the sense the sentence uses first,`,
   ` "examples": two natural example sentences that use it, each {"text": the sentence, "translation": its translation in ${lang}}}`
  ].filter(Boolean);
  return [{role:'system',content:system},{role:'user',content:lines.join('\n')}];
 }
 const str=(v,n)=>clean(typeof v==='string'||typeof v==='number'?String(v):'').slice(0,n);
 // The first JSON object of an answer, with or without a code fence or words around it.
 function firstObject(raw){
  const s=String(raw||'').replace(/```(?:json)?/gi,'');
  const start=s.indexOf('{');if(start<0)return null;
  let depth=0,inStr=false,esc=false;
  for(let i=start;i<s.length;i++){
   const ch=s[i];
   if(inStr){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch==='"')inStr=false;continue;}
   if(ch==='"')inStr=true;else if(ch==='{')depth++;else if(ch==='}'){depth--;if(!depth){try{return JSON.parse(s.slice(start,i+1));}catch(_){return null;}}}
  }
  return null;
 }
 /* The entry from the AI's answer, every field checked and cut to size; null when it says nothing a reader could use. */
 function parseEntry(raw,{fallbackWord=''}={}){
  const o=firstObject(raw);if(!o||typeof o!=='object'||Array.isArray(o))return null;
  let ipa=str(o.ipa,LIMIT.ipa);
  if(ipa&&!/^[/[].*[/\]]$/.test(ipa))ipa='/'+ipa.replace(/^\/+|\/+$/g,'')+'/';
  const meanings=(Array.isArray(o.meanings)?o.meanings:typeof o.meanings==='string'?[o.meanings]:[]).map(m=>str(m,LIMIT.meaning)).filter(Boolean).slice(0,4);
  const examples=(Array.isArray(o.examples)?o.examples:[]).map(e=>{
   if(typeof e==='string')return {text:str(e,LIMIT.example),translation:''};
   if(!e||typeof e!=='object')return null;
   return {text:str(e.text!=null?e.text:e.en,LIMIT.example),translation:str(e.translation!=null?e.translation:e.tr,LIMIT.example)};
  }).filter(e=>e&&e.text).slice(0,3);
  const entry={headword:str(o.headword,LIMIT.headword)||str(fallbackWord,LIMIT.headword),ipa,pos:str(o.pos,LIMIT.pos),
   idiom:o.idiom===true||o.idiom==='true',idiomMeaning:str(o.idiomMeaning,LIMIT.idiomMeaning),translation:str(o.translation,LIMIT.translation),
   inContext:str(o.inContext,LIMIT.inContext),meanings,examples};
  if(!entry.idiomMeaning)entry.idiom=false;
  if(!entry.meanings.length&&!entry.translation&&!entry.idiomMeaning&&!entry.inContext)return null;
  return entry;
 }
 /* The entry as Markdown, for 복사, 하위 노트, the panel's conversation and the 설명 tab. `t` names its parts. */
 function toMarkdown(entry,{t=x=>x}={}){
  if(!entry)return '';
  const out=['**'+entry.headword+'**'+(entry.ipa?' '+entry.ipa:'')+(entry.pos?' ('+entry.pos+')':'')];
  if(entry.idiom&&entry.idiomMeaning)out.push(t('관용구')+': '+entry.idiomMeaning);
  if(entry.translation)out.push(t('번역')+': '+entry.translation);
  if(entry.inContext)out.push(t('이 글에서')+': '+entry.inContext);
  for(const m of entry.meanings)out.push('- '+m);
  if(entry.examples.length){out.push(t('예문'));for(const e of entry.examples)out.push('- '+e.text+(e.translation?' — '+e.translation:''));}
  return out.join('\n');
 }

 /* ---- the key -------------------------------------------------------------------------- */
 /* The shortcut as written in the settings: a letter or a digit, after any of Ctrl, Alt, Shift and Cmd joined with
    "+" ("D", "Alt+D", "Ctrl+Shift+1"). null for an empty one, "끔" or "off" (no shortcut), or one that cannot be read. */
 const MODS={ctrl:'ctrl',control:'ctrl',alt:'alt',option:'alt',opt:'alt',shift:'shift',cmd:'meta',command:'meta',meta:'meta',win:'meta'};
 function parseKey(spec){
  const s=clean(spec);if(!s||/^(?:끔|off|none|없음)$/i.test(s))return null;
  const parts=s.split('+').map(p=>p.trim()).filter(Boolean);if(!parts.length)return null;
  const key=parts.pop(),mods={ctrl:false,alt:false,shift:false,meta:false};
  for(const p of parts){const m=MODS[p.toLowerCase()];if(!m)return null;mods[m]=true;}
  let code='';
  if(/^[a-z]$/i.test(key))code='Key'+key.toUpperCase();else if(/^[0-9]$/.test(key))code='Digit'+key;else return null;
  return {code,key:key.toUpperCase(),...mods};
 }
 function keyLabel(spec,{mac=false}={}){
  const k=typeof spec==='string'?parseKey(spec):spec;if(!k)return '';
  const names=mac?{ctrl:'⌃',alt:'⌥',shift:'⇧',meta:'⌘'}:{ctrl:'Ctrl',alt:'Alt',shift:'Shift',meta:'Win'};
  const mods=['ctrl','alt','shift','meta'].filter(m=>k[m]).map(m=>names[m]);
  return mac?mods.join('')+k.key:[...mods,k.key].join('+');
 }
 /* Whether a keydown is the shortcut: the key by its place (event.code, which Option and Shift do not change), the
    modifiers exactly. Never in a text box or a form control, never while an input method is composing, never a key
    held down. */
 function keyMatches(spec,event){
  const k=typeof spec==='string'?parseKey(spec):spec;
  if(!k||!event||event.repeat||event.isComposing||event.keyCode===229)return false;
  const target=event.target;let tag='',editable=false;
  try{tag=String(target&&target.nodeName||'').toUpperCase();editable=!!(target&&typeof target.getAttribute==='function'&&target.getAttribute('contenteditable')==='true')||!!(target&&target.isContentEditable===true);}catch(_){}
  if(editable||/^(INPUT|TEXTAREA|SELECT)$/.test(tag))return false;
  if(!!event.ctrlKey!==k.ctrl||!!event.altKey!==k.alt||!!event.shiftKey!==k.shift||!!event.metaKey!==k.meta)return false;
  const code=String(event.code||'');
  if(code)return code===k.code;
  return String(event.key||'').toUpperCase()===k.key;
 }
 /* The voice to read a word in, by its letters: Hangul, kana or Han characters, else English. */
 function speechLang(text){
  const s=String(text||'');
  if(/\p{Script=Hangul}/u.test(s))return 'ko-KR';
  if(/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s))return 'ja-JP';
  if(/\p{Script=Han}/u.test(s))return 'zh-CN';
  return 'en-US';
 }
 function validKey(spec){const s=clean(spec);return !s||/^(?:끔|off|none|없음)$/i.test(s)||!!parseKey(s);}

 const api={joinSelection,wordsOf,classify,sentenceAround,messages,parseEntry,toMarkdown,parseKey,keyLabel,keyMatches,validKey,speechLang,PHRASE_MAX,DEFAULT_KEY:'D'};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStyleDictionary=api;
})(typeof globalThis!=='undefined'?globalThis:this);
