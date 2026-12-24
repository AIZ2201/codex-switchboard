'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'codex-inline-'));
process.env.LOCALAPPDATA=tmp;
const pin=require('./pinned'),inline=require('./inline');
const root=path.join(tmp,'root'),dir=pin.layout(root,'B').dir;
const log=path.join(tmp,'logs','window1','exthost');
const calls=[];
let saved;
const ctx={extension:{id:'AIZ2201.codex-switchboard'},storageUri:{},logUri:{fsPath:path.join(log,'extension')},workspaceState:{
  get:()=>saved,update:async(k,value)=>{saved=value;}
}};
const v={extensions:{getExtension:()=>({isActive:false})},workspace:{getConfiguration:()=>({get:()=>false})},
  commands:{executeCommand:async id=>{calls.push(id);}}};
const start=()=>inline.start(v,ctx,root);
(async()=>{
  try{
    fs.mkdirSync(log,{recursive:true});
    fs.mkdirSync(path.join(root,'skills'),{recursive:true});
    await pin.prepare(root,dir);
    fs.writeFileSync(path.join(root,'config.toml'),'model = "example"');
    fs.writeFileSync(path.join(root,'AGENTS.md'),'中文');
    fs.writeFileSync(path.join(dir,'auth.json'),'{}');
    await inline.inherit(root,dir);
    assert.equal(fs.readFileSync(path.join(dir,'AGENTS.md'),'utf8'),'中文');
    assert.equal(fs.realpathSync(path.join(dir,'skills')),fs.realpathSync(path.join(root,'skills')));
    fs.writeFileSync(path.join(dir,'AGENTS.md'),'local');
    assert.deepEqual(await inline.inherit(root,dir),['AGENTS.md']);
    await start().switchTo('B');
    assert.deepEqual(calls,['workbench.action.closeAuxiliaryBar','workbench.action.reloadWindow']);
    const logText='Extension host with pid '+process.pid+' started\n';
    const first='_doActivateExtension aiz2201.codex-switchboard,';
    const second='_doActivateExtension openai.chatgpt,';
    fs.writeFileSync(path.join(log,'exthost.log'),logText+second+first);
    assert.equal(await start().finish(),false);
    fs.writeFileSync(path.join(log,'exthost.log'),logText+first.replace("aiz2201","AIZ2201")+second);
    assert.equal(await start().finish(),true);
    assert.equal(process.env.CODEX_HOME,dir);
    assert.equal(process.env.CODEX_SQLITE_HOME,root);
    assert.equal(start().repair,true);
    const other={...ctx,logUri:{fsPath:ctx.logUri.fsPath.replace('window1','window2')}};
    assert.equal(inline.start(v,other,root).slot,undefined);
    await start().switchTo(null);
    await start().finish();
    assert.equal(saved,undefined);
    console.log('PASS inline, early activation detection, window scope, inheritance, follow');
  }finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});}
})().catch(e=>{console.error(e);process.exitCode=1;});
