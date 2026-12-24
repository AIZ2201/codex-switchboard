const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),rl=require('node:readline'),assert=require('node:assert/strict');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'codex-resume-test-'));
const cli=process.argv[2];
async function run(id){
 const child=cp.spawn(cli,['app-server','--stdio'],{cwd:home,env:{...process.env,CODEX_HOME:home,CODEX_SQLITE_HOME:home,OPENAI_API_KEY:'',CODEX_API_KEY:'',CODEX_ACCESS_TOKEN:''},stdio:['pipe','pipe','ignore']});
 const send=m=>child.stdin.write(JSON.stringify(m)+'\n');
 const lines=rl.createInterface({input:child.stdout});
 const timeout=setTimeout(()=>child.kill(),12000);
 try{
 send({id:1,method:'initialize',params:{clientInfo:{name:'local_resume_test',version:'1'}}});
 for await(const line of lines){
 const m=JSON.parse(line);if(m.method)continue;
 if(m.error)throw Error('Request '+m.id+': '+m.error.message.slice(0,170));
 if(m.id===1){send({method:'initialized'});send({id:2,method:id?'thread/resume':'thread/start',params:id?{threadId:id}:{cwd:home,ephemeral:false}});}
 if(m.id===2){
 if(id){assert.equal(m.result.thread.id,id);assert.ok(JSON.stringify(m.result.thread.turns).includes('LOCAL_TEST_314'));console.log('PASS same thread id and local message');return;}
 id=m.result.thread.id;
 send({id:3,method:'turn/start',params:{threadId:id,input:[{type:'text',text:'LOCAL_TEST_314'}]}});
 }
 if(m.id===3){await new Promise(r=>setTimeout(r,2200));return id;}
 }
 throw Error('timeout');
 }finally{clearTimeout(timeout);if(child.exitCode===null&&child.signalCode===null){const wait=require('node:events').once(child,'exit');child.kill();await wait;}}
}
const server=require('node:http').createServer((req,res)=>{
 const output={type:'message',id:'msg_test',role:'assistant',status:'completed',content:[{type:'output_text',text:'LOCAL_REPLY_159',annotations:[]}]};
 const response={id:'resp_test',object:'response',status:'completed',output:[output]};
 res.writeHead(200,{'Content-Type':'text/event-stream'});
 for(const evt of [{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',item:{...output,content:[]},output_index:0},{type:'response.output_item.done',item:output,output_index:0},{type:'response.completed',response}])res.write('event: '+evt.type+'\ndata: '+JSON.stringify(evt)+'\n\n');
 res.end();
});
(async()=>{try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 fs.writeFileSync(path.join(home,'config.toml'),'model_provider="mock"\nmodel="gpt-5"\n[model_providers.mock]\nname="mock"\nwire_api="responses"\nbase_url="http://127.0.0.1:'+server.address().port+'/v1"\n');
 const id=await run();
 const f=fs.readdirSync(home,{recursive:true}).find(p=>p.endsWith(id+'.jsonl'));
 assert.ok(fs.readFileSync(path.join(home,f),'utf8').includes('LOCAL_REPLY_159'));
 await run(id);
}finally{server.close();await fs.promises.rm(home,{recursive:true,force:true,maxRetries:5});}})();
