import {layerExtension,layerSets} from './layer_model.js';

export const exportScopes=['cover','group','sources','individual'];

// Select before naming. Keep physical indices even when layer.order differs from array order.
export function exportUnits(items, scope='cover', ratings=[], fallback=(_url)=>0) {
  const groups=layerSets(items);
  const indices=new Map(items.map((v,i)=>[v,i]));
  const units=[];
  const src=v=>typeof v==='string'?v:v?.url||v?.path;
  const matches=v=>!ratings.length||ratings.includes(Number(v?.rating??(v?.layer?0:fallback(src(v)))));
  for(const [index,item] of items.entries()){
    if(!src(item)||item?.type==='networkJob')continue;
    const group=groups.get(item?.layer?.group);
    if(group&&item!==group[0])continue;
    let selected;
    if(!group||scope==='cover')selected=matches(item)?[item]:[];
    else if(scope==='group')selected=matches(item)?group:[];
    else selected=(scope==='sources'?group.slice(1):group).filter(matches);
    units.push({item,index,url:src(item),grouped:!!group,files:selected.map(v=>({
      item:v,index:group?indices.get(v):index,url:src(v),order:group?v.layer.order:null
    }))});
  }
  return units;
}

export function exportPath(value){
  const path=String(value||'');
  return /^[a-z][a-z0-9+.-]+:\/\//i.test(path)?path.split(/[?#]/,1)[0]:path;
}

export function layerFilename(stem,file) {
  const suffix=file.order?'['+String(file.order).padStart(2,'0')+']':'';
  const ext=file.order ? layerExtension(exportPath(file.url))||'png' : 'png';
  return stem+suffix+'.'+ext;
}

// Allocate a common stem for each work, including when only the second source collides.
export function nameUnits(units, occupied=new Set()) {
  const result=[];
  for(const unit of units){
    if(!unit.files.length)continue;
    const folder=unit.folder||'';
    const key=name=>(folder+'/'+name).toLowerCase();
    let attempt=0,names;
    do {
      const suffix=attempt?'-'+attempt:'';
      names=unit.files.map(file=>unit.grouped?layerFilename(unit.stem+suffix,file):
        unit.name.replace(/(\.[^.]*)?$/,suffix+'$1'));
      attempt++;
    }while(names.some(name=>occupied.has(key(name))));
    const siblings=[];
    names.forEach((filename,i)=>{
      occupied.add(key(filename));
      const entry={...unit.files[i],filename,zipPath:folder};
      result.push(entry);
      siblings.push(entry);
    });
    if(unit.grouped)for(const entry of siblings)entry.batch=siblings[0].filename;
  }
  return result;
}

// Existing files on disk are not visible to ZIP planning. Reserve the same suffix for all members.
export async function avoidGroupCollisions(files, exists) {
  const planned=files.map(f=>({...f}));
  const seen=new Map();
  const key=(f,name)=>(f.zipPath+'/'+name).toLowerCase();
  const used=new Set(planned.map(f=>key(f,f.filename)));
  for(const file of planned){
    if(!file.batch)continue;
    const id=key(file,file.batch);
    if(!seen.has(id))seen.set(id,[]);
    seen.get(id).push(file);
  }
  for(const group of seen.values()){
    let n=0;
    while(true){
      const names=group.map(f=>n?f.filename.replace(/((?:\[\d+\])?\.[^.]+)$/,'-'+n+'$1'):f.filename);
      if(!(n&&names.some((name,i)=>used.has(key(group[i],name)))) &&
         !(await Promise.all(names.map((name,i)=>exists(group[i].zipPath,name)))).some(Boolean)){
        group.forEach((f,i)=>{f.filename=names[i];used.add(key(f,names[i]))});
        break;
      }
      if(++n>10000)throw Error('导出目标重名过多');
    }
  }
  return planned;
}
