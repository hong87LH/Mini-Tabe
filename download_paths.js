import fs from 'node:fs';
import path from 'node:path';

const reserved = new Set();
const key = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const occupied = file => reserved.has(key(file)) || fs.existsSync(file) || fs.existsSync(file + '.part');

export function desiredDownloadPath(config, defaultDir, jobId, ext) {
  const folder = config?.folderPath || defaultDir;
  const name = config?.filename || 'lingwu_' + Date.now() + '_' + jobId.slice(0,8);
  fs.mkdirSync(folder, {recursive:true});
  return path.join(folder, name + ext);
}

// A layered result occupies its cover and all numbered sources as one unit.
function availablePaths(file, sources=0) {
  const extensions = Array.isArray(sources) ? sources : Array(sources).fill('.png');
  const {dir,name,ext} = path.parse(file);
  const suffix = name.match(/-(\d+)$/);
  const stem = suffix ? name.slice(0,-suffix[0].length) : name;
  const start = suffix ? Number(suffix[1]) + 1 : 1;
  for(let attempt=0;attempt<1000000;attempt++){
    const base = path.join(dir,attempt ? stem+'-'+(start+attempt-1) : name);
    const paths = [base+ext,...extensions.map((suffix,i)=>base+'['+String(i+1).padStart(2,'0')+']'+suffix)];
    if(!paths.some(occupied))return paths;
  }
  throw Error('未找到空闲的作品编号');
}

export function reserveDownloadSet(file,sources) {
  const paths=availablePaths(file,sources);
  for(const target of paths)reserved.add(key(target));
  return paths;
}

export function reserveUniqueFilePath(file) {
  return reserveDownloadSet(file,0)[0];
}

export function releaseReservedPath(file) {
  if(file)reserved.delete(key(file));
}
