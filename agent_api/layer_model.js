// Shared by the editor, Action planner and filesystem renderer.
export function layerExtension(url){
  return typeof url==='string' ? url.match(/\.(png|svg|jpe?g)$/i)?.[1].toLowerCase() : undefined;
}
export const isLayerSource=item=>!!item && item.type!=='networkJob' && !item.layer && !!layerExtension(item.url);
export const isJPEG=item=>layerExtension(item?.url)?.startsWith('jp')===true;
export const isFirstNumbered=item=>isLayerSource(item)&&/\[0?1\]\.[^.]+$/.test(item.url);

export function layerSelection(items,indices){
  if(!Array.isArray(indices)||indices.length<2||indices.length>64||new Set(indices).size!==indices.length||
    indices.some(n=>!Number.isInteger(n)||n<0||!isLayerSource(items[n])))
    throw Error('请按从底到顶选择 2–64 个不同的未分组 PNG、SVG 或 JPG/JPEG 素材');
  return indices.map(n=>items[n]);
}

export function bindSelection(items,indices,group){
  const chosen=new Set(indices);
  return items.flatMap((item,n)=>n===Math.min(...indices)?group:chosen.has(n)?[]:[item]);
}

// Ordinary attachments remain flat. Only complete, unambiguous groups collapse.
export function layerSets(items) {
  const groups = new Map();
  for (const item of items) {
    const g = item?.layer?.group;
    if (!g) continue;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(item);
  }
  for (const [key, list] of groups) {
    list.sort((a,b)=>a.layer.order-b.layer.order);
    if (list.length < 2 || new Set(list.map(i=>i.layer.id)).size !== list.length ||
        list.some((i,n)=>!i.url || !i.layer.id || i.layer.order !== n)) groups.delete(key);
  }
  return groups;
}

export function works(items) {
  if (!items.some(i=>i?.layer)) return items;
  const groups = layerSets(items);
  return items.filter(i=>!i?.layer?.order || !groups.has(i.layer.group));
}

// Missing flag preserves the v2.8.6 default. Only source instances can opt out.
export const participates=item=>item?.layer?.includeInComposite!==false;

export function initGroup(items) {
  const group = crypto.randomUUID();
  return items.map((item,order)=>({...item,layer:{
    group,id:crypto.randomUUID(),order,
    ...(order>0 && !participates(item)?{includeInComposite:false}:{})
  }}));
}

// Explicit import only: never infer order again after a group has been saved.
export function recoverNamedGroups(items) {
  const next=items.slice();
  for(const cover of items){
    if(cover?.layer||!cover?.url||!/\.png$/i.test(cover.url)||/\[\d+\]\.png$/i.test(cover.url))continue;
    const stem=cover.url.slice(0,-4);
    if(items.filter(v=>v?.url===cover.url).length!==1)continue;
    const sources=items.filter(i=>!i?.layer&&i?.url?.startsWith(stem+'[')&&isLayerSource(i)&&/^\[\d{1,2}\]\.[^.]+$/.test(i.url.slice(stem.length)));
    const n=i=>Number(i.url.slice(stem.length+1).split(']')[0]);
    sources.sort((a,b)=>n(a)-n(b));
    if(!sources.length||sources.some((i,k)=>n(i)!==k+1))continue;
    const list=[cover,...sources];
    initGroup(list).forEach((v,k)=>next[items.indexOf(list[k])]=v);
  }
  return next;
}

// Both the viewer and Agent start a new composite from the ordered source layers.
export function versionItems(list,result) {
  const paths=Array.isArray(result)?result:[result];
  return initGroup(list.map((item,index)=>{
    if(!index)return {url:paths[0]};
    if(!Array.isArray(result))return item;
    const url=paths[index];
    return {...item,url,name:url.split(/[\\/]/).pop(),...(item.path?{path:url}:{})};
  }));
}

export function cloneCellLayers(items) {
  if (!Array.isArray(items) || !items.some(i=>i?.layer)) return items;
  const ids = new Map();
  return items.map(i=>{
    if (!i?.layer) return i;
    const g=i.layer.group;
    if (!ids.has(g)) ids.set(g,crypto.randomUUID());
    return {...i,layer:{...i.layer,group:ids.get(g),id:crypto.randomUUID()}};
  });
}

export function ungroupItem(i) {
  if (!i?.layer) return i;
  const {layer,...rest}=i;
  return rest;
}

export function editGroup(items,group,op) {
  const set=layerSets(items).get(group);
  if (!set) throw Error('图层组缺失或编号冲突');
  const index=set.findIndex(i=>i.layer.id===op.id);
  if (op.type==='ungroup') return items.map(i=>i?.layer?.group===group?ungroupItem(i):i);
  if (op.type!=='add' && index<1) throw Error('请使用 layer_get 返回的完整源图层 id');
  const list=set.slice();
  if(op.type==='add'){
    const source=items[op.sourceIndex];
    if(!Number.isInteger(op.sourceIndex)||!isLayerSource(source))
      throw Error('sourceIndex 必须指向同格未分组的 PNG/SVG/JPG/JPEG');
    if(source.url===set[0].url)throw Error('成品不能是源图层');
    if(set.length>=65)throw Error('最多支持 64 个源图层');
    const order=op.order??set.length;
    if(!Number.isInteger(order)||order<1||order>set.length)throw Error('新增位置应为 1 到 '+set.length);
    const added={...source,layer:{group,id:crypto.randomUUID(),order}};
    items=items.slice();
    items[op.sourceIndex]=added;
    list.splice(order,0,added);
  } else if(op.type==='set_visibility'){
    if(typeof op.includeInComposite!=='boolean')throw Error('includeInComposite 必须为布尔值');
    const layer={...list[index].layer};
    if(op.includeInComposite)delete layer.includeInComposite;
    else layer.includeInComposite=false;
    list[index]={...list[index],layer};
  } else if(op.type==='remove'){
    if(list.length<=2)throw Error('需保留至少一层，请改用 ungroup');
    list.splice(index,1);
    items=items.map(i=>i===set[index]?ungroupItem(i):i);
  } else if(op.type==='move') {
    if(!Number.isInteger(op.order)||op.order<1||op.order>=list.length) throw Error('图层顺序越界，可用范围 1 到 '+(list.length-1));
    list.splice(op.order,0,...list.splice(index,1));
  } else if(op.type==='replace') {
    if (!op.url || op.url===set[0].url) throw Error('无效图层路径');
    list[index]={url:op.url,layer:list[index].layer};
  } else throw Error('未知图层操作');
  if(!list.slice(1).some(participates))throw Error('至少保留一层参与正式合成');
  const changed=new Map(list.map((v,order)=>[v.layer.id,{...v,layer:{...v.layer,order}}]));
  return items.map(i=>i?.layer?.group===group?changed.get(i.layer.id):i);
}

export function jobItems(job,normalize) {
  if (job.layerItems?.length) return job.layerItems.map(i=>({...i,url:normalize(i.url)}));
  return [normalize(job.localPath)];
}
