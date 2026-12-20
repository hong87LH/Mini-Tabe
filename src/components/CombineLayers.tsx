import React, {useState} from 'react';
import {bindSelection, initGroup, isJPEG, isLayerSource, layerSelection} from '../../agent_api/layer_model.js';
import {runLayers} from './LayerPanel';

export function CombineLayers({items,save}:{items:any[],save:(next:any[])=>void}){
  const candidates=items.flatMap((v,i)=>isLayerSource(v)?[i]:[]);
  const [selection,setSelection]=useState<number[]|null>(null);
  const [busy,setBusy]=useState(false);
  if(candidates.length<2)return null;
  const photos=candidates.filter(i=>isJPEG(items[i]));
  const others=candidates.filter(i=>!isJPEG(items[i]));
  async function create(indices:number[]){
    if(busy)return;
    setBusy(true);
    try{
      const sources=layerSelection(items,indices);
      const url=sources[0].url.replace(/\.[^.]+$/, '-合成.png');
      const group=initGroup([{url},...sources]);
      group[0].url=await runLayers('new',group);
      save(bindSelection(items,indices,group));
    }catch(error:any){alert(error.message)}finally{setBusy(false)}
  }
  function begin(){
    if(photos.length){
      setSelection(candidates.length===2 && photos.length===1 ? [...photos,...others] : others);
    }else if(confirm('按单元格顺序将 '+candidates.length+' 个独立 PNG/SVG 从底到顶合成？成品另存到首图目录，原文件不变。')){
      void create(candidates);
    }
  }
  return <>
    <button disabled={busy} className="text-blue-600 text-xs" onClick={begin}>组合为图层</button>
    {selection && <fieldset disabled={busy} className="absolute inset-0 z-10 bg-white rounded flex flex-col gap-2 p-3 text-xs shadow-lg min-h-[226px] border"
      onDrop={e=>{e.preventDefault();e.stopPropagation()}}>
      <strong>选择素材 · 底图决定画布，勾选后依次叠加</strong>
      <div className="overflow-y-auto flex-1">
        {candidates.map(i=>{
          const n=selection.indexOf(i);
          const rest=selection.filter(v=>v!==i);
          return <div key={i} className="flex items-center gap-2 py-1">
            <label className="flex gap-2 items-center min-w-0 flex-1" title={items[i].url}>
              <input type="checkbox" checked={n>=0} onChange={()=>setSelection(n<0?[...selection,i]:rest)}/>
              <span className="truncate">{items[i].url.split(/[\\/]/).pop()}</span>
            </label>
            <span>{n===0?'底图':n>0?'第 '+(n+1)+' 层':''}</span>
            {n!==0&&<button className="text-blue-600" onClick={()=>setSelection([i,...rest])}>设为底图</button>}
          </div>
        })}
      </div>
      {selection.slice(1).some(i=>isJPEG(items[i]))&&<span className="text-amber-700">上层 JPEG 可能遮挡下层。</span>}
      <div className="flex justify-between items-center">
        <span>已选 {selection.length} / 64 · 另存 PNG</span>
        <button onClick={()=>setSelection(null)}>取消</button>
        <button className="rounded px-3 py-1 bg-blue-600 text-white disabled:opacity-40" disabled={selection.length<2||selection.length>64}
          onClick={()=>void create(selection)}>{busy?'合成中…':'确认组合'}</button>
      </div>
    </fieldset>}
  </>;
}
