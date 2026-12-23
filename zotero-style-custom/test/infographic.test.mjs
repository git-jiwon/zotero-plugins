import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
const require=createRequire(import.meta.url);
const IG=require('../src/infographic.js');

const PASSAGE='Variant M7 retained 80 percent activity after 30 min at 95 C; its half-life at 97 C was 4.5 times that of the wild type (n = 1,200 reads).';
// A diagram as an AI draws one (synthetic): an arrowhead and a gradient in defs, the sample, the heat, what is left.
const DIAGRAM='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240"><rect width="480" height="240" fill="#ffffff"/>'+
 '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#334155"/></marker>'+
 '<linearGradient id="heat" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#f87171"/></linearGradient></defs>'+
 '<rect x="40" y="80" width="120" height="80" rx="12" fill="#dbeafe" stroke="#1e3a8a" stroke-width="2"/><text x="100" y="126" text-anchor="middle" font-size="16" fill="#0f172a">M7</text>'+
 '<rect x="180" y="96" width="120" height="48" rx="10" fill="url(#heat)"/><text x="240" y="126" text-anchor="middle" font-size="15" fill="#0f172a">95 C · 30 min</text>'+
 '<line x1="160" y1="120" x2="178" y2="120" stroke="#334155" stroke-width="2.5" marker-end="url(#arrow)"/>'+
 '<line x1="300" y1="120" x2="338" y2="120" stroke="#334155" stroke-width="2.5" marker-end="url(#arrow)"/>'+
 '<circle cx="400" cy="120" r="42" fill="#dcfce7" stroke="#166534" stroke-width="2"/><text x="400" y="126" text-anchor="middle" font-size="18" font-weight="700" fill="#14532d">80%</text></svg>';
const T=s=>({'단서':'Caveat','인포그래픽':'Infographic','흐름':'Steps','핵심 수치':'Key figures','{0}쪽':'p. {0}'}[s]||s);

test('the infographic question carries the passage, its page, the paper and the language, and asks for figures only from the passage',()=>{
 const [system,user]=IG.messages({text:PASSAGE,page:4,context:'Thermal stability limits PCR.',paperTitle:'Thermostable polymerase evolution',language:'Korean'});
 assert.equal(system.role,'system');assert.match(system.content,/Answer with the JSON object and then the <svg> element, and nothing else/);
 assert.equal(user.role,'user');
 assert.match(user.content,/^The paper: "Thermostable polymerase evolution"/);
 assert.match(user.content,/The text around the passage: "Thermal stability limits PCR\."/);
 assert.match(user.content,/The passage \(p\. 4\): "Variant M7 retained/);
 assert.match(user.content,/Write every string in Korean/);
 assert.match(user.content,/"numbers": up to four figures that appear in the passage itself/);
 assert.doesNotMatch(IG.messages({text:'x'})[1].content,/The paper:|around the passage|\(p\./,'nothing is said that is not known');
});

test('the answer is read with or without a fence; a figure whose digits are not in the passage is left out; long phrases are cut at a word; one step is no flow',()=>{
 const raw='Here it is:\n```json\n'+JSON.stringify({title:'M7 survives heat',takeaway:'Kept {80 percent} of its activity.',
  numbers:[{value:'80 percent',label:'activity'},{value:'4.5×',label:'half-life'},{value:'1,200',label:'reads'},{value:'12-fold',label:'invented'},{value:'95',label:'temperature'},{value:'high',label:'no digits'}],
  steps:['Heat'],parts:[{label:'Result',points:['a'.repeat(400),'Second point','Third point']},{label:'',points:['no label']},{label:'Empty',points:[]}],caveat:7})+'\n```\nDone.';
 const g=IG.parse(raw,{source:PASSAGE});
 assert.equal(g.title,'M7 survives heat');assert.equal(g.takeaway,'Kept {80 percent} of its activity.','braces inside a string do not end the object');
 assert.deepEqual(g.numbers.map(n=>n.value),['80 percent','4.5×','1,200','95'],'12-fold is not in it; "high" has no figure; four at most');
 assert.deepEqual(g.steps,[],'one step is no flow');
 assert.equal(g.parts.length,1);assert.equal(g.parts[0].points.length,2,'two points a part');
 assert.ok(g.parts[0].points[0].length<=170&&g.parts[0].points[0].endsWith('…'));
 assert.equal(g.caveat,'7');
 assert.equal(IG.parse('no card here'),null);
 assert.equal(IG.parse('{"title":"Only a title"}'),null,'a title alone is no card');
 assert.equal(IG.parse('{"title":"x","takeaway":"y"'),null,'an unfinished object');
 assert.ok(IG.inPassage('97 C',PASSAGE));assert.equal(IG.inPassage('9',PASSAGE),false,'9 is not 95 or 97');assert.equal(IG.inPassage('4.5',PASSAGE),true);assert.equal(IG.inPassage('4',PASSAGE),false,'4 is not 4.5');
 // Without a source every figure stands.
 assert.equal(IG.parse(raw).numbers.length,4);
});

test('the question asks for the points and then one diagram that shows the passage as a picture: things as shapes, arrows for what happens, a few short labels and no sentences, only the elements a card draws; 다시 그리기 asks for the diagram alone',()=>{
 const user=IG.messages({text:PASSAGE,page:4})[1].content;
 assert.match(user,/First this JSON object:/);assert.match(user,/Then the diagram\./);
 assert.match(user,/the physical things it is about as simple shapes/);
 assert.match(user,/arrows for what moves, changes or causes what/);
 assert.match(user,/before and after, or one condition against another, side by side/);
 assert.match(user,/no title, no sentence, no paragraph and no list in it\. At most eight labels, each at most three words/);
 assert.match(user,/viewBox="0 0 480 H", H from 200 to 360, and a white background/);
 assert.match(user,/Text at font-size 15 or more in a dark colour/);
 assert.match(user,/no style element, no class, no script, no image, no foreignObject, no link, no font-family, no animation/);
 const [system,again]=IG.messages({text:PASSAGE,page:4,language:'Korean',picture:true,about:{title:'M7 survives heat',takeaway:'It keeps its activity.'}});
 assert.match(system.content,/Answer with the <svg> element alone/);
 assert.match(again.content,/The passage \(p\. 4\): "Variant M7 retained/);
 assert.match(again.content,/What it says: "M7 survives heat — It keeps its activity\."/);
 assert.match(again.content,/Write the labels in Korean/);assert.match(again.content,/Draw it afresh/);
 assert.match(again.content,/arrows for what moves/,'the same rules');
 assert.doesNotMatch(again.content,/JSON|"takeaway":/,'the points are not asked for again');
 assert.doesNotMatch(IG.messages({text:PASSAGE,picture:true})[1].content,/What it says/,'nothing is said that is not known');
});

test('the diagram is found after or before the points, with or without a fence, and made again from what a picture needs: no script, link, image, style sheet, handler, outside reference or animation; its own arrowheads and gradients are kept; type too small to read is set larger',()=>{
 const fenced='```json\n'+JSON.stringify({title:'M7 survives heat',takeaway:'Kept {80 percent}.'})+'\n```\n```svg\n'+DIAGRAM+'\n```';
 const a=IG.parse(fenced,{source:PASSAGE});
 assert.equal(a.title,'M7 survives heat');assert.equal(a.takeaway,'Kept {80 percent}.');
 assert.match(a.svg,/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 480 240">/);
 assert.match(a.svg,/<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">/);
 assert.match(a.svg,/<rect x="180" y="96" width="120" height="48" rx="10" fill="url\(#heat\)"><\/rect>/);
 assert.equal((a.svg.match(/marker-end="url\(#arrow\)"/g)||[]).length,2);
 assert.match(a.svg,/<text x="240" y="126" text-anchor="middle" font-size="15" fill="#0f172a">95 C · 30 min<\/text>/);
 const b=IG.parse(DIAGRAM+'\n'+JSON.stringify({title:'Before',takeaway:'The picture first.'}));
 assert.equal(b.title,'Before');assert.equal(b.svg,a.svg,'the same picture wherever it stands');
 const c=IG.parse('<svg viewBox="0 0 480 200"><rect width="10" height="10"/><circle r="2"/><text x="1" y="20">{a}</text></svg>{"title":"T","takeaway":"K"}');
 assert.equal(c.takeaway,'K','a brace in the diagram is never the object\'s');
 const alone=IG.parse(DIAGRAM);
 assert.equal(alone.title,'');assert.equal(alone.svg,a.svg,'a diagram alone is a card');
 const bad='<svg viewBox="0 0 480 240" onload="alert(1)" style="background:url(http://x/y)"><script>alert(1)</script><style>rect{fill:red}</style>'+
  '<foreignObject width="10" height="10"><div>html</div></foreignObject><image href="http://x/y.png" width="10" height="10"/>'+
  '<a href="javascript:alert(1)"><rect x="1" y="1" width="10" height="10"/></a><use href="#b"/><animate attributeName="x" to="9"/>'+
  '<rect id="b" class="k" x="0" y="0" width="480" height="240" fill="url(http://x/#y)" onclick="x()" style="fill:#fff;stroke:url(#nope);stroke-width:2;behavior:url(x)"/>'+
  '<circle cx="5" cy="5" r="2" fill="javascript:alert(1)" transform="translate(1,2) expression(alert(1))"/>'+
  '<path d="M0 0 L10 10" filter="url(#f)" clip-path="url(#c)" mask="url(#m)" marker-end="url(#gone)"/>'+
  '<text x="10" y="20" font-size="6" font-family="Comic Sans">&lt;b&gt;bold&lt;/b&gt; &amp; 1 < 2<tspan dy="4" onmouseover="x()">more</tspan></text>'+
  '<!-- a comment --><![CDATA[<script>x</script>]]><?xml-stylesheet href="x.css"?></svg>';
 const out=IG.sanitize(bad);
 assert.equal(out,'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240"><rect x="0" y="0" width="480" height="240" fill="#fff" stroke-width="2"></rect>'+
  '<circle cx="5" cy="5" r="2"></circle><path d="M0 0 L10 10"></path>'+
  '<text x="10" y="20" font-size="14">&lt;b&gt;bold&lt;/b&gt; &amp; 1 &lt; 2<tspan dy="4">more</tspan></text></svg>');
 const {document}=parseHTML('<html><body><div id="h"></div></body></html>');
 const host=document.getElementById('h');
 IG.render(document,host,{title:'x',takeaway:'',numbers:[],steps:[],parts:[],caveat:'',svg:out},{t:T});
 assert.equal(host.querySelectorAll('script,style,foreignObject,image,a,use,animate,b').length,0,'shapes and words only');
 assert.equal([...host.querySelectorAll('*')].flatMap(n=>[...n.attributes].map(x=>x.name)).filter(n=>/^on|href|^class$/.test(n)&&n!=='class').length,0,'no handler and no link');
 assert.equal(host.querySelector('svg text').textContent,'<b>bold</b> & 1 < 2more','its words as words');
});

test('the card as Markdown, and as a diagram on a white plate with its explanation under it as text: every word set as text, never as markup; the arrowheads of two diagrams never meet',()=>{
 const g=IG.parse(JSON.stringify({title:'M7 survives heat',takeaway:'It keeps its activity.',numbers:[{value:'80 percent',label:'activity'}],steps:['Heat','Hold','Measure'],parts:[{label:'Result',points:['Kept']}],caveat:'One temperature.'})+DIAGRAM);
 assert.equal(IG.toMarkdown(g,{t:T}),'## M7 survives heat\n\n**It keeps its activity.**\n\nKey figures\n- **80 percent** activity\n\nSteps\n1. Heat\n2. Hold\n3. Measure\n\n**Result**\n- Kept\n\nCaveat: One temperature.');
 // For a highlight's memo, the same words without the marks.
 assert.equal(IG.toPlain(g,{t:T}),'M7 survives heat\nIt keeps its activity.\n\nKey figures\n• 80 percent activity\n\nSteps\n1. Heat\n2. Hold\n3. Measure\n\nResult\n• Kept\n\nCaveat: One temperature.');
 assert.equal(IG.toPlain(null),'');
 const {document}=parseHTML('<html><body><div id="h"></div><div id="h2"></div></body></html>');
 const host=document.getElementById('h');host.textContent='old';
 const card=IG.render(document,host,g,{t:T});
 assert.equal(host.children.length,1);assert.equal(card.localName,'figure');assert.equal(card.getAttribute('class'),'sc-ig');
 assert.equal(card.getAttribute('aria-label'),'Infographic');
 assert.deepEqual([...card.children].map(n=>n.getAttribute('class')),['sc-ig-plate','sc-ig-text'],'the picture, then what it shows');
 const svg=card.querySelector('.sc-ig-plate > svg');
 assert.equal(svg.getAttribute('class'),'sc-ig-picture');assert.equal(svg.getAttribute('role'),'img');
 assert.equal(svg.getAttribute('aria-label'),'M7 survives heat');assert.equal(svg.querySelector('title').textContent,'M7 survives heat');
 assert.equal(svg.getAttribute('width'),'100%','as wide as the card');assert.equal(svg.getAttribute('height'),null,'its height from its shape');
 assert.equal(svg.getAttribute('viewBox'),'0 0 480 240');
 assert.deepEqual([...svg.querySelectorAll('text')].map(n=>n.textContent),['M7','95 C · 30 min','80%']);
 const text=card.querySelector('.sc-ig-text');
 assert.equal(text.querySelector('.sc-ig-title').textContent,'M7 survives heat');
 assert.equal(text.querySelector('.sc-ig-takeaway').textContent,'It keeps its activity.');
 assert.equal(text.querySelector('.sc-ig-numbers').getAttribute('aria-label'),'Key figures');
 assert.deepEqual([...text.querySelectorAll('.sc-ig-num')].map(n=>[n.querySelector('.sc-ig-num-value').textContent,n.querySelector('.sc-ig-num-label').textContent]),[['80 percent','activity']]);
 assert.equal(text.querySelector('.sc-ig-head').textContent,'Steps');
 assert.deepEqual([...text.querySelectorAll('.sc-ig-steps li')].map(n=>n.textContent),['Heat','Hold','Measure']);
 assert.deepEqual([...text.querySelectorAll('.sc-ig-part')].map(n=>[n.querySelector('.sc-ig-part-name').textContent,[...n.querySelectorAll('li')].map(l=>l.textContent)]),[['Result',['Kept']]]);
 assert.equal(text.querySelector('.sc-ig-caveat').textContent,'Caveat One temperature.');
 // Two diagrams on one page keep their own arrowheads and gradients.
 const other=IG.render(document,document.getElementById('h2'),g,{t:T});
 const ids=[card,other].map(c=>c.querySelector('marker').getAttribute('id'));
 assert.notEqual(ids[0],ids[1]);
 [card,other].forEach((c,i)=>{
  assert.ok(ids[i].endsWith('arrow'));
  assert.deepEqual([...c.querySelectorAll('line')].map(l=>l.getAttribute('marker-end')),[`url(#${ids[i]})`,`url(#${ids[i]})`]);
  assert.equal(c.querySelector('rect[fill^="url("]').getAttribute('fill'),`url(#${c.querySelector('linearGradient').getAttribute('id')})`);
 });
 // An AI that writes markup in the explanation gets it shown as text; without a diagram there is no plate.
 const sly=IG.parse(JSON.stringify({title:'<img src=x onerror=alert(1)>',takeaway:'<b>bold</b>'}));
 IG.render(document,host,sly,{t:T});
 assert.equal(host.querySelectorAll('img,b').length,0);
 assert.equal(host.querySelector('.sc-ig-title').textContent,'<img src=x onerror=alert(1)>');
 assert.equal(host.querySelector('.sc-ig-plate'),null,'no plate without a diagram');
 // While the diagram is asked for again the plate says so.
 IG.render(document,host,g,{t:s=>s,drawing:true});
 assert.equal(host.querySelector('.sc-ig-plate').getAttribute('data-drawing'),'true');
 assert.equal(host.querySelector('.sc-ig-wait').textContent,'그림을 그리는 중…');assert.equal(host.querySelector('svg'),null);
 assert.equal(host.querySelector('.sc-ig-title').textContent,'M7 survives heat','the explanation stays');
 assert.equal(IG.render(document,host,null),null);assert.equal(host.children.length,0);
});

test('the copy is the diagram drawn wide on white with what it is, its page and the paper under it, as a PNG; a card without a diagram has none',async()=>{
 const g=IG.parse(JSON.stringify({title:'M7 survives heat',takeaway:'It keeps its activity.'})+DIAGRAM);
 const {document}=parseHTML('<html><body></body></html>');
 assert.equal(await IG.toPNG(document,g),'','no image where the document cannot draw one');
 const made=[],drawn=[],said=[];
 const canvas=()=>({width:0,height:0,getContext:()=>({font:'',fillStyle:'',measureText:s=>({width:String(s).length*7}),scale(){},fillRect(){},fillText:(s,x,y)=>said.push([s,x,y]),drawImage:(img,x,y,w,h)=>drawn.push([img.src.slice(0,24),w,h])}),toDataURL:()=>'data:image/png;base64,iVBORw0KGgo='});
 const view={XMLSerializer:class{serializeToString(n){made.push(n.outerHTML);return n.outerHTML;}},Image:class{set src(v){this.s=v;setImmediate(()=>this.onload&&this.onload());}get src(){return this.s;}}};
 const doc=new Proxy(document,{get:(o,k)=>k==='createElementNS'?(ns,tag)=>tag==='canvas'?canvas():o.createElementNS(ns,tag):k==='defaultView'?view:typeof o[k]==='function'?o[k].bind(o):o[k]});
 const url=await IG.toPNG(doc,g,{page:4,source:'Thermostable polymerase evolution',t:T});
 assert.equal(url,'data:image/png;base64,iVBORw0KGgo=');
 assert.deepEqual(drawn,[['data:image/svg+xml;chars',960,480]],'960 wide, as tall as its shape');
 const {document:back}=parseHTML('<html><body>'+made[0]+'</body></html>');
 const svg=back.querySelector('svg');
 assert.equal(svg.getAttribute('width'),'960');assert.equal(svg.getAttribute('height'),'480');
 const white=svg.children[0];
 assert.deepEqual(['x','y','width','height','fill'].map(k=>white.getAttribute(k)),['0','0','480','240','#ffffff'],'on white');
 assert.equal(svg.querySelectorAll('script,image,foreignObject').length,0);
 assert.deepEqual(said.map(x=>x[0]),['M7 survives heat','p. 4 · Thermostable polymerase evolution'],'what it is, then where it is from');
 assert.equal(await IG.toPNG(doc,IG.parse(JSON.stringify({title:'x',takeaway:'y'}))),'','a card without a diagram has no image');
});

test('a card kept without a diagram shows its explanation; a kept diagram is made again from what is allowed, as a new answer is; one too big, unfinished, without a viewBox or with too little to see is dropped',()=>{
 const old={title:'Old card',takeaway:'Kept without a diagram.',numbers:[],steps:[],parts:[],caveat:''};
 const g=IG.normalize(old);assert.equal(g.svg,'');assert.equal(g.title,'Old card');
 const shapes='<rect width="9" height="9"/><circle r="3"/><line x2="9"/>';
 assert.equal(IG.normalize({...old,svg:'<svg viewBox="0 0 480 240"><script>alert(1)</script>'+shapes+'</svg>'}).svg,
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240"><rect width="9" height="9"></rect><circle r="3"></circle><line x2="9"></line></svg>');
 assert.ok(IG.normalize({svg:'<svg viewBox="0 0 480 240">'+shapes+'</svg>'}).svg,'a diagram alone is a card');
 assert.equal(IG.normalize({svg:'<svg viewBox="0 0 480 240"><text>only words</text></svg>'}),null,'too little to see is no card');
 assert.equal(IG.normalize(null),null);assert.equal(IG.normalize([]),null);
 assert.equal(IG.sanitize('<svg viewBox="0 0 480 240">'+'<rect width="1" height="1"/>'.repeat(700)+'</svg>'),'','more than a card holds');
 assert.equal(IG.pictureOf('Here: <svg viewBox="0 0 480 240">'+shapes),'','an unfinished diagram');
 assert.equal(IG.sanitize('<svg>'+shapes+'</svg>'),'','no viewBox and no size');
 assert.match(IG.sanitize('<svg width="300" height="150">'+shapes+'</svg>'),/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 300 150">/,'a viewBox from its size');
 assert.equal(IG.sanitize('<svg viewBox="0 0 99999 10">'+shapes+'</svg>'),'','a viewBox no card draws');
 assert.match(IG.sanitize('<svg viewBox="0 0 480 240">'+shapes+'<text>'+'w'.repeat(200)+'</text></svg>'),/<text>w{79}…<\/text>/,'a label too long ends in …');
 assert.equal(IG.sanitize(42),'');assert.equal(IG.sanitize(''),'');
 assert.equal(IG.pictureOf('Here it is:\n```svg\n'+DIAGRAM+'\n```'),IG.sanitize(DIAGRAM),'the diagram of an answer that is one alone');
 assert.equal(IG.pictureOf('Sorry, I cannot draw that.'),'');
});
