// Use only complete, literal directory segments. Never grant a path from a cell value.
export function suggestedFolders(tables){
  const result=new Map();
  for(const table of tables)for(const field of table.data?.fields||[]){
    if(field.type!=='aiImage')continue;
    const folder=String(field.aiImageConfig?.folderPath||'').trim().replaceAll('/','\\');
    const literal=folder.split('{')[0];
    const root=(literal===folder?folder:literal.slice(0,literal.lastIndexOf('\\'))).replace(/\\+$/,'');
    if(!/^(?:[a-z]:\\.+|\\\\[^\\]+\\[^\\]+\\.+)$/i.test(root)||root.split('\\').some(s=>s==='..'||s==='.'))continue;
    result.set(root,table.name+' · '+field.name);
  }
  return result;
}


// Only collapse descendants of an explicitly listed root, never infer a common parent.
export function folderKey(dir){
  return dir.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase();
}

export function coversFolder(parent,dir){
  const root=folderKey(parent);
  const candidate=folderKey(dir);
  return candidate===root || candidate.startsWith(root+'\\');
}

export function minimalFolders(dirs){
  const roots=[];
  for(const dir of [...dirs].sort((a,b)=>a.length-b.length)){
    if(!roots.some(root=>coversFolder(root,dir)))roots.push(dir);
  }
  return roots;
}
