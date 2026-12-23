import test from 'node:test';
import assert from 'node:assert/strict';
import D from '../src/dictionary.js';
import Schema from '../src/settings-schema.js';

/* The reader's dictionary, pure: the selection as it is read, what was selected, the question, the answer
   read back, and the key. Synthetic sentences only. */

test('a selection is read as its words: a word broken at a line-end hyphen is joined, a compound keeps its hyphen, line breaks are spaces',()=>{
 assert.equal(D.joinSelection('was quantita-\ntively measured'),'was quantitatively measured');
 assert.equal(D.joinSelection('was quantita- tively measured'),'was quantitatively measured','a line break already made a space');
 assert.equal(D.joinSelection('the DNA-\nbinding domain'),'the DNA-binding domain','an acronym starts a compound');
 assert.equal(D.joinSelection('pre- and post-treatment'),'pre- and post-treatment','a suspended compound stays');
 assert.equal(D.joinSelection('first line\r\nsecond\tline'),'first line second line');
 assert.equal(D.joinSelection('\uFB01eld e\uFB00ect'),'field effect','ligatures are letters again');
 assert.equal(D.joinSelection('re\u00ADtained'),'retained','a soft hyphen is not a letter');
 const words=D.wordsOf('A cell-free system. The cell-free extract.');
 assert.ok(words.has('cell-free'));
 assert.equal(D.joinSelection('a cell-\nfree system',{words}),'a cell-free system','the paper\'s own compound keeps its hyphen');
 assert.equal(D.joinSelection(null),'');
});

test('what was selected: a word, a phrase of a few words, or a sentence; a sentence is found around a selection',()=>{
 assert.equal(D.classify('retained'),'word');
 assert.equal(D.classify('  in the wake of '),'phrase');
 assert.equal(D.classify('Variant M7 retained 80 percent activity.'),'sentence','it ends as a sentence does');
 assert.equal(D.classify('one two three four five six seven eight nine'),'sentence','past '+D.PHRASE_MAX+' words');
 assert.equal(D.classify('It held. Then it fell'),'sentence','a sentence ends inside it');
 assert.equal(D.classify(' ... '),null);assert.equal(D.classify(''),null);
 const ctx='Libraries were screened. Variant M7 retained 80 percent activity after heating. Others did not.';
 assert.equal(D.sentenceAround('retained',ctx),'Variant M7 retained 80 percent activity after heating.');
 assert.equal(D.sentenceAround('absent',ctx),'');
 assert.ok(D.sentenceAround('retained',ctx.repeat(1)+' '+'x '.repeat(400),60).length<=62);
});

test('the question asks for one JSON object in the answer language, with the sentence that says which sense',()=>{
 const [sys,user]=D.messages({text:'retained',kind:'word',context:'Variant M7 retained its activity.',language:'Korean'});
 assert.equal(sys.role,'system');assert.match(sys.content,/exactly one JSON object/);
 assert.match(user.content,/^Look up this word: "retained"/);
 assert.match(user.content,/It is used in this sentence of the paper: "Variant M7 retained its activity\."/);
 assert.match(user.content,/in Korean/);
 for(const field of ['headword','ipa','pos','idiom','idiomMeaning','translation','inContext','meanings','examples'])assert.match(user.content,new RegExp('"'+field+'"'));
 const phrase=D.messages({text:'in the wake of',kind:'phrase'})[1].content;
 assert.match(phrase,/^Look up this phrase: "in the wake of"/);assert.doesNotMatch(phrase,/used in this sentence/);
});

test('the answer is read defensively: a fenced object, missing fields, IPA put between slashes, examples capped, nothing usable is null',()=>{
 const e=D.parseEntry('Here you go:\n```json\n{"headword":"retain","ipa":"rɪˈteɪn","pos":"verb","meanings":["to keep",2,""],"examples":[{"text":"It retained it.","translation":"kept"},{"en":"Retain it.","tr":"keep"},"Retained.",{"text":"Four."},{"text":"Five."}],"note":"} in a string"}\n```');
 assert.equal(e.headword,'retain');assert.equal(e.ipa,'/rɪˈteɪn/');assert.equal(e.pos,'verb');
 assert.deepEqual(e.meanings,['to keep','2']);
 assert.deepEqual(e.examples,[{text:'It retained it.',translation:'kept'},{text:'Retain it.',translation:'keep'},{text:'Retained.',translation:''}]);
 assert.equal(e.idiom,false);
 const idiom=D.parseEntry('{"idiom":true,"idiomMeaning":"as a result of","translation":"following"}',{fallbackWord:'in the wake of'});
 assert.equal(idiom.headword,'in the wake of','the selection when the answer names none');assert.equal(idiom.idiom,true);
 assert.equal(D.parseEntry('{"idiom":true,"meanings":["x"]}').idiom,false,'an idiom without its meaning is not shown as one');
 assert.equal(D.parseEntry('{"headword":"x"}'),null,'nothing to read');
 assert.equal(D.parseEntry('Sorry.'),null);assert.equal(D.parseEntry('[1,2]'),null);assert.equal(D.parseEntry('{"meanings": [}'),null);
 assert.equal(D.parseEntry('{"ipa":"[rɪˈteɪn]","meanings":["keep"]}').ipa,'[rɪˈteɪn]','brackets already there are kept');
 assert.equal(D.parseEntry('{"meanings":["'+'a'.repeat(500)+'"]}').meanings[0].length,220,'each field cut to size');
 const md=D.toMarkdown(e);
 assert.match(md,/^\*\*retain\*\* \/rɪˈteɪn\/ \(verb\)/);assert.match(md,/\n- to keep\n/);assert.match(md,/\n예문\n- It retained it\. — kept/);
 assert.equal(D.toMarkdown(null),'');
});

test('the key: a letter or digit after Ctrl, Alt, Shift or Cmd, matched by its place with exactly its modifiers, never in a text box, a composition or a key held down',()=>{
 assert.deepEqual(D.parseKey('D'),{code:'KeyD',key:'D',ctrl:false,alt:false,shift:false,meta:false});
 assert.deepEqual(D.parseKey('ctrl + shift + 1'),{code:'Digit1',key:'1',ctrl:true,alt:false,shift:true,meta:false});
 for(const off of ['','끔','off','None','없음'])assert.equal(D.parseKey(off),null,off);
 for(const bad of ['DD','Foo+D','Alt+','+'])assert.equal(D.parseKey(bad),null,bad);
 assert.equal(D.keyLabel('alt+d'),'Alt+D');assert.equal(D.keyLabel('Cmd+Shift+K',{mac:true}),'⇧⌘K');assert.equal(D.keyLabel(''),'');
 const ev=(init={})=>Object.assign({code:'KeyD',key:'d',ctrlKey:false,altKey:false,shiftKey:false,metaKey:false,repeat:false,isComposing:false,keyCode:68,target:{nodeName:'DIV',getAttribute:()=>null}},init);
 assert.equal(D.keyMatches('D',ev()),true);
 assert.equal(D.keyMatches('D',ev({altKey:true})),false,'exact modifiers');
 assert.equal(D.keyMatches('Alt+D',ev({altKey:true,key:'∂'})),true,'by its place: Option changes the letter, not the code');
 assert.equal(D.keyMatches('D',ev({code:'',key:'D'})),true,'without a code, by its letter');
 for(const init of [{repeat:true},{isComposing:true},{keyCode:229},{target:{nodeName:'INPUT'}},{target:{nodeName:'textarea'}},{target:{nodeName:'DIV',getAttribute:n=>n==='contenteditable'?'true':null}}])
  assert.equal(D.keyMatches('D',ev(init)),false,JSON.stringify(init));
 assert.equal(D.keyMatches('',ev()),false);assert.equal(D.keyMatches('D',null),false);
 assert.equal(D.validKey(''),true);assert.equal(D.validKey('Alt+D'),true);assert.equal(D.validKey('Alt+DD'),false);
 assert.equal(D.DEFAULT_KEY,'D');
});

test('a word is read in the voice its letters call for',()=>{
 assert.equal(D.speechLang('retain'),'en-US');assert.equal(D.speechLang('유지하다'),'ko-KR');
 assert.equal(D.speechLang('かな'),'ja-JP');assert.equal(D.speechLang('漢字'),'zh-CN');assert.equal(D.speechLang(''),'en-US');
});

test('the settings keep the dictionary\'s key as one the dictionary can read',()=>{
 const spec=Schema.schema.settings.find(s=>s.key==='dictionaryKey');
 assert.equal(spec.default,'D');assert.equal(spec.category,'ai');
 for(const ok of ['D','alt+d','Ctrl+Shift+1','','off'])assert.equal(Schema.validate('dictionaryKey',ok),ok);
 for(const bad of ['DD','Foo+D','Alt+'])assert.throws(()=>Schema.validate('dictionaryKey',bad),/Alt\+D/);
 // Every key the settings take, the dictionary reads (and the other way round).
 for(const v of ['D','alt+d','Ctrl+Shift+1','Cmd+K','option+9','DD','Foo+D','Alt+','off',''])
  assert.equal((()=>{try{Schema.validate('dictionaryKey',v);return true;}catch(_){return false;}})(),D.validKey(v),v);
});
