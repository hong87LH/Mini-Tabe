import {app,dialog,shell,nativeImage,safeStorage} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {withFlowOrder,bindFlow,postFlow,flowParams,FlowClient,modelId} from './flow_client.js';

function secretPath(key) {
  if (!/^flow-[a-f0-9]{64}$/.test(key)) throw Error('请重新选择 Start-Flow.bat');
  return path.join(app.getPath('userData'),key+'.bin');
}
async function token(key) {
  try {return safeStorage.decryptString(await fs.readFile(secretPath(key)));}
  catch {throw Error('本机连接已失效，请重新选择 Start-Flow.bat');}
}

async function resolveBat(bat) {
  if (!/^[a-z]:[\\/]/i.test(bat)) throw Error('请填写本机 Flow 服务的完整路径');
  bat=path.normalize(bat);
  if ((await fs.stat(bat).catch(()=>null))?.isDirectory()) bat=path.join(bat,'Start-Flow.bat');
  if (path.basename(bat).toLowerCase()!=='start-flow.bat' || !(await fs.stat(bat).catch(()=>null))?.isFile())
    throw Error('未找到 Start-Flow.bat，请检查服务目录或文件路径');
  return bat;
}
async function pairing(bat) {
  return (await fs.readFile(path.join(path.dirname(bat),'service','state','pairing.txt'),'utf8').catch(()=> '')).trim();
}

// Match launcher.py: the BAT exits after starting the loopback worker.
function serviceListening() {
  return new Promise(resolve=>{
    const socket=net.createConnection({host:'127.0.0.1',port:17863});
    const finish=online=>{socket.destroy();resolve(online);};
    socket.once('connect',()=>finish(true));
    socket.once('error',()=>finish(false));
    socket.setTimeout(300,()=>finish(false));
  });
}

async function inspectService(bat,key) {
  if(!await serviceListening()) return {state:'offline'};
  let code='';
  try {
    code=bat ? await pairing(await resolveBat(bat)) : key ? await token(key) : '';
  } catch { /* A missing path must not be mistaken for an offline service. */ }
  try {
    const health=await postFlow(/^[0-9a-f]{48}$/.test(code)?code:'','health',{id:'table-health'});
    if(health.service==='PS-Flow' && code) return {state:'online',code};
  } catch(e) {
    if(e.httpStatus===403) return {state:'unpaired'};
  }
  return {state:'unknown'};
}

let controlling=false;
async function serviceControl(action,bat,key) {
  if(action==='status') return {state:await serviceListening()?'online':'offline'};
  if(controlling) throw Error('正在切换服务状态，请稍候');
  controlling=true;
  try {
    const starting=action==='start';
    if(!starting && action!=='stop') throw Error('未知服务操作');
    if(starting) bat=await resolveBat(bat);
    const initial=await inspectService(bat,key);
    const target=starting?'online':'offline';
    if(initial.state===target) return {state:target};
    if(initial.state!==(starting?'offline':'online')) throw Error('请核对正在运行的 Flow 服务与路径');
    const checkQueue=()=>{
      if(!starting && pendingCount) throw Error('表格仍有任务排队或提交中，未停止');
    };
    checkQueue();
    const choice=await dialog.showMessageBox({
      type:'question',message:starting?'启动本机共享 Flow 服务？':'停止 PS 和表格共用的 Flow 服务？',
      detail:starting?'仅运行你信任的启动文件：\n'+bat:'两端将暂时无法生图。请先检查 PS 等待队列。',
      buttons:['取消',starting?'启动服务':'停止服务'],defaultId:0,cancelId:0
    });
    if(choice.response!==1) return {state:initial.state};
    const current=await inspectService(bat,key);
    if(current.state===target) return {state:target};
    if(current.state!==initial.state || current.code!==initial.code) throw Error('服务状态已变化，请重新检查');
    checkQueue();
    if(starting) {
      const error=await shell.openPath(bat);
      if(error) throw Error(error);
    } else {
      await postFlow(current.code,'stop',{id:'table-stop'});
    }
    for(let i=0;i<(starting?62:10);i++) {
      await new Promise(resolve=>setTimeout(resolve,500));
      if((await inspectService(bat,key)).state===target) return {state:target};
    }
    throw Error('服务状态尚未确认，请检查 Flow 服务日志');
  } finally {controlling=false;}
}

export async function connectFlow({key,project,space,profileId,servicePath,browseOnly,serviceAction,profilesOnly}={}) {
  if (profileId) {
    const {space:created}=await postFlow(await token(key),'create-space',{id:'table-space',profileId});
    return {key,spaces:[created]};
  }
  if (!project) {
    let bat=String(servicePath || '').trim().replace(/^"(.+)"$/, '$1').trim();
    if(serviceAction) return serviceControl(serviceAction,bat,key);
    if (browseOnly === true) {
      const {filePaths,canceled}=await dialog.showOpenDialog({title:'选择 PS 共用的 Start-Flow.bat',properties:['openFile'],filters:[{name:'Start-Flow',extensions:['bat']}]});
      if (canceled) return null;
      bat=filePaths[0];
      if (path.basename(bat).toLowerCase()!=='start-flow.bat') throw Error('请选择 Start-Flow.bat');
      return {servicePath:bat};
    }
    let code;
    if (bat) {
      bat=await resolveBat(bat);
      code=await pairing(bat);
      if (!/^[0-9a-f]{48}$/.test(code)) throw Error('请先双击启动一次 Start-Flow.bat');
    } else {
      if (!key) throw Error('请填写服务目录或 Start-Flow.bat 路径');
      code=await token(key);
    }
    const spaces=profilesOnly ? [] : await bindFlow(code);
    if (bat) {
      key='flow-'+createHash('sha256').update(code).digest('hex');
      await fs.writeFile(secretPath(key),safeStorage.encryptString(code));
    }
    const profiles=spaces.length?[]:(await postFlow(code,'profiles',{id:'table-profiles'})).profiles;
    return {key,spaces,profiles,servicePath:bat};
  }
  const url=new URL(project);
  if (url.origin!=='https://flow.google.com'||!/^\/project\/[a-zA-Z0-9-]+\/?$/.test(url.pathname)) throw Error('请粘贴 Flow 工程链接');
  const flow=await bindFlow(await token(key),url.origin+url.pathname.replace(/\/$/,''),space);
  return {flow,modelName:flow.models.map(modelId).join(',')};
}

// A blocked head retains its snapshot only while Table is running.
const pausedHeads=new Map();
export function wakeFlowHead(id) {
  pausedHeads.get(id)?.resume();
}

async function waitForClear(store,id,apiKey,phase,notify) {
  let resume;
  const ready=new Promise(resolve=>{resume=resolve;});
  pausedHeads.set(id,{apiKey,resume});
  try {
    if(!await store.patch(id,{phase:'creating',taskId:null,flowWaiting:true,flowBlocked:true},phase)) return false;
    await notify(store,id);
    await ready;
    return true;
  } finally {pausedHeads.delete(id);}
}

async function receiveOriginal(store,job,client) {
  const id=job.taskId;
  const status=await client.getTaskStatus(id);
  const {startDownload,notifyRenderer}=await import('./network_polling.js');
  if(status.abandoned) {
    await store.patch(id,{flowNeedsReview:false,flowAbandoned:true,lastError:{stage:'polling',message:'已放弃追查，网页任务未撤销'}},'failed');
    await notifyRenderer(store,id);
    return;
  }
  if(status.state!=='success') return;
  if(await store.patch(id,{phase:'generated',flowNeedsReview:false,resultUrl:status.result_url,lastError:null},'failed')) {
    await startDownload(id,store);
    if((await store.getJob(id))?.phase!=='completed') throw Error('下载未完成');
    return true;
  }
}

export async function manageFlow(store,{key,action,id,revision,confirm}) {
  const apiKey=await token(key);
  const client=new FlowClient({apiKey});
  const jobs=(await store.listAll()).filter(j=>j.provider==='flow' && j.credentials?.apiKey===apiKey && j.taskId && j.taskId===j.localJobId);
  let items=await client.blockers();
  let foreignId;
  let message='';
  if(action!=='list') {
    const item=items.find(x=>x.id===id && x.revision===revision);
    if(!item) throw Error('原任务已变化，请刷新后重新选择');
    await withFlowOrder(id,async()=>{
      const job=jobs.find(j=>j.taskId===id);
      if(job?.phase==='polling' && !job.flowRecovered) throw Error('表格正在核对原单，请稍后刷新');
      await client.manage(action,item,confirm);
      if(action==='abandon') {
        message='已放弃追查，网页任务未撤销';
        if(job?.phase==='failed') await receiveOriginal(store,job,client);
      } else if(item.client==='photoshop' || !job || !['polling','failed'].includes(job.phase)) {
        foreignId=id;
        await client.result(id);
        message='原图已保留在服务 outputs，未写入表格';
      } else {
        message='已找回原图，仅匹配原任务占位，未匹配时请在任务中心查看文件';
      }
    });
    items=await client.blockers();
  }
  // A missing blocker never proves success. Ask for the exact original ID.
  for(const job of jobs) {
    if(job.taskId===foreignId||job.phase!=='failed'||job.flowAbandoned||job.resultUrl||(!job.flowNeedsReview&&!job.flowRecovered&&job.taskId!==id)) continue;
    if(items.some(x=>x.id===job.taskId)) continue;
    try {
      if(await withFlowOrder(job.taskId,()=>receiveOriginal(store,job,client)))
        message='已接收原单结果，仅回填匹配的占位。未匹配时请在任务中心查看文件';
    } catch(e) {
      if(e.code!=='FLOW_BUSY') message='原单结果暂不可用，请检查服务 outputs 或按原编号继续查询';
    }
  }
  if(items.length===0) {
    for(const head of pausedHeads.values()) if(head.apiKey===apiKey) head.resume();
  }
  return {items,message};
}

// Only the head of the local queue retries an explicit, unaccepted Flow busy response.
let tail=Promise.resolve();
let queuedBytes=0, pendingCount=0;
export async function submitFlow(store,id,options) {
  const {model,params,prompt,apiKey,flow}=options;
  const request=flowParams(flow,model,params);
  const credentials={apiKey:await token(apiKey),flow:request};
  if (!safeStorage.isEncryptionAvailable()) throw Error('本机凭据加密不可用');
  const images=(params.images||[]).map(url=>{
    if (!/^data:image\//.test(url)) throw Error('Flow 无法读取参考图，请检查图片路径');
    const image=nativeImage.createFromDataURL(url);
    if(image.isEmpty()) throw Error('参考图无法解码，请使用 PNG 或 JPEG');
    return image.toPNG().toString('base64');
  });
  const bytes=images.reduce((sum,image)=>sum+image.length,Buffer.byteLength(prompt || ''));
  if (bytes>58*1024*1024 || queuedBytes+bytes>128*1024*1024) throw Error('Flow 排队素材过大，请减少参考图或等待前一批完成');
  const {notifyRenderer,startPolling}=await import('./network_polling.js');
  if (!await store.patch(id,{phase:'creating',flowWaiting:true,credentials},'preparing')) return;
  pendingCount++;
  queuedBytes+=bytes;
  async function dispatch() {
    const client=new FlowClient(credentials);
    const patch=changes=>store.patch(id,changes,'creating');
    try {
      for(;;) {
        try {
          await client.submit(id,prompt,images,
            ()=>patch({taskId:id,flowWaiting:false,flowBlocked:false}),
            ()=>patch({taskId:null,flowWaiting:true}));
        } catch(e) {
          if(e.httpStatus!==409 || e.waiting!==true || e.recoverable) throw e;
          if(!await waitForClear(store,id,credentials.apiKey,'creating',notifyRenderer)) return;
          continue;
        }
        if (!await patch({phase:'polling',flowWaiting:false,pollingStartedAt:new Date().toISOString()})) return;
        await notifyRenderer(store,id);
        const reason=await new Promise(resolve=>startPolling(id,id,store,resolve));
        if(reason!=='waiting'||!await waitForClear(store,id,credentials.apiKey,'polling',notifyRenderer)) return;
      }
    } catch (error) {
      await patch({phase:'failed',flowBlocked:false,flowWaiting:false,taskId:null,lastError:{stage:'creating',message:error.message}});
    } finally {
      pendingCount--;
      queuedBytes-=bytes;
      await notifyRenderer(store,id);
    }
  }
  tail=tail.then(dispatch).catch(error=>console.error('Flow queue error:',error.message));
  await notifyRenderer(store,id);
}
