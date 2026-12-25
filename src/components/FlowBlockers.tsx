import React,{useEffect,useRef,useState} from 'react';
import {Info,Undo2,X} from 'lucide-react';

type Blocker={
  id:string;revision:string;status:string;client:string;model:string;
  spaceId?:string;created:number;summary:string;canRecover:boolean;canAbandon:boolean;
};
const source=(v:string)=>v==='ai-table'?'Table':v==='photoshop'?'Photoshop':'来源未知';

export function FlowBlockers({flowKey,blockedId,refresh}:{flowKey:string;blockedId?:string;refresh:number}) {
  const [items,setItems]=useState<Blocker[]>([]);
  const [notice,setNotice]=useState('');
  const [details,setDetails]=useState('');
  const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState('');
  const lock=useRef(false);
  async function request(action='list',item?:Blocker) {
    if(lock.current) return;
    lock.current=true;
    setBusy(action);setNotice('');setConfirm('');setDetails('');
    const api=(window as any).electronAPI;
    const list=()=>api.manageFlow({key:flowKey,action:'list'});
    try {
      const result=action==='list'?await list():await api.manageFlow({
        key:flowKey,action,id:item?.id,revision:item?.revision,
        confirm:action==='abandon' && confirm===item?.revision
      });
      if(result.error) {
        setNotice(result.error+' · 请刷新核对');
        setItems([]);
        if(action!=='list') {
          const fresh=await list();
          if(!fresh.error) setItems(fresh.items);
        }
        return;
      }
      setItems(result.items);setNotice(result.message||'');
    } catch {setItems([]);setNotice('共享服务未响应，请刷新核对原单');}
    finally {lock.current=false;setBusy('');}
  }
  useEffect(()=>{void request();},[flowKey,refresh]);
  useEffect(()=>{if(blockedId) void request();},[blockedId]);
  if(!items.length&&!notice&&!busy) return null;
  return <section className="space-y-2 text-xs">
    {(busy || items.length>0) && <div className="text-gray-500">
      {busy==='recover-blocker'?'正在按原编号补抓…':busy==='abandon'?'正在确认…':busy?'正在核对共享任务…':'Flow · '+items.length+' 单待核对'}
    </div>}
    {notice && <div role="status" className="break-words text-gray-600">{notice}</div>}
    {items.map(item=><div key={item.id} className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-gray-700">
      <div className="flex items-center gap-2">
        <strong className="flex-1 truncate">{source(item.client)} · {item.model||'未知模型'}</strong>
        <button title="原单详情" onClick={()=>setDetails(details===item.id?'':item.id)}><Info size={15}/></button>
        {item.canRecover && <button disabled={!!busy} title="按原编号补抓" className="flex items-center gap-1 text-blue-600 disabled:opacity-50" onClick={()=>request('recover-blocker',item)}><Undo2 size={15}/>补抓</button>}
        {item.canAbandon && item.status==='uncertain' && <button disabled={!!busy} title="放弃追查" onClick={()=>setConfirm(item.revision)}><X size={16}/></button>}
      </div>
      <div>空间 {item.spaceId||'未知'} · {new Date(item.created*1000).toLocaleString()}</div>
      <div className="break-words">{item.summary}</div>
      {(details===item.id||confirm===item.revision) && <div className="break-all text-gray-500">{item.status} · {item.id}</div>}
      {confirm===item.revision && <div className="space-y-2">
        <p>请先核对网页。放弃后两端都将跳过此单，网页生成不会撤销，也不会退款。</p>
        <div className="flex justify-end gap-4"><button onClick={()=>setConfirm('')}>取消</button>
          <button disabled={!!busy} className="text-red-600" onClick={()=>request('abandon',item)}>确认放弃追查</button>
        </div>
      </div>}
    </div>)}
  </section>;
}
