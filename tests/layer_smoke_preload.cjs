const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('electronAPI',{
  onTableActionRequest:callback=>{
    const handler=(_,payload)=>callback(payload);
    ipcRenderer.on('table-action-api:request',handler);
    return ()=>ipcRenderer.removeListener('table-action-api:request',handler);
  },
  sendTableActionResponse:(bridgeId,response)=>ipcRenderer.send('table-action-api:response',{bridgeId,response}),
  selectDirectory:()=>ipcRenderer.invoke('test-select-directory'),
  getLayerAccess:()=>ipcRenderer.invoke('get-layer-access'),
  setLayerAccess:value=>ipcRenderer.invoke('set-layer-access',value),
  layerCommand:request=>ipcRenderer.invoke('layer-command',request)});
