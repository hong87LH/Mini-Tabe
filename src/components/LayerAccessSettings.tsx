import {suggestedFolders, coversFolder, minimalFolders} from '../../agent_api/layer_folders.js';
import React, {useEffect, useState} from 'react';
import {FolderPlus, Trash2} from 'lucide-react';

type Access={enabled:boolean;roots:string[];restricted:boolean;running:boolean};

export function LayerAccessSettings({tables,en}:{tables:any[];en:boolean}){
  const api=(window as any).electronAPI;
  const [access,set]=useState<Access>();
  const [busy,lock]=useState(false);
  const [message,show]=useState('');
  const tr=(zh:string,english:string)=>en?english:zh;
  useEffect(()=>{
    if(api?.getLayerAccess)api.getLayerAccess().then(set).catch((e:Error)=>show(e.message));
    else show(tr('请在桌面版重启后使用','Restart the desktop app to use these settings.'));
  },[]);
  if(!access)return <p className="text-sm text-gray-500">{message||'…'}</p>;
  const suggestions=suggestedFolders(tables||[]);
  const active=access.enabled?access.roots:[];
  const selected=(dir:string)=>active.some(p=>coversFolder(p,dir));
  const pending:string[]=minimalFolders([...suggestions.keys()]).filter((dir:string)=>!selected(dir));
  async function apply(roots:string[],batch=false){
    lock(true);
    show('');
    try{
      const result=await api.setLayerAccess({enabled:roots.length>0,roots,batch});
      set(result);
      show(result.skipped?.length?tr('跳过不可用目录 '+result.skipped.length+' 个，可展开查看并重试。','Unavailable folders skipped: '+result.skipped.length):tr('已生效','Applied'));
    }catch(e:any){show(e.message)}finally{lock(false)}
  }
  const add=(dir:string)=>{if(dir&&!selected(dir))return apply([...active,dir])};
  return <fieldset disabled={busy} className="space-y-4 text-sm text-gray-700 min-w-0">
    <div className="flex items-center justify-between">
      <strong>{tr('Agent 图层文件操作','Agent layer files')}</strong>
      {access.enabled?<button type="button" onClick={()=>apply([])} className="text-red-600">{tr('关闭全部授权','Revoke all')}</button>
        :<span className="text-gray-500">{tr('未开启','Off')}</span>}
    </div>
    <div className="flex items-center gap-3">
      {pending.length>0?<button type="button" disabled={access.restricted}
        className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-4 py-2 disabled:opacity-50"
        onClick={()=>apply([...active,...pending],true)}>
        {tr('一键授权图片目录','Allow image folders')} ({pending.length})
      </button>:<span className="text-gray-600">{tr(active.length?'已覆盖当前图片目录':'未识别到图片目录',active.length?'Image folders covered':'No image folders detected')}</span>}
      <button type="button" disabled={access.restricted} className="flex items-center gap-1 text-blue-600 disabled:opacity-50" onClick={async()=>{
        const dir=await api.selectDirectory();
        if(dir&&!selected(dir)&&window.confirm(tr('允许 Agent 在此目录和子目录中操作图层文件？','Allow layer file operations in this folder and subfolders?')+'\n'+dir))await add(dir);
      }}><FolderPlus size={16}/>{tr('其他目录 / NAS','Other folder / NAS')}</button>
    </div>
    <p className="text-xs leading-5 text-gray-500">{tr(
      '本机所有工程共用，重启后保留。新增子目录自动授权，换到范围外的目录需再点一次。Agent 可复制图层、覆盖合成图，覆盖不弹窗。',
      'Saved across projects on this computer. New subfolders are included automatically. New locations require another click. Agents can copy layers and overwrite composites without a dialog.')}</p>
    {!access.running&&<p className="text-amber-700">{tr('Table Action API 未启动，保存不会自动启动服务。','Table Action API is stopped. Saving does not start it.')}</p>}
    {access.restricted&&<p className="text-amber-700">{tr('启动权限列表未包含 filesystem:compose，请先调整 HONGS_TABLE_ACTION_PERMISSIONS。','Add filesystem:compose to HONGS_TABLE_ACTION_PERMISSIONS before enabling.')}</p>}
    <details>
    <summary className="cursor-pointer text-gray-600">{tr('目录明细','Folders')} · {tr('已授权','Allowed')} {active.length} · {tr('待授权','Pending')} {pending.length}</summary>
    <div className="space-y-2 mt-3">
    {active.map(dir=><div key={dir} className="flex items-center gap-2 rounded-lg bg-gray-50 p-2">
      <span className="text-green-700">{tr('已授权','Allowed')}</span>
      <span className="flex-1 break-all">{dir}</span>
      <button type="button" className="flex items-center gap-1 hover:text-red-600" onClick={()=>apply(active.filter(p=>p!==dir))}>
        <Trash2 size={14}/>{tr('撤销','Revoke')}
      </button>
    </div>)}
    <div className="space-y-2">
      {pending.map(dir=><div key={dir} className="flex items-center gap-3">
        <div className="flex-1 min-w-0 break-all">{dir}<div className="text-xs text-gray-500">{suggestions.get(dir)}</div></div>
        <button type="button" disabled={access.restricted} className="rounded-md bg-blue-600 text-white px-3 py-1.5 disabled:opacity-50" onClick={()=>add(dir)}>
          {tr('授权此目录','Allow folder')}
        </button>
      </div>)}
    </div>
    </div>
    </details>
    <span role="status" className="break-all text-xs">{busy?'…':message}</span>
  </fieldset>;
}
