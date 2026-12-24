const {t}=require('./locale');
const {spawn}=require('node:child_process');
const path=require('node:path');
const readline=require('node:readline');

// Only return the numeric usage fields. Never log RPC payloads or account data.
function clean(result,now=Date.now()){
  const q=result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  const windows=[q?.primary,q?.secondary].filter(w=>Number.isFinite(w?.usedPercent)).map(w=>({
    left:Math.max(0,Math.min(100,100-w.usedPercent)),
    mins:Number.isFinite(w.windowDurationMins)?w.windowDurationMins:0,
    reset:Number.isFinite(w.resetsAt)?w.resetsAt*1000:0
  }));
  if(!windows.length)throw Error('no limits');
  return {at:now,windows};
}
function describe(q,detail=false,now=Date.now()){
  if(!Array.isArray(q?.windows)||!q.windows.length||q.windows.some(w=>!Number.isFinite(w?.left)))return t('Not checked','未查询');
  const stamp=value=>new Date(value).toLocaleString(t('en-US','zh-CN'),{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  return q.windows.map(({mins,left,reset})=>{
    const label=mins===10080?t('Weekly','周'):mins&&mins%60===0?mins/60+'h':mins?mins+'m':t('Usage','额度');
    if(reset && reset<=now)return label+' '+t('Refresh needed','待刷新');
    return label+' '+left+'%'+(detail&&reset?t(' (resets ','（')+stamp(reset)+t(')',' 重置）'):'');
  }).join(' / ')+(detail?t(' · Checked ',' · 采样 ')+stamp(q.at):'');
}
function query(cli,home){
  return new Promise((resolve,reject)=>{
    const env={...process.env,CODEX_HOME:home,NODE_TLS_REJECT_UNAUTHORIZED:'1'};
    for (const k of ['OPENAI_API_KEY','CODEX_API_KEY','CODEX_ACCESS_TOKEN']) delete env[k];
    const child=spawn(cli,['app-server','--stdio'],{cwd:path.dirname(cli),windowsHide:true,
      env,stdio:['pipe','pipe','ignore']});
    const lines=readline.createInterface({input:child.stdout});
    const timer=setTimeout(()=>finish(),20000);
    let done=false;
    function finish(q){
      if(done)return;
      done=true;clearTimeout(timer);lines.close();child.stdin.end();
      if(child.exitCode===null)child.kill();
      if(q)resolve(q);else reject(Error(t('Could not read usage. Check Codex sign-in and network access.','额度查询失败，请检查 Codex 登录和网络。')));
    }
    child.on('error',()=>finish());child.on('close',()=>finish());child.stdin.on('error',()=>finish());
    const send=m=>child.stdin.write(JSON.stringify(m)+'\n');
    lines.on('line',line=>{
      let m;try{m=JSON.parse(line);}catch{return;}
      if(m.method||done)return;
      if(m.error)return finish();
      if(m.id===1){
        send({method:'initialized'});
        send({id:2,method:'account/rateLimits/read',params:null});
      }else if(m.id===2){
        try{finish(clean(m.result));}catch{finish();}
      }
    });
    send({id:1,method:'initialize',params:{clientInfo:{name:'local_codex_usage',version:'0.2.0'}}});
  });
}
module.exports={query,describe,clean};
