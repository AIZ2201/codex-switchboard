'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const code=require('node:fs').readFileSync('extension.js','utf8');
async function exercise(language){
  const cn=language==='zh-cn';
  const commands={},notes=[],errors=[],operations=[];
  let selected,confirmed=false,slots='ABC',priority=['B','C','A'];
  const bar={show(){}};
  const api={};
  const vscode={
    env:{language},StatusBarAlignment:{Right:1},ConfigurationTarget:{Global:1},
    extensions:{getExtension:()=>undefined},
    workspace:{getConfiguration:()=>({
      get:key=>key==='priority'?priority:false,update:async(_,order)=>{priority=order;}
    })},
    window:{
      createStatusBarItem:()=>bar,
      showQuickPick:async choices=>{assert.equal([...choices].join(''),'BC');return selected;},
      showWarningMessage:async(message,opts,ok)=>{
        assert.equal(opts.modal,true);
        assert.match(message,cn?/移除已保存的账号 B/:/Remove saved account B/);
        return confirmed?ok:undefined;
      },
      showErrorMessage:msg=>errors.push(msg),showInformationMessage:msg=>notes.push(msg)
    },
    commands:{registerCommand(id,fn){commands[id]=fn;},executeCommand(){}}
  };
  const mocks={vscode,'node:fs':{existsSync:()=>true,watchFile(){}},'node:child_process':{
    execFile(_,args,opts,cb){
      const action=args[args.indexOf('-Action')+1];
      if(action==='remove'){
        assert.equal(args[args.indexOf('-Target')+1],'B');
        assert.equal(args[args.indexOf('-Expected')+1],'A|'+'a'.repeat(32));
        operations.push(action);slots='AC';
      }
      cb(null,action==='list'?slots+'|':'A|'+'a'.repeat(32));
    }
  }};
  vm.runInNewContext(code,{exports:api,process:{platform:'win32',env:{CODEX_HOME:'mock',SystemRoot:'mock'}},__dirname:'.',require:k=>mocks[k]||require(k)});
  await api.activate({subscriptions:[]});
  const remove=commands['codexGlobal.remove'];
  await remove();
  selected='B';
  await remove();
  assert.equal(operations.length,0);
  confirmed=true;
  await remove();
  assert.deepEqual(errors,[]);
  assert.deepEqual(operations,['remove']);
  assert.equal(priority.join(''),'CA');
  assert.equal(notes.length,1);
  assert.match(bar.text,/Codex · A/);
}
(async()=>{for(const lang of ['zh-cn','en'])await exercise(lang);
console.log('PASS remove picker, cancellation, confirmation, priority cleanup and locale');})().catch(e=>{console.error(e);process.exitCode=1;});