const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('extension.js','utf8');
let account='A|', exists=false, warnings=0, checks=0, letters='AB';
async function start(fixed,usage){
  const bar={show(){}};
  const commands={};
  let watch;
  const mocks={
    vscode:{
      env:{language:'zh-cn'},StatusBarAlignment:{Right:1},
      window:{createStatusBarItem:()=>bar,showWarningMessage:async()=>{warnings++;}},
      workspace:{getConfiguration:()=>({get:()=>false})},
      extensions:{getExtension:()=>({extensionPath:'mock'})},
      commands:{registerCommand(k,fn){commands[k]=fn;},executeCommand(){}}
    },
    './quota':{...require('./quota'),query:async()=>{usage.push(account[0]);return {at:Date.now(),windows:[]}},describe:()=>''},
    'node:fs':{writeFileSync(){},existsSync:p=>p.endsWith('auth.json')||exists,watchFile:(_,opts,cb)=>{watch=cb;},
      promises:{writeFile:async()=>{},rename:async()=>{}}},
    'node:child_process':{execFile:(_,args,opts,cb)=>{checks++;
      if(args.includes('switch'))account=args[args.indexOf('-Target')+1]+'|'+'b'.repeat(32);
      if(args.includes('list'))return cb(null,letters+'|');
      cb(null,fixed?fixed+'|':account);}}
  };
  const api={};
  vm.runInNewContext(source,{exports:api,process:{platform:'win32',env:{CODEX_HOME:'mock',SystemRoot:'mock',CODEX_SWITCH_SLOT:fixed,CODEX_SWITCH_ROOT:'mock'}},__dirname:'.',require:k=>mocks[k]||require(k)});
  const ctx={subscriptions:[]};
  if(usage){ctx.globalState={get:()=>({at:Date.now(),revision:account}),update:async()=>{}};mocks.vscode.window.showWarningMessage=async()=>'继续';}
  await api.activate(ctx);
  return {bar,watch,commands,win:mocks.vscode.window};
}
(async()=>{
  const missing={nlink:0},file={nlink:1};
  for(let i=0;i<3;i++){
    const {watch,bar}=await start();
    await watch(missing,missing);
    assert.match(bar.text,/Codex · A/);
  }
  assert.equal(checks,0);
  const before=await start();
  exists=true;account='B|'+ 'a'.repeat(32);
  await before.watch(file,missing);
  assert.match(before.bar.text,/需重载/);
  const after=await start();
  await after.watch(file,file);
  assert.match(after.bar.text,/Codex · B/);
  assert.equal(warnings,1);
  const pinned=await start('B');
  assert.equal(pinned.watch,undefined);
  const samples=[];
  const globalWindow=await start(null,samples);
  await globalWindow.commands['codexGlobal.toggle']();
  assert.deepEqual(samples,['B','A']);
  assert.match(pinned.bar.text,/独立 B/);
  letters='ABC';
  const more=[],third=await start(null,more);
  third.win.showQuickPick=async items=>items.find(x=>x.slot==='C');
  await third.commands['codexGlobal.toggle']();
  assert.deepEqual(more,['A','C']);
  assert.equal(account[0],'C');
  console.log('PASS explicit third-account toggle');
  console.log('PASS pinned stays B, global B -> A, two fresh samples');
  console.log('PASS: 3 cold starts, external switch, reload, unchanged account');
})().catch(e=>{console.error(e);process.exitCode=1;});
