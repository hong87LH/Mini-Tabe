import React, {useEffect,useState} from 'react';
import {FolderOpen,RefreshCw} from 'lucide-react';

export function FlowSettings({provider,update}: {provider:any,update:(patch:any)=>void}) {
  const pathKey='bitable_flow_path_'+provider.id;
  const [servicePath,setServicePath]=useState(()=>localStorage.getItem(pathKey)||'');
  function changePath(value:string) {
    setServicePath(value);
    setSpaces([]); setProfiles([]); setSelected(''); setError('');
  }
  const [spaces,setSpaces]=useState<any[]>([]);
  const [profiles,setProfiles]=useState<any[]>([]);
  const [selected,setSelected]=useState('');
  const [project,setProject]=useState(provider.flow?.project || '');
  const [key,setKey]=useState(provider.key);
  const [spaceAction,setSpaceAction]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('checking');
  const [operation,setOperation]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    if(busy) return;
    let active=true;
    const timer=setTimeout(check,300);
    async function check(){
      try {
        const result=await (window as any).electronAPI.connectFlow({serviceAction:'status'});
        if(active) setStatus(result.state);
      } catch {if(active) setStatus('unknown');}
    }
    return ()=>{active=false;clearTimeout(timer);};
  },[busy,refresh]);
  async function control(action:'start'|'stop'){
    setOperation(action); setBusy(true); setError('');
    try {
      const result=await (window as any).electronAPI.connectFlow({serviceAction:action,servicePath,key:key||provider.key});
      setStatus(result.state);
      if(result.state==='offline'){setSpaces([]);setProfiles([]);}
      if(action==='start' && result.state==='online') localStorage.setItem(pathKey,servicePath);
    } catch(e:any){setError(e.message);}
    finally {setOperation('');setBusy(false);}
  }
  const online=status==='online';
  const offline=status==='offline';
  const space=spaces.find(s=>String(s.id)===selected);
  async function runSpaceAction(action:'browse'|'connect'|'profiles'|'create'|'bind',profileId?:string){
    const browseOnly=action==='browse', profilesOnly=action==='profiles', bind=action==='bind';
    if (busy) return;
    if (profilesOnly && profiles.length) {setProfiles([]);setError('');return;}
    if (!browseOnly && !bind && !profileId && !servicePath.trim() && !provider.key) {
      setError('请填写服务目录或 Start-Flow.bat 路径');
      return;
    }
    setSpaceAction(action); setBusy(true); setError('');
    try {
      const api=(window as any).electronAPI;
      if(!api?.connectFlow) throw Error('请使用新版 Electron 并重启表格');
      const result=await api.connectFlow(bind ? {project:project.trim(),key,space}
        : profileId ? {key,profileId} : {servicePath:servicePath.trim(),key:provider.key,browseOnly,profilesOnly});
      if(!result) return;
      if(browseOnly) {
        changePath(result.servicePath);
        localStorage.setItem(pathKey,result.servicePath);
        return;
      }
      if(result.servicePath) {
        setServicePath(result.servicePath);
        localStorage.setItem(pathKey,result.servicePath);
      }
      if(profilesOnly) {
        setKey(result.key);
        setProfiles(result.profiles||[]);
        if(!result.profiles?.length) setError('没有找到浏览器配置，请先在 Ego 添加配置后重试');
        return;
      }
      if(profileId) {
        const created=result.spaces[0];
        setSpaces(current=>[...current.filter(item=>item.id!==created.id),created]);
        setSelected(String(created.id));
        setProfiles([]);
        return;
      }
      if(bind) {
        setProfiles([]);
        update({...result,key,enabled:true});
        setSpaces([]);
      } else {
        setProfiles(result.profiles||[]); setKey(result.key); setSpaces(result.spaces);
        const first=result.spaces.find((x:any)=>x.id===provider.flow?.space?.id) || (result.spaces.length===1?result.spaces[0]:null);
        setSelected(first?String(first.id):'');
        if(!result.spaces.length && !result.profiles?.length) setError('没有可用空间，请先在 Ego 添加浏览器配置，再点「新建空间」');
      }
    } catch(e:any){setError(e.message);}
    finally {setBusy(false); setSpaceAction('');}
  }
  const input='w-full rounded border border-gray-200 p-2 text-sm';
  return <div className="space-y-2 text-xs text-gray-600">
    <p>仅接受 0 点图片任务，最多 4 张参考图。连接只读取任务空间。</p>
    {provider.flow && <div className="break-all">{provider.flow.space.name} · {provider.flow.accountLabel}<br/>{provider.flow.project}<br/>{provider.modelName}
      {!provider.flow.enhanced && <p>旧服务仅使用当前网页模型，请手动选择图片模式。</p>}</div>}
    <div className="flex items-stretch gap-2">
      <div className="flex min-w-0 flex-1 rounded border border-gray-200 bg-white focus-within:border-blue-400">
        <input aria-label="Flow 服务路径" spellCheck={false} disabled={busy}
          className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm outline-none"
          placeholder={provider.key?'已配对，留空可直接连接':'服务目录或 Start-Flow.bat 路径'}
          value={servicePath} title={servicePath} onChange={e=>changePath(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();runSpaceAction('connect');}}}/>
        <button type="button" aria-label="浏览 Start-Flow.bat" title="浏览 Start-Flow.bat" disabled={busy}
          className="px-2 text-gray-500 hover:text-blue-600" onClick={()=>runSpaceAction('browse')}>
          <FolderOpen className="h-4 w-4"/>
        </button>
      </div>
      <button type="button" disabled={busy} aria-expanded={profiles.length>0}
        className="shrink-0 rounded border border-gray-200 px-3 text-sm hover:bg-gray-50 disabled:opacity-50"
        onClick={()=>runSpaceAction('profiles')}>{spaceAction==='profiles'?'读取中…':profiles.length?'收起':'新建空间'}</button>
      <button type="button" disabled={busy} className="shrink-0 rounded bg-blue-600 px-4 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
        onClick={()=>runSpaceAction('connect')}>{spaceAction==='connect'?'连接中…':'连接'}</button>
    </div>
    <div className="flex items-center gap-2">
      <span className={'h-2 w-2 shrink-0 rounded-full '+(online?'bg-green-500':'bg-gray-400')}/>
      <span role="status" className="flex-1">PS 共享服务 · {operation==='start'?'启动中…':operation==='stop'?'停止中…':online?'运行中':offline?'未启动':status==='checking'?'检测中…':'检测失败，请刷新'}</span>
      <button type="button" title="刷新服务状态" aria-label="刷新服务状态" disabled={busy||status==='checking'}
        className="p-1 text-gray-500 hover:text-blue-600" onClick={()=>{setStatus('checking');setRefresh(n=>n+1);}}>
        <RefreshCw className={status==='checking'?'h-4 w-4 animate-spin':'h-4 w-4'}/>
      </button>
      {(online||offline) && <button type="button" disabled={busy||(offline&&!servicePath.trim())}
        title={online?'停止后 PS 和表格都会断开':'请先填写本机服务路径'}
        className="rounded border border-gray-200 px-3 py-1 hover:bg-gray-50 disabled:opacity-50"
        onClick={()=>control(online?'stop':'start')}>{online?'停止服务':'启动服务'}</button>}
    </div>
    {profiles.length>0 && <div className="space-y-1 rounded bg-gray-50 p-2">
      <p>选择浏览器配置，新建 Ego 专用空间</p>
      {profiles.map(x=>{
        const existing=spaces.find(item=>item.name==='Hongs-PS-Flow · '+x.id);
        return <button key={x.id} type="button" disabled={busy}
          className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-white disabled:opacity-50"
          onClick={()=>{
            if(existing){setSelected(String(existing.id));setProfiles([]);setError('');}
            else runSpaceAction('create',x.id);
          }}>
          <span className="truncate">{x.name} · {x.id}</span>
          <span className="shrink-0 text-blue-600">{existing?'选择已有空间':'新建'}</span>
        </button>;
      })}
      {spaceAction==='create' && <p role="status">正在创建空间…</p>}
    </div>}
    {spaces.length>0 && <>
      <select aria-label="Ego 任务空间" disabled={busy} className={input} value={selected} onChange={e=>setSelected(e.target.value)}>
        <option value="">选择 Ego 任务空间</option>
        {spaces.map(s=><option key={s.id} value={String(s.id)}>{s.name}</option>)}
      </select>
      <input aria-label="Flow 工程链接" className={input} placeholder="https://flow.google.com/project/…" value={project} onChange={e=>setProject(e.target.value)}/>
      <button type="button" className="rounded bg-blue-600 px-3 py-2 text-white disabled:opacity-40" disabled={!space||!project.trim()||busy} onClick={()=>runSpaceAction('bind')}>核对并绑定图片工程</button>
    </>}
    {error && <div role="alert" className="text-red-600">{error}</div>}
  </div>;
}
