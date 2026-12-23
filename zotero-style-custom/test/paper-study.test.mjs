import test from 'node:test';
import assert from 'node:assert/strict';
import PS from '../src/paper-study.js';

/* The arithmetic and the prompts behind the reader panel's study tabs. Pure: a paper in the extraction
   module's shape goes in (pages from 0, a sentence's rectangles as [x, y, w, h] from the top left of its page). */
const S=(text,page,y=100,rects=null)=>({text,page,y,rects:rects||[[72,y,300,12]]});
const LETTER={width:612,height:792,transform:[1,0,0,-1,0,792]};
const long=(tag,i)=>`${tag} sentence number ${i} states one finding of the paper in enough words to be read on its own.`;

test('a sentence that runs on to the next page is highlighted on the page it starts on, and one that runs into the next column keeps that column',()=>{
 // The next page's first line sits at the top of the list; the sentence starts near the bottom of its own page.
 const crossing={page:3,y:700,rects:[[72,60,300,12],[72,700,300,12],[72,716,200,12]]};
 assert.deepEqual(PS.linesOnFirstPage(crossing),[[72,700,300,12],[72,716,200,12]]);
 const columns={page:3,y:700,rects:[[320,80,240,12],[72,700,240,12],[72,716,240,12]]};
 assert.deepEqual(PS.linesOnFirstPage(columns),[[72,700,240,12],[72,716,240,12],[320,80,240,12]],'the right-hand column is the same page');
 // One line, or no starting point: the rectangles as they are.
 assert.deepEqual(PS.linesOnFirstPage({page:0,rects:[[72,100,300,12]]}),[[72,100,300,12]]);
 assert.deepEqual(PS.linesOnFirstPage({page:0,rects:[[72,100,300,12],[72,116,300,12]]}),[[72,100,300,12],[72,116,300,12]]);
 assert.deepEqual(PS.linesOnFirstPage({page:0,y:100,rects:[[72,100,0,12],['x',1,2,3]]}),[],'a rectangle with no area is not a line');
 // Page space to PDF user space, as Zotero stores a highlight: [x1, y1, x2, y2] from the bottom left.
 assert.deepEqual(PS.placeOf(crossing,LETTER,{offset:1234}),{pageIndex:3,rects:[[72,80,372,92],[72,64,272,76]],sortIndex:'00003|001234|00700',partial:true});
 assert.equal(PS.placeOf(S('x',2),LETTER).partial,false);
 assert.equal(PS.placeOf(S('x',2),null),null,'no page size, nothing drawn');
 assert.equal(PS.placeOf(S('x',2),{width:612,height:792}),null,'no transform, nothing drawn');
 assert.equal(PS.placeOf({text:'x',rects:[[72,100,300,12]]},LETTER),null,'a sentence without a page');
 assert.equal(PS.placeOf(S('x',2,100,[[72,900,300,12]]),LETTER),null,'a line that is not on the page is not drawn');
 assert.equal(PS.pdfRects([[0,0,10,10]],[0,0,0,0,0,0]),null,'a transform that cannot be inverted');
 // A page shown at twice the size and turned: the rectangle still comes back to user space.
 assert.deepEqual(PS.pdfRects([[144,200,600,24]],[2,0,0,-2,0,1584]),[[72,680,372,692]]);
 assert.equal(PS.sortIndex(12,34567,89.6),'00012|034567|00090');
 assert.equal(PS.sortIndex(-1,1e9,1e9),'00000|999999|99999','kept inside Zotero\'s field widths');
});

test('the body goes out as numbered sentences in reading order; back matter, fragments and sentences that cannot be drawn are left out',()=>{
 const paper={title:'A paper about polymerases',sections:[
  {heading:'Introduction',page:0,kind:'body',paragraphs:[{sentences:[S(long('Intro',1),0,100),S('Too short.',0,116),S(long('Intro',2),0,132)]}]},
  {heading:'Results',page:3,kind:'body',paragraphs:[{sentences:[S(long('Result',1),3,100),{text:long('Result',2),page:3,rects:[]},{text:long('Result',3),rects:[[72,100,300,12]]},S('1234567890 1234567890 1234567890 12',3,148)]}]},
  {heading:'References',page:9,level:'back',kind:'back',paragraphs:[{sentences:[S(long('Reference',1),9,100)]}]}]};
 const input=PS.highlightInput(paper,{pageBase:1});
 assert.equal(input.total,3);assert.equal(input.shown,3);assert.equal(input.truncated,false);
 assert.deepEqual(input.rows.map(r=>[r.n,r.si,r.pi,r.xi,r.page]),[[1,0,0,0,0],[2,0,0,2,0],[3,1,0,0,3]]);
 assert.equal(input.text,`TITLE: A paper about polymerases\n\n## Introduction (p. 1)\n[1] ${long('Intro',1)}\n[2] ${long('Intro',2)}\n\n## Results (p. 4)\n[3] ${long('Result',1)}`);
 // What stands before a sentence on its page, for the order Zotero lists annotations in: the short one counts too.
 assert.equal(input.rows[0].offset,0);
 assert.equal(input.rows[1].offset,long('Intro',1).length+1+'Too short.'.length+1);
 assert.equal(input.rows[2].offset,0,'a new page starts again');
 assert.doesNotMatch(input.text,/Reference sentence|Too short|1234567890/);
 assert.deepEqual(PS.highlightInput(null),{text:'',rows:[],shown:0,total:0,truncated:false});
});

test('a paper longer than the budget keeps the edges of its paragraphs first and its methods last, under the numbers of the whole',()=>{
 const block=(tag,page)=>({sentences:Array.from({length:6},(x,i)=>S(long(tag,i+1),page,100+i*16))});
 const paper={title:'T',sections:[
  {heading:'Results',page:1,kind:'body',paragraphs:[block('Result',1),block('More',2)]},
  {heading:'Methods',page:5,kind:'body',paragraphs:[block('Method',5)]}]};
 const whole=PS.highlightInput(paper);
 assert.equal(whole.total,18);assert.equal(whole.truncated,false);
 assert.deepEqual([...new Set(whole.rows.map(r=>r.part))],['results','methods'],'the methods are told apart by their heading');
 const cost=r=>r.text.length+8,edges=whole.rows.filter(r=>r.part!=='methods'&&r.edge);
 assert.equal(edges.length,6,'the first two and the last of each paragraph');
 // Room for the six edges of the results and nothing more.
 const tight=PS.highlightInput(paper,{budget:edges.reduce((n,r)=>n+cost(r),0)});
 assert.equal(tight.truncated,true);assert.equal(tight.total,18);assert.equal(tight.shown,6);
 assert.deepEqual([...tight.text.matchAll(/^\[(\d+)\]/gm)].map(m=>Number(m[1])),[1,2,6,7,8,12],'reading-order numbers, with gaps');
 assert.doesNotMatch(tight.text,/Methods/,'a section with nothing shown has no heading');
 // A little more room goes to the middles of the results before any of the methods.
 const more=PS.highlightInput(paper,{budget:whole.rows.filter(r=>r.part!=='methods').reduce((n,r)=>n+cost(r),0)});
 assert.equal(more.shown,12);assert.ok(more.rows.length===18&&!/Method sentence/.test(more.text));
 // A sentence far longer than a sentence is cut for the model and still stands for the whole of itself.
 const giant=PS.highlightInput({sections:[{heading:'R',page:0,paragraphs:[{sentences:[S('word '.repeat(300),0)]}]}]});
 assert.ok(giant.text.endsWith('…'));assert.ok(giant.text.length<760);
});

test('the request names how many sentences and which categories, and the answer is read as numbers with a category',()=>{
 const low=PS.highlightPrompt({categories:['new','result'],density:'low',count:200});
 assert.deepEqual([low.min,low.max,low.categories],[5,9,['new','result']]);
 assert.match(low.system,/between 5 and 9 sentences/);assert.match(low.system,/^- new: /m);assert.match(low.system,/^- result: /m);
 assert.doesNotMatch(low.system,/^- (method|limit): /m,'a category that was switched off is not offered');
 assert.match(low.system,/<number> <category>/);
 // A short paper is never asked for more than one sentence in eight.
 const short=PS.highlightPrompt({density:'high',count:30});assert.deepEqual([short.min,short.max],[3,3]);
 assert.deepEqual([PS.highlightPrompt({density:'high'}).min,PS.highlightPrompt({density:'high'}).max],[18,28]);
 assert.equal(PS.highlightPrompt({density:'nonsense'}).max,16,'an unknown density is the middle one');
 const rows=Array.from({length:10},(x,i)=>({n:i+1}));
 const reply='Here are my picks:\n1 new\n[3] result\n- 2: methods\n99 new\n1 limit\n4 banana\n5. **Limit**';
 assert.deepEqual(PS.parseHighlights(reply,{rows}),[{n:1,cat:'new'},{n:2,cat:'method'},{n:3,cat:'result'},{n:5,cat:'limit'}]);
 assert.deepEqual(PS.parseHighlights(reply,{rows,max:2}),[{n:1,cat:'new'},{n:3,cat:'result'}],'when there are too many, the first named are kept');
 assert.deepEqual(PS.parseHighlights(reply,{rows,categories:['result']}),[{n:3,cat:'result'}],'a category that was not asked for is dropped');
 assert.deepEqual(PS.parseHighlights('[{"n": 2, "category": "result"}, {"number":"7","cat":"novelty"}]',{rows}),[{n:2,cat:'result'},{n:7,cat:'new'}],'a model that answered in JSON after all');
 assert.deepEqual(PS.parseHighlights('I could not find any.',{rows}),[]);
 assert.deepEqual(PS.parseHighlights(null,{rows}),[]);
 // Zotero's own annotation colours, one per category.
 assert.deepEqual(PS.CATEGORIES.map(c=>[c.id,c.color]),[['new','#a28ae5'],['method','#2ea8e5'],['result','#5fb236'],['limit','#f19837']]);
 assert.equal(PS.categoryOf('result').label,'결과');assert.equal(PS.categoryOf('nope'),null);
});

test('the three-line summary and the keyword list are asked for in a fixed shape and read leniently',()=>{
 assert.match(PS.briefPrompt('tldr','Korean'),/exactly three lines/);assert.match(PS.briefPrompt('tldr','Korean'),/Write in Korean\. Keep technical terms/);
 assert.doesNotMatch(PS.briefPrompt('tldr','English'),/Keep technical terms/,'nothing to keep in English when the answer is English');
 assert.match(PS.briefPrompt('keys','Korean'),/\*\*term\*\* — one sentence/);
 assert.deepEqual(PS.briefLines('1. What limits PCR?\n2) We evolved a polymerase.\n- It kept 80% activity.\nA fourth line.'),['What limits PCR?','We evolved a polymerase.','It kept 80% activity.']);
 assert.deepEqual(PS.briefLines('It asks X. It does Y. It finds Z. And more.'),['It asks X.','It does Y.','It finds Z.'],'a paragraph is split into its sentences');
 assert.deepEqual(PS.briefLines(''),[]);
 const terms=PS.parseKeywords('**CSR** — compartmentalised self-replication, the screen used here.\n- PCR: polymerase chain reaction\n3. Tm - melting temperature\n**CSR** — said twice\nnot a term line');
 assert.deepEqual(terms,[{term:'CSR',text:'compartmentalised self-replication, the screen used here.'},{term:'PCR',text:'polymerase chain reaction'},{term:'Tm',text:'melting temperature'}]);
 assert.deepEqual(PS.parseKeywords('no list here'),[]);
 assert.deepEqual(Object.keys(PS.BRIEF),['tldr','keys']);
});

test('a quiz is read from the model\'s JSON: four distinct choices and one answer, or the question is dropped',()=>{
 const prompt=PS.quizPrompt({count:5,level:'hard',language:'Korean'});
 assert.match(prompt,/Write 5 multiple-choice questions/);assert.match(prompt,/plausible misreadings/);assert.match(prompt,/ONLY a JSON array/);
 assert.match(PS.quizPrompt({count:99}),/Write 12 multiple-choice/,'never more than twelve');
 const good={q:'What was evolved?',choices:['A polymerase','A ligase','A kinase','A protease'],answer:0,hint:'It copies DNA.',why:'The abstract says so (Abstract, p. 1).'};
 const reply='Sure:\n```json\n'+JSON.stringify([good,
  {q:'Letter answer?',choices:['a) one','b) two','c) three','d) four'],answer:'B'},
  {q:'Only three?',choices:['x','y','z'],answer:0},
  {q:'Twice the same?',choices:['x','x','y','z'],answer:0},
  {q:'No answer?',choices:['w','x','y','z']},
  {question:'By its text?',options:['w','x','y','z'],correct:'y',explanation:'Because.'}])+'\n```';
 const quiz=PS.parseQuiz(reply);
 assert.deepEqual(quiz.map(q=>[q.q,q.answer]),[['What was evolved?',0],['Letter answer?',1],['By its text?',2]]);
 assert.deepEqual(quiz[1].choices,['one','two','three','four'],'a letter the model put before a choice is taken off');
 assert.equal(quiz[0].hint,'It copies DNA.');assert.equal(quiz[2].why,'Because.');
 assert.equal(PS.parseQuiz(reply,{count:2}).length,2);
 // The order of the choices is the caller's to mix (models put the right one first more often than chance).
 const mixed=PS.parseQuiz(JSON.stringify({questions:[good]}),{shuffle:()=>[3,2,1,0]})[0];
 assert.deepEqual(mixed.choices,['A protease','A kinase','A ligase','A polymerase']);assert.equal(mixed.answer,3);
 assert.equal(PS.parseQuiz(JSON.stringify([good]),{shuffle:()=>[0,0,1,2]})[0].answer,0,'an order that is not an order is ignored');
 assert.deepEqual(PS.parseQuiz('no json at all'),[]);assert.deepEqual(PS.parseQuiz('{"a":1}'),[]);
 assert.deepEqual(PS.quizScore([{answer:0},{answer:2},{answer:1}],[0,1,1]),{right:2,total:3,percent:67});
 assert.deepEqual(PS.quizScore([],[]),{right:0,total:0,percent:0});
});

const MARKS=[
 {key:'A',type:'highlight',text:'Alpha beta, gamma',comment:'my note',color:'#ffd400',pageLabel:'4',pageIndex:3,sortIndex:'00003|000010|00100',added:'2026-01-02 10:00:00',auto:false,cat:''},
 {key:'B',type:'highlight',text:'Second result',comment:'결과 · 자동 하이라이트',color:'#5fb236',pageLabel:'2',pageIndex:1,sortIndex:'00001|000050|00300',added:'2026-01-03 10:00:00',auto:true,cat:'result'},
 {key:'C',type:'note',text:'',comment:'=SUM(A1) "quoted"',color:'#ffd400',pageLabel:'',pageIndex:4,sortIndex:'00004|000000|00050',added:'2026-01-01 10:00:00',auto:false,cat:''},
 {key:'D',type:'underline',text:'Third',comment:'',color:'#ff6666',pageLabel:'9',pageIndex:8,sortIndex:'00008|000000|00050',added:'2026-01-04 10:00:00',auto:false,cat:''}];

test('the PDF\'s annotations are filtered by words, colour, kind and who made them, and ordered by the paper or by time',()=>{
 const keys=rows=>rows.map(r=>r.key).join('');
 assert.equal(keys(PS.filterMarks(MARKS)),'ABCD');
 assert.equal(keys(PS.filterMarks(MARKS,{query:'  GAMMA alpha '})),'A','every word, in any order and case');
 assert.equal(keys(PS.filterMarks(MARKS,{query:'p.9'})),'D','a page finds its annotations');
 assert.equal(keys(PS.filterMarks(MARKS,{colors:['#FFD400']})),'AC');
 assert.equal(keys(PS.filterMarks(MARKS,{types:['highlight','underline']})),'ABD');
 assert.equal(keys(PS.filterMarks(MARKS,{source:'auto'})),'B');assert.equal(keys(PS.filterMarks(MARKS,{source:'own'})),'ACD');
 assert.equal(keys(PS.filterMarks(MARKS,{commented:true})),'ABC','a note counts even when it is empty');
 assert.equal(keys(PS.sortMarks(MARKS,'doc')),'BACD');assert.equal(keys(PS.sortMarks(MARKS,'new')),'DBAC');assert.equal(keys(PS.sortMarks(MARKS,'old')),'CABD');
 assert.equal(keys(MARKS),'ABCD','the list given is not reordered');
});

test('highlights are written out as Markdown, as a list for a note, and as CSV a spreadsheet will not run',()=>{
 const label=r=>r.type;
 assert.equal(PS.marksMarkdown(MARKS.slice(0,1).concat(MARKS[2]),{title:'T',label}),'# T\n\n> Alpha beta, gamma (highlight, p. 4)\n\nmy note\n\n- note, p. 5\n\n=SUM(A1) "quoted"\n');
 assert.equal(PS.marksMarkdown([]),'\n');
 assert.equal(PS.marksList(MARKS.slice(0,1).concat(MARKS[2]),{label}),'- “Alpha beta, gamma” (highlight, p. 4) — my note\n- (note, p. 5) — =SUM(A1) "quoted"\n');
 assert.equal(PS.marksList([]),'');
 const csv=PS.marksCSV(MARKS.slice(0,1).concat(MARKS[2]),{label});
 assert.deepEqual(csv.split('\r\n'),['page,type,label,color,text,comment,added','4,highlight,highlight,#ffd400,"Alpha beta, gamma",my note,2026-01-02 10:00:00','5,note,note,#ffd400,,"\'=SUM(A1) ""quoted""",2026-01-01 10:00:00','']);
 for(const [raw,cell] of [['plain','plain'],['a,b','"a,b"'],['say "hi"','"say ""hi"""'],['=1+1',"'=1+1"],['+1',"'+1"],['-1',"'-1"],['@x',"'@x"],['line\nbreak','"line\nbreak"'],[null,'']])assert.equal(PS.csvCell(raw),cell);
});

test('an answer from the card over the paper is kept as one record per card, newest first, without its picture',()=>{
 const passage={text:'Variant M7 retained activity',page:4,position:{pageIndex:3,rects:[[80,664,200,676]]},sortIndex:'00003|000664|00080',color:'#ffd400'};
 const thread=[{role:'user',content:'Explain this.',auto:true},{role:'assistant',content:'It is the main result.',by:'claude',model:'opus',at:7},
  {role:'user',content:'Why 95 C?'},{role:'assistant',content:'',streaming:true},{role:'assistant',content:'half',error:'network'}];
 const record=PS.explanationOf({id:'r1',kind:'explain',passage,thread,at:99});
 assert.deepEqual(JSON.parse(JSON.stringify(record)),{id:'r1',kind:'explain',page:4,text:'Variant M7 retained activity',position:{pageIndex:3,rects:[[80,664,200,676]]},color:'#ffd400',sortIndex:'00003|000664|00080',at:99,
  thread:[{role:'user',content:'Explain this.',auto:true},{role:'assistant',content:'It is the main result.',by:'claude',model:'opus',at:7},{role:'user',content:'Why 95 C?'}]});
 assert.notEqual(record.position,passage.position,'a copy: the card can go on changing its own');
 assert.equal(PS.explanationOf({id:'x',kind:'ask',passage,thread:[{role:'user',content:'q'}]}),null,'nothing to keep until there is an answer');
 const region=PS.explanationOf({id:'r2',kind:'region',image:{url:'data:image/png;base64,AAAA',page:3,top:120,position:{pageIndex:2,rects:[[1,2,3,4]]}},thread:[{role:'assistant',content:'A bar chart.'}],at:5});
 assert.equal(region.text,'');assert.equal(region.page,3);assert.equal(region.top,120);assert.doesNotMatch(JSON.stringify(region),/data:image/,'the picture is not stored');
 // Newest first, one per id, and never more than the cap.
 let list=PS.keepExplanation([],record);list=PS.keepExplanation(list,region);
 assert.deepEqual(list.map(r=>r.id),['r2','r1']);
 list=PS.keepExplanation(list,{...record,at:100});assert.deepEqual(list.map(r=>[r.id,r.at]),[['r1',100],['r2',5]],'the same card again moves to the top and is not doubled');
 assert.equal(PS.keepExplanation(list,{id:'r3'},{max:2}).length,2);
 assert.deepEqual(PS.filterExplanations(list,{kind:'region'}).map(r=>r.id),['r2']);assert.deepEqual(PS.filterExplanations(list,{kind:'text'}).map(r=>r.id),['r1']);
 assert.deepEqual(PS.filterExplanations(list,{query:'main RESULT'}).map(r=>r.id),['r1'],'the answers are searched too');
 assert.deepEqual(PS.filterExplanations([null,undefined],{query:'x'}),[]);
 assert.equal(PS.threadText(record.thread),'It is the main result.\n\n**Q.** Why 95 C?','the standing question is not written out; a typed one is');
 assert.equal(PS.explanationsMarkdown(list,{title:'T',region:'Picked region'}),'# T\n\n## “Variant M7 retained activity” (p. 4)\n\nIt is the main result.\n\n**Q.** Why 95 C?\n\n## Picked region (p. 3)\n\nA bar chart.\n');
});

test('a figure explained from the hover bar is kept with its label and kind, filed with the regions, and named by its label',()=>{
 const image={url:'data:image/jpeg;base64,AAAA',page:3,top:720,position:{pageIndex:2,rects:[[60,400,540,720]]}};
 const thread=[{role:'user',content:'Explain Fig. 1.',auto:true},{role:'assistant',content:'A setup with two electrodes.'}];
 const fig=PS.explanationOf({id:'f1',kind:'figure',image,figure:{kind:'table',label:' Table  2 ',rect:[1,2,3,4]},thread,at:3});
 assert.equal(fig.label,'Table 2');assert.equal(fig.figureKind,'table');assert.equal(fig.page,3);assert.equal(fig.top,720);
 assert.doesNotMatch(JSON.stringify(fig),/data:image|"rect"/,'neither the picture nor the figure itself is stored');
 assert.equal(PS.explanationOf({id:'f2',kind:'figure',image,figure:{kind:'chart'},thread}).figureKind,'figure','an unknown kind is a figure');
 assert.equal(PS.explanationOf({id:'r',kind:'region',image,figure:{kind:'table',label:'T'},thread}).label,undefined,'only a figure record carries one');
 const text=PS.explanationOf({id:'t',kind:'explain',passage:{text:'A sentence.',page:1},thread});
 assert.deepEqual(PS.filterExplanations([fig,text],{kind:'region'}).map(r=>r.id),['f1']);
 assert.deepEqual(PS.filterExplanations([fig,text],{kind:'text'}).map(r=>r.id),['t']);
 assert.deepEqual(PS.filterExplanations([fig,text],{query:'table 2'}).map(r=>r.id),['f1'],'found by its label');
 assert.match(PS.explanationsMarkdown([fig],{region:'Picked region'}),/^## Table 2 \(p\. 3\)\n\nA setup with two electrodes\.\n$/);
});

test('a cited work is read from Crossref, matched to its reference with care, and asked about with only the sentences that cite it',()=>{
 const work=PS.crossrefWork({title:['Systematic view of antiviral systems'],author:[{given:'F.',family:'Tesson'},{name:'A Consortium'}],issued:{'date-parts':[[2022,5]]},'container-title':['Nat. Commun.'],
  'is-referenced-by-count':412,DOI:'10.1038/S41467-022-30269-9',abstract:'<jats:title>Abstract</jats:title><jats:p>Bacteria carry many defence systems.</jats:p>',type:'journal-article'});
 assert.deepEqual(work,{title:'Systematic view of antiviral systems',authors:['F. Tesson','A Consortium'],year:2022,venue:'Nat. Commun.',cited:412,doi:'10.1038/s41467-022-30269-9',abstract:'Bacteria carry many defence systems.',type:'journal-article'});
 assert.equal(PS.crossrefWork({author:[]}),null,'no title, no work');assert.equal(PS.crossrefWork(null),null);
 const reference='Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).';
 assert.equal(PS.sameWork(reference,work),true);
 assert.equal(PS.sameWork(reference,{...work,year:2015}),false,'the right words from the wrong year are another paper');
 assert.equal(PS.sameWork(reference,{...work,year:2021}),true,'online and print years may differ by one');
 assert.equal(PS.sameWork(reference,{title:'A different study of phage defence in soil',year:2022}),false);
 assert.equal(PS.sameWork('Smith J. 2020. A paper.',{title:'A paper',year:2020}),false,'a title too short to tell papers apart is not a match');
 assert.equal(PS.authorLine(['A','B','C','D','E']),'A, B, C +2');assert.equal(PS.authorLine(['A','B']),'A, B');assert.equal(PS.authorLine(['A','B','C','D'],{max:1,more:n=>`and ${n} more`}),'A and 3 more');
 assert.match(PS.citePrompt('Korean'),/why ONE paper cites ONE of its references/);assert.match(PS.citePrompt('Korean'),/Write in Korean\. Keep technical terms/);
 assert.equal(PS.citeInput({reference,work,sentences:[{text:'Antiviral systems [1] are widespread.',page:3,section:'Introduction'},{text:'Activity depends on MtsA [1, 2].',page:5}],title:'MANTIS'}),
  'PAPER: MANTIS\nREFERENCE: '+reference+'\nREFERENCE TITLE: Systematic view of antiviral systems (2022)\nREFERENCE ABSTRACT: Bacteria carry many defence systems.\n\nCITING SENTENCES:\n[p. 3, Introduction] Antiviral systems [1] are widespread.\n[p. 5] Activity depends on MtsA [1, 2].');
 assert.equal(PS.citeInput({reference:'R',sentences:[]}),'REFERENCE: R\n\nCITING SENTENCES:');
});
