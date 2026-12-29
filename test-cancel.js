'use strict';
const assert=require('node:assert/strict');
const source=require('node:fs').readFileSync('extension.js','utf8');
const vm=require('node:vm');
const pkg=require('./package.json');
assert.ok(pkg.contributes.views.explorer.some(v=>v.id==='codexGlobal.accounts'));
assert.ok(!pkg.contributes.commands.some(c=>c.command==='codexGlobal.cancel'));
assert.equal(require('./pinned').open,undefined);

async function exercise(language,fixed){
  const cn=language==='zh-cn',commands={},events=[],bar={show(){}};
  const slot=fixed||'A',state=slot+'|';
  let menu,confirm=false;
  const v={
    env:{language},StatusBarAlignment:{Right:1},
    extensions:{getExtension:()=>({extensionPath:'mock'})},
    commands:{registerCommand(id,fn){commands[id]=fn;},executeCommand(id){events.push(id);}},
    workspace:{getConfiguration:()=>({get:()=>undefined})},
    window:{
      createStatusBarItem:()=>bar,
      showQuickPick:async items=>{
        if(items[0]?.slot){
          assert.match(items.find(i=>i.slot==='C').label,/C · Free/);
          return items.find(i=>i.slot==='C');
        }
        menu=items;
        return items.find(i=>i.pin);
      },
      showWarningMessage:async(msg,opts,ok)=>confirm?ok:undefined,
      showErrorMessage:assert.fail
    }
  };
  const sample={planType:'free',at:Date.now(),windows:[{mins:43200,left:0,reset:Date.now()+7200000}]};
  const mocks={vscode:v,
    'node:fs':{existsSync:()=>true,watchFile(){},writeFileSync(){},
      readFileSync:()=>JSON.stringify(sample),promises:{writeFile:async()=>{},rename:async()=>{}}},
    'node:child_process':{execFile(_,args,opts,cb){
      const action=args[args.indexOf('-Action')+1];
      events.push(action);
      cb(null,action==='list'?'ABC|':state);
    },spawn:()=>assert.fail('Unexpected login or new window')},
    './inline':{start:()=>({id:'local',slot:fixed,dir:fixed?'independent':undefined,
      finish:async()=>true,switchTo:async s=>events.push('reload '+s)}),inherit:async()=>[]},
    './pinned':{layout:()=>({dir:'local'}),prepare:async()=>{}},
    './quota':{...require('./quota'),query:async()=>sample}
  };
  const api={};
  vm.runInNewContext(source,{exports:api,process:{pid:1,platform:'win32',env:{CODEX_HOME:'mock',SystemRoot:'mock'}},__dirname:'.',require:k=>mocks[k]||require(k)});
  await api.activate({subscriptions:[]});
  assert.equal(bar.command,'codexGlobal.choose');
  assert.match(bar.text,/ · Free · 30/);
  assert.match(bar.tooltip,cn?/C · Free 剩余 · 30 天 0%.*重置/:/C · Free remaining · 30d 0%.*resets/);
  await commands[bar.command]();
  assert.ok(menu.some(i=>i.pin)&&menu.some(i=>i.all)&&menu.some(i=>i.priority));
  assert.equal(menu.some(i=>i.follow),!!fixed);
  assert.ok(!menu.some(i=>i.separate||i.usage));
  assert.ok(!events.includes('reuse')&&!events.includes('reload C'));
  assert.equal(commands['codexGlobal.cancel'],undefined);
  confirm=true;
  await commands['codexGlobal.pin']();
  assert.deepEqual(events.slice(-3),['reuse','verify','reload C']);
  await commands['codexGlobal.usage']();
  assert.ok(events.includes('codexGlobal.accounts.focus'));
}
(async()=>{
  for(const language of ['zh-cn','en'])for(const slot of [undefined,'B'])await exercise(language,slot);
  console.log('PASS simplified menu, retained usage command, tooltip, cancel and in-place switch');
})().catch(e=>{console.error(e);process.exitCode=1;});
