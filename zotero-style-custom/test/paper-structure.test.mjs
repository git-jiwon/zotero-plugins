import test from 'node:test';
import assert from 'node:assert/strict';
import PSt from '../src/paper-structure.js';

/* Zotero 10's structured document text, in the shape its reader keeps it (schema 1.2): blocks with
   anchor.pageRects [page, x1, y1, x2, y2] (PDF user space, y up), runs with anchor.textMap entries
   [flags, page, x1, y1, x2, y2, ...], nextPart / previousPart between the parts of a paragraph, refs from a citation's
   runs to the reference list's items and backRefs from an item to the runs that cite it. */
const line=(page,x1,y1,x2,y2)=>JSON.stringify([[0,page,x1,y1,x2,y2,4,4]]);
const run=(text,at=null,extra={})=>Object.assign({text},at?{anchor:{textMap:line(...at)}}:{},extra);
const item=(text,page,y,extra={})=>Object.assign({type:'listitem',reference:true,anchor:{pageRects:[[page,40,y,560,y+18]]},content:[run(text)]},extra);
const CITE_A=[[12,1],[12,2]];   // Zotero links "(1–3)" to the entries numbered 2 and 3 only
const PAPER={
 schemaVersion:'1.2.0',
 metadata:{processor:{type:'pdf',version:14}},
 catalog:{pages:[{viewRect:[0,0,600,800],label:'1'},{viewRect:[0,0,600,800],label:'2'},{viewRect:[0,0,600,800],label:'3'}]},
 content:[
  /* 0 */{type:'paragraph',flowClass:'excluded',anchor:{pageRects:[[0,40,770,560,780]]},content:[run('Journal of Tests 2026')]},
  /* 1 */{type:'heading',anchor:{pageRects:[[0,40,700,560,730]]},content:[run('A paper about charges')]},
  /* 2 */{type:'paragraph',anchor:{pageRects:[[0,40,680,560,690]]},content:[run('Ada Lovelace'),run('1',[0,100,684,104,690],{refs:[[3]]})]},
  /* 3 */{type:'paragraph',reference:true,anchor:{pageRects:[[0,40,660,560,670]]},content:[run('1 Department of Physics, Example University')]},
  /* 4 */{type:'heading',anchor:{pageRects:[[0,40,620,300,632]]},content:[run('Introduction')]},
  /* 5 */{type:'paragraph',nextPart:[6],anchor:{pageRects:[[0,40,500,300,610]]},content:[
   run('Contact electrification is old '),
   run('(',[0,190,600,193,610],{refs:CITE_A}),run('1',[0,193,600,198,610],{refs:CITE_A}),run('–',[0,198,600,203,610],{refs:CITE_A}),
   run('3',[0,203,600,208,610],{refs:CITE_A}),run(')',[0,208,600,211,610],{refs:CITE_A}),
   run('. Fig. 1 shows the setup. Later work disagreed '),
   run('[4]',[0,120,586,138,596],{refs:[[12,3]]}),
   run('. The effect is large in polymers but small in metals, as noted by Smith et al. and oth-')]},
  /* 6 */{type:'paragraph',previousPart:[5],anchor:{pageRects:[[0,310,500,560,610]]},content:[run('ers in 2019. A second sentence follows here.')]},
  /* 7 */{type:'image',flowClass:'auxiliary',anchor:{pageRects:[[1,60,400,540,720]]},content:[run('Voltage (V) 0 2 4')]},
  /* 8 */{type:'caption',flowClass:'auxiliary',backRefs:[[5,6]],anchor:{pageRects:[[1,40,360,560,390]]},content:[run('Fig. 1. The setup used to measure charge.')]},
  /* 9 */{type:'math',flowClass:'auxiliary',anchor:{pageRects:[[1,200,300,500,330]]},content:[run('Q = C V (1)')]},
  /* 10*/{type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[2,40,700,560,730]]},content:[run('Table 1 Materials and their charge densities.')]},
  /* 11*/{type:'heading',anchor:{pageRects:[[2,40,330,300,342]]},content:[run('References')]},
  /* 12*/{type:'list',anchor:{pageRects:[[2,40,100,560,320]]},content:[
   item('1. A. Author, B. Author, Old charges. J. Tests 12, 1 (1990).',2,300),
   item('2. C. Author, Newer charges. J. Tests 13, 2 (2001).',2,280,{backRefs:[[5,1]]}),
   item('3. D. Author et al., Charges again. Phys. Rev. 4, 5 (2010).',2,260,{backRefs:[[5,1]]}),
   item('4. E. Smith, A disagreement. Nature 1, 1 (2019).',2,240,{backRefs:[[5,7]]})
  ]}
 ]
};

test('a block reads as Zotero reads it, and rectangles come out ordered whatever corner they start from',()=>{
 assert.equal(PSt.textOf(PAPER.content[5]).startsWith('Contact electrification is old (1–3). Fig. 1'),true);
 assert.equal(PSt.textOf(PAPER.content[12]).split('\n').length,4,'a list is its items, one per line');
 assert.deepEqual(PSt.rectsOf({anchor:{pageRects:[[2,500,300,100,200],[1,'x',2,3,4]]}}),[[2,100,200,500,300]]);
 assert.deepEqual(PSt.runLines(run('x',[3,10,20,30,40])),[[3,10,20,30,40]]);
 assert.deepEqual(PSt.runLines({anchor:{textMap:'not json'}}),[]);
 assert.deepEqual(PSt.nodeAt(PAPER,[12,3]).content[0].text.slice(0,4),'4. E');
 assert.equal(PSt.nodeAt(PAPER,[99]),null);
 assert.equal(PSt.pageCount(PAPER),3);
 assert.deepEqual(PSt.pageView(PAPER,1),{viewRect:[0,0,600,800],rotation:0,label:'2'});
 assert.equal(PSt.sectionOf(PAPER,6),'Introduction');
});

test('figures, tables and equations are found with their captions; a caption with no figure block gets its region from the empty stretch beside it',()=>{
 const list=PSt.figures(PAPER);
 const fig=list.find(f=>f.kind==='figure');
 assert.deepEqual([fig.page,fig.rect,fig.label,fig.caption,fig.captionIndex,fig.inferred],[1,[60,400,540,720],'Fig. 1','Fig. 1. The setup used to measure charge.',8,undefined]);
 const eq=list.find(f=>f.kind==='equation');
 assert.deepEqual([eq.page,eq.label,eq.caption],[1,'(1)',''],'an equation is labelled by its number');
 const table=list.find(f=>f.kind==='table');
 // The table's caption sits above it; the reference list's heading is the first text below.
 assert.deepEqual([table.page,table.label,table.inferred,table.rect],[2,'Table 1',true,[40,344,560,698]]);
 assert.equal(list.some(f=>f.page===0),false,'the running head is no figure');
 assert.equal(PSt.figureAt(list,1,300,500).label,'Fig. 1');
 assert.equal(PSt.figureAt(list,1,300,500,{pad:0}).label,'Fig. 1');
 assert.equal(PSt.figureAt(list,1,10,10),null);
 assert.equal(PSt.figureAt(list,0,300,500),null,'another page');
 // Nested regions: the smaller one wins.
 const nested=[{page:0,rect:[0,0,500,500],label:'big'},{page:0,rect:[100,100,200,200],label:'small'}];
 assert.equal(PSt.figureAt(nested,0,150,150).label,'small');
 // The sentences that point at the figure, from its caption's back references.
 assert.deepEqual(PSt.figureMentions(PAPER,fig),[{text:'Fig. 1 shows the setup.',page:0,section:'Introduction'}]);
 assert.equal(PSt.captionLabel('Figure 12b: something'),'Figure 12b');
 assert.equal(PSt.captionLabel('Supplementary Fig. S3 | x'),'Supplementary Fig. S3');
 assert.equal(PSt.captionLabel('그림 3. 결과'),'그림 3');
 assert.equal(PSt.captionLabel('B'),'');
 assert.equal(PSt.captionLabel('Figures are nice'),'');
 assert.equal(PSt.equationLabel('E = mc^2 (12a)'),'(12a)');
 assert.equal(PSt.equationLabel('E = mc^2'),'');
});

/* A caption whose first line alone Zotero took for a caption: the lines below it are a paragraph (or a caption without a
   label) at the distance of the lines. `textLine` is a line of 10 point type, its characters 5 wide. */
const textLine=(text,x,y)=>{const adv=[];let cur=x,gap=0;for(const ch of text){if(ch===' '){gap+=2.5;continue;}if(!adv.length)adv.push(5);else adv.push([gap,5]);cur+=(adv.length>1?gap:0)+5;gap=0;}return {text:text+' ',anchor:{textMap:JSON.stringify([[0,0,x,y,cur,y+10,...adv]])}};};
const capBlock=(type,lines,x,top,wide,extra={})=>({type,...(type==='caption'?{flowClass:'auxiliary'}:{}),anchor:{pageRects:[[0,x,top-12*(lines.length-1)-10,x+wide,top]]},content:lines.map((t,i)=>textLine(t,x,top-10-12*i)),...extra});
const onePage=content=>({schemaVersion:'1.2.0',catalog:{pages:[{viewRect:[0,0,600,800],label:'1'}]},content});
const FIRST='Fig. 1. Charge of a glass sphere held over a plate against time in dry',REST=['air at three fields. (a) The sphere at rest. (b) The sphere as it falls to the','plate.'];
const BODY=['The charge of a sphere grows with every contact and then stays as it is, as','the figure shows for glass.'];

test('a caption goes on in the lines right below it when Zotero took only its first line for a caption: one unit to translate, and the figure\'s whole caption',()=>{
 for(const type of ['paragraph','caption']){
  const paper=onePage([{type:'image',flowClass:'auxiliary',anchor:{pageRects:[[0,60,420,340,700]]},content:[run('0 2 4')]},
   capBlock('caption',[FIRST],60,400,300),capBlock(type,REST,60,388,300),capBlock('paragraph',BODY,60,330,300)]);
  const units=PSt.translationUnits(paper);
  assert.deepEqual(units.map(u=>[u.key,u.type,u.text]),[['1','caption',FIRST+' '+REST.join(' ')],['3','paragraph',BODY.join(' ')]],type);
  assert.deepEqual(units[0].parts.map(p=>p.ref),[[1],[2]],'the parts keep their places on the page');
  assert.equal(PSt.figures(paper)[0].caption,FIRST+' '+REST.join(' '),'and the figure has all of it');
 }
});

test('what stands below a caption stays its own: a paragraph further off, words after a full stop, another label, another size of type',()=>{
 const keys=content=>PSt.translationUnits(onePage(content)).map(u=>u.key);
 assert.deepEqual(keys([capBlock('caption',[FIRST],60,400,300),capBlock('paragraph',REST,60,360,300)]),['0','1'],'further off than the lines stand');
 assert.deepEqual(keys([capBlock('caption',['Fig. 1. Charge of a glass sphere held over a plate against time.'],60,400,300),capBlock('paragraph',BODY,60,388,300)]),['0','1'],'the caption has its end');
 assert.deepEqual(keys([capBlock('caption',[FIRST],60,400,300),capBlock('caption',['Fig. 2. Another sphere over the same plate.'],60,388,300)]),['0','1'],'a caption of its own');
 const small=capBlock('paragraph',REST,60,388,300);small.content=small.content.map(c=>({text:c.text,anchor:{textMap:c.anchor.textMap.replace(/^\[\[0,0,(\d+),(\d+),([\d.]+),(\d+)/,(m,x,y1,x2,y2)=>`[[0,0,${x},${y1},${x2},${Number(y1)+7}`)}}));
 assert.deepEqual(keys([capBlock('caption',[FIRST],60,400,300),small]),['0','1'],'smaller type');
 // A label on a line of its own over the middle of its title.
 const table=onePage([capBlock('caption',['TABLE III'],180,400,45),capBlock('caption',['Charge of four pairs of glass and quartz'],105,388,195)]);
 assert.deepEqual(PSt.translationUnits(table).map(u=>u.text),['TABLE III Charge of four pairs of glass and quartz']);
});

test('a caption is told from a sentence of the body that begins with a figure\'s label',()=>{
 for(const text of ['Fig. 1 | Charge on spheres.','Figure 2. The set-up.','Table 3 Materials and their charge.','그림 3. 결과','Fig. 4 (a) A sphere.'])assert.equal(PSt.isCaption(text),true,text);
 for(const text of ['Figure 2 shows the set-up.','Fig. 3 (a) shows a sphere.','Table 1 is a list of the pairs.','Figure 4(b, c) also presents two models.','A sphere over a plate.',''])assert.equal(PSt.isCaption(text),false,text);
});

test('a full-width figure over a one-column caption is found whole, and a figure next to text in the other column keeps to its column',()=>{
 const page={viewRect:[0,0,600,800]};
 const fullWidth={catalog:{pages:[page]},content:[
  {type:'paragraph',flowClass:'excluded',anchor:{pageRects:[[0,40,770,560,780]]},content:[run('Running head')]},
  {type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[0,40,470,295,530]]},content:[run('Fig. 2 | A wide figure.')]},
  {type:'paragraph',anchor:{pageRects:[[0,306,100,560,480]]},content:[run('Right column text below the figure.')]},
  {type:'paragraph',anchor:{pageRects:[[0,40,100,295,460]]},content:[run('Left column text below the caption.')]}
 ]};
 assert.deepEqual(PSt.figures(fullWidth)[0].rect,[40,532,560,768]);
 const column={catalog:{pages:[page]},content:[
  {type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[0,40,470,295,530]]},content:[run('Figure 3. A narrow figure.')]},
  {type:'paragraph',anchor:{pageRects:[[0,306,100,560,760]]},content:[run('Right column text all the way up.')]}
 ]};
 assert.deepEqual(PSt.figures(column)[0].rect,[40,532,295,768]);
 // A caption with nothing beside it but text does not invent a figure.
 const crowded={catalog:{pages:[page]},content:[
  {type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[0,40,470,560,530]]},content:[run('Fig. 4 Crowded.')]},
  {type:'paragraph',anchor:{pageRects:[[0,40,540,560,770]]},content:[run('Text right above it.')]},
  {type:'paragraph',anchor:{pageRects:[[0,40,30,560,460]]},content:[run('Text right below it.')]}
 ]};
 assert.deepEqual(PSt.figures(crowded),[]);
});

test('sentences end where a sentence ends, not after et al., Fig., e.g. or an initial',()=>{
 const text='Smith et al. showed it in Fig. 2 and Eq. 3. Then J. Doe disagreed, e.g. in 2019. 한국어 문장입니다. 끝.';
 assert.deepEqual(PSt.sentences(text).map(s=>s.text),['Smith et al. showed it in Fig. 2 and Eq. 3.','Then J. Doe disagreed, e.g. in 2019.','한국어 문장입니다.','끝.']);
 const spans=PSt.sentences('One. Two.');
 assert.deepEqual(spans.map(s=>[s.start,s.end]),[[0,5],[5,9]]);
 assert.deepEqual(PSt.sentences(''),[]);
});

test('the sentence around a run is cut from the whole paragraph, across its parts, with a hyphen broken over the gap closed',()=>{
 const ctx=PSt.contextOfRun(PAPER,[6,0]);
 assert.equal(ctx.sentence,'The effect is large in polymers but small in metals, as noted by Smith et al. and others in 2019.');
 assert.equal(ctx.before,'Later work disagreed [4].');
 assert.equal(ctx.after,'A second sentence follows here.');
 assert.equal(ctx.section,'Introduction');
 const cite=PSt.contextOfRun(PAPER,[5,7]);
 assert.deepEqual([cite.sentence,cite.page,cite.marker],['Later work disagreed [4].',0,'[4]']);
 assert.equal(PSt.contextOfRun(PAPER,[99,0]),null);
 assert.equal(PSt.joinParts('oth-','ers'),'others');
 assert.equal(PSt.joinParts('word','next'),'word next');
 assert.equal(PSt.joinParts('ends. ','Next'),'ends. Next');
 assert.deepEqual(PSt.chainOf(PAPER,[6]).map(c=>c.ref),[[5],[6]],'from any part, the chain starts at the first');
});

test('reference entries are the reference list; the target of an affiliation mark is not a reference and its mark is not a citation',()=>{
 const refs=PSt.referenceItems(PAPER);
 assert.deepEqual(refs.map(r=>[r.key,r.number]),[['12.0',1],['12.1',2],['12.2',3],['12.3',4]]);
 const cites=PSt.citations(PAPER);
 assert.deepEqual(cites.map(c=>c.marker),['(1–3)','[4]']);
 assert.equal(cites[0].lines.length,5,'every run of the citation keeps its line');
 assert.deepEqual(cites[0].runs,['5.1','5.2','5.3','5.4','5.5']);
 // A paragraph under a references heading counts even when it is not a list item.
 const plain={content:[{type:'heading',content:[run('REFERENCES')]},{type:'paragraph',reference:true,anchor:{pageRects:[[0,1,1,2,2]]},content:[run('Smith J (2020) A title')]}]};
 assert.equal(PSt.referenceItems(plain).length,1);
});

test('a click on a numbered citation finds every entry it names, the sentence that cites them, and the other sentences that cite them',()=>{
 const cites=PSt.citations(PAPER);
 // A point on the en dash of "(1–3)".
 const hit=PSt.citationAt(cites,0,200,605);
 assert.equal(hit.marker,'(1–3)');
 assert.equal(PSt.citationAt(cites,0,400,400),null);
 assert.equal(PSt.citationAt(cites,1,200,605),null,'another page');
 const detail=PSt.citationDetail(PAPER,hit);
 assert.deepEqual(detail.refs.map(r=>r.number),[1,2,3],'entry 1 is read from the number even though Zotero did not link it');
 assert.equal(detail.here.sentence,'Contact electrification is old (1–3).');
 assert.equal(detail.here.section,'Introduction');
 assert.deepEqual(detail.others,[]);
 const four=PSt.citationDetail(PAPER,cites[1]);
 assert.deepEqual([four.refs.map(r=>r.number),four.here.sentence],[[4],'Later work disagreed [4].']);
 assert.equal(PSt.citationDetail(PAPER,null),null);
 assert.deepEqual(PSt.markerNumbers('(1–5)'),[1,2,3,4,5]);
 assert.deepEqual(PSt.markerNumbers('[3, 7–9]'),[3,7,8,9]);
 assert.deepEqual(PSt.markerNumbers('12'),[12]);
 assert.deepEqual(PSt.markerNumbers('Smith et al., 2019'),[]);
 assert.deepEqual(PSt.markerNumbers('(1-80)'),[],'no runaway range');
});

test('a layout translation covers the text blocks: a paragraph over two columns is one unit, figures, equations, running heads and the reference list are left as they are',()=>{
 const units=PSt.translationUnits(PAPER);
 assert.deepEqual(units.map(u=>[u.key,u.type]),[['1','heading'],['2','paragraph'],['4','heading'],['5','paragraph'],['8','caption'],['10','caption'],['11','heading']]);
 const split=units.find(u=>u.key==='5');
 assert.deepEqual(split.parts.map(p=>p.ref),[[5],[6]]);
 assert.equal(split.text.includes('and others in 2019.'),true,'the two parts read as one text');
 assert.deepEqual(PSt.unitsOnPage(units,2).map(u=>u.key),['10','11']);
 // A list that is not the reference list is translated item by item.
 const list={content:[{type:'list',content:[{type:'listitem',anchor:{pageRects:[[0,1,1,9,9]]},content:[run('First point')]},{type:'listitem',anchor:{pageRects:[[0,1,10,9,19]]},content:[run('Second point')]}]}]};
 assert.deepEqual(PSt.translationUnits(list).map(u=>[u.key,u.type,u.text]),[['0.0','listitem','First point'],['0.1','listitem','Second point']]);
 // Text with no letters (a page number, a row of digits) is left alone.
 assert.deepEqual(PSt.translationUnits({content:[{type:'paragraph',anchor:{pageRects:[[0,1,1,2,2]]},content:[run('12 34')]}]}),[]);
});

test('a translation is shared out over a paragraph\'s parts in proportion, cut at a sentence end near the share, else at a space',()=>{
 const text='첫 번째 문장입니다. 두 번째 문장은 조금 더 깁니다. 세 번째 문장으로 끝납니다.';
 const [a,b]=PSt.splitByParts(text,[1,2]);
 assert.equal(a+' '+b,text);
 assert.equal(a,'첫 번째 문장입니다.');
 assert.deepEqual(PSt.splitByParts('one two three four',[1]),['one two three four']);
 const even=PSt.splitByParts('aaaa bbbb cccc dddd',[0,0]);
 assert.deepEqual(even,['aaaa bbbb','cccc dddd'],'weights of nothing share evenly');
 const three=PSt.splitByParts('a b c d e f g h i j k l',[1,1,1]);
 assert.equal(three.length,3);
 assert.equal(three.join(' '),'a b c d e f g h i j k l');
 assert.deepEqual(PSt.splitByParts('한글로만띄어쓰기없이길게쓴문장',[1,1]).join(''),'한글로만띄어쓰기없이길게쓴문장','no space: cut where the share falls');
});

test('a translation is laid over the original\'s boxes at the largest size that fits, never larger than the original text',()=>{
 assert.equal(PSt.lineHeightOf(PAPER.content[5]),10,'the median height of the block\'s lines');
 assert.equal(PSt.lineHeightOf({content:[run('no map')]}),0);
 assert.equal(PSt.emWidth('가나'),2);
 assert.equal(PSt.emWidth('ab'),1.04);
 assert.ok(PSt.emWidth('한국어')>PSt.emWidth('abc'),'a Hangul syllable is wider than a Latin letter');
 // One line of 10 Hangul syllables in a box 100 wide and 12 high: the height would take 10, the width (with the
 // slack for word breaks) at most 100 / 11.2 = 8.93.
 const size=PSt.fitFontSize('가나다라마바사아자차',100,12,{max:20});
 assert.ok(size>8.5&&size<=8.93,String(size));
 const many=PSt.fitFontSize('가'.repeat(400),100,100,{max:20});
 const lines=Math.ceil(400*many*1.12/100);
 assert.ok(lines*many*1.2<=100.0001,'the text fits the box');
 assert.ok(many>3,'and is not squeezed to the floor');
 assert.equal(PSt.fitFontSize('가',100,100,{max:9}),9,'never above the original size');
 assert.equal(PSt.fitFontSize('가'.repeat(5000),10,10,{min:3}),3,'never below the floor');
 assert.equal(PSt.fitFontSize('x',0,10,{min:4}),4);
 const unit=PSt.translationUnits(PAPER).find(u=>u.key==='5');
 assert.deepEqual(unit.parts.map(p=>p.size),[10,0]);
 const boxes=PSt.layoutBoxes(unit,'첫 문장입니다. 둘째 문장이 이어집니다. 셋째 문장도 있습니다. 넷째 문장으로 끝납니다.');
 assert.deepEqual(boxes.map(b=>[b.key,b.page,b.rect]),[['5/0/0',0,[40,500,300,610]],['5/1/0',0,[310,500,560,610]]]);
 assert.equal(boxes.map(b=>b.text).join(' '),'첫 문장입니다. 둘째 문장이 이어집니다. 셋째 문장도 있습니다. 넷째 문장으로 끝납니다.');
 assert.ok(boxes[0].size>0&&boxes[0].size<=10,'the first part keeps to its original size');
 // A part over two rectangles (two columns of one block) is shared out by their areas.
 const twoRects={key:'9',parts:[{length:10,size:0,rects:[[0,0,0,100,100],[0,200,0,300,300]]}]};
 const shared=PSt.layoutBoxes(twoRects,'aaa bbb ccc ddd eee fff ggg hhh');
 assert.equal(shared.length,2);
 assert.ok(shared[1].text.length>shared[0].text.length,'the larger rectangle takes more of the text');
 assert.deepEqual(PSt.layoutBoxes(null,'x'),[]);
});

/* Long paragraphs. Were a unit's text cut at 6,000 characters while its parts keep their full lengths, a
   paragraph of 4,000 + 3,500 characters would lose its end, its first column's box its last ~800 characters to the
   second, and the second would show the first's text, all under opaque boxes. Each part's prose names its part, so any
   piece of a box's text says where it came from. */
const prose=(tag,n)=>{const unit=tag+' text goes on here. ',s=unit.repeat(Math.floor(n/unit.length)-1);return s+tag+' '+'x'.repeat(n-s.length-tag.length-2)+'.';};
const origin=text=>[...new Set(String(text).match(/Alpha|Omega/g))].join('+');

test('a paragraph of 4,000 + 3,500 characters over two columns keeps all its text, and each column\'s box gets its own column back',()=>{
 const A=prose('Alpha',4000),B=prose('Omega',3500);
 const long={catalog:{pages:[{viewRect:[0,0,600,800]}]},content:[
  {type:'paragraph',nextPart:[1],anchor:{pageRects:[[0,40,40,295,760]]},content:[run(A+' ')]},
  {type:'paragraph',previousPart:[0],anchor:{pageRects:[[0,305,40,560,760]]},content:[run(B)]}
 ]};
 const [u]=PSt.translationUnits(long);
 assert.deepEqual([u.text.length,u.parts.map(p=>p.length)],[7501,[4000,3500]],'all 7,500 characters and the space between the columns');
 assert.equal(u.text,A+' '+B);
 // The text as its own translation: shared out by the parts' lengths, it comes back column for column.
 const boxes=PSt.layoutBoxes(u,u.text);
 assert.deepEqual(boxes.map(b=>[b.key,b.text.length,origin(b.text)]),[['0/0/0',4000,'Alpha'],['0/1/0',3500,'Omega']]);
 assert.deepEqual(boxes.map(b=>b.text),[A,B]);
});

test('a long paragraph in one part and a long list item keep all their text, shared over their rectangles to the end',()=>{
 const paper={catalog:{pages:[{viewRect:[0,0,600,800]}]},content:[
  {type:'paragraph',anchor:{pageRects:[[0,40,40,295,760],[0,305,40,560,760]]},content:[run(prose('Alpha',9000))]},
  {type:'list',content:[{type:'listitem',anchor:{pageRects:[[0,40,20,560,38]]},content:[run(prose('Omega',7000))]}]}
 ]};
 const units=PSt.translationUnits(paper);
 assert.deepEqual(units.map(u=>[u.key,u.text.length,u.parts.map(p=>p.length)]),[['0',9000,[9000]],['1.0',7000,[7000]]]);
 for(const u of units)assert.equal(PSt.layoutBoxes(u,u.text).map(b=>b.text).join(' '),u.text,u.key+': the boxes together hold the whole text, its end included');
});

test('a short paragraph comes out as before: its parts\' text joined, each part weighed by its own length',()=>{
 const u=PSt.translationUnits(PAPER).find(x=>x.key==='5');
 assert.equal(u.text,'Contact electrification is old (1–3). Fig. 1 shows the setup. Later work disagreed [4]. The effect is large in polymers but small in metals, as noted by Smith et al. and others in 2019. A second sentence follows here.');
 assert.deepEqual(u.parts.map(p=>p.length),[174,44]);
 assert.equal(PSt.layoutBoxes(u,u.text).map(b=>b.text).join(' '),u.text);
});

test('a PDF rectangle becomes a box on the page as shown, in percent from the top left, at every rotation',()=>{
 const view=[0,0,600,800],rect=[60,400,540,720];
 assert.deepEqual(PSt.pageBox(rect,view,0),{left:10,top:10,width:80,height:40});
 assert.deepEqual(PSt.pageBox(rect,view,90),{left:50,top:10,width:40,height:80});
 assert.deepEqual(PSt.pageBox(rect,view,180),{left:10,top:50,width:80,height:40});
 assert.deepEqual(PSt.pageBox(rect,view,270),{left:10,top:10,width:40,height:80});
 assert.deepEqual(PSt.pageBox([160,500,640,820],[100,100,700,900],0),{left:10,top:10,width:80,height:40},'a view box that does not start at 0');
 assert.equal(PSt.pageBox(rect,[0,0,0,0]),null);
 assert.equal(PSt.pageBox(['x'],view),null);
});

test('a point on the page as shown goes back to PDF user space through pdf.js\'s viewport, and a rectangle forward to fractions of the page',()=>{
 // A 600 x 800 page at scale 1.5, unturned: pdf.js's transform [s, 0, 0, -s, 0, s*H].
 const live={width:900,height:1200,transform:[1.5,0,0,-1.5,0,1200]};
 assert.deepEqual(PSt.fractionToPdf(0.1,0.1,live),[60,720]);
 assert.deepEqual(PSt.pdfToFractions([60,400,540,720],live),{fx0:0.1,fy0:0.1,fx1:0.9,fy1:0.5});
 // Turned a quarter clockwise: [0, s, s, 0, 0, 0] (pdf.js for rotation 90 with a view box at the origin).
 const turned={width:1200,height:900,transform:[0,1.5,1.5,0,0,0]};
 const back=PSt.fractionToPdf(0.25,0.5,turned);
 assert.deepEqual(back.map(v=>Math.round(v)),[300,200]);
 const f=PSt.pdfToFractions([60,400,540,720],turned);
 assert.deepEqual([f.fx0,f.fy0,f.fx1,f.fy1].map(v=>Math.round(v*1000)/1000),[0.5,0.1,0.9,0.9]);
 // A point and the rectangle round-trip.
 const p=PSt.fractionToPdf((f.fx0+f.fx1)/2,(f.fy0+f.fy1)/2,turned);
 assert.deepEqual(p.map(v=>Math.round(v)),[300,560]);
 assert.equal(PSt.fractionToPdf(0.5,0.5,{width:0,height:1,transform:[1,0,0,1,0,0]}),null);
 assert.equal(PSt.pdfToFractions(['x'],live),null);
});

test('a figure is explained from its picture with its caption and the sentences that point at it; an equation becomes LaTeX',()=>{
 const fig=PSt.figures(PAPER).find(f=>f.kind==='figure');
 const prompt=PSt.figurePrompt('figure','Korean');
 assert.match(prompt,/ONE figure/);
 assert.match(prompt,/Write in Korean/);
 assert.match(PSt.figurePrompt('equation','English'),/what each symbol stands for/);
 assert.doesNotMatch(PSt.figurePrompt('table','English'),/Keep technical terms/);
 const input=PSt.figureInput(fig,{mentions:PSt.figureMentions(PAPER,fig),title:'A paper about charges'});
 assert.match(input,/^PAPER: A paper about charges/);
 assert.match(input,/LABEL: Fig\. 1/);
 assert.match(input,/CAPTION: Fig\. 1\. The setup used to measure charge\./);
 assert.match(input,/\[p\. 1\] Fig\. 1 shows the setup\./);
 assert.doesNotMatch(input,/TABLE TEXT/,'a figure\'s inner text (axis labels) is not sent as text');
 const eq=PSt.figures(PAPER).find(f=>f.kind==='equation');
 assert.match(PSt.figureInput(eq),/EQUATION TEXT: Q = C V \(1\)/);
 assert.match(PSt.latexPrompt(),/LaTeX only/);
 assert.equal(PSt.cleanLatex('```latex\nE = mc^2\n```'),'E = mc^2');
 assert.equal(PSt.cleanLatex('$$\\frac{a}{b}$$'),'\\frac{a}{b}');
 assert.equal(PSt.cleanLatex('\\[ x \\]'),'x');
});

/* ---- a translation set as the original is ---------------------------------------------------------- */
/* Text-map lines of a block: `n` lines `pitch` apart, each `glyph` high, the first at `top`. The last line ends at
   `short` of the width; `ragged` gives each line's end instead, and `centred` each line's width, set in the middle. */
const mapOf=(page,x1,x2,top,n,{glyph=8,pitch=12,indent=0,short=0.6,ragged=null,centred=null,widths=[4,4]}={})=>JSON.stringify(Array.from({length:n},(_,i)=>{
 const y2=top-i*pitch,w=x2-x1;
 let a=x1+(i===0?indent:0),b=ragged?x1+w*ragged[i%ragged.length]:(i===n-1?x1+w*short:x2);
 if(centred){const half=w*centred[i%centred.length]/2;a=(x1+x2)/2-half;b=(x1+x2)/2+half;}
 return [0,page,a,y2-glyph,b,y2,...widths];
}));
const block=(type,text,page,x1,x2,top,n,opt={},extra={})=>{
 const glyph=opt.glyph||8,pitch=opt.pitch||12;
 return Object.assign({type,anchor:{pageRects:[[page,x1,top-(n-1)*pitch-glyph,x2,top]]},content:[{text,anchor:{textMap:mapOf(page,x1,x2,top,n,opt)}}]},extra);
};
const SET={schemaVersion:'1.2.0',catalog:{pages:[{viewRect:[0,0,600,800],label:'1'},{viewRect:[0,0,600,800],label:'2'}]},content:[
 /* 0 */block('heading','A title of two lines set in the middle',0,100,500,760,2,{glyph:18,pitch:22,centred:[0.9,0.5]}),
 /* 1 */block('paragraph','Five justified lines with a first line set in.',0,40,290,700,5,{indent:12}),
 /* 2 */block('paragraph','Four ragged lines.',0,40,290,620,4,{ragged:[0.9,0.7,0.95,0.5]}),
 /* 3 */block('heading','Methods',0,40,120,560,1,{glyph:11}),
 /* 4 */block('paragraph','The first three lines of a paragraph that goes on',0,40,290,540,3,{short:1},{nextPart:[5]}),
 /* 5 */block('paragraph','in the next column for twelve lines more.',0,310,560,700,12,{},{previousPart:[4]})
]};
const SET_UNITS=PSt.translationUnits(SET);
const KO='가나다라 마바사 아자차카 타파하 ';

test('a block\'s lines say how the original sets it: how many, how far apart, flush or ragged or centred, and how far the first is set in',()=>{
 const shape=k=>SET_UNITS[k].parts[0].shapes[0];
 assert.deepEqual(shape(1),{lines:5,glyph:8,pitch:12,align:'justify',indent:12});
 assert.deepEqual(shape(2),{lines:4,glyph:8,pitch:12,align:'start',indent:0},'lines that end in different places are not flush');
 assert.deepEqual(shape(0),{lines:2,glyph:18,pitch:22,align:'center',indent:0});
 assert.deepEqual(shape(3),{lines:1,glyph:11,pitch:0,align:'start',indent:0},'one line has no distance to the next');
 // A raised reference mark is a part of its line, not a line of its own; the others hang from the first.
 const node={content:[{text:'x',anchor:{textMap:JSON.stringify([[0,0,40,692,290,700,4],[0,0,120,696,124,701,2],[0,0,52,680,290,688,4],[0,0,52,668,290,676,4],[0,0,52,656,200,664,4]])}}]};
 const entries=PSt.lineEntries(node);
 assert.equal(entries.length,5);
 assert.deepEqual(PSt.shapeOf(entries,[0,40,656,290,700]),{lines:4,glyph:8,pitch:12,align:'justify',indent:-12});
 assert.deepEqual(PSt.shapeOf(entries,[1,40,656,290,700]),{lines:0,glyph:0,pitch:0,align:'start',indent:0},'nothing of another page');
 // Lines that do not step like text (a table's cells) give no distance.
 const far={content:[{text:'x',anchor:{textMap:JSON.stringify([[0,0,40,692,290,700,4],[0,0,40,600,290,608,4]])}}]};
 assert.equal(PSt.shapeOf(PSt.lineEntries(far),[0,40,600,290,700]).pitch,0);
});

test('a box takes the size the page\'s own text has, the original\'s distance between lines, and a frame that holds as many lines as the original',()=>{
 const look=()=>({size:9,bold:false,italic:true,family:'serif',named:true,font:'Times',head:-0.5,foot:1.5,chars:46});
 const [b]=PSt.layoutBoxes(SET_UNITS[1],'다섯 줄짜리 문단의 번역입니다.',{lineHeight:1.25,look});
 assert.equal(b.max,9,'the size read on the page, not the height of the line rectangles (8)');
 assert.equal(b.line,12);assert.equal(b.lines,5);
 assert.deepEqual(b.frame,[40,642,290,702],'grown by half the space between two lines: five lines of 12 are 60 high');
 assert.equal(b.align,'justify');assert.equal(b.indent,12);
 assert.equal(b.one,false);assert.equal(b.flow,false);
 assert.equal(b.family,'serif');assert.equal(b.italic,true);assert.equal(b.bold,false);
 assert.equal(b.size,9,'a short translation starts at the original\'s size');
 // A size far from the height of these lines belongs to another text, and is not taken.
 const [odd]=PSt.layoutBoxes(SET_UNITS[1],'번역',{lineHeight:1.25,look:()=>({size:20,family:'serif',named:true,head:0,foot:0})});
 assert.equal(odd.max,8);assert.equal(odd.family,'');
 // Without the page's text: the height of the lines, and the lines' own distance.
 const [bare]=PSt.layoutBoxes(SET_UNITS[1],'번역',{lineHeight:1.25});
 assert.equal(bare.max,8);assert.equal(bare.line,12);assert.equal(bare.cover,null);
 // One line: no wrapping, and a frame as high as a line of its size.
 const [head]=PSt.layoutBoxes(SET_UNITS[3],'방법',{lineHeight:1.25,look:()=>({size:12,bold:true,italic:false,family:'serif',named:false,font:'F1',head:0,foot:2,chars:7})});
 assert.equal(head.one,true);assert.equal(head.line,0);assert.equal(head.max,12);assert.equal(head.bold,true);
 assert.deepEqual(head.frame,[40,546.7,120,562.3],'1.3 times its size high, around the line');
 assert.equal(head.family,'','a heading does not take a face from the PDF\'s flags alone');
 assert.equal(PSt.layoutBoxes(SET_UNITS[3],'방법',{look:()=>({size:12,family:'serif',named:false,face:'serif',head:0,foot:2})})[0].family,'serif','but from the widths of its font\'s letters');
 assert.equal(PSt.layoutBoxes(SET_UNITS[2],'번역',{look:()=>({size:8,family:'serif',named:false,face:'',head:0,foot:2})})[0].family,'serif','a paragraph takes the flags when nothing else says');
 assert.equal(PSt.layoutBoxes(SET_UNITS[2],'번역',{look:()=>({size:8,family:'serif',named:false,face:'sans',head:0,foot:2})})[0].family,'sans','the letters\' widths before the flags');
 assert.equal(PSt.layoutBoxes(SET_UNITS[0],'가운데 제목',{})[0].align,'center');
});

test('what the original\'s letters show outside the frame is covered: the last line\'s descenders, where the page\'s text says they hang out',()=>{
 const title=look=>PSt.layoutBoxes(SET_UNITS[0],'두 줄 제목',{lineHeight:1.25,look})[0];
 const low=title(()=>({size:20,family:'sans',named:true,head:0,foot:0.5}));
 assert.deepEqual(low.frame,[100,718,500,762]);
 assert.deepEqual(low.cover,[100,714.9,500,762],'0.28 of the size below the last baseline, which stands 0.5 above the rectangle\'s foot');
 assert.equal(title(()=>({size:20,family:'sans',named:true,head:0,foot:6})).cover,null,'a rectangle that holds the descenders needs none');
 const high=title(()=>({size:20,family:'sans',named:true,head:-8,foot:6}));
 assert.deepEqual(high.cover,[100,718,500,765.2],'accents above a rectangle that starts below the letters\' tops');
 assert.equal(title(()=>({size:20,family:'sans',named:true})).cover,null,'not without the lines\' places');
});

test('a paragraph over two columns is poured in reading order: the first column takes what its lines hold and the next goes on from there',()=>{
 const u=SET_UNITS[4],T=KO.repeat(14).trim();
 const [a,b]=PSt.layoutBoxes(u,T,{lineHeight:1.25});
 assert.equal(a.flow,true);assert.equal(b.flow,true);
 assert.equal(a.from,0);assert.equal(b.from,a.text.length+1,'the second begins where the first ends');
 assert.equal(a.text+' '+b.text,T,'all of it, in order');
 assert.equal(a.lines,3);assert.equal(b.lines,12);
 assert.ok(a.text.length>70&&a.text.length<110,'about three lines of 250 at size 8: '+a.text.length);
 assert.equal(a.size,8,'a filled column is set at the original\'s size');
 assert.equal(a.align,'justify');assert.equal(b.align,'justify');
 assert.equal(a.last,false);assert.equal(b.last,true);
 assert.deepEqual(a.frame,[40,506,290,542]);
 // The places measured on the page take the estimate's place.
 const [c,d]=PSt.layoutBoxes(u,T,{lineHeight:1.25,starts:[0,50]});
 assert.equal(c.text,T.slice(0,50).trim());assert.equal(d.from,50);assert.equal(d.text,T.slice(50).trim());
 // A translation that ends in the first column leaves the second empty (its original is still covered).
 const [e,f]=PSt.layoutBoxes(u,'짧은 번역.',{lineHeight:1.25});
 assert.equal(e.text,'짧은 번역.');assert.equal(f.text,'');assert.equal(f.size,0);
 // One too long for all the lines together is shared out by what each column holds, so both are set alike.
 const L=KO.repeat(60).trim(),[g,h]=PSt.layoutBoxes(u,L,{lineHeight:1.25});
 assert.equal(g.flow,false);assert.equal(h.flow,false);
 assert.equal(g.text+' '+h.text,L);
 const share=g.text.length/L.length;
 assert.ok(share>0.15&&share<0.25,'three lines of fifteen: '+share);
 assert.ok(Math.abs(g.size-h.size)<1,'about the same size in both: '+g.size+' and '+h.size);
 assert.equal(g.align,'justify');
 // A column's last two lines alone do not show flush sides; the paragraph's other column does, and both are set so.
 const tail=PSt.translationUnits({schemaVersion:'1.2.0',catalog:{pages:[{viewRect:[0,0,600,800],label:'1'}]},content:[
  block('paragraph','Six lines of a paragraph that goes on and on and on',0,40,290,700,6,{short:1},{nextPart:[1]}),
  block('paragraph','and ends after two.',0,310,560,700,2,{short:0.4},{previousPart:[0]})]})[0];
 assert.equal(tail.parts[1].shapes[0].align,'start');
 assert.deepEqual(PSt.layoutBoxes(tail,KO.repeat(12).trim(),{lineHeight:1.25}).map(b=>b.align),['justify','justify']);
 assert.equal(PSt.takeByWidth('가나다 라마바 사아자',0,5),3,'cut at the last space before the width');
 assert.equal(PSt.takeByWidth('가나다라마바사',0,3),3,'a word longer than the width where it falls');
 assert.equal(PSt.takeByWidth('가나 다라',0,50),5,'the whole rest when it is shorter');
});

test('the page\'s own text says a box\'s size, weight, slant, font and kind of face, and where its lines stand',()=>{
 const items=[
  {str:'Enhancing conversion',x:100,y:40,w:300,h:16,fontSize:16,fontName:'ABCDEF+MuseoSans-700',bold:true,italic:false,fontFamily:'serif'},
  {str:'in nanogenerators',x:100,y:58,w:260,h:16,fontSize:16,fontName:'ABCDEF+MuseoSans-700',bold:true,italic:false,fontFamily:'serif'},
  {str:'2',x:362,y:56,w:4,h:9,fontSize:9,fontName:'ABCDEF+MuseoSans-700',bold:true,italic:false,fontFamily:'serif'},
  {str:'Body text of the paper in a serif face.',x:100,y:120,w:300,h:9,fontSize:9,fontName:'XYZXYZ+AdvOT1234',bold:false,italic:false,fontFamily:'serif'},
  {str:'sideways',x:20,y:300,w:9,h:60,fontSize:9,fontName:'Arial',dir:'ttb'}
 ];
 const head=PSt.styleIn(items,[98,36,402,78]);
 assert.equal(head.size,16);assert.equal(head.bold,true);assert.equal(head.italic,false);
 assert.equal(head.family,'sans','the font\'s name before the PDF\'s flag');assert.equal(head.named,true);
 assert.equal(head.font,'ABCDEF+MuseoSans-700');assert.equal(head.chars,36);
 assert.equal(head.head,4,'the first line\'s em square starts 4 below the box\'s top');
 assert.equal(head.foot,4,'the last baseline (the superscript apart) stands 4 above its foot');
 const body=PSt.styleIn(items,[98,118,402,131]);
 assert.equal(body.size,9);assert.equal(body.family,'serif');assert.equal(body.named,false,'only the flag says so');assert.equal(body.font,'XYZXYZ+AdvOT1234');
 assert.equal(PSt.styleIn(items,[400,400,500,500]),null,'no text inside');
 assert.equal(PSt.styleIn(items,[10,290,40,370]),null,'text set sideways is left out');
 assert.equal(PSt.familyOf('ABCDEF+TimesNewRomanPSMT',''),'serif');
 assert.equal(PSt.familyOf('Gotham-Book','serif'),'sans');
 assert.equal(PSt.familyOf('CourierNewPSMT','sans-serif'),'mono');
 assert.equal(PSt.familyOf('AdvOT1234','sans-serif'),'sans','the flag when the name says nothing');
 assert.equal(PSt.familyOf('AdvOT1234',''),'');
 assert.equal(PSt.mixedFlags(items),false,'every font flagged a serif says nothing');
 assert.equal(PSt.mixedFlags(items.concat({str:'x',fontFamily:'sans-serif'})),true);
});

test('the widths of a font\'s letters tell a sans face from a serif one, a font\'s paragraphs taken together',()=>{
 // i and l against e, a, o and n: 2.2 to 5.5 (Helvetica), 2.8 to 4.7 (Times), at size 10.
 const widthsOf=(text,thin,round)=>[...text].filter(c=>c!==' ').map(c=>c==='i'||c==='l'?thin:('eaon'.includes(c)?round:5));
 const node=(text,thin,round,style)=>({content:[Object.assign({text,anchor:{textMap:JSON.stringify([[0,0,40,700,290,710,...widthsOf(text,thin,round)]])}},style?{style}:{})]});
 const long='a line of plain text in one alone on an island, all in line';
 assert.equal(PSt.faceOf(node(long,2.2,5.5)),'sans');
 assert.equal(PSt.faceOf(node(long,2.8,4.7)),'serif');
 assert.equal(PSt.faceOf(node(long,2.5,5)),'','in between says nothing');
 const sum=PSt.faceWidths(node(long,2.2,5.5));
 assert.equal(sum.thinN,[...long].filter(c=>c==='i'||c==='l').length);assert.equal(sum.roundN,[...long].filter(c=>'eaon'.includes(c)).length);
 assert.equal(PSt.faceFrom({thin:2.2,thinN:1,round:11,roundN:2}),'','too few letters');
 assert.equal(PSt.faceFrom({thin:2.2,thinN:1,round:16.5,roundN:3}),'sans','a few letters, far apart');
 assert.equal(PSt.faceFrom({thin:2.4,thinN:1,round:15.3,roundN:3}),'','a few letters, close: 0.47');
 assert.equal(PSt.faceFrom({thin:9.6,thinN:4,round:40.8,roundN:8}),'sans','many letters at 0.47');
 assert.equal(PSt.faceOf(node(long,2.2,5.5,{sup:true})),'','a superscript is left out');
 // A letter without a width (the i of an fi drawn as one sign) does not count, and a run whose map does not line up is left out.
 const lig=node('fine line alone on an island',2.8,4.7);
 const map=JSON.parse(lig.content[0].anchor.textMap);map[0][6+1]=0;lig.content[0].anchor.textMap=JSON.stringify(map);
 assert.equal(PSt.faceWidths(lig).thinN,[...'fine line alone on an island'].filter(c=>c==='i'||c==='l').length-1);
 assert.equal(PSt.faceWidths({content:[{text:'alone in line',anchor:{textMap:JSON.stringify([[0,0,40,700,290,710,4,4]])}}]}).thinN,0);
 // A heading of one word shares its font with a paragraph: together they say what the heading alone cannot.
 const units=[
  {key:'h',parts:[{rects:[[0,40,700,120,712]],widths:{thin:2.2,thinN:1,round:11,roundN:2}}]},
  {key:'p',parts:[{rects:[[0,40,600,290,680]],widths:{thin:22,thinN:10,round:110,roundN:20}}]},
  {key:'q',parts:[{rects:[[0,310,600,560,680]],widths:{thin:28,thinN:10,round:94,roundN:20}}]},
  {key:'r',parts:[{rects:[[1,40,600,290,680]],widths:{thin:28,thinN:10,round:94,roundN:20}}]},
  {key:'s',parts:[{rects:[[0,40,500,290,560]]}]}
 ];
 const styleOf=(page,r)=>({font:r[0]<300?'F1':'F2'});
 assert.deepEqual([...PSt.pageFaces(units,0,styleOf)],[['F1','sans'],['F2','serif']]);
 assert.deepEqual([...PSt.pageFaces(units,1,styleOf)],[['F1','serif']],'a page\'s own paragraphs only');
 assert.deepEqual([...PSt.pageFaces(units,0,()=>null)],[]);
 assert.equal(SET_UNITS[1].parts[0].face,'','widths that do not line up with the text say nothing');
});

test('a translation that says the original over again is left as printed: a DOI, an address, a line of names',()=>{
 assert.equal(PSt.sameText('DOI: 10.1039/d5ee03995a','DOI: 10.1039/d5ee03995a'),true);
 assert.equal(PSt.sameText('rsc.li/ees','rsc.li/ees'),true);
 assert.equal(PSt.sameText('Linglin Zhou, Di Liu, Yikui Gao and Jie Wang','Linglin Zhou, Di Liu, Yikui Gao 및 Jie Wang'),true,'eight of nine words stand unchanged');
 assert.equal(PSt.sameText('Cite this: Energy Environ. Sci., 2025, 18, 10403','인용: Energy Environ. Sci., 2025, 18, 10403'),true);
 assert.equal(PSt.sameText('Received 14th July 2025, Accepted 11th November 2025','2025년 7월 14일 접수, 2025년 11월 11일 게재 승인'),false);
 assert.equal(PSt.sameText('Introduction','서론'),false);
 assert.equal(PSt.sameText('Fig. 1 shows the output voltage of the TENG','Fig. 1은 TENG의 출력 전압을 보여 준다'),false,'one word of nine stands unchanged');
 assert.equal(PSt.sameText('',''),false);assert.equal(PSt.sameText('Introduction',''),false);
});

test('a one-line box may run as far as its column, lines under one another as far as the widest, and never into a box beside it',()=>{
 const column=[40,400,290,540],heading=[40,548,120,560];
 assert.deepEqual(PSt.lineRoom(heading,[column]),{x1:40,x2:290,centred:false},'a heading over its paragraph: the paragraph\'s width');
 assert.deepEqual(PSt.lineRoom(heading,[column,[200,548,290,560]]),{x1:40,x2:197,centred:false},'3 short of a box beside it');
 assert.deepEqual(PSt.lineRoom(heading,[[40,100,560,300]]),{x1:40,x2:120,centred:false},'a box far below is not its column');
 // An address: lines on one left edge, no box around them.
 const lines=[[300,227,334,235],[300,218,417,226],[300,209,360,217],[300,200,364,208]];
 assert.deepEqual(PSt.lineRoom(lines[2],lines.filter(l=>l!==lines[2])),{x1:300,x2:417,centred:false});
 assert.deepEqual(PSt.lineRoom(lines[1],lines.filter(l=>l!==lines[1])),{x1:300,x2:417,centred:false},'the widest keeps its own');
 assert.deepEqual(PSt.lineRoom([300,100,340,108],lines),{x1:300,x2:340,centred:false},'lines far above are not its neighbours');
 // A line in the middle of its column grows to both sides alike.
 assert.deepEqual(PSt.lineRoom([140,548,190,560],[column]),{x1:40,x2:290,centred:true});
 assert.equal(PSt.lineRoom([1,2,3],[]),null);
});

/* ---- the citations of a translation ---------------------------------------------------------------- */
/* A paragraph that cites 1, then 2–3 as superscripts Zotero links to the list, with a formula (SiO2, its 2 a
   subscript), an exponent and a bracketed number Zotero does not link; the list numbers 1 to 4. Synthetic. */
const supRun=(text,refs,extra={})=>Object.assign({text,style:{sup:true}},refs?{refs}:{},extra);
const MARKED={schemaVersion:'1.2.0',catalog:{pages:[{viewRect:[0,0,600,800],label:'1'},{viewRect:[0,0,600,800],label:'2'}]},
 content:[
  /* 0 */{type:'paragraph',anchor:{pageRects:[[0,40,600,560,700]]},content:[
   run('Dust in plumes carries charge'),supRun('1',[[2,0]]),run('. Grains of SiO'),{text:'2',style:{sub:true}},run(' exchange charge'),
   supRun('2',[[2,1],[2,2]]),supRun('–',[[2,1],[2,2]]),supRun('3',[[2,1],[2,2]]),run(' at 10'),supRun('6'),run(' V m'),supRun('2'),
   run(' as reported before [4] and in pyroxene'),supRun('4'),run('.')]},
  /* 1 */{type:'heading',anchor:{pageRects:[[1,40,500,300,520]]},content:[run('References')]},
  /* 2 */{type:'list',anchor:{pageRects:[[1,40,100,560,480]]},content:[
   item('1. A. Author, Dust, 2020.',1,460),item('2. B. Author, Grains, 2021.',1,440),item('3. C. Author, Plumes, 2022.',1,420),item('4. D. Author, Glass, 2023.',1,400)]}]};

test('what the original of a paragraph cites: its numbered citations, raised or not, the words they stand against, and the numbers that are not citations',()=>{
 const unit=PSt.translationUnits(MARKED).find(u=>u.key==='0');
 const m=PSt.unitMarks(MARKED,unit);
 assert.equal(m.max,4,'the list goes to 4');
 assert.deepEqual(m.cites.map(c=>[c.marker,c.numbers,c.raised]),[['1',[1],true],['2–3',[2,3],true],['4',[4],true],['[4]',[4],false]],
  'Zotero\'s linked runs, one citation for neighbouring runs that point at the same works; a superscript it does not link after a word; a bracket of the list');
 assert.deepEqual([...m.numbers].sort(),[1,2,3,4]);
 assert.ok(m.tokens.has('charge|1')&&m.tokens.has('charge|2,3')&&m.tokens.has('pyroxene|4'),'the words they stand against');
 assert.ok(m.formulas.has('sio2'),'a subscript is a formula\'s');
 assert.ok(!m.cites.some(c=>c.marker==='6'),'an exponent after a number cites nothing');
 assert.ok(m.formulas.has('m2'),'nor a superscript after a unit');
 assert.deepEqual(PSt.unitMarks(MARKED,null).cites,[]);
});

test('the citations of a translation: glued to a word, raised, bracketed; a quantity, a formula, a label or a date is none of them',()=>{
 const unit=PSt.translationUnits(MARKED).find(u=>u.key==='0'),m=PSt.unitMarks(MARKED,unit);
 const show=r=>r.spans.map(s=>r.text.slice(s.start,s.end)+(s.raised?'^':'')+'='+s.numbers.join(','));
 // A translator that glues the numbers to the words: a particle may follow, a counter may not.
 let r=PSt.citeSpans('먼지는 전하를 띤다1. SiO2 알갱이도 소행성2을 거쳐 전하를 주고받는다2–3. \'화산 번개\'2,3를 보라. 약 2배, 3개, 제2장, 그림 2, 1월2일, 60%, 3.5, 2023년, 2D, CO2.',m);
 assert.deepEqual(show(r),['1^=1','2^=2','2–3^=2,3','2,3^=2,3']);
 assert.equal(r.text.indexOf('SiO2')>0,true,'the text is left as it was');
 // A translator that writes superscripts, a space before them: digits raised against their word.
 r=PSt.citeSpans('경향입니다 ²⁻³ 그리고 특성 ¹. 넓이는 5 m² 이고 10⁶ V 이다.',m);
 assert.equal(r.text,'경향입니다2–3 그리고 특성1. 넓이는 5 m² 이고 10⁶ V 이다.','a citation\'s superscript is written as digits, against its word; a unit\'s and an exponent\'s stay');
 assert.deepEqual(show(r),['2–3^=2,3','1^=1']);
 // A bracket stays on the line and is part of the link; a parenthesis only where the original prints one; "ref." too.
 r=PSt.citeSpans('이전 보고 [4]와 (2) 및 ref. 4, 그리고 [9].',m);
 assert.deepEqual(show(r),['[4]=4','4=4'],'[9] names no work of the paragraph, and (2) is a list number here');
 // A number the original does not cite is not a citation, glued or not; a word kept in English needs the original's.
 r=PSt.citeSpans('결과는 표준이다5. pyroxene4 이고 olivine4 이다.',m);
 assert.deepEqual(show(r),['4^=4'],'5 is not cited; pyroxene carried 4 in the original, olivine did not');
 // Several numbers after a space are a citation only where the original raises the same ones.
 r=PSt.citeSpans('주고받는다 2–3. 그리고 크기는 2–3 사이다.',m);
 assert.deepEqual(show(r),['2–3^=2,3'],'the first, after a word; the second is a range of sizes');
 assert.equal(r.text.startsWith('주고받는다2–3.'),true);
 // An original that cites nothing gives no citations.
 assert.deepEqual(PSt.citeSpans('띤다1.',{numbers:new Set(),max:0}),{text:'띤다1.',spans:[]});
 assert.deepEqual(PSt.citeSpans('',m),{text:'',spans:[]});
});
