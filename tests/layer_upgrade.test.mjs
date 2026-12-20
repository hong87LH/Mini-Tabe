import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {compose,layerCommand} from '../layer_composer.js';
import {layerSelection,bindSelection,initGroup,recoverNamedGroups,layerSets} from '../agent_api/layer_model.js';
import {exportUnits,nameUnits} from '../agent_api/layer_export.js';
import {createInMemoryWorkspace} from '../agent_api/table_action_api.js';

const fixture=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return ['poster.png','photo.JPG','badge.svg','other.jpeg'].map(name=>({url:path.join(dir,name)}));
};
const loc={tableId:'t',fieldId:'f',rowId:'r'};
function workspace(f){
  const ws=createInMemoryWorkspace({activeTableId:'t',tables:[{id:'t',name:'test',data:{
    fields:[{id:'f',name:'F',type:'attachment'}],records:[{id:'r',f}]
  }}]});
  const run=(action,params,options={})=>ws.execute({version:'0.1',action,confirmed:true,params:{...loc,...params},...options});
  return {ws,run};
}
test('JPEG EXIF and crop use visual coordinates in preview and output',async t=>{
  const [,photo]=fixture(t);
  const raw=Buffer.alloc(60*40*3);
  for(let i=0;i<60*40;i++)raw[3*i+(i%60<30?0:2)]=255;
  for(const orientation of [1,2,6,8]){
    await sharp(raw,{raw:{width:60,height:40,channels:3}}).withMetadata({orientation}).jpeg().toFile(photo.url);
    const vertical=orientation>4;
    const cropData={unit:'ratio',x:0,y:0,width:vertical?1:0.5,height:vertical?0.5:1};
    const [item]=initGroup([{...photo,cropData}]);
    for(const preview of [false,true]){
      const {data,info}=await sharp(await compose([item],[],preview)).raw().toBuffer({resolveWithObject:true});
      assert.deepEqual([info.width,info.height],vertical?[40,60]:[60,40]);
      const center=(info.width*info.height/2+info.width/2)*4;
      assert.ok(data[center+([1,6].includes(orientation)?0:2)]>240);
    }
  }
});
test('JPEG selection, naming, byte-exact independent and detach copies, invalid input safety',async t=>{
  const [out,photo,badge,other]=fixture(t);
  const jpeg=await sharp({create:{width:60,height:80,channels:3,background:'blue'}}).jpeg().toBuffer();
  fs.writeFileSync(photo.url,jpeg);
  fs.writeFileSync(badge.url,'<svg xmlns="http://www.w3.org/2000/svg" width="60" height="80"/>');
  const pending={type:'networkJob'};
  const items=[other,badge,pending,photo];
  const group=initGroup([out,...layerSelection(items,[3,1])]);
  assert.deepEqual(bindSelection(items,[3,1],group),[other,...group,pending]);
  assert.throws(()=>layerSelection(items,[3,3]));
  await layerCommand({mode:'new',items:group});
  const bytes=fs.readFileSync(out.url);
  const full=await layerCommand({mode:'new-full',items:group});
  assert.deepEqual(fs.readFileSync(full[1]),jpeg);
  assert.deepEqual(fs.readFileSync(await layerCommand({mode:'detach',items:group,id:group[1].layer.id})),jpeg);
  const files=nameUnits([{...exportUnits(group,'group')[0],stem:'poster'}]);
  assert.deepEqual(files.map(f=>f.filename),['poster.png','poster[01].jpg','poster[02].svg']);
  const restored=recoverNamedGroups(files.map(f=>({url:f.filename})));
  assert.equal(layerSets(restored).size,1);
  fs.writeFileSync(photo.url,bytes);
  await assert.rejects(layerCommand({mode:'refresh',items:group}));
  assert.deepEqual(fs.readFileSync(out.url),bytes);
});
test('Action group, add and replace accept JPEG sources only, retain PNG cover',t=>{
  const {run}=workspace(fixture(t));
  assert.equal(run('media.layer_group',{indices:[1,0]}).ok,false);
  const {items}=run('media.layer_group',{indices:[0,1]}).data;
  const {group,id}=items[1].layer;
  assert.ok(run('media.layer_configure',{type:'replace',group,id,sourceIndex:3}).ok);
  assert.ok(run('media.layer_configure',{type:'add',group,sourceIndex:3}).ok);
});

import {bindCreatedLayers} from '../agent_api/table_action_api.js';
import {actionPermissions,canTransact,describeAction} from '../agent_api/action_definitions.js';
const create='media.layer_create';
test('create has no write in dry run, validates selection, revision, permissions and confirmation',t=>{
  const [,photo,badge,other]=fixture(t);
  const {run,ws}=workspace([photo,badge,other]);
  const before=structuredClone(ws.getSnapshot());
  const p={sourceIndices:[1,0]};
  const plan=run(create,p,{dryRun:true,confirmed:false});
  assert.ok(plan.ok,JSON.stringify(plan));
  assert.equal(plan.data.newFiles,1);
  assert.deepEqual(plan.data.unselectedIndices,[2]);
  assert.equal(plan.data.items[0].url,badge.url);
  assert.equal(plan.data.warnings.length,1);
  assert.equal(canTransact(create),false);
  assert.deepEqual(actionPermissions(create),['filesystem:compose','write:media']);
  assert.deepEqual(describeAction(create).requiredPermissions,actionPermissions(create));
  for(const sourceIndices of [[1],[0,0],[4,0],[-1,1],['0',1]])assert.equal(run(create,{sourceIndices}).ok,false);
  assert.equal(run(create,p,{confirmed:false}).error.code,'CONFIRMATION_REQUIRED');
  assert.equal(run(create,p,{expectedRevision:98}).error.code,'STALE_WORKSPACE');
  assert.deepEqual(ws.getSnapshot(),before);
});
test('create validates real sources before writing, reserves names and keeps jobs and references',async t=>{
  const [,photo,badge,other]=fixture(t);
  const dir=path.dirname(photo.url);
  const outside=fixture(t)[0].url;
  const pending={type:'networkJob',jobId:'wait'};
  const {run,ws}=workspace([badge,pending,other,photo]);
  const {items,params}=run(create,{sourceIndices:[2,0]}).data;
  const request={mode:'agent-create',items};
  await assert.rejects(layerCommand(request,dir,[dir]));
  await sharp({create:{width:120,height:160,channels:3,background:'blue'}}).jpeg().toFile(photo.url);
  fs.writeFileSync(badge.url,'<svg xmlns="http://www.w3.org/2000/svg" width="60" height="80"/>');
  await assert.rejects(layerCommand(request,dir,[]));
  await assert.rejects(layerCommand(request,dir,[path.dirname(outside)]));
  await assert.rejects(layerCommand({...request,output:{folderPath:path.dirname(outside),filename:'x'}},dir,[dir]));
  assert.equal(fs.existsSync(outside),false);
  const original=path.join(dir,'photo-合成.png');
  fs.writeFileSync(original,'keep');
  const file=await layerCommand(request,dir,[dir]);
  assert.equal(file,path.join(dir,'photo-合成-1.png'));
  assert.equal(fs.readFileSync(original,'utf8'),'keep');
  assert.deepEqual(fs.readFileSync(file),await compose(initGroup(items)));
  const table=ws.getSnapshot().tables[0];
  const group=bindCreatedLayers(table,params,items,file);
  assert.deepEqual(group.map(i=>i.url),[file,photo.url,badge.url]);
  assert.deepEqual(table.data.records[0].f,[group[0],pending,group[1],group[2],other]);
});

import {editGroup,versionItems,cloneCellLayers,participates} from '../agent_api/layer_model.js';
test('visibility metadata is opt-out per instance and survives all three copies, undo and restore',t=>{
  const original=initGroup(fixture(t).slice(0,3));
  const {run}=workspace(original);
  const {group,id}=original[1].layer;
  const set=(includeInComposite,opts)=>run('media.layer_configure',{type:'set_visibility',group,id,includeInComposite},opts);
  const read=()=>run('media.layer_get').data.groups[0];
  assert.equal(set('false').ok,false);
  assert.equal(set(false,{confirmed:false}).error.code,'CONFIRMATION_REQUIRED');
  assert.ok(set(false,{dryRun:true}).ok);
  assert.deepEqual(read(),original);
  assert.ok(set(false).undoToken);
  const changed=JSON.parse(JSON.stringify(read()));
  assert.equal(changed[1].layer.includeInComposite,false);
  assert.deepEqual(run('media.layer_preview',{group}).data.excludedIds,[id]);
  for(const copy of [cloneCellLayers(changed),versionItems(changed,'version.png'),versionItems(changed,['copy.png','1.jpg','2.svg'])]){
    assert.notEqual(copy[1].layer.id,id);
    assert.equal(copy[1].layer.includeInComposite,false);
    assert.ok(participates(copy[2]));
  }
  assert.equal(exportUnits(changed,'group')[0].files.length,3);
  for(const type of ['remove','set_visibility']){
    assert.throws(()=>editGroup(changed,group,{type,id:changed[2].layer.id,includeInComposite:false}),/至少保留/);
  }
  assert.ok(set(true).ok);
  assert.deepEqual(read(),original);
});
test('hidden first source still defines canvas, temporary hiding never writes, no blank overwrite',async t=>{
  const items=initGroup(fixture(t).slice(0,3));
  const [cover,photo,badge]=items;
  await sharp({create:{width:120,height:160,channels:3,background:'blue'}}).jpeg().toFile(photo.url);
  fs.writeFileSync(badge.url,'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');
  const inspect=async input=>{
    const {data,info}=await sharp(input).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    assert.deepEqual([info.width,info.height],[120,160]);
    return [data[3],data[120*80*4]];
  };
  const hidden=[badge.layer.id];
  assert.deepEqual(await inspect(await compose([photo,badge],hidden,true)),[255,0]);
  await layerCommand({mode:'new',items,hidden});
  assert.deepEqual(await inspect(cover.url),[255,255]);
  photo.layer.includeInComposite=false;
  await layerCommand({mode:'refresh',items});
  assert.deepEqual(await inspect(cover.url),[0,255]);
  const linked=await layerCommand({mode:'new',items});
  const full=await layerCommand({mode:'new-full',items});
  for(const f of [linked,full[0]])assert.deepEqual(await inspect(f),[0,255]);
  assert.deepEqual(fs.readFileSync(full[1]),fs.readFileSync(photo.url));
  badge.layer.includeInComposite=false;
  await assert.rejects(layerCommand({mode:'refresh',items}),/至少保留/);
  assert.deepEqual(await inspect(cover.url),[0,255]);
});
