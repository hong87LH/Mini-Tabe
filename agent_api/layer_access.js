import { minimalFolders } from './layer_folders.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function createLayerAccess(userData) {
  const file=path.join(userData,'agent-layer-access.json');
  let saved;
  try {
    saved=JSON.parse(fs.readFileSync(file,'utf8'));
    if(typeof saved?.enabled!=='boolean'||!Array.isArray(saved.roots)||!saved.roots.every(p=>typeof p==='string'&&path.isAbsolute(p)))throw Error();
  } catch(e) {
    if(e.code!=='ENOENT')saved={enabled:false,roots:[]};
  }
  function state(){
    const envRoot=process.env.HONGS_TABLE_COMPOSE_ROOT;
    const scopes=(process.env.HONGS_TABLE_ACTION_PERMISSIONS||'').split(',').map(s=>s.trim()).filter(Boolean);
    const allowed=scopes.includes('*')||scopes.includes('filesystem:compose');
    const restricted=scopes.length>0&&!allowed;
    const roots=saved ? saved.roots : envRoot&&path.isAbsolute(envRoot)?[envRoot]:[];
    return {enabled:!restricted && (saved?saved.enabled:allowed),roots,restricted};
  }
  async function save({enabled,roots,batch=false}){
    if(typeof enabled!=='boolean'||!Array.isArray(roots)||roots.length>1000)throw Error('授权设置无效');
    if(enabled&&state().restricted)throw Error('启动权限列表未允许 filesystem:compose');
    const unique=new Map();
    for(const value of roots){
      if(typeof value!=='string'||!path.isAbsolute(value)||/^\\\\[?.]\\/.test(value))throw Error('请选择绝对目录');
      const folder=path.resolve(value);
      if(folder===path.parse(folder).root)throw Error('请指定具体子目录');
      unique.set(process.platform==='win32'?folder.toLowerCase():folder,folder);
    }
    let dirs=[...unique.values()];
    if(enabled&&!dirs.length)throw Error('请至少选择一个授权目录');
    const previous=state();
    const skipped=[];
    if(enabled){
      const check=async dir=>{
        if(previous.enabled&&previous.roots.includes(dir))return;
        const stat=await fs.promises.lstat(dir);
        if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('目录无效或为链接 '+dir);
        await fs.promises.access(dir,fs.constants.R_OK|fs.constants.W_OK);
      };
      if(batch){
        // Save UNC paths without contacting a potentially offline server. Actual I/O
        // still checks real paths, links and OS permissions in layerCommand.
        await Promise.all(dirs.map(async dir=>{
          if(process.platform==='win32'&&dir.startsWith('\\\\'))return;
          let timer;
          try{
            await Promise.race([check(dir),new Promise((_,reject)=>{timer=setTimeout(reject,2000)})]);
          }catch{skipped.push(dir)}finally{clearTimeout(timer)}
        }));
        dirs=dirs.filter(dir=>!skipped.includes(dir));
        if(!dirs.length)throw Error('没有可用目录，请检查路径后重试');
      }else await Promise.all(dirs.map(check));
      if(process.platform==='win32')dirs=minimalFolders(dirs);
    }
    const next={enabled,roots:dirs};
    const tmp=file+'.'+randomUUID();
    try{
      await fs.promises.writeFile(tmp,JSON.stringify(next),{flag:'wx'});
      await fs.promises.rename(tmp,file);
      saved=next;
      return skipped;
    }finally{await fs.promises.unlink(tmp).catch(()=>{})}
  }
  return {state,save};
}
