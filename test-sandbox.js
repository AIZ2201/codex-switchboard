'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
const {preferNative,upgrade}=require('./sandbox');
const {inherit}=require('./inline');
const base='approval_policy = "on-request"\r\napprovals_reviewer = "user"\r\n[windows]\r\nsandbox = "elevated" # 中文\r\n';
const improved=base+'[features]\r\nprefer_mxc = true\r\n';
const apply=s=>preferNative(Buffer.from(s)).toString();
assert.equal(apply(base),improved);
assert.equal(apply(improved),improved);
const existing='[features] # test\nx = false\n'+base.replaceAll('\r','').replace('"user"','"auto_review"');
assert.equal(apply(existing),existing.replace('\nx','\nprefer_mxc = true\nx'));
for(const s of [
  base+'[features]\nprefer_mxc = false',base+'[ "features" ]\nprefer_mxc=false',
  'features = { y = true }\n'+base,'features.x=true\n'+base,
  'note = """\n'+base+'"""',base.replace('elevated','unelevated'),
  base.replace('windows','other'),base.replace('elevated','mxc'),''
])assert.equal(apply(s),s);
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'switch-sandbox-'));
 try{
  const dir=path.join(root,'slot'),src=path.join(root,'config.toml');
  const config=path.join(dir,'config.toml'),stamp=path.join(dir,'codex-switch.inherit.json');
  fs.mkdirSync(dir);
  fs.writeFileSync(src,base);
  fs.writeFileSync(config,base);
  assert.equal(await upgrade(root,dir),false);
  fs.writeFileSync(stamp,JSON.stringify({'config.toml':'other'}));
  assert.equal(await upgrade(root,dir),false);
  fs.writeFileSync(stamp,JSON.stringify({'config.toml':hash(base)}));
  assert.equal(await upgrade(root,dir),true);
  assert.equal(await upgrade(root,dir),false);
  assert.equal(fs.readFileSync(config,'utf8'),improved);
  assert.equal(JSON.parse(fs.readFileSync(stamp))['config.toml'],hash(improved));
  assert.equal(fs.readFileSync(src,'utf8'),base);
  fs.writeFileSync(src,existing);
  assert.deepEqual(await inherit(root,dir),[]);
  assert.equal(fs.readFileSync(config,'utf8'),apply(existing));
  fs.writeFileSync(config,base+'# local');
  assert.equal(await upgrade(root,dir),false);
  assert.deepEqual(await inherit(root,dir),['config.toml']);
  assert.equal(fs.readFileSync(config,'utf8'),base+'# local');
  assert.equal(fs.readFileSync(src,'utf8'),existing);
  console.log('PASS sandbox migration, explicit settings, approvals, CRLF, UTF-8, local edits');
 }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
})().catch(e=>{console.error(e);process.exitCode=1;});
