'use strict';
const dashboard=require('./dashboard');

// Only live readings from this decision are eligible. Never fall back to the display cache.
async function choose({slots,current,limited,exhaustedOnly=false,prefs,read,valid}){
  const usage=new Map();
  const rows=()=>dashboard.summarize(slots,k=>usage.get(k),prefs);
  const triggered=()=>rows().some(x=>x.slot===current&&(exhaustedOnly?x.exhausted:x.low));
  const best=()=>dashboard.recommend(rows(),prefs.strategy,current);
  if(!valid()||!slots.includes(current))return;
  // A terminal usageLimitExceeded already confirms exhaustion. Its quota
  // endpoint may be slow or unavailable. Still verify each candidate live.
  if(!limited){
    usage.set(current,await read(current));
    if(!valid()||!triggered())return;
  }
  for(const k of dashboard.order(slots,prefs.priority)){
    if(!valid())return;
    if(k===current)continue;
    try{usage.set(k,await read(k))}catch{continue}
    if(prefs.strategy==='priority'&&best())break;
  }
  if(!valid())return;
  const target=best();
  if(!target)return {unavailable:true};
  return {slot:target.slot,eligible:()=>valid()&&(limited||triggered())&&best()?.slot===target.slot};
}
// Keep only the caller's execution settings in memory, never the original prompt or attachments.
function continuationOptions(p){
  if(!p||!['on-request','on-failure','untrusted'].includes(p.approvalPolicy)||
    (!p.permissions&&!p.sandboxPolicy)||
    (p.permissions!=null&&![':read-only',':workspace-write'].includes(p.permissions))||
    (p.sandboxPolicy!=null&&!['readOnly','workspaceWrite'].includes(p.sandboxPolicy.type))||
    p.outputSchema!=null||p.collaborationMode!=null)return;
  const result={};
  for(const key of ['approvalPolicy','approvalsReviewer','permissions','sandboxPolicy','model','effort',
    'serviceTier','disabledPluginIds','runtimeWorkspaceRoots','multiAgentMode','personality','summary'])
    if(p[key]!=null)result[key]=p[key];
  return result;
}
module.exports={choose,continuationOptions};
