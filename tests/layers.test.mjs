import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {compose,layerCommand,downloadLayers} from '../layer_composer.js';
test('recover contiguous numbered layers only',()=>{
 const files=['a[02].svg','a.png','a[01].png','other.png'].map(url=>({url}));
 const recovered=recoverNamedGroups(files);
 assert.deepEqual(works(recovered).map(i=>i.url),['a.png','other.png']);
 assert.equal(recovered[0].layer.order,2);
 assert.deepEqual(recoverNamedGroups(files.slice(0,2)),files.slice(0,2));
 assert.deepEqual(recoverNamedGroups(recovered),recovered);
});
import {recoverNamedGroups,works,layerSets,initGroup,cloneCellLayers,editGroup} from '../agent_api/layer_model.js';
import {createInMemoryWorkspace} from '../agent_api/table_action_api.js';
const dir=t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'table-layers-'));
 t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 return d;
};
const png=(color)=>sharp({create:{width:30,height:40,channels:4,background:color}}).png().toBuffer();
test('six files, interrupted download, collision and idempotent retry',async t=>{
 const folder=dir(t);
 const blue=await png('blue'),red=await png('red');
 const job={localJobId:'test',resultUrls:Array.from({length:6},(_,i)=>'https://example.org/'+i),downloadConfig:{filename:'poster-1'}};
 const store={patch:async(k,p)=>Object.assign(job,p),getJob:async()=>job};
 const original=path.join(folder,'poster-1[02].png');
 fs.writeFileSync(original,blue);
 let calls=0;
 const transfer=async (url,p)=>{calls++;if(calls===3)throw Error('disconnect');fs.writeFileSync(p,url.endsWith('5')?red:blue)};
 await assert.rejects(downloadLayers(job,store,folder,transfer),/disconnect/);
 assert.deepEqual(job.layerDone,[0,1]);
 await downloadLayers(job,store,folder,transfer);
 assert.equal(calls,7);assert.equal(job.layerItems.length,7);
 assert.equal(path.basename(job.localPath),'poster-2.png');
 assert.equal(works(job.layerItems).length,1);
 assert.deepEqual(fs.readFileSync(original),blue);
 assert.equal((await sharp(job.localPath).raw().toBuffer())[0],255);
 const copy=await layerCommand({mode:'new',items:job.layerItems});
 assert.equal(path.basename(copy),'poster-3.png');
 assert.equal(fs.readdirSync(folder).length,9);
 const before=fs.readFileSync(job.localPath);
 const version=initGroup([{url:copy},...job.layerItems.slice(1)]);
 const moved=editGroup(version,version[0].layer.group,{type:'move',id:version[6].layer.id,order:1});
 await layerCommand({mode:'refresh',items:layerSets(moved).get(version[0].layer.group)});
 assert.deepEqual(fs.readFileSync(job.localPath),before);
 assert.notDeepEqual(fs.readFileSync(copy),before);
 fs.writeFileSync(job.layerItems[6].url,blue);
 assert.deepEqual(fs.readFileSync(job.localPath),before);
 await layerCommand({mode:'refresh',items:job.layerItems});
 assert.notDeepEqual(fs.readFileSync(job.localPath),before);
});
test('SVG, ratio / smart / viewport crops, preview visibility and failure safety',async t=>{
 const d=dir(t),files=initGroup(['out.png','base.png','logo.svg'].map(f=>({url:path.join(d,f)})));
 fs.writeFileSync(files[1].url,await png('blue'));
 fs.writeFileSync(files[2].url,'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"><rect width="30" height="40" fill="red"/></svg>');
 for(const cropData of [{unit:'ratio',x:0,y:0,width:1,height:.75},{sourceBox:{left:0,top:0,right:30,bottom:30}},{imgW:30,imgH:40,maskW:30,maskH:30,x:0,y:5,scale:1}]){
   files[2].cropData=cropData;
   const data=await sharp(await compose(files.slice(1))).raw().toBuffer();
   assert.equal(data[2],255);assert.equal(data[30*5*4],255);
 }
 const visible=await compose(files.slice(1),[files[2].layer.id]);
 assert.equal((await sharp(visible).raw().toBuffer())[30*5*4+2],255);
 await layerCommand({mode:'refresh',items:files});
 const prev=fs.readFileSync(files[0].url);
 const previousRoot=process.env.HONGS_TABLE_COMPOSE_ROOT;
 try{
   delete process.env.HONGS_TABLE_COMPOSE_ROOT;
   await assert.rejects(layerCommand({mode:'agent',items:files}),/HONGS_TABLE_COMPOSE_ROOT/);
   process.env.HONGS_TABLE_COMPOSE_ROOT=dir(t);
   await assert.rejects(layerCommand({mode:'agent',items:files}),/授权范围/);
   process.env.HONGS_TABLE_COMPOSE_ROOT=d;
   const duplicate=await layerCommand({mode:'agent-new',items:files});
   assert.notEqual(duplicate,files[0].url);
   const detached=await layerCommand({mode:'agent-detach',items:files,id:files[2].layer.id});
   assert.notEqual(detached,files[2].url);
   assert.deepEqual(fs.readFileSync(detached),fs.readFileSync(files[2].url));
 }finally{
   if(previousRoot===undefined)delete process.env.HONGS_TABLE_COMPOSE_ROOT;
   else process.env.HONGS_TABLE_COMPOSE_ROOT=previousRoot;
 }
 fs.unlinkSync(files[2].url);
 await assert.rejects(layerCommand({mode:'refresh',items:files}));
 assert.deepEqual(fs.readFileSync(files[0].url),prev);
});
test('flat duplicate paths, separate group identity, cross-cell copies, reference indices',()=>{
 const media=initGroup(['cover.png','same.png','same.png'].map(url=>({url})));
 const copied=cloneCellLayers(media);
 assert.notEqual(media[0].layer.group,copied[0].layer.group);
 assert.equal(layerSets([...media,...copied]).size,2);
 const group=media[0].layer.group;
 const changed=editGroup(media,group,{type:'move',id:media[1].layer.id,order:2});
 assert.equal(changed[1].layer.order,2);assert.equal(media[1].layer.order,1);
 const ws=createInMemoryWorkspace({activeTableId:'t',tables:[{id:'t',name:'T',data:{fields:[{id:'f',name:'F',type:'attachment'},{id:'g',name:'G',type:'aiImage',aiImageConfig:{sourceImageTemplate:'{F}'}}],records:[{id:'r',f:[...media,'normal.png']},{id:'b',f:[]}]}}]});
 const exec=(action,p)=>{const r=ws.execute({version:'0.1',action,params:{tableId:'t',...p},confirmed:true});assert.equal(r.ok,true,JSON.stringify(r.error));return r.data};
 const loc={rowId:'r',fieldId:'f'};
 assert.equal(exec('media.layer_get',loc).groups.length,1);
 for(const action of ['media.layer_compose','media.layer_duplicate','media.layer_detach']){
   const params={tableId:'t',...loc,group,...(action.endsWith('compose')?{overwrite:true}:action.endsWith('detach')?{id:media[1].layer.id}:{})};
   const req={version:'0.1',action,params};
   assert.equal(ws.execute(req).ok,false);
   assert.equal(ws.execute({...req,dryRun:true}).data.dryRun,true);
   assert.equal(ws.execute({...req,confirmed:true}).data.runtimeAction,action);
 }
 assert.deepEqual(exec('media.get_effective_context',{...loc,fieldId:'g'}).items.map(i=>i.index),[0,3]);
 exec('media.layer_configure',{...loc,group,id:media[1].layer.id,type:'move',order:2});
 assert.equal(exec('media.layer_preview',{...loc,group}).items[2].layer.id,media[1].layer.id);
 exec('media.copy_instance',{source:{...loc,index:1},target:{rowId:'b',fieldId:'f'}});
 assert.equal(ws.getSnapshot().tables[0].data.records[1].f[0].layer,undefined);
})

test('normal jobs, versions and layers respect the same folder, first name and reservations',async t=>{
  const {reserveUniqueFilePath,releaseReservedPath}=await import('../download_paths.js');
  const root=dir(t),folderPath=path.join(root,'out','春季');
  const file=path.join(folderPath,'海报.png');
  const job={downloadConfig:{folderPath,filename:'海报'},resultUrls:['https://example.org/1','https://example.org/2'],localJobId:'abc'};
  const store={patch:async(k,p)=>Object.assign(job,p),getJob:async()=>job};
  const bytes=await png('blue');
  await downloadLayers(job,store,root,async(_,p)=>{
    const sibling=path.join(folderPath,'海报[02].png');
    const reserved=reserveUniqueFilePath(sibling);
    releaseReservedPath(reserved);
    assert.notEqual(reserved,sibling);
    fs.writeFileSync(p,bytes);
  });
  assert.equal(job.localPath,file);
  assert.deepEqual(job.layerItems.map(i=>path.basename(i.url)),['海报.png','海报[01].png','海报[02].png']);
  const concurrent=reserveUniqueFilePath(file);
  try{
    assert.equal(path.basename(concurrent),'海报-1.png');
    const next=await layerCommand({mode:'new',items:job.layerItems,output:job.downloadConfig},root);
    assert.equal(path.basename(next),'海报-2.png');
    assert.equal(fs.readdirSync(folderPath).length,4);
  }finally{releaseReservedPath(concurrent)}
});

test('full version copies mixed sources, preserves crops and rolls back incomplete groups',async t=>{
  const root=dir(t);
  const items=initGroup(['a.png','base.png','logo.svg'].map(name=>({url:path.join(root,name)})));
  fs.writeFileSync(items[1].url,await png('blue'));
  fs.writeFileSync(items[2].url,'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"><rect width="30" height="40" fill="red"/></svg>');
  items[2].cropData={unit:'ratio',x:0,y:0,width:1,height:0.5};
  const original=await compose(items.slice(1));
  fs.writeFileSync(items[0].url,original);
  fs.writeFileSync(path.join(root,'a-1[02].svg'),'keep');
  const paths=await layerCommand({mode:'new-full',items});
  assert.deepEqual(paths.map(p=>path.basename(p)),['a-2.png','a-2[01].png','a-2[02].svg']);
  assert.deepEqual(fs.readFileSync(paths[0]),original);
  for(let i=1;i<=2;i++)assert.deepEqual(fs.readFileSync(paths[i]),fs.readFileSync(items[i].url));
  fs.writeFileSync(paths[1],await png('green'));
  fs.writeFileSync(paths[2],'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"/>');
  assert.deepEqual(await compose(items.slice(1)),original);
  const before=fs.readdirSync(root);
  await assert.rejects(layerCommand({mode:'new-full',items:[...items,{url:path.join(root,'missing.png')}]}));
  assert.deepEqual(fs.readdirSync(root),before);
});

test('add/remove keep stable layer IDs, order, crops and pending jobs across transactions',()=>{
 const groupItems=initGroup(['cover.png','bottom.png','top.png'].map(url=>({url})));
 const group=groupItems[0].layer.group, pending={type:'networkJob',jobId:'still-running'};
 const loc={tableId:'t',rowId:'r',fieldId:'f'};
 const ws=createInMemoryWorkspace({activeTableId:'t',tables:[{id:'t',name:'T',data:{
   fields:[{id:'f',name:'F',type:'attachment'}],records:[{id:'r',f:[groupItems[0],pending,...groupItems.slice(1)]}]
 }}]});
 const run=(action,params)=>ws.execute({version:'0.1',action,params,confirmed:true});
 const read=()=>run('media.layer_get',loc).data.groups[0];
 const row=()=>ws.getSnapshot().tables[0].data.records[0].f;
 const configure=params=>({action:'media.layer_configure',params:{...loc,group,...params}});
 const crop={unit:'ratio',x:0.1,y:0.2,width:0.5,height:0.6};
 const actions=[
   {action:'media.attach',params:{...loc,items:[{type:'image',url:'logo.svg'}]}},
   {action:'media.set_crop',params:{...loc,index:3,crop}},
   configure({type:'add',sourceIndex:3,order:2})
 ];
 const preview=run('transaction.preview',{actions});
 assert.ok(preview.ok,JSON.stringify(preview.error));
 assert.equal(read().length,3);
 assert.ok(run('transaction.execute',{actions}).undoToken);
 const added=read()[2];
 assert.equal(added.layer.group,group);
 assert.equal(read()[3].layer.id,groupItems[2].layer.id);
 assert.deepEqual(row()[1],pending);
 const media=run('media.get',loc).data.items[3];
 assert.deepEqual(media.sourceBoxRatio,crop);
 assert.equal(media.sourceBoxPx,null);
 for(const params of [{type:'add',sourceIndex:3},{type:'remove',id:groupItems[0].layer.id},{type:'move',id:added.layer.id,order:4}]){
   assert.equal(run('media.layer_configure',configure(params).params).ok,false);
 }
 assert.ok(run('media.layer_configure',configure({type:'remove',id:added.layer.id}).params).ok);
 assert.deepEqual(read(),groupItems);
 assert.deepEqual(row()[4],{url:'logo.svg',mediaType:'image',cropData:crop});
 assert.deepEqual(row()[1],pending);
});

test('12 explicit clear_crop operations are atomic, default index remains zero',()=>{
 const cropData={unit:'ratio',x:0,y:0,width:0.5,height:0.5};
 const records=Array.from({length:4},(_,i)=>({id:'r'+i,f:Array.from({length:3},(_,k)=>({url:k+'.png',cropData}))}));
 const ws=createInMemoryWorkspace({activeTableId:'t',tables:[{id:'t',name:'T',data:{fields:[{id:'f',name:'F',type:'attachment'}],records}}]});
 const run=(action,params)=>ws.execute({version:'0.1',action,params,confirmed:true});
 const actions=records.flatMap(row=>row.f.map((_,index)=>({action:'media.clear_crop',params:{tableId:'t',fieldId:'f',rowId:row.id,index}})));
 const count=()=>ws.getSnapshot().tables[0].data.records.flatMap(row=>row.f).filter(i=>i.cropData).length;
 assert.equal(run('transaction.preview',{actions}).effects.mediaAffected,12);
 const bad={action:'media.clear_crop',params:{...actions[0].params,index:9}};
 assert.equal(run('transaction.execute',{actions:[...actions,bad]}).ok,false);
 assert.equal(count(),12);
 const {index,...loc}=actions[0].params;
 assert.equal(run('transaction.preview',{actions:[{action:'media.clear_crop',params:loc}]}).data.steps[0].data.index,0);
 assert.ok(run('transaction.execute',{actions}).undoToken);
 assert.equal(count(),0);
});

import {versionItems} from '../agent_api/layer_model.js';
test('group references, transaction boundaries, indexed replace and range identity',()=>{
 const media=initGroup(['cover.png','a.png','b.svg'].map(url=>({url,cropData:{unit:'ratio',x:0,y:0,width:1,height:.8}})));
 const pending={type:'networkJob',localJobId:'wait'};
 const ws=createInMemoryWorkspace({activeTableId:'t',tables:[{id:'t',name:'T',data:{
   fields:[{id:'f',name:'F',type:'attachment'},{id:'g',name:'G',type:'aiImage'}],
   records:[{id:'r',f:media},{id:'b',g:[{url:'x.png'},pending,{url:'y.png'}]}]
 }}]});
 const target={rowId:'b',fieldId:'g'},loc={rowId:'r',fieldId:'f'};
 const params={tableId:'t',...loc,group:media[0].layer.group,target};
 const run=(action,params,dryRun=false)=>ws.execute({version:'0.1',action,params,confirmed:true,dryRun});
 const row=()=>ws.getSnapshot().tables[0].data.records[1].g;
 const action='media.layer_duplicate';
 for(const [mode,count] of [[undefined,1],['independent',3],['reference',0]]){
   const p=mode?{...params,mode}:params;
   const plan=run(action,p,true);
   assert.equal(plan.data.newFiles,count);
   assert.equal(plan.data.startIndex,2);
   assert.equal(row().length,3);
   if(count)assert.equal(run('transaction.execute',{actions:[{action,params:p}]}).ok,false);
 }
 const result=run('transaction.execute',{actions:[{action,params:{...params,mode:'reference'}}]});
 assert.ok(result.undoToken,JSON.stringify(result));
 assert.deepEqual(row()[1],pending);
 assert.deepEqual(row().slice(3).map(i=>i.url),media.map(i=>i.url));
 assert.notEqual(row()[3].layer.group,params.group);
 assert.deepEqual(row()[4].cropData,media[1].cropData);
 const single=(index,mode='replace')=>run('media.copy_instance',{tableId:'t',source:{...loc,index:1},target:{...target,index},mode});
 assert.equal(single(1,'append').ok,false);
 assert.equal(single(5).ok,false);
 assert.equal(single(2).ok,false);
 assert.equal(single(1).data.target.index,1);
 assert.deepEqual(row().map(v=>v.url),['x.png',undefined,'a.png','cover.png','a.png','b.svg']);
 assert.equal(row()[2].layer,undefined);
 assert.deepEqual(row()[1],pending);
 assert.ok(run('cell.copy_range',{tableId:'t',source:{rowIds:['r'],fieldIds:['f']},target:{rowIds:['b'],fieldIds:['g']}}).ok);
 assert.notEqual(row()[0].layer.group,params.group);
 assert.equal(layerSets(row()).size,1);
});
test('Agent linked and independent outputs respect destination, root and collision rules',async t=>{
 const d=dir(t),outside=dir(t),old=process.env.HONGS_TABLE_COMPOSE_ROOT;
 process.env.HONGS_TABLE_COMPOSE_ROOT=d;
 t.after(()=>{if(old===undefined)delete process.env.HONGS_TABLE_COMPOSE_ROOT;else process.env.HONGS_TABLE_COMPOSE_ROOT=old});
 const items=initGroup(['out.png','a.png','b.svg'].map(f=>({url:path.join(d,f)})));
 for(const i of items.slice(0,2))fs.writeFileSync(i.url,await png('blue'));
 fs.writeFileSync(items[2].url,'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"/>');
 const output={folderPath:path.join(d,'nested'),filename:'poster'};
 const linked=versionItems(items,await layerCommand({mode:'agent-new',items,output}));
 assert.equal(linked[1].url,items[1].url);
 assert.equal(linked[0].url,path.join(d,'nested','poster.png'));
 const full=versionItems(items,await layerCommand({mode:'agent-new-full',items,output}));
 assert.deepEqual(full.map(i=>path.basename(i.url)),['poster-1.png','poster-1[01].png','poster-1[02].svg']);
 assert.deepEqual(fs.readFileSync(full[2].url),fs.readFileSync(items[2].url));
 await assert.rejects(layerCommand({mode:'agent-new',items,output:{...output,folderPath:path.join(outside,'bad')}}));
 await assert.rejects(layerCommand({mode:'agent-new-full',items,output:{...output,filename:'../bad'}}));
 assert.deepEqual(fs.readdirSync(outside),[]);
 const other=dir(t);
 const project=dir(t);
 const split={...output,folderPath:path.join(other,'versions')};
 const paths=await layerCommand({mode:'agent-new-full',items,output:split},undefined,[other,d]);
 assert.equal(paths[0],path.join(other,'versions','poster.png'));
 const mixed=[items[0],items[1],{...items[2],url:paths[2]}];
 await assert.rejects(layerCommand({mode:'agent-new',items:mixed},undefined,[d]));
 await assert.rejects(layerCommand({mode:'agent-new',items:mixed},undefined,[]));
 assert.ok(await layerCommand({mode:'agent-new',items:mixed},undefined,[d,other]));
 const {createLayerAccess}=await import('../agent_api/layer_access.js');
 const prev=process.env.HONGS_TABLE_ACTION_PERMISSIONS;
 try{
   delete process.env.HONGS_TABLE_ACTION_PERMISSIONS;
   await createLayerAccess(project).save({enabled:true,roots:[d,other,d]});
   assert.deepEqual(createLayerAccess(project).state().roots,[d,other]);
   assert.ok(createLayerAccess(project).state().enabled);
   await createLayerAccess(project).save({enabled:false,roots:[d,other]});
   assert.equal(createLayerAccess(project).state().enabled,false);
 }finally{
   if(prev===undefined)delete process.env.HONGS_TABLE_ACTION_PERMISSIONS;
   else process.env.HONGS_TABLE_ACTION_PERMISSIONS=prev;
 }
});

test('column suggestions preserve UNC shares and never expand dynamic segments',async()=>{
 const {suggestedFolders}=await import('../agent_api/layer_folders.js');
 const fields=['D:/output/{channel}',String.raw`\\ds1019plus\homes\设计专用\临时P图\{货号}`,
   'D:/{id}','{path}/out','D:/output/../private','//nas/share/{id}','D:/output/prefix-{id}/final']
   .map(folderPath=>({type:'aiImage',name:'图',aiImageConfig:{folderPath}}));
 assert.deepEqual([...suggestedFolders([{name:'T',data:{fields}}]).keys()],
   [String.raw`D:\output`,String.raw`\\ds1019plus\homes\设计专用\临时P图`]);
});

test('one-click access collapses descendants, keeps siblings, skips unavailable local folders',async t=>{
 const {minimalFolders}=await import('../agent_api/layer_folders.js');
 const dirs=['F:/imgs/sub','F:/imgs','F:/imgs2','f:/IMGS','//nas/share/team/a','//nas/share/team/b'];
 assert.deepEqual(minimalFolders(dirs),[dirs[1],dirs[2],dirs[4],dirs[5]]);
 const {createLayerAccess}=await import('../agent_api/layer_access.js');
 const prev=process.env.HONGS_TABLE_ACTION_PERMISSIONS;
 try{
   delete process.env.HONGS_TABLE_ACTION_PERMISSIONS;
   const settings=createLayerAccess(dir(t)),root=dir(t),other=dir(t);
   const missing=path.join(root,'missing');
   const skipped=await settings.save({enabled:true,roots:[root,other,missing],batch:true});
   assert.deepEqual(skipped,[missing]);
   assert.deepEqual(settings.state().roots,[root,other]);
 }finally{
   if(prev===undefined)delete process.env.HONGS_TABLE_ACTION_PERMISSIONS;
   else process.env.HONGS_TABLE_ACTION_PERMISSIONS=prev;
 }
});
