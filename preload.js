// preload.js
const { contextBridge, webUtils, ipcRenderer } = require('electron');

// 强烈推荐此方案：暴露具体的业务 API（例如 downloadFile），而不是通用的 ipcRenderer。
// 这样可以彻底切断前端主动伪造 channel 调用后端其它敏感行为的可能性。
contextBridge.exposeInMainWorld('electronAPI', {
  getPathForFile: (file) => {
    if (webUtils && webUtils.getPathForFile) {
      return webUtils.getPathForFile(file);
    }
    return file.path;
  },
  
  // 安全且直接的代码：对外暴露下载函数，并且在内部把 channel 锁死在 download-file 上
  downloadFile: (options) => ipcRenderer.invoke('download-file', options),

  // 抓取极速本地系统级缩略图
  getLayerAccess: () => ipcRenderer.invoke('get-layer-access'),
  setLayerAccess: value => ipcRenderer.invoke('set-layer-access', value),
  layerCommand: request => ipcRenderer.invoke('layer-command', request),
  getThumbnail: (path, size, options) => ipcRenderer.invoke('get-thumbnail', path, size, options),
  getThumbnailLoadStats: () => ipcRenderer.invoke('thumbnail-load-stats'),
  getLocalFileStatus: (path) => ipcRenderer.invoke('get-local-file-status', path),
  readLocalFile: (filePath, options) => ipcRenderer.invoke('read-local-file', filePath, options),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  selectComfyUIBat: () => ipcRenderer.invoke('select-comfyui-bat'),
  generateLingwuImage: (options) => ipcRenderer.invoke('generate-lingwu-image', options),
  checkOssStorage: (ossConfig) => ipcRenderer.invoke('check-oss-storage', ossConfig),
  executeOssCleanup: (ossConfig) => ipcRenderer.invoke('execute-oss-cleanup', ossConfig),
  generateLingwuVideo: (options) => ipcRenderer.invoke('generate-lingwu-video', options),
  listComfyUIWorkflows: () => ipcRenderer.invoke('list-comfyui-workflows'),
  manageFlow: options => ipcRenderer.invoke('manage-flow', options),
  connectFlow: options => ipcRenderer.invoke('connect-flow', options),
  checkComfyUI: (options) => ipcRenderer.invoke('check-comfyui', options),
  listSkills: () => ipcRenderer.invoke('list-skills'),
  setSkillEnabled: (relativePath, enabled) => ipcRenderer.invoke('set-skill-enabled', relativePath, enabled),
  installSkillFromGithub: (sourceUrl) => ipcRenderer.invoke('install-skill-from-github', sourceUrl),
  uninstallSkill: (relativePath) => ipcRenderer.invoke('uninstall-skill', relativePath),
  compileSkillContext: (options) => ipcRenderer.invoke('compile-skill-context', options),
  queryNetworkJob: (localJobId) => ipcRenderer.invoke('query-network-job', localJobId),
  listNetworkJobs: () => ipcRenderer.invoke('list-network-jobs'),
  inspectNetworkJobStale: (localJobId, options) => ipcRenderer.invoke('inspect-network-job-stale', localJobId, options),
  retryDownloadJob: (localJobId) => ipcRenderer.invoke('retry-download-job', localJobId),
  openLocalFile: (localPath) => ipcRenderer.invoke('open-local-file', localPath),
  openInExternalApp: (filePath, applicationPath) => ipcRenderer.invoke('open-in-external-app', filePath, applicationPath),
  openInPhotoshop: (filePath, psPath) => ipcRenderer.invoke('open-in-photoshop', filePath, psPath),
  deleteNetworkJob: (localJobId) => ipcRenderer.invoke('delete-network-job', localJobId),
  continueNetworkJobPolling: (localJobId) => ipcRenderer.invoke('continue-network-job-polling', localJobId),
  cancelNetworkJob: (localJobId) => ipcRenderer.invoke('cancel-network-job', localJobId),
  onNetworkJobUpdated: (callback) => {
    const handler = (_event, job) => callback(job);
    ipcRenderer.on('network-job-updated', handler);
    return () => {
      ipcRenderer.removeListener('network-job-updated', handler);
    };
  },

  // Table Action API v0.1 exploration bridge. Only fixed channels are exposed;
  // the renderer never receives a generic ipcRenderer handle.
  onTableActionRequest: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('table-action-api:request', handler);
    return () => ipcRenderer.removeListener('table-action-api:request', handler);
  },
  sendTableActionResponse: (bridgeId, response) => {
    ipcRenderer.send('table-action-api:response', { bridgeId, response });
  }
});

async function flowReview(hint,generate) {
  // V2 only accepts a bounded multiple-choice task. Provider and credentials stay local.
  if(hint.decision!==undefined){
    const q=hint.decision;
    const token=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x);
    if(!q||q.version!==2||typeof q.rules!=='string'||!/^[a-zA-Z0-9 .,()_?-]{1,600}$/.test(q.rules)||
       !Array.isArray(q.facts)||!q.facts.length||q.facts.length>16||!q.facts.every(token)||
       !Array.isArray(q.options)||q.options.length<2||q.options.length>16||!q.options.every(token)||
       new Set(q.options).size!==q.options.length||q.options.includes('unavailable'))return 'unavailable';
    const field=hint.mode==='repair'?'choice':'label';
    const text=q.rules+' Return JSON only with field '+field+'. '+JSON.stringify({facts:q.facts,options:q.options});
    try{
      const raw=await generate({contents:[{role:'user',parts:[{text}]}],generationConfig:{responseMimeType:'application/json',
        responseSchema:{type:'OBJECT',properties:{[field]:{type:'STRING',enum:q.options}},required:[field]}}});
      const result=JSON.parse(raw);
      return Object.keys(result).length===1&&q.options.includes(result[field])?result[field]:'unavailable';
    }catch{return 'unavailable';}
  }
  // Frozen 0.8.31 fallback only. Add future policies in flow_cases.py.
  if(hint.mode==='repair'){
    const choices={ratio_menu:['close_menu'],model_menu:['close_menu'],loading:['wait'],ready:['reread','wait']};
    if(!Object.prototype.hasOwnProperty.call(choices,hint.state)||!['settings','mode','overlay','thinking','quote'].includes(hint.reason))return 'unavailable';
    const actions=[...choices[hint.state],'script'];
    const text='Before image submission, select one safe recovery for the listed UI state. close_menu dismisses only a leftover ratio/model menu. wait if controls are loading. reread for ready controls. script if uncertain. JSON {"choice":"..."} only. '+JSON.stringify({state:hint.state,reason:hint.reason});
    try{
      const raw=await generate({contents:[{role:'user',parts:[{text}]}],generationConfig:{responseMimeType:'application/json',
        responseSchema:{type:'OBJECT',properties:{choice:{type:'STRING',enum:actions}},required:['choice']}}});
      const result=JSON.parse(raw);
      return Object.keys(result).length===1&&actions.includes(result.choice)?result.choice:'script';
    }catch{return 'unavailable';}
  }
  const phases=['connect','prepare','settings','input','generate','download','convert'];
  const tags=['network','control','dialog','account','input','download','busy','policy','browser'];
  const labels=['network','page','account','input','download','wait','unknown'];
  if(!phases.includes(hint.phase)||!['failed','recover'].includes(hint.outcome)||!Array.isArray(hint.signals)||
     hint.signals.length>tags.length||!hint.signals.every(k=>tags.includes(k))||hint.signals.some(k=>['account','policy'].includes(k)))return 'unavailable';
  const evidence={phase:hint.phase,status:hint.outcome,signals:hint.signals};
  const text='Classify this image workflow failure for maintenance only. Use page for UI controls, wait for pending tasks, unknown if inconclusive. Return JSON {"label":"..."} only. '+JSON.stringify(evidence);
  const body={contents:[{role:'user',parts:[{text}]}],generationConfig:{responseMimeType:'application/json',
    responseSchema:{type:'OBJECT',properties:{label:{type:'STRING',enum:labels}},required:['label']}}};
  try {
    const label=JSON.parse(await generate(body)).label;
    return labels.includes(label)?label:'unknown';
  }catch{return 'unavailable';}
}

// A local diagnostic request never carries an endpoint, key or provider overrides.
ipcRenderer.on('flow-review',async (_,reply,hint)=>{
  if(!/^flow-review-[a-f0-9-]{36}$/.test(reply))return;
  const label=await flowReview(hint,async body=>{
    const text=JSON.parse(localStorage.getItem('bitable_model_settings_v2')||'{}').text;
    const base='https://generativelanguage.googleapis.com/v1beta';
    const providers=[].concat(text||[]).filter(p=>p?.enabled!==false&&p.provider==='gemini'&&p.key&&
      (!p.endpoint||p.endpoint.replace(/\/$/,'')===base||p.endpoint.startsWith(base+'/models/')));
    if(providers.length!==1)throw Error('No unique native provider');
    const response=await fetch(base+'/models/gemini-3.5-flash-lite:generateContent',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(hint.mode==='repair'?4000:10000),
      headers:{'Content-Type':'application/json','x-goog-api-key':providers[0].key},body:JSON.stringify(body)});
    if(!response.ok)throw Error('Unavailable');
    const c=(await response.json()).candidates?.[0];
    if(c?.finishReason!=='STOP')throw Error('Incomplete');
    return c.content.parts.filter(x=>!x.thought).map(x=>x.text).join('');
  });
  ipcRenderer.send(reply,label);
});
