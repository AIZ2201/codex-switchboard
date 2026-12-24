'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const cp=require('node:child_process');
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'switchboard-remove-'));
const login=path.join(root,'login'),active=path.join(root,'auth.json');
process.env.LOCALAPPDATA=root;
const {layout}=require('./pinned');
const fake=sub=>JSON.stringify({tokens:{access_token:'mock',refresh_token:'mock',id_token:'mock.'+Buffer.from(JSON.stringify({sub})).toString('base64url')+'.mock'}});
function run(action,expected,target){
  const args=['-NoProfile','-NonInteractive','-File',path.resolve('store.ps1'),'-HomePath',root,'-LoginDir',login,'-Action',action];
  if(expected)args.push('-Expected',expected);
  if(target)args.push('-Target',target);
  const p=cp.spawnSync('powershell.exe',args,{encoding:'utf8',timeout:15000});
  assert.ok(p.stdout.trim(),p.stderr||'no result');
  return p.stdout.trim();
}
function add(name,expected){
  fs.writeFileSync(path.join(login,'auth.json'),fake(name));
  return run('add',expected);
}
try {
  fs.mkdirSync(login);
  fs.writeFileSync(active,fake('one'));
  const b=add('two','A|'),c=add('three',b);
  assert.match(c,/^C\|/);
  assert.equal(run('remove',c,'C'),'error|changed');
  assert.equal(run('remove',b,'A'),'error|changed');
  assert.equal(run('remove',c,'../A'),'error|changed');
  const dir=layout(root,'B').dir,auth=path.join(dir,'auth.json');
  fs.mkdirSync(dir,{recursive:true});
  assert.equal(run('reuse','B'),'B|');
  const marker=path.join(dir,'switchboard-'+process.pid+'.window');
  fs.writeFileSync(marker,'');
  assert.equal(run('remove',c,'B'),'error|inuse');
  fs.unlinkSync(marker);
  fs.writeFileSync(auth,fake('unrelated'));
  assert.equal(run('remove',c,'B'),'error|wrongslot');
  assert.equal(fs.readFileSync(auth,'utf8'),fake('unrelated'));
  fs.writeFileSync(auth,fake('two'));
  const snapshot=path.join(root,'codex-switch-usage-B.json');
  fs.writeFileSync(snapshot,'{}');
  const prefs=path.join(dir,'config.toml');
  fs.writeFileSync(prefs,'# preserved');
  const after=run('remove',c,'B');
  assert.match(after,/^C\|/);
  assert.equal(run('list'),'AC|');
  assert.equal(fs.readFileSync(active,'utf8'),fake('three'));
  for(const f of [auth,snapshot,path.join(dir,'codex-switch.sync')])assert.ok(!fs.existsSync(f));
  assert.equal(fs.readFileSync(prefs,'utf8'),'# preserved');
  const a=run('switch',after,'A');
  assert.match(a,/^A\|/);
  const single=run('remove',a,'C');
  assert.equal(run('list'),'A|');
  assert.equal(run('remove',single,'A'),'error|changed');
  const newB=add('four',single);
  assert.match(newB,/^B\|/);
  const onlyB=run('remove',newB,'A');
  assert.equal(run('list'),'B|');
  assert.match(add('two',onlyB),/^A\|/);
  assert.equal(fs.readFileSync(active,'utf8'),fake('two'));
  console.log('PASS active, stale, busy, wrong identity, sparse slots, cleanup and re-add');
}finally{
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
}
