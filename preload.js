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
