require('./locale').setLanguage('zh-cn');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const pin=require('./pinned');
const base=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'switch-cancel-'));
const root=path.join(base,'global');
const spawn=cp.spawn;
const original=process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA=base;
const {dir}=pin.layout(root,'A');
async function test(mode){
  let cancel,current,child,disposed=false;
  const v={ProgressLocation:{Notification:1},workspace:{workspaceFile:{scheme:'file',fsPath:base}},
    extensions:{getExtension:()=>({extensionPath:base})},
    window:{showWarningMessage:async()=>'独立验证',withProgress:async(opts,fn)=>{
      assert.equal(opts.cancellable,true);
      return fn({report(){}},{onCancellationRequested(cb){cancel=cb;return {dispose(){disposed=true;}}}});
    }}};
  cp.spawn=(_,args,opts)=>{
    assert.deepEqual(args,['login']);
    child=spawn(process.execPath,['-e','setTimeout(()=>{},10000)'],opts);
    child.once('spawn',()=>setTimeout(()=>mode==='button'?cancel():current.abort(),100));
    return child;
  };
  await assert.rejects(pin.open(v,{},root,'A',()=>assert.fail('unexpected verification'),c=>{current=c;}),{name:'AbortError'});
  assert.ok(child.killed&&disposed);
  assert.ok(!fs.existsSync(path.join(dir,'auth.json')));
  assert.ok(!fs.readdirSync(path.dirname(dir)).some(s=>s.startsWith('login-')));
  console.log('PASS',mode,'cancelled, process closed and temporary directory removed');
}
(async()=>{try{
  await test('button');await test('status');
  const events=[];
  const ext={id:'mock',packageJSON:{version:'1'},extensionPath:path.join(base,'fixture')};
  fs.mkdirSync(ext.extensionPath);fs.writeFileSync(path.join(ext.extensionPath,'package.json'),'{}');
  const v={ProgressLocation:{Notification:1},workspace:{workspaceFile:{scheme:'file',fsPath:base}},
    extensions:{getExtension:()=>ext},
    window:{showWarningMessage:async()=> '复用登录',withProgress:async(opts,fn)=>
      fn({report(){}},{onCancellationRequested(){return {dispose(){}};}})}};
  cp.spawn=(_,args,opts)=>{
    assert.ok(!args.includes('login'));
    assert.equal(opts.env.CODEX_HOME,dir);
    events.push('window');
    const child=new (require('events').EventEmitter)();
    child.unref=()=>{};
    process.nextTick(()=>child.emit('spawn'));
    return child;
  };
  await pin.open(v,{extension:ext},root,'A',async(action,slot)=>events.push(action+slot),()=>{});
  assert.deepEqual(events,['reuseA','window']);
  console.log('PASS reuse before launch without browser');
}finally{
  cp.spawn=spawn;process.env.LOCALAPPDATA=original;
  for(const item of ['sessions','archived_sessions','thread-writer-locks']){
    const link=path.join(dir,item);if(fs.existsSync(link))fs.unlinkSync(link);
  }
  fs.rmSync(base,{recursive:true,force:true});
}})();
