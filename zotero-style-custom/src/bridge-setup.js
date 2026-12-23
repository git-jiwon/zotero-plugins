/* The AI bridge installed from Zotero's settings, Settings > Zotelier > Translate·AI, on Windows and macOS.

   The installers and the bridge's own files travel inside the XPI: bridge/install.ps1 for Windows, bridge/install.sh
   for macOS. A press copies the one for this system and the bridge into a new folder under the system's temporary
   folder and runs it hidden: install.ps1 with Windows PowerShell and -ExecutionPolicy Bypass for that one process,
   install.sh with the /bin/bash every Mac has. No system setting changes and no administrator is asked. The installer
   writes one line per step to a progress file, which the pane follows, and a JSON summary at the end (no token, no
   account name, nothing a tool printed). Claude Code (@anthropic-ai/claude-code) and the Codex CLI (@openai/codex)
   are installed with npm only when asked and only when missing, so a working setup is never replaced.

   Signing in needs the person and a browser, so it runs in a window of its own, opened only from its own sign-in
   button: the one window this module puts on the screen. On Windows that is a PowerShell window, and its closing ends
   the run. On macOS, install.sh --login opens a Terminal window and waits, hidden, until the sign-in there is over.
   Then the installer looks again (-Check, --check on macOS, which installs, starts and stops nothing).

   Installing and removing ask first: the first press says what will happen, and a second press within a minute does
   it. The settings that shaped the plan are part of it, so a plan changed in between is asked about again. */
(function(root){
 'use strict';
 // What a run copies: the installer for this system (install.sh on macOS), the bridge and its voices' scripts.
 const SHARED=['ai-bridge.mjs','tts/speech.mjs','tts/book.mjs','tts/supertonic.mjs','tts/kokoro.mjs','tts/supertonic-helper.mjs','tts/LICENSE-supertonic'];
 const INSTALLER={windows:'install.ps1',mac:'install.sh'};
 const filesFor=platform=>[INSTALLER[platform]||INSTALLER.windows,...SHARED];
 const FILES=filesFor('windows');
 const TOOLS={claude:'Claude Code',codex:'Codex'};
 // The sign-in buttons by their labels in the pane, so a sentence can name the one to press.
 const BUTTONS={claude:'Claude Code 로그인',codex:'Codex 로그인'};
 const CONFIRM_MS=60000,POLL_MS=700;
 // How long a run may take before it is given up on: npm, and with voices about 420 MB, can be slow.
 const LIMIT_MS={install:40*60000,voices:100*60000,check:3*60000,remove:3*60000,login:20*60000};
 const PLAN={
  windows:{
   both:'Claude Code와 Codex 중 이 컴퓨터에 없는 것을 npm으로 설치하고, AI 브리지를 설치해 Windows 시작 프로그램에 등록합니다.',
   claude:'Claude Code가 없으면 npm으로 설치하고, AI 브리지를 설치해 Windows 시작 프로그램에 등록합니다.',
   codex:'Codex가 없으면 npm으로 설치하고, AI 브리지를 설치해 Windows 시작 프로그램에 등록합니다.',
   none:'AI 브리지를 설치해 Windows 시작 프로그램에 등록합니다. Claude Code와 Codex는 설치하지 않습니다.'
  },
  // macOS starts the bridge at every login with a LaunchAgent of the person's own (~/Library/LaunchAgents).
  mac:{
   both:'Claude Code와 Codex 중 이 컴퓨터에 없는 것을 npm으로 설치하고, AI 브리지를 설치해 macOS LaunchAgent로 등록합니다.',
   claude:'Claude Code가 없으면 npm으로 설치하고, AI 브리지를 설치해 macOS LaunchAgent로 등록합니다.',
   codex:'Codex가 없으면 npm으로 설치하고, AI 브리지를 설치해 macOS LaunchAgent로 등록합니다.',
   none:'AI 브리지를 설치해 macOS LaunchAgent로 등록합니다. Claude Code와 Codex는 설치하지 않습니다.'
  }
 };
 // install.sh --login's own exit codes: Terminal could not be opened, or the window it was given never started.
 const NO_TERMINAL=[120,121];

 /* The installer's arguments. Windows: -NonInteractive for the hidden runs, so a question can never wait for an
    answer nobody can see; the sign-in window is interactive by nature. macOS: install.sh through /bin/bash, which
    closes every tool's input itself; --login opens the Terminal window and waits for it, and writes no summary. */
 function commandLine({mode,dir,tools=[],voices=false,status='',progress='',join,platform='windows'}){
  if(platform==='mac'){
   const args=[join(dir,'install.sh')];
   if(mode==='login')return args.concat(['--login',String(tools[0]||'')]);
   if(mode==='check')args.push('--check');
   else if(mode==='remove')args.push('--uninstall');
   else{
    if(!voices)args.push('--no-voices');
    if(tools.includes('claude'))args.push('--install-claude');
    if(tools.includes('codex'))args.push('--install-codex');
   }
   return args.concat(['--status-file',status,'--progress-file',progress]);
  }
  const args=['-NoProfile','-ExecutionPolicy','Bypass'];
  if(mode!=='login')args.push('-NonInteractive');
  args.push('-File',join(dir,'install.ps1'));
  if(mode==='login')return args.concat(['-Login',String(tools[0]||'')]);
  if(mode==='check')args.push('-Check');
  else if(mode==='remove')args.push('-Uninstall');
  else{
   if(!voices)args.push('-NoVoices');
   if(tools.includes('claude'))args.push('-InstallClaude');
   if(tools.includes('codex'))args.push('-InstallCodex');
  }
  return args.concat(['-StatusFile',status,'-ProgressFile',progress]);
 }
 function choiceOf(tools){
  const list=Array.isArray(tools)?tools:[];
  return list.includes('claude')&&list.includes('codex')?'both':list.includes('claude')?'claude':list.includes('codex')?'codex':'none';
 }

 function create({Zotero,runtime,io=null,paths=null,launch=null,read=null,timers=null,now=null}){
  const timer=timers||{set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)};
  const clock=typeof now==='function'?now:()=>Date.now();
  let job=null,armed=null,last=null,stopped=false,guard=null,runs=0;
  const fileIO=()=>io||runtime.io||(typeof IOUtils!=='undefined'?IOUtils:null);
  const pathTools=()=>paths||runtime.paths||(typeof PathUtils!=='undefined'?PathUtils:null);
  const t=text=>{try{return runtime&&typeof runtime.t==='function'?runtime.t(text):text;}catch(_){return text;}};
  const F=(text,...values)=>values.reduce((out,value,index)=>out.split('{'+index+'}').join(String(value)),t(text));
  const own=message=>Object.assign(new Error(message),{own:true});
  // Where the settings install the bridge: 'windows' (install.ps1), 'mac' (install.sh), else '' and every button says so.
  function system(){try{if(Zotero&&Zotero.isWin===true)return 'windows';if(Zotero&&Zotero.isMac===true)return 'mac';}catch(_){}return '';}
  function onWindows(){return system()==='windows';}
  function services(){return runtime.Services||(typeof Services!=='undefined'?Services:null);}
  function tempRoot(){
   const P=pathTools();let dir='';
   try{dir=P&&P.tempDir?P.tempDir:'';}catch(_){}
   if(!dir){try{const S=services(),C=typeof Ci!=='undefined'?Ci:(typeof Components!=='undefined'?Components.interfaces:null);dir=S.dirsvc.get('TmpD',C.nsIFile).path;}catch(_){}}
   return dir;
  }
  function systemRoot(){let base='';try{base=String(services()?.env?.get?.('SystemRoot')||'');}catch(_){}return base||'C:\\Windows';}
  function powershell(){return pathTools().join(systemRoot(),'System32','WindowsPowerShell','v1.0','powershell.exe');}
  // The program that runs the installer, and how a live self-check is told what was about to start.
  function shell(){return system()==='mac'?'/bin/bash':powershell();}
  const LAUNCH={windows:'nsIProcess powershell.exe bridge/install.ps1',mac:'nsIProcess /bin/bash bridge/install.sh'};
  async function bundled(name){
   if(typeof read==='function')return read('bridge/'+name);
   if(!runtime.rootURI)throw new Error('rootURI');
   return Zotero.File.getResourceAsync(runtime.rootURI+'bridge/'+name);
  }
  /* nsIProcess: hidden (SW_HIDE) for the installer, shown for a sign-in window. The exit code arrives with the
     observer; a process that cannot be started at all throws from runwAsync. On macOS no process it starts has a
     window: the sign-in's Terminal window is opened by install.sh. */
  function start({exe,args,hidden,onExit}){
   // A live self-check may block every launch while it runs, and counts the attempt.
   if(guard&&guard(LAUNCH[system()]||LAUNCH.windows))throw new Error('blocked');
   if(typeof launch==='function')return launch({exe,args,hidden,onExit});
   const C=root.Components||globalThis.Components;
   const nsProcess=path=>{
    const file=C.classes['@mozilla.org/file/local;1'].createInstance(C.interfaces.nsIFile);file.initWithPath(path);
    const proc=C.classes['@mozilla.org/process/util;1'].createInstance(C.interfaces.nsIProcess);proc.init(file);return proc;
   };
   const proc=nsProcess(exe);
   try{proc.startHidden=!!hidden;}catch(_){}
   proc.runwAsync(args,args.length,{observe(subject,topic){let code=-1;try{if(topic==='process-finished')code=proc.exitValue;}catch(_){}onExit(code);}});
   /* kill() ends PowerShell alone: npm, cmd and node under it would go on, hidden, beside the next attempt. taskkill /T
      ends the tree while its root is still there to find it by, and kill() follows once taskkill is done, or at once
      if taskkill cannot start. */
   return {kill(){
    const last=()=>{try{proc.kill();}catch(_){}};
    try{
     const pid=proc.pid;
     if(pid&&system()==='mac'){
      /* install.sh ends what it started when it is sent SIGTERM; kill() is SIGKILL, which would leave npm or curl
         running. kill() follows three seconds later, for a run that has not ended by then. */
      const killer=nsProcess('/bin/kill');
      killer.runwAsync(['-TERM',String(pid)],2,{observe(){timer.set(()=>{try{if(proc.isRunning)proc.kill();}catch(_){}},3000);}});
      return;
     }
     if(pid){
      const killer=nsProcess(pathTools().join(systemRoot(),'System32','taskkill.exe'));
      try{killer.startHidden=true;}catch(_){}
      killer.runwAsync(['/T','/F','/PID',String(pid)],4,{observe(){last();}});
      return;
     }
    }catch(_){}
    last();
   }};
  }
  // A fresh folder for every run, so a run never meets a half-written copy of another.
  async function stage(mode){
   const P=pathTools(),F2=fileIO(),base=tempRoot();
   if(!P||!F2||!base)throw new Error('temp');
   const dir=P.join(base,'style-custom-bridge-'+mode+'-'+clock()+'-'+(++runs));
   try{
    await F2.makeDirectory(P.join(dir,'tts'),{createAncestors:true,ignoreExisting:true});
    for(const name of filesFor(system()))await F2.writeUTF8(P.join(dir,...name.split('/')),String(await bundled(name)));
   }catch(error){await tidy(dir);throw error;}
   return dir;
  }
  async function tidy(dir){try{await fileIO().remove(dir,{recursive:true,ignoreAbsent:true});}catch(_){}}

  function stepText(step){
   const [name,arg]=String(step||'').trim().split(/\s+/);
   if(name==='stage')return t('설치 파일을 준비하는 중…');
   if(name==='check')return t('이 컴퓨터를 확인하는 중…');
   if(name==='install')return arg==='claude'?t('Claude Code를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)'):arg==='codex'?t('Codex를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)'):'';
   if(name==='copy')return t('AI 브리지를 복사하는 중…');
   if(name==='voices'){const m=/^(\d+)\/(\d+)$/.exec(arg||'');return m?F('읽어주기 음성을 받는 중… ({0}/{1})',m[1],m[2]):t('읽어주기 음성을 준비하는 중… (npm)');}
   if(name==='start')return t('AI 브리지를 시작하는 중…');
   if(name==='login')return t('로그인 상태를 확인하는 중…');
   if(name==='remove')return t('AI 브리지를 지우는 중…');
   if(name==='window')return system()==='mac'?t('터미널 창을 엽니다. 브라우저에서 로그인을 마치면 Zotero가 스스로 다시 확인합니다.'):t('로그인 창을 열었습니다. 브라우저에서 로그인을 마친 뒤 그 창을 닫으세요.');
   if(name==='done')return t('마무리하는 중…');
   return '';
  }

  /* One run of the installer. Resolves with its summary (the JSON it wrote, or what is known without it); never
     rejects for the installer's own failures, which the summary carries as error codes. */
  async function run(mode,{tools=[],voices=false,progress=null}={}){
   if(job)throw busyError();
   const P=pathTools(),F2=fileIO();
   const current={mode,step:'stage'};job=current;
   const say=step=>{current.step=step;const text=stepText(step);if(text&&typeof progress==='function'){try{progress(text);}catch(_){}}};
   say('stage');
   let dir='';
   try{
    try{dir=await stage(mode);}
    catch(error){return {v:1,mode,ok:false,error:'stage',detail:String(error&&error.message||error),at:new Date(clock()).toISOString()};}
    const status=P.join(dir,'status.json'),progressFile=P.join(dir,'progress.txt');
    const args=commandLine({mode,dir,tools,voices,status,progress:progressFile,join:(...parts)=>P.join(...parts),platform:system()});
    let timedOut=false;
    const exit=await new Promise(resolve=>{
     let done=false,pollID=null,limitID=null,seen='';
     const finish=code=>{if(done)return;done=true;if(pollID!==null)timer.clear(pollID);if(limitID!==null)timer.clear(limitID);resolve(code);};
     const poll=async()=>{
      pollID=null;if(done||stopped)return;
      try{const lines=String(await F2.readUTF8(progressFile)).split(/\r?\n/).filter(Boolean),line=lines[lines.length-1]||'';if(line&&line!==seen){seen=line;say(line);}}catch(_){}
      if(!done&&!stopped)pollID=timer.set(poll,POLL_MS);
     };
     let handle=null;
     try{handle=start({exe:shell(),args,hidden:mode!=='login'||system()==='mac',onExit:finish});}
     catch(error){current.failed=String(error&&error.message||error);finish(null);return;}
     current.handle=handle;
     if(done)return;
     if(mode==='login')say('window');else pollID=timer.set(poll,POLL_MS);
     limitID=timer.set(()=>{timedOut=true;
      // A sign-in window that is still open is the person's: it is left alone, only no longer waited for. On macOS
      // the run is install.sh waiting, hidden, for its Terminal window: that run ends, and the window stays.
      if(mode!=='login'||system()==='mac'){try{handle&&handle.kill();}catch(_){}}
      finish(-1);},LIMIT_MS[mode==='install'&&voices?'voices':mode]||LIMIT_MS.check);
    });
    const at=new Date(clock()).toISOString();
    if(current.failed)return {v:1,mode,ok:false,error:'launch',detail:current.failed,at};
    if(mode==='login')return {v:1,mode,ok:exit===0,error:exit===0?'':timedOut?'timeout':'login',exit,at};
    let result=null;
    try{result=JSON.parse(String(await F2.readUTF8(status)).replace(/^\uFEFF/,''));}catch(_){result=null;}
    if(!result||typeof result!=='object'||Array.isArray(result))result={v:1,mode,ok:false,error:timedOut?'timeout':'exit',detail:''};
    if(timedOut){result.ok=false;result.error='timeout';}
    result.exit=exit;result.at=at;
    return result;
   }finally{
    if(job===current)job=null;
    if(dir)void tidy(dir);
   }
  }

  // What the note in the pane shows after a Zotero restart: the last summary, without paths or anything personal.
  function remember(result){
   const error=String(result.error||'');
   const keep={at:result.at,mode:result.mode,ok:!!result.ok,error,node:String(result.node||''),installed:!!result.installed,running:!!result.running,port:Number(result.port)||0,voices:String(result.voices||''),
    exit:typeof result.exit==='number'?result.exit:null,claude:{...(result.claude||{})},codex:{...(result.codex||{})}};
   // A detail stays only where it is a Node version, a tool's name or a line's number: npm's records and an error's text
   // can hold paths.
   if(error==='node_old'||error==='npm_missing'||(error==='unexpected'&&/^\d{1,5}$/.test(String(result.detail||''))))keep.detail=String(result.detail||'');
   last=keep;
   try{if(runtime.cache&&typeof runtime.cache==='object'){runtime.cache.bridgeSetup=keep;runtime.dirty=true;}}catch(_){}
  }
  function remembered(){
   if(last)return last;
   try{const saved=runtime.cache&&runtime.cache.bridgeSetup;if(saved&&typeof saved==='object'&&saved.at)return saved;}catch(_){}
   return null;
  }
  // fresh: the answer to the press that installed; the status line drops "just installed" once that press is over.
  function toolText(result,tool,fresh){
   const state=result&&result[tool]||{},name=TOOLS[tool];
   let text;
   if(state.failed)text=F('{0} 설치 실패',name);
   else if(!state.found)text=F('{0} 없음',name);
   else if(state.loggedIn===true)text=F('{0} 로그인됨',name);
   else if(state.loggedIn===false)text=F('{0} 로그인 필요',name);
   else text=F('{0} 있음',name);
   return fresh&&state.installed&&!state.failed?F('{0} (방금 설치함)',text):text;
  }
  function describe(result,fresh=false){
   const parts=[result.running?F('AI 브리지 실행 중 (127.0.0.1:{0})',result.port):result.installed?t('AI 브리지가 설치되어 있지만 응답하지 않습니다'):t('AI 브리지 없음'),toolText(result,'claude',fresh),toolText(result,'codex',fresh)];
   if(result.voices==='installed')parts.push(t('읽어주기 음성 있음'));else if(result.voices==='failed')parts.push(t('읽어주기 음성 받기 실패'));
   return parts.join(' · ');
  }
  function failedTools(result){return ['claude','codex'].filter(tool=>result&&result[tool]&&result[tool].failed).map(tool=>TOOLS[tool]);}
  // npm's records are named when they are known: in the answer to the press, never in the remembered status.
  function npmText(names,records){return F('npm으로 설치하지 못했습니다: {0}. 인터넷 연결을 확인하고 다시 누르세요.',names)+(records?' '+F('기록: {0}',records):'');}
  function failureText(result){
   const code=result&&result.error,detail=result&&result.detail||'';
   if(code==='node_missing')return t('Node.js를 찾지 못했습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 누르세요.');
   if(code==='node_old')return F('Node.js {0}은(는) 너무 오래됐습니다. https://nodejs.org 에서 18 이상을 설치한 뒤 다시 누르세요.',result.detail||result.node||'');
   if(code==='npm_missing')return F('npm을 찾지 못해 {0}을(를) 설치하지 못했습니다. Node.js를 다시 설치한 뒤 다시 누르세요.',TOOLS[detail]||detail);
   if(code==='no_tool'){
    // Asked for and not installed: npm failed, and choosing a tool again would not help.
    const failed=failedTools(result);
    return failed.length?npmText(failed.join(', '),detail):t('Claude Code도 Codex도 찾지 못했습니다. ‘함께 설치할 AI 도구’를 고르고 다시 누르세요.');
   }
   if(code==='bridge_silent')return t('AI 브리지를 시작했지만 아직 응답하지 않습니다. 잠시 뒤 ‘AI 브리지 상태 다시 확인’을 누르세요.');
   // macOS: the LaunchAgent was refused, which the person can allow and this plugin cannot (bridge 1.6.0).
   if(code==='agent_blocked')return t('macOS가 AI 브리지를 시작하지 않았습니다. 시스템 설정 → 일반 → 로그인 항목 및 확장 프로그램에서 백그라운드 실행이 허용돼 있는지 확인한 뒤 다시 누르세요.');
   if(code==='unexpected')return F('설치 프로그램이 {0}번째 줄에서 멈췄습니다 (코드 {1}). 다시 눌러도 같으면 이 번호를 알려 주세요.',detail||'?',result.exit!=null?result.exit:'?');
   if(code==='timeout')return t('설치 프로그램이 너무 오래 걸려 기다리기를 멈췄습니다. 인터넷 연결을 확인하고 다시 누르세요.');
   if(code==='stage')return detail?F('설치 파일을 준비하지 못했습니다: {0}',detail):t('설치 파일을 준비하지 못했습니다. 다시 누르세요.');
   if(code==='launch'){
    if(system()==='mac')return detail?F('/bin/bash를 시작하지 못했습니다: {0}',detail):t('/bin/bash를 시작하지 못했습니다. 다시 누르세요.');
    return detail?F('Windows PowerShell을 시작하지 못했습니다: {0}',detail):t('Windows PowerShell을 시작하지 못했습니다. 다시 누르세요.');
   }
   return F('설치 프로그램이 오류로 끝났습니다 (코드 {0}).',result&&result.exit!=null?result.exit:'?');
  }
  function needSignIn(result){return ['claude','codex'].filter(tool=>result[tool]&&result[tool].found&&result[tool].loggedIn===false);}
  // Named by their buttons: the answer appears under the install button, above them, and under the check, below them.
  function signInText(tools){return F('로그인이 필요합니다: {0}. {1}을 누르세요.',tools.map(tool=>TOOLS[tool]).join(', '),tools.map(tool=>'‘'+t(BUTTONS[tool])+'’').join(', '));}
  function unsupported(){return t('이 버튼은 Windows와 macOS에서 설치합니다. 이 운영체제용 설치 프로그램은 아직 없습니다.');}

  function planOf(what,{tools=[],voices=false}={}){return what+'|'+choiceOf(tools)+'|'+(voices?1:0);}
  function isArmed(plan){return !!armed&&armed.plan===plan&&clock()<=armed.until;}
  async function settle(){try{if(runtime.assist&&typeof runtime.assist.refresh==='function')await runtime.assist.refresh();}catch(_){}}

  function busyError(){return own(t('AI 브리지 작업이 이미 진행 중입니다. 끝난 뒤 다시 누르세요.'));}
  async function install({tools=[],voices=false,progress=null}={}){
   if(!system())throw own(unsupported());
   if(job)throw busyError();
   const plan=planOf('install',{tools,voices});
   if(!isArmed(plan)){
    armed={plan,until:clock()+CONFIRM_MS};
    return [t(PLAN[system()][choiceOf(tools)]),t(voices?'읽어주기 음성(약 420MB)도 내려받습니다.':'읽어주기 음성은 받지 않습니다.'),t('이미 실행 중인 AI 브리지는 잠시 다시 시작됩니다. 몇 분 걸릴 수 있습니다. 시작하려면 1분 안에 한 번 더 누르세요.')].join(' ');
   }
   armed=null;
   const result=await run('install',{tools,voices,progress});
   remember(result);await settle();
   if(!result.ok)throw own(failureText(result));
   const lines=[t('설치를 마쳤습니다.'),describe(result,true)+'.'];
   const failed=failedTools(result);
   if(failed.length)lines.push(npmText(failed.join(', '),result.detail||''));
   const need=needSignIn(result);
   if(need.length)lines.push(signInText(need));
   return lines.join(' ');
  }
  async function check({progress=null}={}){
   if(!system())throw own(unsupported());
   const result=await run('check',{progress});
   if(result.ok)remember(result);
   await settle();
   if(!result.ok)throw own(failureText(result));
   const need=needSignIn(result);
   return describe(result)+(need.length?'. '+signInText(need):'');
  }
  async function login(tool,{progress=null}={}){
   if(!system())throw own(unsupported());
   if(!TOOLS[tool])throw new Error('Unknown tool: '+tool);
   const signIn=await run('login',{tools:[tool],progress});
   if(signIn.error==='launch'||signIn.error==='stage')throw own(failureText(signIn));
   if(system()==='mac'&&NO_TERMINAL.includes(signIn.exit))throw own(t('터미널 창을 열지 못했습니다. 다시 누르세요.'));
   if(typeof progress==='function'){try{progress(t('로그인 상태를 확인하는 중…'));}catch(_){}}
   const result=await run('check',{progress});
   if(result.ok)remember(result);
   await settle();
   if(!result.ok)throw own(failureText(result));
   const state=result[tool]||{};
   const head=state.loggedIn===true?F('{0}에 로그인했습니다.',TOOLS[tool]):!state.found?F('{0}을(를) 찾지 못했습니다. 먼저 ‘AI 브리지 설치·업데이트’를 누르세요.',TOOLS[tool]):state.loggedIn===false?F('{0} 로그인이 아직 끝나지 않았습니다. 다시 누르세요.',TOOLS[tool]):F('{0} 로그인 상태를 알 수 없습니다.',TOOLS[tool]);
   return head+' '+describe(result);
  }
  async function remove({progress=null}={}){
   if(!system())throw own(unsupported());
   if(job)throw busyError();
   const plan=planOf('remove');
   if(!isArmed(plan)){
    armed={plan,until:clock()+CONFIRM_MS};
    return system()==='mac'?t('AI 브리지를 멈추고 이 컴퓨터에서 지웁니다(복사본, 토큰, LaunchAgent). Claude Code와 Codex는 그대로 둡니다. 지우려면 1분 안에 한 번 더 누르세요.')
     :t('AI 브리지를 멈추고 이 컴퓨터에서 지웁니다(복사본, 토큰, 시작 프로그램 항목). Claude Code와 Codex는 그대로 둡니다. 지우려면 1분 안에 한 번 더 누르세요.');
   }
   armed=null;
   const result=await run('remove',{progress});
   await settle();
   if(!result.ok)throw own(failureText(result));
   remember({...result,installed:false,running:false,port:0,claude:(remembered()||{}).claude||{},codex:(remembered()||{}).codex||{}});
   return t('AI 브리지를 지웠습니다. Claude Code와 Codex는 그대로입니다.');
  }
  // The read-only line in the pane: what is running now, else the last summary, else what Zotero itself found.
  function summary(){
   if(!system())return unsupported();
   if(job)return F('진행 중: {0}',stepText(job.step)||t('준비하는 중…'));
   const result=remembered();
   if(result){
    let when='';try{when=runtime.formatStamp?runtime.formatStamp(new Date(result.at)):new Date(result.at).toLocaleString();}catch(_){}
    if(!result.ok)return failureText(result)+(when?' · '+F('{0} 기준',when):'');
    return describe(result)+(when?' · '+F('{0} 기준',when):'');
   }
   let ai={};try{ai=runtime.assist&&runtime.assist.status?runtime.assist.status()||{}:{};}catch(_){}
   return ai.available&&ai.source==='bridge'?t('AI 브리지를 찾았습니다. Claude Code·Codex와 로그인 상태는 ‘AI 브리지 상태 다시 확인’으로 봅니다.'):t('AI 브리지가 설치되어 있지 않습니다. ‘AI 브리지 설치·업데이트’를 누르세요.');
  }
  /* Zotero closing does not stop an installer that is already running: half an install is worse than a whole
     one. Only following its progress stops. While Zotero still runs, the time limit stays and ends a hidden run that
     hangs, with all it started; once Zotero has quit, install.ps1's own limits on npm are what is left. */
  function stop(){stopped=true;}
  function setGuard(fn){guard=typeof fn==='function'?fn:null;}
  return {install,check,login,remove,summary,stop,setGuard,busy:()=>!!job,onWindows,platform:system};
 }
 const api={create,commandLine,choiceOf,filesFor,FILES,TOOLS};
 root.CustomStyleBridgeSetup=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
