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
function summarize(slots,get,settings,now=Date.now()){
  const rows=order(slots,settings.priority).map(slot=>{
    const q=get(slot),windows=Array.isArray(q?.windows)?q.windows.filter(w=>Number.isFinite(w?.left)):[];
    const fresh=!!windows.length&&q.at<=now&&now-q.at<Math.max(15,settings.minutes*2)*60000&&
      windows.every(w=>Number.isFinite(w.left)&&(!w.reset||w.reset>now));
    const low=fresh&&windows.some(w=>w.left<=settings.low);
    const reset=Math.min(...windows.map(w=>w.reset).filter(t=>t>now));
    const remaining=fresh&&isFinite(reset)?t(' · Resets in ',' · 最近重置 ')+countdown(reset-now):'';
    const desc=quota.describe(q,false,now)+(q&&!fresh?t(' · Stale',' · 旧数据'):low?t(' · Low',' · 低额度'):'')+remaining;
    const label=slot+quota.planSuffix(q);
    return {slot,label,low,fresh,desc,detail:quota.describe(q,true,now),reset};
  });
  const best=rows.find(row=>row.fresh&&!row.low);
  if(best)best.recommended=true;
  return rows;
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
module.exports={order,countdown,summarize,attach};
