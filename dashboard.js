'use strict';
const {t}=require('./locale');
const quota=require('./quota');
function order(slots,preferences){
  return [...new Set([...(Array.isArray(preferences)?preferences:[]),...slots])].filter(x=>slots.includes(x));
}
function countdown(ms){
  const minutes=Math.ceil(ms/60000);
  if(minutes<=0)return t('Refresh needed','待刷新');
  const hours=Math.floor(minutes/60);
  return (hours>=24?Math.floor(hours/24)+t('d ','天'):'')+(hours?hours%24+t('h ','时'):'')+minutes%60+t('m','分');
}
// Match the duration reported by Codex. A primary window can be weekly or monthly.
const defaults={free:20,plus:10,pro:3,other:10};
const percent=n=>Number.isInteger(n)&&n>=0&&n<=100;
function settings(conf){
  const legacy=conf.inspect?.('lowPercent')?.globalValue;
  const thresholds={};
  for(const key of ['fiveHour','weekly','other']){
    const name=key+'Percent';
    // VS Code merges object defaults. Only explicit entries override a legacy preference.
    thresholds[key]=conf.inspect?conf.inspect(name)?.globalValue:conf.get(name);
  }
  return {priority:conf.get('priority'),minutes:conf.get('refreshMinutes')??5,
    low:legacy,thresholds,strategy:conf.get('strategy')||'priority',
    alerts:conf.get('lowPercent')!==0};
}
function threshold(plan,mins,prefs){
  const period=mins===300?'fiveHour':mins===10080?'weekly':'other';
  const group=['pro','prolite','promax'].includes(plan)?'pro':
    ['free','plus'].includes(plan)?plan:'other';
  const override=prefs.thresholds?.[period]?.[group];
  if(percent(override))return override;
  return percent(prefs.low)?prefs.low:defaults[group];
}
function recommend(rows,strategy,exclude){
  const eligible=rows.filter(r=>r.slot!==exclude&&r.fresh&&!r.low);
  if(strategy==='lowest')eligible.sort((a,b)=>a.left-b.left);
  if(strategy==='highest')eligible.sort((a,b)=>b.left-a.left);
  if(strategy==='soonest')eligible.sort((a,b)=>a.reset-b.reset);
  return eligible[0]; // Stable sort preserves account priority for ties.
}
function summarize(slots,get,settings,now=Date.now()){
  const rows=order(slots,settings.priority).map(slot=>{
    const q=get(slot),windows=Array.isArray(q?.windows)?q.windows:[];
    const fresh=!!windows.length&&Number.isFinite(q.at)&&q.at<=now&&now-q.at<Math.max(15,(settings.minutes??5)*2)*60000&&
      windows.every(w=>Number.isFinite(w?.left)&&w.left>=0&&w.left<=100&&
        (w.reset==null||w.reset===0||Number.isFinite(w.reset)&&w.reset>now));
    const left=fresh?Math.min(...windows.map(w=>w.left)):undefined;
    const triggers=fresh?windows.filter(w=>w.left<=threshold(q.planType,w.mins,settings)):[];
    const low=triggers.length>0,exhausted=left===0;
    const cause=triggers.map(w=>quota.windowLabel(w.mins)+' '+w.left+'%').join(' / ');
    const reset=fresh?Math.min(...windows.map(w=>w.reset).filter(t=>t>now)):Infinity;
    const remaining=isFinite(reset)?t(' · Resets in ',' · 最近重置 ')+countdown(reset-now):'';
    const desc=quota.describe(q,false,now)+(q&&!fresh?t(' · Stale',' · 旧数据'):exhausted?t(' · Exhausted',' · 已用尽'):low?t(' · Low',' · 低额度'):'')+remaining;
    const label=slot+quota.planSuffix(q);
    const alertKey=JSON.stringify([slot,q?.planType,exhausted,triggers.map(w=>[w.mins,w.reset])]);
    return {slot,label,low,exhausted,cause,alertKey,left,fresh,desc,detail:quota.describe(q,true,now),reset};
  });
  const best=recommend(rows,settings.strategy);
  if(best)best.recommended=true;
  return rows;
}
function warning(cur,best,reload){
  return t('Codex account ','Codex 账号 ')+cur.label+
    (cur.exhausted?t(' · Exhausted · ',' · 已用尽 · '):t(' · Low · ',' · 额度较低 · '))+cur.cause+
    (best?t(' — Recommended ','，推荐 ')+best.label:t(' — Refresh all accounts to compare','，可刷新全部账号后再比较'))+
    (reload?t('. Finish all tasks in this window first. Local history is shared.','。请先结束当前窗口的任务。账号间共享本地对话。'):'');
}
function attach(v,ctx,read,choose){
  const changed=new v.EventEmitter();
  const provider={
    onDidChangeTreeData:changed.event,
    getChildren:()=>read().rows,
    getTreeItem:row=>{
      const {current,independent}=read();
      const active=row.slot===current;
      const item=new v.TreeItem(t('Account ','账号 ')+row.label+(active?(independent?t(' · This window',' · 独立使用中'):t(' · Global',' · 全局使用中')):'')+(row.recommended?t(' · Recommended',' · 推荐'):''));
      item.iconPath=new v.ThemeIcon(row.low?'warning':active?'check':row.recommended?'star-full':'account');
      item.description=row.desc;
      item.tooltip=row.label+' · '+row.detail+t('\nClick for account actions','\n点击选择操作');
      item.command={command:'codexGlobal.account',title:t('Account actions','账号操作'),arguments:[row.slot]};
      return item;
    }
  };
  ctx.subscriptions.push(changed,v.window.registerTreeDataProvider('codexGlobal.accounts',provider),
    v.commands.registerCommand('codexGlobal.account',slot=>choose(false,false,false,slot)));
  return ()=>changed.fire(undefined);
}
module.exports={order,countdown,summarize,attach,settings,threshold,recommend,warning};
