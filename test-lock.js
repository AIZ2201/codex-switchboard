const fs=require('fs'),path=require('path'),cp=require('child_process'),os=require('os'),assert=require('assert/strict');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-lock-check-'));
const a=path.join(root,'A'),b=path.join(root,'B'),children=[];
let hits=0,release;
const server=require('http').createServer((req,res)=>{
 hits++;
 const output={type:'message',id:'msg_test',role:'assistant',status:'completed',content:[{type:'output_text',text:'LOCAL_REPLY_159',annotations:[]}]};
 const response={id:'resp_test',object:'response',status:'completed',output:[output]};
 res.writeHead(200,{'Content-Type':'text/event-stream'});
 function send(evt){res.write('event: '+evt.type+'\ndata: '+JSON.stringify(evt)+'\n\n');}
 send({type:'response.created',response:{...response,status:'in_progress',output:[]}});
 const finish=()=>{send({type:'response.output_item.added',item:{...output,content:[]},output_index:0});send({type:'response.output_item.done',item:output,output_index:0});send({type:'response.completed',response});res.end();};
 if(hits===1)release=finish;else finish();
});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function start(home){
 const c=cp.spawn(process.argv[2],['app-server','--stdio'],{cwd:root,env:{...process.env,CODEX_HOME:home,CODEX_SQLITE_HOME:a,OPENAI_API_KEY:'',CODEX_API_KEY:'',CODEX_ACCESS_TOKEN:''},stdio:['pipe','pipe','ignore']});
 children.push(c);
 let seq=0; const pending=new Map();
 require('readline').createInterface({input:c.stdout}).on('line',l=>{const m=JSON.parse(l);if(!m.method)pending.get(m.id)?.(m);});
 function rpc(method,params){return new Promise((resolve,reject)=>{
 const id=++seq,t=setTimeout(()=>reject(Error('timeout '+method)),12000);
 pending.set(id,m=>{clearTimeout(t);if(m.error)reject(Error(m.error.message.slice(0,240)));else resolve(m.result)});
 c.stdin.write(JSON.stringify({id,method,params})+'\n');
 });}
 await rpc('initialize',{clientInfo:{name:'mock',version:'1'}});
 c.stdin.write('{"method":"initialized"}\n');return rpc;
}
(async()=>{try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 for(const h of [a,b]){
 fs.mkdirSync(h);
 fs.writeFileSync(path.join(h,'config.toml'),'model_provider="mock"\nmodel="gpt-5"\n[model_providers.mock]\nname="mock"\nwire_api="responses"\nbase_url="http://127.0.0.1:'+server.address().port+'/v1"\n');
 }
 await require('./pinned').prepare(a,b);
 const A=await start(a),B=await start(b);
 const threadId=(await A('thread/start',{cwd:root})).thread.id;
 const turn={threadId,input:[{type:'text',text:'LOCAL_TEST_314'}]};
 await A('turn/start',turn);
 for(let i=0;i<50&&!release;i++)await wait(100);
 assert.ok(release);
 console.log('writer locks',fs.readdirSync(path.join(a,'thread-writer-locks')).length);
 try{await B('thread/resume',{threadId});console.log('B resume OK');await B('turn/start',turn);console.log('B start accepted');}catch(e){console.log('B blocked',e.message);}
 await wait(1200);console.log('concurrent requests',hits);
 release();await wait(1400);
 children[0].kill();await wait(450);
 const C=await start(b);
 const listed=await C('thread/list',{limit:50,sourceKinds:['appServer','vscode','cli','unknown']}).catch(()=>C('thread/list',{limit:50}));
 console.log('listed',listed.data.some(t=>t.id===threadId));
 const t=(await C('thread/resume',{threadId})).thread;
 console.log('resumed',t.id===threadId,'context',JSON.stringify(t.turns).includes('LOCAL_REPLY_159'));
 assert.equal(hits,1);assert.ok(JSON.stringify(t.turns).includes('LOCAL_REPLY_159'));
}finally{
 for(const c of children)if(c.exitCode===null&&!c.signalCode)c.kill();
 server.close();await wait(500);
 for(const f of ['sessions','archived_sessions','thread-writer-locks'])if(fs.existsSync(path.join(b,f)))fs.unlinkSync(path.join(b,f));
 await fs.promises.rm(root,{recursive:true,force:true,maxRetries:4});
}})();
