import React from 'react';
import { Layers, Eye, EyeOff, ToggleLeft, ToggleRight, RefreshCw, ChevronUp, ChevronDown, Copy, Link2, Unlink, Ungroup } from 'lucide-react';
import { participates, layerSets, works, editGroup, versionItems } from '../../agent_api/layer_model.js';

const actionStyle = 'flex items-center justify-center gap-1 h-8 rounded-md whitespace-nowrap bg-transparent hover:bg-white/10 transition-colors';

export function stepWork(items:any[],index:number,delta:number){
  const list=works(items);
  const current=items[index];
  const at=list.findIndex(i=>i===current || (current.layer && i.layer?.group===current.layer.group));
  return items.indexOf(list[(at+delta+list.length)%list.length]);
}

export const runLayers=(mode:string,items:any[],hidden:string[]=[],id?:string,output?:{filename:string,folderPath:string})=>
  (window as any).electronAPI.layerCommand({mode,items:items.map(({url,layer,cropData})=>({url,layer,cropData})),hidden,id,output});

// Keep original array indices for preview, delete and crop even after a layer move.
export function renderLayerStrip(items:any[],groups:Map<string,any[]>,expanded:string,render:(item:any,index:number)=>React.ReactNode){
  const group=groups.get(expanded);
  if(!group)return items.map(render);
  const indices=new Map(items.map((item,index)=>[item,index]));
  return items.map((item,index)=>{
    if(item.layer?.group!==expanded)return render(item,index);
    if(item!==group[0])return null;
    return <div key={expanded} role="group" aria-label={'展开的作品 · '+group[0].url}
      className="flex shrink-0 items-center gap-1 h-full rounded-md bg-[#d5e8ff] inset-ring-1 inset-ring-white px-1">
      {render(item,index)}
      {group.slice(1).map(v=>render(v,indices.get(v)!))}
    </div>;
  });
}

export function LayerBadge({list,expanded,toggle,size,refresh}:any){
  if(!list)return null;
  return <div className="absolute bottom-0 right-0 z-20 flex items-center rounded-tl bg-black/40 backdrop-blur-sm text-white text-[10px] leading-none">
    {expanded&&<button title="重新合成" className={size<=44?'absolute bottom-full right-0 p-0.5 rounded-tl bg-black/40 backdrop-blur-sm':'px-1 h-[14px]'} onClick={e=>{e.stopPropagation();refresh()}}><RefreshCw size={10}/></button>}
    <button className={'flex items-center gap-0.5 h-[14px] '+(size<44?'px-px':'px-1')} title={expanded?'收起图层':'展开 '+(list.length-1)+' 层'} onClick={e=>{e.stopPropagation();toggle()}}><Layers size={10}/>{size>44&&list.length-1}{size>68?' 层':''}</button>
  </div>
}

export function useLayerPanel(items:any[],item:any,select:(i:number)=>void,save:((v:any[],index:number)=>void)|undefined,refresh:(l:any[])=>Promise<void>,versionOutput:()=>{filename:string,folderPath:string}|undefined){
  const group=item.layer?.group;
  const list:any[]=React.useMemo(()=>layerSets(items).get(group)||[],[items,group]);
  const isReview=!!item.reviewOrigin;
  const openInitially=!isReview && !!group && !!item.cropData;
  const [opened,setOpened]=React.useState(openInitially);
  const [hidden,hide]=React.useState<string[]>([]);
  const [image,setImage]=React.useState('');
  const [revision,updateRevision]=React.useState(0);
  const [dirty,setDirty]=React.useState(false);
  const thumb=(v:any)=>revision&&v.mappedUrl?.startsWith('file:')?v.mappedUrl+'?layer='+revision:v.mappedUrl;
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState('');
  const [narrow,resize]=React.useState(window.innerWidth<=620);
  React.useEffect(()=>{const update=()=>resize(window.innerWidth<=620);window.addEventListener('resize',update);return ()=>window.removeEventListener('resize',update)},[]);
  React.useEffect(()=>{
    if(!isReview)setOpened(openInitially);
    hide([]);setImage('');setDirty(false);fail('');setNotice('');
  },[group,isReview]);
  const key=JSON.stringify(list.map(i=>[i.url,i.layer,i.cropData]));
  const [notice,setNotice]=React.useState('');
  const last=React.useRef({group,key});
  React.useEffect(()=>{
    if(group && group===last.current.group && last.current.key!==key)setDirty(true);
    last.current={group,key};
  },[group,key]);
  React.useEffect(()=>{
    const stat=(window as any).electronAPI?.getLocalFileStatus;
    if(!opened||!group||!stat)return;
    let live=true;
    const check=async()=>{
      try{
        const files=await Promise.all(list.map(i=>stat(i.url)));
        if(live)setNotice(files.some(i=>!i?.exists)?'文件缺失，请检查原图':files.slice(1).some(i=>i.mtimeMs>files[0].mtimeMs)?'源图已更新，请重新合成':'');
      }catch{if(live)setNotice('文件状态暂不可用')}
    };
    void check();window.addEventListener('focus',check);
    return ()=>{live=false;window.removeEventListener('focus',check)};
  },[opened,group,key,revision]);
  React.useEffect(()=>{
    let live=true;
    setImage('');
    if(list.length && (hidden.length||dirty))runLayers('preview',list,hidden).then((s:string)=>{if(live)setImage(s)}).catch((e:Error)=>{if(live)fail(e.message)});
    return ()=>{live=false}
  },[key,hidden,dirty]);
  const activeRow=React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(()=>{
    if(opened)activeRow.current?.scrollIntoView({block:'nearest'});
  },[opened,item.layer?.id]);
  if(!list.length)return {space:0,button:null,panel:null,image:''};
  const pick=(v:any)=>select(items.indexOf(v));
  const rows=[list[0],...list.slice(1).reverse()];
  const preview=(v:any)=>{
    if(v.layer.order===0)hide([]);
    pick(v);
  };
  async function act(type:string,v:any=list[0],order?:number){
    if(!save||busy)return;
    lock(true);fail('');
    try{
      if(type==='refresh'){await refresh(list);updateRevision(Date.now());setDirty(false);hide([]);pick(list[0]);return}
      if(type==='duplicate'||type==='full'){
        const full=type==='full';
        const result=await runLayers(full?'new-full':'new',list,[],undefined,versionOutput());
        const copy=versionItems(list,result);
        save([...items,...copy],items.length);return;
      }
      if(type==='detach'&&!confirm('为这一层创建独立文件副本？'))return;
      if(type==='ungroup'&&!confirm('解除图层关系并保留全部图片？'))return;
      if(type==='set_visibility'){
        const next=editGroup(items,group,{type,id:v.layer.id,includeInComposite:!participates(v)});
        save(next,items.indexOf(item));
        hide(h=>h.filter(id=>id!==v.layer.id));
        setDirty(true);
        return;
      }
      const url=type==='detach'?await runLayers('detach',list,[],v.layer.id):undefined;
      const next=type==='detach'?items.map(i=>i===v?{...i,url,name:url.split(/[\\/]/).pop()}:i):editGroup(items,group,{type,id:v.layer.id,order,url});
      save(next,items.indexOf(item));
      if(type==='move')setDirty(true);
    }catch(e:any){fail(e.message)}finally{lock(false)}
  }
  return {
    stepLayer:opened&&!busy?(delta:number)=>{
      const index=rows.indexOf(item);
      preview(rows[(index+delta+rows.length)%rows.length]);
    }:undefined,
    image:(item.layer.order===0&&image)||thumb(item),
    space:opened?(narrow?154:194):0,
    button:<button title="图层" aria-expanded={opened} className={'flex items-center gap-1 p-2 rounded-full text-white '+(opened?'bg-blue-600':'bg-black/50')} onClick={()=>{setOpened(!opened)}}><Layers size={17}/>{list.length-1} 层</button>,
    panel:opened&&<aside onMouseDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()} className="absolute z-50 flex flex-col overflow-y-auto rounded-xl border border-white/15 p-1.5 text-white text-xs shadow-xl" style={{top:72,right:narrow?8:20,bottom:92,width:narrow?146:172,background:'rgba(26,30,37,.58)',backdropFilter:'blur(18px) saturate(135%)'}}>
      <div className="min-h-16 overflow-y-auto [scrollbar-width:thin]">
      {rows.map(v=>{
        const n=v.layer.order;
        const excluded=n>0&&!participates(v);
        return <div key={v.layer.id} ref={v===item?activeRow:null} className={'flex items-center gap-1 rounded-lg mb-1 p-1 '+(v===item?'bg-blue-500/35 inset-ring-1 inset-ring-blue-400/70':'hover:bg-white/10')}>
        <button className="flex items-center gap-1 flex-1 min-w-0" title={v.url} aria-pressed={v===item} onClick={()=>preview(v)}>
          <img src={thumb(v)} className={(narrow&&n>0&&save?"w-7":"w-9")+" h-12 object-contain bg-black/30 rounded"}/><span className="truncate">{n===0?'合成预览':n===1?'底图':'图层 '+n}{excluded&&<small className="block text-amber-200">不合成</small>}</span>
        </button>
        {n>0?<div className="flex items-center shrink-0">
          {save&&<button type="button" role="switch" aria-checked={!excluded}
            aria-label={(n===1?'底图':'图层 '+n)+'参与正式合成'}
            title={excluded?'已关闭 · 点击参与正式合成':'参与正式合成 · 点击关闭，重新合成后更新成品'}
            disabled={busy}
            className={'grid place-items-center w-6 h-8 rounded hover:bg-white/10 disabled:opacity-50 [&_circle]:fill-current '+(excluded?'opacity-40':'text-white')}
            onClick={()=>act('set_visibility',v)}>
            {excluded?<ToggleLeft size={19} absoluteStrokeWidth strokeWidth={1.25}/>:<ToggleRight size={19} absoluteStrokeWidth strokeWidth={1.25}/>}
          </button>}
          <button type="button" disabled={excluded} className="grid place-items-center w-6 h-8 rounded hover:enabled:bg-white/10 disabled:opacity-40"
            title={excluded?"不参与正式合成":"临时显隐"}
            onClick={()=>{pick(list[0]);hide(h=>h.includes(v.layer.id)?h.filter(x=>x!==v.layer.id):[...h,v.layer.id])}}>
            {excluded||hidden.includes(v.layer.id)?<EyeOff size={15}/>:<Eye size={15}/>}
          </button>
        </div>:save&&<button disabled={busy} title="重新合成参与层" onClick={()=>act('refresh')}><RefreshCw size={15}/></button>}
      </div>})}
      </div>
      {save&&<fieldset disabled={busy} className="shrink-0 border-t border-white/15 pt-1.5 min-w-0">
        {item.layer.order>0&&<div className="grid grid-cols-3 gap-1 mb-1 border-b border-white/10 pb-1">
          <button className="grid place-items-center h-8 rounded hover:bg-white/10 disabled:opacity-30" title="上移一层" disabled={item.layer.order===list.length-1} onClick={()=>act('move',item,item.layer.order+1)}><ChevronUp size={16}/></button>
          <button className="grid place-items-center h-8 rounded hover:bg-white/10 disabled:opacity-30" title="下移一层" disabled={item.layer.order===1} onClick={()=>act('move',item,item.layer.order-1)}><ChevronDown size={16}/></button>
          <button className="grid place-items-center h-8 rounded hover:bg-white/10" title="独立素材副本" onClick={()=>act('detach',item)}><Unlink size={15}/></button>
        </div>}
        <div role="group" aria-label="新版本" className="grid grid-cols-2 gap-0.5">
          <button className={actionStyle} title="关联复制：另存成品，源图共用" onClick={()=>act('duplicate')}>
            <Link2 size={14}/>关联复制
          </button>
          <button className={actionStyle} title="独立复制：另存成品和全部源图" onClick={()=>act('full')}>
            <Copy size={14}/>独立复制
          </button>
        </div>
        <button className={actionStyle+' w-[calc(50%_-_1px)]'} title="解除分组并保留全部图片" onClick={()=>act('ungroup')}><Ungroup size={14}/>解除分组</button>
      </fieldset>}
      {(dirty||notice)&&<div className="text-amber-200 py-1">{notice||'图层已修改，请重新合成'}</div>}
      {hidden.length>0&&<div className="text-amber-200 py-1">临时预览 · 不写入成品</div>}
      {busy?'处理中…':error}
    </aside>
  }
}
