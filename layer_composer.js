import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { initGroup, layerExtension, participates } from './agent_api/layer_model.js';

import { reserveDownloadSet, desiredDownloadPath, reserveUniqueFilePath, releaseReservedPath } from './download_paths.js';

const blank={r:0,g:0,b:0,alpha:0};
const options={limitInputPixels:100_000_000,failOn:'error'};

function cropRect(c,w,h){
  if(!c)return null;
  let x,y,a,b;
  if(c.sourceBox){
    const r=c.sourceBox;
    x=r.left;y=r.top;a=r.right-x;b=r.bottom-y;
  }else if(c.unit==='ratio'){
    x=c.x*w;y=c.y*h;a=c.width*w;b=c.height*h;
  }else{
    a=c.maskW*w/(c.imgW*c.scale);b=c.maskH*h/(c.imgH*c.scale);
    x=(w-a)/2-c.x*w/(c.imgW*c.scale);y=(h-b)/2-c.y*h/(c.imgH*c.scale);
  }
  const left=Math.round(x),top=Math.round(y),width=Math.round(a),height=Math.round(b);
  if(![x,y,a,b].every(Number.isFinite)||width<1||height<1||width*height>100000000||
    left>=w||top>=h||left+width<=0||top+height<=0)throw Error('无效图层裁切范围');
  return {left,top,width,height};
}

async function source(file){
  if(!path.isAbsolute(file)||!layerExtension(file))throw Error('合成仅支持本地 PNG / SVG / JPEG');
  const buf=await fs.promises.readFile(file);
  if(/\.svg$/i.test(file)){
    const s=buf.toString('utf8');
    if(/<!DOCTYPE|<!ENTITY|<script|<foreignObject|@import|(?:href|src)\s*=\s*["'](?!#)|url\(\s*['"]?(?![#'"])/i.test(s))throw Error('请先移除 SVG 外部资源或脚本');
  }
  const meta=await sharp(buf,options).metadata();
  const ext=layerExtension(file);
  if(meta.format!==(ext==='jpg'?'jpeg':ext)||meta.pages>1)throw Error('只支持扩展名与内容一致的静态 PNG / SVG / JPEG');
  // Use visual dimensions for the canvas and crop, without modifying source bytes.
  if(meta.format==='jpeg' && meta.orientation>=5 && meta.orientation<=8)
    return {buf,...meta,width:meta.height,height:meta.width};
  return {buf,...meta};
}

export async function compose(items,hidden=[],preview=false){
  if(!items.length)throw Error('没有源图层');
  if(!items.some(participates))throw Error('至少保留一层参与正式合成');
  // The first source defines the canvas even when its pixels are excluded.
  const first=await source(items[0].url);
  const factor=preview?Math.min(1,1500/Math.max(first.width,first.height)):1;
  const width=Math.max(1,Math.round(first.width*factor)),height=Math.max(1,Math.round(first.height*factor));
  const overlays=[];
  for(const [k,item] of items.entries()){
    if(!participates(item)||hidden.includes(item.layer.id))continue;
    const m=k?await source(item.url):first;
    const r=cropRect(item.cropData,m.width,m.height);
    let img=sharp(m.buf,options);
    if(m.format==='jpeg')img=img.autoOrient();
    if(m.format==='svg'&&!r)img=sharp(m.buf,{...options,density:Math.max(1,Math.min(2400,Math.ceil(72*Math.min(width/m.width,height/m.height))))});
    if(r){
      const left=Math.max(0,r.left),top=Math.max(0,r.top);
      const right=Math.min(m.width,r.left+r.width),bottom=Math.min(m.height,r.top+r.height);
      img=img.extract({left,top,width:right-left,height:bottom-top});
      if(left!==r.left||top!==r.top||right-left!==r.width||bottom-top!==r.height){
        img=sharp(await img.ensureAlpha().extend({left:left-r.left,top:top-r.top,right:r.left+r.width-right,bottom:r.top+r.height-bottom,background:blank}).png().toBuffer());
      }
    }
    const input=await img.resize(width,height,{fit:'inside'}).png().toBuffer();
    overlays.push({input,gravity:'centre'});
  }
  return sharp({create:{width,height,channels:4,background:blank}}).composite(overlays).png().toBuffer();
}

// Compose from the copied bytes so later edits to shared files cannot affect this version.
async function copyFullVersion(requested,layers){
  const extensions=layers.map(i=>path.extname(i.url));
  if(extensions.some(ext=>!layerExtension(ext)))throw Error('全量副本仅支持 PNG / SVG / JPEG');
  const paths=reserveDownloadSet(requested,extensions);
  const created=[];
  async function write(file,bytes){
    const handle=await fs.promises.open(file,'wx');
    created.push(file);
    try{await handle.writeFile(bytes)}finally{await handle.close()}
  }
  try{
    const copies=[];
    for(const [index,item] of layers.entries()){
      const url=paths[index+1];
      await write(url,(await source(item.url)).buf);
      copies.push({...item,url});
    }
    await write(paths[0],await compose(copies));
    return paths;
  }catch(error){
    const cleanup=await Promise.allSettled(created.map(file=>fs.promises.unlink(file)));
    if(cleanup.some(r=>r.status==='rejected'))throw Error(error.message+'，部分副本清理失败，请检查输出目录');
    throw error;
  }finally{
    paths.forEach(releaseReservedPath);
  }
}

const busy=new Set();
function containsPath(root,file){
  const rel=path.relative(root,file);
  return rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);
}

export async function layerCommand({mode,items,hidden=[],id,output}, defaultDir, roots=[process.env.HONGS_TABLE_COMPOSE_ROOT]){
  // The future cover does not exist yet. Derive its path only from the first source.
  const creating=mode==='agent-create';
  if(creating){
    if(!Array.isArray(items)||items.length<2||items.length>64||items.some(i=>!i?.url||i.layer||!layerExtension(i.url)))throw Error('无效建组素材');
    const first=path.parse(items[0].url);
    items=initGroup([{url:path.join(first.dir,first.name+'-合成.png')},...items]);
  }
  const [cover,...layers]=items;
  const file=cover.url;
  if(!layers.length||!path.isAbsolute(file)||!file.toLowerCase().endsWith('.png')||layers.some(i=>path.resolve(i.url).toLowerCase()===path.resolve(file).toLowerCase()))throw Error('无效合成目标');
  if(mode==='preview')return 'data:image/png;base64,'+(await compose(layers,hidden,true)).toString('base64');
  if(['agent-create','agent','agent-new','agent-new-full','agent-detach'].includes(mode)){
    const allowed=roots.filter(root=>root&&path.isAbsolute(root));
    if(!allowed.length)throw Error('未授权图层文件操作，请检查 Agent 设置或 HONGS_TABLE_COMPOSE_ROOT');
    const rootFor=file=>{
      if(!path.isAbsolute(file))throw Error('必须使用绝对路径');
      const root=allowed.find(dir=>containsPath(dir,file));
      if(!root)throw Error('图层文件超出授权范围');
      if(fs.lstatSync(root).isSymbolicLink())throw Error('授权目录不能是链接');
      return root;
    };
    for(const i of creating?layers:items){
      const root=rootFor(i.url);
      if(!containsPath(fs.realpathSync(root),fs.realpathSync(i.url))||fs.lstatSync(i.url).isSymbolicLink())throw Error('图层文件超出授权范围');
    }
    mode=creating?'new':mode==='agent'?'refresh':mode.slice(6);
    if(mode==='new'||mode==='new-full'){
      const folder=output?(output.folderPath||defaultDir):path.dirname(file);
      if(!path.isAbsolute(folder)||/[\\/:*?"<>|]/.test(output?.filename||''))throw Error('无效的合成输出路径');
      const root=rootFor(folder);
      const rel=path.relative(root,folder);
      // Walk from the allowed root before creating any nested output directories.
      let current=root;
      for(const part of rel.split(path.sep).filter(Boolean)){
        current=path.join(current,part);
        if(!fs.existsSync(current))fs.mkdirSync(current);
        const stat=fs.lstatSync(current);
        if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('无效的合成输出目录');
      }
      if(output)output={...output,folderPath:current};
    }
  }
  if(mode==='detach'){
    const layer=layers.find(i=>i.layer.id===id);
    if(!layer)throw Error('源图层不存在');
    await source(layer.url);
    const ext=path.extname(layer.url);
    const url=file.slice(0,-4)+'['+String(layer.layer.order).padStart(2,'0')+']-'+randomUUID().slice(0,8)+ext;
    await fs.promises.copyFile(layer.url,url,fs.constants.COPYFILE_EXCL);
    return url;
  }

  if(!['new','new-full','refresh'].includes(mode))throw Error('未知合成操作');
  const key=path.resolve(file).toLowerCase();
  if(busy.has(key))throw Error('作品正在合成');
  busy.add(key);
  let target;
  try{
    const destination=(mode==='new'||mode==='new-full') && output;
    const requested=destination ? desiredDownloadPath(destination,defaultDir,randomUUID(),'.png') : file;
    if(mode==='new-full')return await copyFullVersion(requested,layers);
    target=mode==='new'?reserveUniqueFilePath(requested):file;
    const data=await compose(layers);
    if(mode==='new')await fs.promises.writeFile(target,data,{flag:'wx'});
    else{
      const tmp=target+'.'+randomUUID()+'.part';
      await fs.promises.writeFile(tmp,data,{flag:'wx'});
      try{await fs.promises.rename(tmp,target)}finally{await fs.promises.unlink(tmp).catch(()=>{})}
    }
    return target;
  }finally{
    if(mode==='new')releaseReservedPath(target);
    busy.delete(key);
  }
}

export async function downloadLayers(job,store,dir,transfer){
  const {localJobId:key,resultUrls:urls}=job;
  if(urls.length>6||urls.some(u=>typeof u!=='string'||!/^https?:\/\//i.test(u)))throw Error('无效分层返回，请检查任务结果');
  if(job.layerPlan)return transferLayers(job,store,job.layerPlan,transfer);
  const paths=reserveDownloadSet(desiredDownloadPath(job.downloadConfig,dir,key,'.png'),urls.length);
  try{
    fs.writeFileSync(paths[0]+'.part','',{flag:'wx'});
    const items=initGroup(paths.map(url=>({url})));
    await store.patch(key,{layerPlan:items,phase:'downloading'});
    return await transferLayers(job,store,items,transfer);
  }finally{
    paths.forEach(releaseReservedPath);
  }
}

async function transferLayers(job,store,items,transfer){
  const {localJobId:key,resultUrls:urls}=job;
  const cancelled=async()=> (await store.getJob(key))?.phase==='cancelled';
  const done=new Set(job.layerDone||[]);
  for(const [i,url] of urls.entries()){
    if(await cancelled())return;
    const dest=items[i+1].url;
    if(done.has(i)&&fs.existsSync(dest))continue;
    const partial=dest+'.part';
    await transfer(url,partial);
    if(await cancelled())return;
    const bytes=await sharp(partial,options).png().toBuffer();
    await fs.promises.writeFile(dest,bytes,{flag:'wx'});
    done.add(i);
    await store.patch(key,{layerDone:[...done]});
    await fs.promises.unlink(partial).catch(()=>{});
  }
  const data=await compose(items.slice(1));
  if(await cancelled())return;
  const localPath=items[0].url;
  await fs.promises.writeFile(localPath,data,{flag:'wx'});
  await store.patch(key,{phase:'completed',localPath,finalPath:localPath,layerItems:items,actualFormat:'png',actualMimeType:'image/png',downloadVerified:true,lastError:null});
  await fs.promises.unlink(localPath+'.part').catch(()=>{});
}
