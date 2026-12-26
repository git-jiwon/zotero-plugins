import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseHTML} from 'linkedom';

/* The real cascade of content/reader-assist.css after Zotero 9.0.6's reader.css button reset, evaluated for the
   buttons that sit on a dark pill, in the reader's light and dark themes (values copied from reader.css 9.0.6). */
const THEMES={
 light:{'--fill-primary':'rgba(0,0,0,0.8509803922)','--color-background':'#fff','--color-sidepane':'#f2f2f2','--color-border':'rgba(0,0,0,0.1490196078)','--fill-quinary':'rgba(0,0,0,0.0509803922)','--fill-quarternary':'rgba(0,0,0,0.1019607843)','--accent-blue':'#4072e5','--accent-red':'#db2c3a'},
 dark:{'--fill-primary':'rgba(255,255,255,0.8980392157)','--color-background':'#1e1e1e','--color-sidepane':'#303030','--color-border':'rgba(255,255,255,0.1803921569)','--fill-quinary':'rgba(255,255,255,0.0588235294)','--fill-quarternary':'rgba(255,255,255,0.1215686275)','--accent-blue':'#4072e5','--accent-red':'rgba(219,44,58,0.8980392157)'}
};
// Zotero's reader.css: button{all:unset;...;color:inherit}
const READER_RESET='button{color:inherit;background:none}';
function rules(css){
 const out=[];let order=0;
 const body=css.replace(/\/\*[\s\S]*?\*\//g,'');
 for(const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
  const decls={};for(const d of m[2].split(';')){const i=d.indexOf(':');if(i>0)decls[d.slice(0,i).trim()]=d.slice(i+1).trim();}
  for(const sel of m[1].split(',').map(x=>x.trim()).filter(Boolean))out.push({sel,decls,order:order++});
 }
 return out;
}
function specificity(sel){
 let s=sel.replace(/:where\([^)]*\)/g,'');
 const not=[...s.matchAll(/:not\(([^)]*)\)/g)].map(m=>m[1]);s=s.replace(/:not\([^)]*\)/g,'');
 const ids=(s.match(/#[\w-]+/g)||[]).length,cls=(s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g)||[]).length,types=(s.replace(/\[[^\]]*\]/g,'').match(/(^|[\s>+~])[a-z][\w-]*/gi)||[]).length;
 const extra=not.map(specificity).reduce((a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],[0,0,0]);
 return [ids+extra[0],cls+extra[1],types+extra[2]];
}
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2];
function winner(el,prop,all){
 let best=null;
 for(const r of all){if(!(prop in r.decls))continue;let ok=false;try{ok=el.matches(r.sel);}catch(_){ok=false;}if(!ok)continue;
  const sp=specificity(r.sel);if(!best||cmp(sp,best.sp)>0||cmp(sp,best.sp)===0&&r.order>best.order)best={sp,order:r.order,value:r.decls[prop],sel:r.sel};}
 return best;
}
const parseColor=v=>{v=v.trim();if(v==='transparent')return [0,0,0,0];let m=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);if(m){let h=m[1];if(h.length===3)h=[...h].map(c=>c+c).join('');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)).concat(1);}
 m=/^rgba?\(([^)]*)\)$/.exec(v);if(m){const p=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return [p[0],p[1],p[2],p[3]??1];}return null;};
function resolve(value,vars,root){
 let v=value;
 for(let i=0;i<10&&/var\(/.test(v);i++)v=v.replace(/var\((--[\w-]+)(?:,([^()]*(?:\([^()]*\))?[^()]*))?\)/,(m,name,fb)=>vars[name]??root[name]??(fb||'').trim());
 return v;
}
const lum=([r,g,b])=>{const c=[r,g,b].map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];};
const over=(top,under)=>[0,1,2].map(i=>top[i]*top[3]+under[i]*(1-top[3])).concat(1);
const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};

const css=fs.readFileSync(new URL('../content/reader-assist.css',import.meta.url),'utf8');
const all=rules(READER_RESET+'\n'+css);
const panelVars=Object.fromEntries(Object.entries(rules(css).find(r=>r.sel==='.sc-ra').decls).filter(([k])=>k.startsWith('--')));
const {document}=parseHTML(`<aside class="sc-ra"><div class="sc-ra-main"><section class="sc-ra-card">
 <button class="sc-ra-btn sc-ra-play" id="play">x</button><button class="sc-ra-btn sc-ra-primary" id="primary">x</button>
 <button class="sc-ra-btn sc-ra-send" id="send">x</button><button class="sc-ra-btn sc-ra-icon" id="icon">x</button>
 <div class="sc-ra-seg"><button class="sc-ra-seg-btn" aria-pressed="true" id="seg">x</button></div>
 <nav class="sc-ra-tabs"><button class="sc-ra-tab" role="tab" aria-selected="true" id="tab">x</button></nav></section></div></aside>`);

for(const [scheme,root] of Object.entries(THEMES)){
 test(`${scheme}: text and icons on the dark pills keep 4.5:1 through the real cascade`,()=>{
  const vars={};for(const [k,v] of Object.entries(panelVars))vars[k]=resolve(v,vars,root);
  const card=parseColor(resolve('var(--sc-card)',vars,root));
  for(const id of ['play','primary','send','seg','tab']){
   const el=document.getElementById(id);
   const color=winner(el,'color',all),bg=winner(el,'background',all);
   assert.ok(color,`${id} has a colour`);assert.ok(bg,`${id} has a background`);
   assert.doesNotMatch(color.sel,/^\.sc-ra button$/,`${id}: the reset must not win`);
   const fg=parseColor(resolve(color.value,vars,root)),back=over(parseColor(resolve(bg.value,vars,root)),card);
   const r=ratio(over(fg,back),back);
   assert.ok(r>=4.5,`${scheme} ${id}: ${r.toFixed(2)}:1 (${color.sel} → ${color.value} on ${bg.value})`);
  }
 });
}
/* color-mix(in srgb, A p%, B) as it is drawn: mixed with each colour's own alpha counted in, one mix inside another too. */
function shade(value){
 const v=value.trim();if(!v.startsWith('color-mix('))return parseColor(v);
 const parts=[''];let depth=0;for(const ch of v.slice('color-mix('.length,-1)){if(ch==='(')depth++;if(ch===')')depth--;if(ch===','&&!depth)parts.push('');else parts[parts.length-1]+=ch;}
 const [,first,share]=/^(.*?)\s+([\d.]+)%$/.exec(parts[1].trim()),p=Number(share)/100,a=shade(first),b=shade(parts[2]),alpha=a[3]*p+b[3]*(1-p);
 return alpha?[0,1,2].map(i=>(a[i]*a[3]*p+b[i]*b[3]*(1-p))/alpha).concat(alpha):[0,0,0,0];
}
for(const [scheme,root] of Object.entries(THEMES)){
 test(`${scheme}: 이 논문만 keeps its words at 4.5:1 pressed or not, under the pointer too, and pressed is another colour`,()=>{
  const vars={};for(const [k,v] of Object.entries(panelVars))vars[k]=resolve(v,vars,root);
  const card=parseColor(resolve('var(--sc-card)',vars,root)),of=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{}),paint=v=>shade(resolve(v,vars,root));
  const rest=of('.sc-ra-only'),on=of('.sc-ra-only[aria-pressed="true"]'),seen={};
  for(const [name,look] of [['off',rest],['off, pointer',{...rest,...of('.sc-ra-only:hover')}],['on',on],['on, pointer',{...on,...of('.sc-ra-only[aria-pressed="true"]:hover')}]]){
   const back=over(paint(look.background),card),r=ratio(over(paint(look.color),back),back);seen[name]=back.map(Math.round).join();
   assert.ok(r>=4.5,`${scheme} ${name}: ${r.toFixed(2)}:1`);
  }
  assert.equal(new Set(Object.values(seen)).size,4,JSON.stringify(seen));
 });
}
for(const [scheme,root] of Object.entries(THEMES)){
 test(`${scheme}: the pencil and the trash under a question are seen at 4.5:1 without the pointer, and each is a target of 24px or more`,()=>{
  const vars={};for(const [k,v] of Object.entries(panelVars))vars[k]=resolve(v,vars,root);
  const card=parseColor(resolve('var(--sc-card)',vars,root)),of=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{}),icon=of('.sc-ra-ask-actions .sc-ra-icon');
  const r=ratio(over(shade(resolve(icon.color,vars,root)),card),card);assert.ok(r>=4.5,`${scheme}: ${r.toFixed(2)}:1`);
  for(const side of ['width','height'])assert.ok(Number.parseFloat(icon[side])>=24,side);
  assert.equal(icon.opacity,undefined,'not faded until the pointer comes');assert.equal(of('.sc-ra-ask-actions')['align-self'],'flex-end','at the end of its question');
 });
}
test('a question reads as it was typed, and opened to be put right it is the question box\'s own card with its ring',()=>{
 const of=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 assert.equal(of('.sc-ra-msg-user .sc-ra-md')['white-space'],'pre-wrap','a line broken with Shift+Enter stays broken');
 const box=of('.sc-ra-edit[data-edit="question"]'),ring=of('.sc-ra-edit[data-edit="question"]:focus-within'),composer=of('.sc-ra-askbar .sc-ra-composer:focus-within');
 assert.equal(box['border-radius'],of('.sc-ra-askbar .sc-ra-composer')['border-radius']);assert.equal(ring['box-shadow'],composer['box-shadow']);assert.equal(ring['border-color'],composer['border-color']);
 assert.equal(of('.sc-ra-edit[data-edit="question"] .sc-ra-edit-box:focus')['box-shadow'],'none','one ring, the card\'s');
});
test('the button reset has no class weight',()=>{
 // :where() keeps the reset at zero specificity, so every .sc-ra-* rule after it still wins. The
 // figure window and the translation column take the same reset, the same weightless way.
 assert.match(css,/:where\(\.sc-ra,\.sc-tc,\.sc-fig\) button\{/);
 for(const root of ['sc-ra','sc-tc','sc-fig'])assert.doesNotMatch(css,new RegExp('(^|\\})\\s*\\.'+root+' button\\{'),root);
});

test('one set of spacing tokens: card padding, the gap between blocks, the gap between rows; one pill corner, and the selection popup\'s menu lines take the corner of Zotero\'s own popup',async()=>{
 const vars=rules(css).find(r=>r.sel==='.sc-ra').decls;
 for(const name of ['--sc-pad','--sc-gap','--sc-row-gap','--sc-radius-btn'])assert.ok(vars[name],name+' is defined');
 const decl=(sel,prop)=>{const r=rules(css).filter(x=>x.sel===sel&&prop in x.decls).at(-1);return r&&r.decls[prop];};
 // A card is a flat block ruled off below, its words in line with the pane's own edge: the padding is above and below.
 assert.equal(decl('.sc-ra-card','padding'),'var(--sc-pad) 0','.sc-ra-card padding');
 for(const sel of ['.sc-ra-main','.sc-ra-body'])assert.equal(decl(sel,'gap'),'var(--sc-gap)',sel+' gap');
 assert.equal(decl('.sc-ra-pane','gap'),'0','the blocks of a tab meet at their rule lines');
 for(const sel of ['.sc-ra-card','.sc-ra-messages','.sc-ra-chips'])assert.equal(decl(sel,'gap'),'var(--sc-row-gap)',sel+' gap');
 for(const sel of ['.sc-ra-play','.sc-ra-primary','.sc-ra-secondary','.sc-ra-link','.sc-ra-chip'])assert.equal(decl(sel,'border-radius'),'var(--sc-radius-btn)',sel+' corners');
 const RA=(await import('../src/reader-assist.js')).default;
 assert.equal(RA.BUTTON_RADIUS,vars['--sc-radius-btn'],'the pill corner is one value, in the sheet and the code');
 // The selection popup is a menu, one line a tool; its lines round as Zotero's popup does (6px), its key caps less.
 const src=fs.readFileSync(new URL('../src/reader-assist.js',import.meta.url),'utf8');
 assert.match(src,/const MI_STYLE='[^']*border-radius:6px;/);
 assert.match(src,/k\.style\.cssText='[^']*border-radius:4px;/);
});

/* The caret used to blink above the middle of the question box: it was 44px tall around a single ~16px line.
   One line plus its padding and borders must come to exactly the height of the send button next to it, so that
   an empty box is one centred line. */
test('an empty question box is exactly one centred line, the height of the send button',()=>{
 const decls=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 const input=decls('.sc-ra-input'),send=decls('.sc-ra-send');
 const px=v=>{const m=/(-?[\d.]+)px/.exec(String(v||''));return m?Number(m[1]):NaN;};
 const line=px(input['line-height']);
 const padBlock=px(String(input.padding).split(/\s+/)[0]);
 const border=px(input.border);
 const min=px(input['min-height']);
 for(const [name,v] of [['line-height',line],['padding',padBlock],['border',border],['min-height',min]])
  assert.ok(Number.isFinite(v),`.sc-ra-input needs a pixel ${name}, got ${input[name==='padding'?'padding':name]}`);
 assert.equal(line+padBlock*2+border*2,min,'one line plus padding and borders must equal min-height');
 assert.equal(min,px(send.height),'the question box and the send button are the same height');
 assert.ok(line>=16,'the line stays readable for Korean text');
 assert.ok(px(input['max-height'])>min,'the box still grows past one line');
 /* The font shorthand resets line-height, so a line-height written before it never applies. */
 const block=/\.sc-ra-input\{([^}]*)\}/.exec(css)[1];
 assert.ok(block.indexOf('line-height')>block.indexOf('font:'),'line-height must come after the font shorthand');
});

/* The composer sat at the bottom of a scroller, under the summary card and a 340px message list, so typing a
   question began with a scroll past everything; and two scrollers were nested with nothing to say which one the
   wheel belonged to. One scroller, the panel's own, holds the cards and the conversation, and the box is
   under it, at the foot of the panel, where it is in reach whatever is scrolled above it. */
test('the question box is at the foot of the panel under its one scroller, a card of its own, and its model menu opens upward',()=>{
 const decls=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 const body=decls('.sc-ra-body'),bar=decls('.sc-ra-askbar'),list=decls('.sc-ra-messages');
 assert.equal(body.overflow,'auto','the panel\'s body is the scroller');
 assert.match(String(body.flex),/^1\b/,'and takes the height the box leaves');
 assert.equal(bar.flex,'none','the box keeps its height, under the scroller');
 assert.equal(list['max-height'],undefined,'the conversation has no box of its own');
 assert.equal(list.overflow,undefined,'and no second scroller to catch the wheel');
 assert.equal(rules(css).some(r=>r.sel==='.sc-ra-foot'),false,'the old sticky foot is gone');
 // The box is a white card with its own ring; the words inside have no second border.
 const box=decls('.sc-ra-askbar .sc-ra-composer'),words=decls('.sc-ra-askbar .sc-ra-input'),ring=decls('.sc-ra-askbar .sc-ra-composer:focus-within');
 assert.equal(box.background,'var(--sc-card)');assert.match(String(box.border),/^1px solid var\(--sc-line\)$/);
 assert.equal(box['flex-direction'],'column','the words, then the bar with the model and Send');
 assert.equal(words.border,'0');assert.equal(words.background,'transparent');
 assert.match(String(ring['box-shadow']),/^0 0 0 2px /,'focus shows on the card');
 assert.equal(ring['border-color'],'var(--sc-link)');
 assert.equal(decls('.sc-ra-askbar .sc-ra-input:focus')['box-shadow'],'none','and not twice');
 const px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 // The model at the left gives way in a narrow panel; 이 논문만 and Send keep their width at the far end.
 const only=decls('.sc-ra-only'),pressed=decls('.sc-ra-only[aria-pressed="true"]');
 assert.equal(only['margin-inline-start'],'auto','이 논문만 and Send at the far end of the bar');
 assert.equal(only.flex,'none');assert.equal(decls('.sc-ra-askbar .sc-ra-send').flex,'none');assert.equal(decls('.sc-ra-model')['min-width'],'0');
 assert.equal(only.height,decls('.sc-ra-pill').height,'as tall as the model button');assert.equal(only.background,decls('.sc-ra-pill').background,'and, not pressed, its grey');
 assert.deepEqual(Object.keys(pressed).sort(),['background','color'],'a press changes its colours and not its size, so nothing beside it moves');
 assert.ok(px(decls('.sc-ra-askbar .sc-ra-hint')['font-size']||decls('.sc-ra-hint')['font-size'])>=11,'what Enter does, at a readable size');
 // At the foot of the panel the model menu opens upward, over the box.
 const menu=decls('.sc-ra-model .sc-ra-menu');
 assert.equal(menu.top,'auto');assert.match(String(menu.bottom),/^calc\(100% \+ \d+px\)$/);
 assert.ok(px(decls('.sc-ra-menu-head')['font-size'])>=11);
 // The room after the conversation takes its own height and no more: the tab has no gap between its parts, so the question
 // comes to the same place whether the room was there before it or not.
 assert.equal(decls('.sc-ra-pane').gap,'0');assert.deepEqual(decls('.sc-ra-chat-room'),{flex:'none'});
 // The line over the box that an answer is being written: its dot keeps still for those who ask for less motion.
 assert.match(css,/@media \(prefers-reduced-motion:reduce\)\{\.sc-ra-busy-dot\{animation:none\}\}/);
});

test('the AI tab\'s rows fold on their names: a folded row is its name line alone, its chevron turned and its icons gone, the name line plain (no fill), and the turn still for a reader who asks for less motion',()=>{
 const decls=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 assert.match(css,/\[data-section\]\[data-folded="true"\]>:not\(\.sc-ra-card-head\)\{display:none !important\}/);
 const name=decls('.sc-ra-h3 .sc-ra-fold-btn');
 assert.equal(name.background,'transparent');assert.equal(name['border-radius'],'0','a line of the list, not a button on it');
 assert.ok(Number.parseFloat(name.height)>=22,'a target big enough to hit');
 assert.equal(decls('[data-section][data-folded="true"] .sc-ra-fold-btn svg').transform,'rotate(-90deg)');
 assert.equal(decls('[data-section][data-folded="true"] .sc-ra-actions .sc-ra-icon').display,'none','a folded row shows no copy or save');
 assert.match(css,/@media \(prefers-reduced-motion:reduce\)\{\.sc-ra-fold-btn svg\{transition:none\}\}/);
 // No 더 보기 over a fade: a row holds its whole text.
 assert.equal(rules(css).some(r=>/\.sc-ra-clamp|data-clamp/.test(r.sel)),false);
});

test('the question box has a focus ring that can be seen, and what Enter does is written at a readable size',()=>{
 const decls=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 const input=decls('.sc-ra-input'),focus=decls('.sc-ra-input:focus'),hint=decls('.sc-ra-hint');
 assert.equal(input.outline,'none','the default outline is off for a box with 14px corners');
 assert.match(String(focus['box-shadow']),/^0 0 0 2px /,'so the ring is drawn as a 2px shadow, not a border tint');
 assert.equal(focus['border-color'],'var(--sc-link)','and the border takes the accent');
 const px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 assert.ok(px(hint['font-size'])>=11,'the hint is at least 11px, like every other text in the panel');
 assert.equal(hint['padding-inline-start'],'11px','lined up with the text inside the box (10px padding + 1px border)');
});

test('every top-level overlay respects its own hidden attribute (display:none !important)',()=>{
 /* Each top-level overlay sets display:flex (specificity 0,1,0), which overrides Gecko's UA [hidden]{display:none}.
    Without .sc-xxx[hidden]{display:none !important}, closed modals (lightbox, pin drawer, citation popover,
    left navigator rail) render on top of every PDF tab at startup. */
 const allRules=rules(css);
 for(const cls of ['sc-ra','sc-fig','sc-pin','sc-lb','sc-cite-pop','sc-ra-inline']){
  const hideRule=allRules.find(r=>r.sel===`.${cls}[hidden]`&&/^none\s*!important$/i.test(String(r.decls.display||'')));
  assert.ok(hideRule,`.${cls}[hidden] must declare display:none !important`);
 }
});

test('the answer card and the region layer carry the panel\'s variables, readable sizes and no black fill; the layer sits under the panel',()=>{
 // `decl`: a property of a selector wherever it is declared (the selector is also in the shared lists: variables, reduced motion).
 const all=rules(css),px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 const declsOf=sel=>Object.assign({},...all.filter(r=>r.sel===sel&&!('--sc-card' in r.decls)).map(r=>r.decls)),decl=(sel,prop)=>declsOf(sel)[prop];
 const vars=all.filter(r=>'--sc-card' in r.decls).map(r=>r.sel);
 assert.ok(vars.includes('.sc-ra-inline')&&vars.includes('.sc-ra-snip'),'without the variables every colour in the card is empty');
 assert.equal(all.find(r=>'--sc-card' in r.decls).sel,'.sc-ra','the panel is still the first to define them');
 for(const sel of ['.sc-ra-inline-title','.sc-ra-inline-where','.sc-ra-inline-quote','.sc-ra-inline-msg','.sc-ra-snip-hint'])assert.ok(px(decl(sel,'font-size'))>=11,sel+' is at least 11px');
 // A soft grey block for what is quoted and for the reader's own turn: no black fill, no bar along a rounded edge.
 for(const sel of ['.sc-ra-inline-quote','.sc-ra-inline-user']){
  assert.match(decl(sel,'background'),/^var\(--sc-soft2?\)$/,sel);
  assert.ok(!Object.keys(declsOf(sel)).some(k=>/^border-(inline-start|left|inline-end|right)/.test(k)),sel+' has no edge bar');
 }
 assert.equal(decl('.sc-ra-inline','background'),'var(--sc-card)');
 // Over the paper, under the rail (19) and the panel (20), which stay in reach; the card is over all three.
 assert.ok(Number(decl('.sc-ra-snip','z-index'))<19);assert.ok(Number(decl('.sc-ra-inline','z-index'))>20);
 assert.equal(decl('.sc-ra-snip','top'),'41px','below the reader\'s own toolbar');
 assert.equal(decl('.sc-ra-inline','animation'),'none','still under reduced motion');
 // The buttons of the card take the panel's reset: the reader's own button rule would otherwise unset them.
 assert.match(css,/:where\([^)]*\.sc-ra-inline[^)]*\) button\{/);
});

test('the menu of selected words: the panel\'s variables and button reset, over whatever its words are in, readable, white and without an edge bar; the words it is for can be selected, a page number among them too',()=>{
 const own=rules(css),px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 const decls=sel=>Object.assign({},...own.filter(r=>r.sel===sel&&!('--sc-card' in r.decls)).map(r=>r.decls));
 assert.ok(own.some(r=>r.sel==='.sc-tm'&&'--sc-card' in r.decls),'without the variables every colour in it is empty');
 assert.match(css,/:where\([^)]*\.sc-tm[^)]*\) button\{/);
 const menu=decls('.sc-tm');assert.equal(menu.position,'fixed');assert.equal(menu.background,'var(--sc-card)');
 for(const sel of ['.sc-ra','.sc-tc','.sc-ra-inline'])assert.ok(Number(menu['z-index'])>Number(decls(sel)['z-index']),'over '+sel);
 assert.ok(!Object.keys(menu).some(k=>/^border-(inline-start|left|inline-end|right)$/.test(k)));
 assert.ok(px(decls('.sc-tm-about')['font-size'])>=11);
 for(const sel of ['.sc-ra-md','.sc-ra-md .sc-ra-cite','.sc-tc-body','.sc-st-terms'])assert.equal(decls(sel)['user-select'],'text',sel);
});

test('the tabs go down a 48 px rail of icons, their names in the tooltip, across the strip at the foot an icon over its name; a count on the icon\'s corner; the study tabs use the panel\'s tokens, no black fill, no edge bar, and no class without a rule',()=>{
 const all=rules(css),px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 const declsOf=sel=>Object.assign({},...all.filter(r=>r.sel===sel).map(r=>r.decls)),decl=(sel,prop)=>declsOf(sel)[prop];
 assert.equal(decl('.sc-ra-rail','flex-direction'),'column');assert.equal(px(decl('.sc-ra-rail','width')),48,'as wide as RAIL_WIDTH');
 assert.equal(decl('.sc-ra-tabs','flex-direction'),'column','the tabs go down the rail');
 assert.equal(decl('.sc-ra-tab','flex-direction'),'column','the icon over its label, where a label shows');
 assert.ok(px(decl('.sc-ra-tab','font-size'))>=11);
 assert.equal(decl('.sc-ra[data-collapsed="true"] .sc-ra-main','display'),'none','folding leaves the rail');
 // Down the panel's edge the names go, as on a compact rail; the target stays big enough to hit, and the name
 // stays in aria-label and the tooltip. Across the strip at the foot, the names show where they fit.
 assert.equal(decl('.sc-ra:not([data-dock="bottom"]) .sc-ra-tab-text','display'),'none');
 assert.equal(decl('.sc-ra-rail[data-compact] .sc-ra-tab-text','display'),'none');
 assert.ok(px(decl('.sc-ra-rail[data-compact] .sc-ra-tab','min-height'))>=22);
 // The count sits on the icon's corner, half off it; in the strip it stands beside the name.
 assert.equal(decl('.sc-ra-tab .sc-ra-badge','position'),'absolute');assert.ok(px(decl('.sc-ra-badge','font-size'))>=11);
 assert.equal(decl('.sc-ra[data-dock="bottom"] .sc-ra-tab .sc-ra-badge','position'),'static');
 assert.ok(!all.some(r=>/data-compact="tight"/.test(r.sel)),'one compact state: no rule brings a label back');
 assert.doesNotMatch(css,/@container|container-type/,'decided by measuring the rail (fitTabs), not by a size the stylesheet guesses');
 // The pill slides down the rail.
 assert.match(String(decl('.sc-ra-tabs .sc-ra-ind','transform')),/translateY\(var\(--sc-ind-y/);
 // The reading tools' tiles are gone (their switches are in the panel's ⋯), and their rules with them.
 assert.equal(all.some(r=>/\.sc-ra-tool\b|\.sc-ra-tool-/.test(r.sel)),false);
 const study=all.filter(r=>/\.sc-st-/.test(r.sel));
 assert.ok(study.length>60);
 for(const r of study){
  if(r.decls['font-size'])assert.ok(px(r.decls['font-size'])>=11,r.sel+' is at least 11px');
  assert.ok(!Object.keys(r.decls).some(k=>/^border-(inline-start|left|inline-end|right)(-|$)/.test(k)),r.sel+' has no bar along an edge');
  for(const k of ['background','background-color','color'])assert.doesNotMatch(String(r.decls[k]||''),/#000(?:000)?\b|\bblack\b|rgb\(0, ?0, ?0\)/,r.sel+' '+k+' is not black');
 }
 // The chosen one is the raised white pill, as everywhere in the panel.
 for(const sel of ['.sc-st-cat[aria-pressed="true"]','.sc-st-color[aria-pressed="true"]']){assert.equal(decl(sel,'background'),'var(--sc-sel)');assert.equal(decl(sel,'box-shadow'),'var(--sc-sel-shadow)');}
 // A chip made by the panel's button() also carries .sc-ra-btn: its rule has to come after that one to win.
 const order=sel=>all.find(r=>r.sel===sel).order;
 assert.ok(order('.sc-st-chip')>order('.sc-ra-btn'));assert.ok(order('.sc-st-cat')>order('.sc-ra-btn'));
 assert.ok(px(decl('.sc-st-chip','height'))>=22&&px(decl('.sc-st-choice','min-height'))>=22&&px(decl('.sc-st-quote','min-height'))>=22,'targets of at least 22px');
 // What the reader types and reads can be selected; an answered choice is not greyed out by the disabled rule.
 for(const sel of ['.sc-st-note','.sc-st-comment','.sc-st-terms'])assert.equal(decl(sel,'user-select'),'text',sel);
 assert.equal(decl('.sc-ra .sc-st-choice:disabled','opacity'),'1');
 assert.equal(decl('.sc-st-note:empty::before','content'),'attr(data-placeholder)');
 // Every class the study tabs put on a node has a rule, or is one of the names kept only to find the node by.
 const defined=new Set([...css.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/\.(sc-[\w-]+)/g)].map(m=>m[1]));
 const source=fs.readFileSync(new URL('../src/reader-study.js',import.meta.url),'utf8'),used=new Set();
 for(const m of source.matchAll(/'class':'([^']+)'|cls:'([^']+)'/g))for(const c of String(m[1]||m[2]).split(/\s+/))if(c)used.add(c);
 assert.ok(used.size>60);
 const HOOKS=['sc-st-auto','sc-st-listcard','sc-st-notecard','sc-st-quizcard','sc-st-result','sc-st-question','sc-st-brief','sc-st-brief-body','sc-ra-btn-text'];
 assert.deepEqual([...used].filter(c=>!defined.has(c)&&!HOOKS.includes(c)),[]);
 assert.deepEqual([...defined].filter(c=>c.startsWith('sc-st-')&&!source.includes(c)&&!fs.readFileSync(new URL('../src/reader-assist.js',import.meta.url),'utf8').includes(c)),[],'no rule for a class nothing uses');
 /* The words beside the folded rail: a small white card with the panel's colours (it is outside the panel, so it
    carries the variables itself), readable, over the panel, never in the pointer's way, no bar along an edge. */
 const vars=all.filter(r=>'--sc-card' in r.decls).map(r=>r.sel);
 assert.ok(vars.includes('.sc-ra-railnote'),'without the variables its colours are empty');
 const note=Object.assign({},...all.filter(r=>r.sel==='.sc-ra-railnote'&&!('--sc-card' in r.decls)).map(r=>r.decls));
 assert.equal(note.position,'fixed');assert.equal(note.background,'var(--sc-card)');assert.equal(note.color,'var(--sc-ink)');
 assert.ok(px(note['font-size'])>=11);assert.equal(note['pointer-events'],'none');assert.ok(Number(note['z-index'])>20,'over the panel');
 assert.ok(!Object.keys(note).some(k=>/^border-(inline-start|left|inline-end|right)(-|$)/.test(k)),'no bar along an edge');
 assert.ok(all.some(r=>r.sel==='.sc-ra-railnote[hidden]'&&/^none\s*!important$/i.test(String(r.decls.display||''))),'hidden means gone');
 assert.equal(decl('.sc-ra-railnote[data-error="true"]','color'),'var(--sc-bad)');
});

test('the translation column is a white sheet at the end of the reader: its width, its place and its text size from the panel, large running text, quiet icons, a white pill for 시작 and 이 쪽 번역, and grey lines that hold still for a reader who asks for less motion',()=>{
 const all=rules(css),px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 const decls=sel=>all.filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 const root=decls('.sc-tc');
 assert.equal(root.position,'fixed');assert.equal(root['inset-inline-end'],'var(--sc-tc-end,0px)','against the panel or its rail');
 assert.equal(root.width,'var(--sc-tc-w,440px)');assert.match(String(root.bottom),/var\(--sc-tc-lift,0px\)/,'over the panel at the foot of the reader');
 assert.equal(root.background,'var(--sc-card)');assert.equal(root.color,'var(--sc-ink)');
 assert.ok(all.some(r=>r.sel==='.sc-tc'&&'--sc-card' in r.decls),'it carries the panel\'s colours: it is outside the panel');
 assert.ok(all.some(r=>r.sel==='.sc-tc[hidden]')&&all.some(r=>r.sel==='.sc-tc [hidden]'),'hidden means gone');
 const body=decls('.sc-tc-body');
 assert.equal(body['font-size'],'var(--sc-tc-size,17px)');assert.ok(Number(body['line-height'])>=1.7,'running text with room between its lines');
 assert.equal(body['user-select'],'text','the translation can be selected and copied');
 assert.equal(decls('.sc-tc-all-go').background,'var(--sc-sel)');assert.equal(decls('.sc-tc .sc-tc-ask-btn').background,'var(--sc-sel)');
 assert.equal(decls('.sc-tc .sc-tc-ask-btn')['box-shadow'],'var(--sc-sel-shadow)');
 assert.equal(decls('.sc-tc-line[data-error="true"]').color,'var(--sc-bad)');assert.equal(decls('.sc-tc-note[data-error="true"]').color,'var(--sc-bad)');
 assert.match(css,/@media \(prefers-reduced-motion:reduce\)\{\.sc-tc-skel\{animation:none\}\}/);
 for(const r of all.filter(r=>/\.sc-tc/.test(r.sel))){
  if(r.decls['font-size']&&/px$/.test(r.decls['font-size']))assert.ok(px(r.decls['font-size'])>=11,r.sel+' is at least 11px');
  for(const k of ['background','background-color','color'])assert.doesNotMatch(String(r.decls[k]||''),/#000(?:000)?\b|\bblack\b|rgb\(0, ?0, ?0\)/,r.sel+' '+k+' is not black');
  if(r.sel!=='.sc-tc')assert.ok(!Object.keys(r.decls).some(k=>/^border-(inline-start|left|inline-end|right)(-|$)/.test(k)),r.sel+' has no bar along an edge');
 }
});

test('at the foot of the reader the panel is a strip of tabs over the tab, with its top edge to drag, and a drawer of pinned figures sits on it',async()=>{
 const decls=sel=>rules(css).filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{});
 const B='.sc-ra[data-dock="bottom"]',root=decls(B);
 assert.equal(root.top,'auto');assert.equal(root.width,'auto');assert.match(String(root.height),/^var\(--sc-ra-h,/);
 assert.match(String(root['inset-inline-start']),/^var\(--sc-ra-start,/,'after the reader\'s sidebar and the figure column');
 assert.equal(root['inset-inline-end'],'0');assert.equal(root.display,'grid');
 assert.equal(root['border-top'],'1px solid var(--sc-line)');assert.equal(root['border-inline-start'],'0');
 // The reading column's wrapper steps aside, except when folded, where it goes: that rule must outweigh the first.
 assert.equal(decls(B+' .sc-ra-main').display,'contents');
 const folded=B+'[data-collapsed="true"] .sc-ra-main';
 assert.equal(decls(folded).display,'none');
 assert.ok(cmp(specificity(folded),specificity(B+' .sc-ra-main'))>0);
 // One strip: the rail, then the status line and the close button; the tab under it; the question box at the bottom.
 const rail=decls(B+' .sc-ra-rail'),head=decls(B+' .sc-ra-head');
 assert.equal(rail['flex-direction'],'row');assert.equal(rail['grid-row'],'1');assert.equal(head['grid-row'],'1');
 assert.equal(rail.height,head.height,'one height across the strip');
 const RA=(await import('../src/reader-assist.js')).default;
 assert.equal(RA.STRIP_H,Number.parseFloat(rail.height)+1,'folded, the panel is the strip and its top border');
 assert.equal(decls(B+' .sc-ra-tabs')['flex-direction'],'row');assert.equal(decls(B+' .sc-ra-tab')['flex-direction'],'row');
 assert.match(String(decls(B+' .sc-ra-tabs .sc-ra-ind').transform),/^translateX\(var\(--sc-ind-x/,'the white pill slides sideways');
 assert.equal(decls(B+' .sc-ra-body')['grid-row'],'4');assert.equal(decls(B+' .sc-ra-askbar')['grid-row'],'5');
 assert.ok(rules(css).some(r=>r.sel===B+' .sc-ra-pane'&&r.decls['max-width']&&r.decls['margin-inline']==='auto'),'a reading column in a wide panel');
 const handle=decls(B+' .sc-ra-resizer');
 assert.equal(handle.cursor,'ns-resize');assert.equal(handle.top,'0');assert.equal(handle.width,'auto');assert.equal(handle.height,'6px');
 // The drawer of pinned figures stands on the panel (reader-assist.js positionPinDrawer sets --sc-pin-lift).
 assert.equal(decls('.sc-pin[data-mode="bottom"]').bottom,'calc(var(--bottom-placeholder-height,50px) + var(--sc-pin-lift,0px))');
 // The question box keeps to one line of quick questions under the paper.
 assert.equal(decls(B+' .sc-ra-askbar .sc-ra-chips')['flex-wrap'],'nowrap');
 assert.equal(decls(B+' .sc-ra-askbar .sc-ra-composer')['flex-direction'],'row');
});

/* A caption's panels in the translation column. color-mix() worked out as CSS does it (srgb, premultiplied
   alpha), for the tints, the caption's grey text and the letters; Zotero's other accent colours as reader.css has them. */
function mixColor(v){
 v=String(v).trim();
 const m=/^color-mix\(in srgb,([\s\S]*)\)$/.exec(v);
 if(!m)return parseColor(v);
 const parts=[];let depth=0,cur='';
 for(const ch of m[1]){if(ch==='(')depth++;if(ch===')')depth--;if(ch===','&&!depth){parts.push(cur);cur='';}else cur+=ch;}
 parts.push(cur);
 const [a,b]=parts.map(x=>/^([\s\S]*?)\s+([\d.]+)%$/.exec(x.trim())||[null,x.trim(),null]);
 const ca=mixColor(a[1]),cb=mixColor(b[1]),p=a[2]!=null?Number(a[2])/100:b[2]!=null?1-Number(b[2])/100:0.5;
 const alpha=p*ca[3]+(1-p)*cb[3];
 return alpha?[0,1,2].map(i=>(p*ca[3]*ca[i]+(1-p)*cb[3]*cb[i])/alpha).concat(alpha):[0,0,0,0];
}
const ACCENTS={light:{'--accent-green':'#39bf68','--accent-orange':'#ff794c','--accent-teal':'#59adc4'},
 dark:{'--accent-green':'rgba(57,191,104,0.8509803922)','--accent-orange':'rgba(255,121,76,0.8509803922)','--accent-teal':'rgba(89,173,196,0.8980392157)'}};

test('a caption\'s panels in the column: a box a panel, on lines of its own, on a soft tint of Zotero\'s accent colours over the sheet, its letters in bold; the text and the letters keep 4.5:1 on every tint in both themes; no edge bar; the halves of a legend drawn as one (written on a notepad: one sheet with a hairline all round, the title over a double rule, every line on a ruled line, the letters in bold hung in the margin, no tints)',()=>{
 const own=rules(css),decls=sel=>own.filter(r=>r.sel===sel).reduce((a,r)=>Object.assign(a,r.decls),{}),px=v=>Number((/(-?[\d.]+)px/.exec(String(v||''))||[])[1]);
 // The sheet: a hairline all round and no edge drawn apart (no bar), soft corners, the column's own white or dark.
 const sheet=decls('.sc-tc-p[data-sheet]');
 assert.equal(sheet.border,'1px solid var(--sc-hair)','a hairline all round');
 assert.ok(!Object.keys(sheet).some(k=>/^border-(left|right|inline|block|top|bottom)/.test(k)),'no edge drawn apart from the others');
 assert.ok(px(sheet['border-radius'])>=8,'soft corners');assert.equal(sheet.background,'var(--sc-card)');
 assert.ok(!own.some(r=>/^\.sc-tc-panel\[data-tone/.test(r.sel))&&!/--sc-tone/.test(css),'no tints');
 // Every line of a panel on a ruled line: a 1px rule at the foot of a tile one line tall, the caption's own line-height.
 const box=decls('.sc-tc-panel'),lh=decls('.sc-tc-p[data-type="caption"]')['line-height'];
 assert.equal(box.display,'block');assert.equal(decls('.sc-tc-cap-lead').display,'block');
 assert.equal(decls('.sc-tc-cap-rest').background,box.background,'a caption without panels is written on the same lines');
 const tile=/^linear-gradient\(to top,var\(--sc-np-rule\) 1px,transparent 1px\) 0 (-?[\d.]+)em\/100% ([\d.]+)em repeat-y$/.exec(box.background);
 assert.ok(tile,'ruled lines: '+box.background);
 assert.equal(tile[2],lh,'a rule a line apart');
 assert.ok(Number(tile[1])<0&&Number(tile[1])>-0.5,'each rule just under the words of its line');
 assert.ok(!Object.keys(box).some(k=>/^border/.test(k)),'no box of its own');
 // The letters hung in the margin: a panel's first line starts a gutter to the left, and its letters fill the gutter.
 assert.ok(sheet['--sc-np-gutter']);
 assert.equal(box['padding-inline-start'],'var(--sc-np-gutter)');assert.equal(box['text-indent'],'calc(-1 * var(--sc-np-gutter))');
 const pl=decls('.sc-tc-pl'),margin=decls('.sc-tc-panel[data-mark]::before');
 assert.equal(pl['font-weight'],'700');assert.equal(pl.display,'inline-block');assert.equal(pl['min-width'],'var(--sc-np-gutter)');assert.equal(pl['text-indent'],'0');
 // A panel whose words do not begin with its letters has them drawn in the margin, not written into its words.
 assert.equal(margin.content,'attr(data-mark)');for(const k of ['display','min-width','font-weight','color','text-indent'])assert.equal(margin[k],pl[k],k);
 assert.equal(decls('.sc-tc-p[data-carry]>.sc-tc-panel:first-child')['text-indent'],'0','the words that go on with a panel start where its lines do');
 assert.equal(decls('.sc-tc-cap-title')['font-weight'],'650');
 assert.equal(decls('.sc-tc-cap-lead')['border-bottom'],'3px double var(--sc-np-head)','the head over a double rule');
 assert.equal(decls('.sc-tc-cap-lead:last-child').border,'0','a title with nothing under it has no rule');
 // A legend Zotero cut in two is one sheet: no seam where its halves meet.
 const end=decls('.sc-tc-p[data-goes-on]');
 for(const k of ['margin-bottom','padding-bottom','border-bottom','border-end-start-radius','border-end-end-radius'])assert.equal(end[k],'0',k);
 const join=decls('.sc-tc-p[data-goes-on]+.sc-tc-p[data-carry]');
 for(const k of ['padding-top','border-top','border-start-start-radius','border-start-end-radius'])assert.equal(join[k],'0',k);
 const caption=decls('.sc-tc-p[data-type="caption"]').color;assert.equal(caption,'var(--sc-muted)');
 for(const [scheme,base] of Object.entries(THEMES)){
  const root={...base,...ACCENTS[scheme]},vars={};
  for(const [k,v] of Object.entries(panelVars))vars[k]=resolve(v,vars,root);
  for(const [k,v] of Object.entries(sheet))if(k.startsWith('--'))vars[k]=resolve(v,vars,root);
  const paper=mixColor(resolve('var(--sc-card)',vars,root)),on=c=>over(mixColor(resolve(c,vars,root)),paper);
  const text=ratio(on(caption),paper),title=ratio(on(decls('.sc-tc-cap-title').color),paper),letter=ratio(on(pl.color),paper);
  assert.ok(text>=4.5,`${scheme}: text ${text.toFixed(2)}:1`);assert.ok(title>=4.5,`${scheme}: title ${title.toFixed(2)}:1`);
  assert.ok(letter>=4.5,`${scheme}: letters ${letter.toFixed(2)}:1`);
  const rule=ratio(on('var(--sc-np-rule)'),paper),double=ratio(on('var(--sc-np-head)'),paper);
  assert.ok(rule>1.1&&rule<1.6,`${scheme}: the rules are seen and stay faint, ${rule.toFixed(2)}:1`);
  assert.ok(double>rule,`${scheme}: the head's double rule is the stronger`);
 }
});
