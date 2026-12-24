import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const endpoint = 'http://127.0.0.1:17863/';
export function modelId(label) {
  const match = /^(?:🍌\s*)?Nano Banana (3|2\.1|2 Lite)$/.exec(label);
  return match ? 'banana-' + match[1].replace(' Lite','-lite') + '-flow' : '';
}

export async function postFlow(token, route, data) {
  const body = JSON.stringify(data);
  if (Buffer.byteLength(body) > 60*1024*1024) throw Error('Flow 参考图合计过大，请减少或缩小图片（请求上限 60MB）');
  let response;
  try {
    response = await fetch(endpoint + route, {method:'POST', redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body, signal:AbortSignal.timeout(route==='health'?3000:60000)});
    if (response.ok && route==='result') return Buffer.from(await response.arrayBuffer());
    const result = await response.json();
    if (response.ok) return result;
    throw Object.assign(Error(result.error || 'Flow 请求失败'), {httpStatus:response.status, ...result});
  } catch (e) {
    if (e.httpStatus) throw e;
    throw Object.assign(Error('无法连接 PS-Flow，请检查 Start-Flow.bat 与连接状态'), {submissionUnknown:route==='generate', code:'ECONNRESET'});
  }
}

export async function bindFlow(token, project, space) {
  const id = 'bind-'+randomUUID();
  const health = await postFlow(token,'health',{id});
  if (health.service!=='PS-Flow') throw Error('本机服务不匹配');
  if (!project) return (await postFlow(token,'spaces',{id})).spaces.filter(s=>s.available);
  await postFlow(token,'quote',{id,project,space,client:'ai-table'});
  for (let i=0;i<90;i++) {
    await sleep(1000);
    const q = await postFlow(token,'status',{id});
    if (q.status==='failed') throw Error(q.error);
    if (q.status!=='complete') continue;
    const models = (q.tableModels || [q.model]).filter(modelId);
    if (!models.length || !q.account) throw Error('未识别可用 Banana 模型，请在 Flow 选择图片与 Nano Banana 3 后重试');
    return {project, space:q.space, account:q.account, accountLabel:q.accountLabel, models, enhanced:!!health.tableImages};
  }
  throw Error('核对工程超时，未生成图片');
}

export function flowParams(binding, model, params) {
  const label = binding?.models?.find(name=>modelId(name)===model.trim().toLowerCase());
  if (!label) throw Error('请在图片提供商重新核对 Flow 工程和模型');
  const aspect = params.aspectRatio || '1:1';
  const resolution = !label.endsWith(' 3') || params.imageSize==='1024X1024' ? '1K' : params.imageSize || '1K';
  const thinking = {minimal:'低',medium:'中',high:'高'}[params.thinkingLevel || 'minimal'];
  if (!['1:1','16:9','9:16','3:4','4:3',...(!label.endsWith('Lite') && binding.enhanced ? ['8:1','4:1','21:9','3:2','5:4','1:8','1:4','2:3','4:5'] : [])].includes(aspect) || !['1K','2K'].includes(resolution) || !thinking)
    throw Error('此 Flow 模型不支持当前比例、分辨率或思考等级，请检查图片列设置');
  if ((params.images || []).length>4) throw Error('Flow 最多 4 张参考图');
  return {project:binding.project,space:binding.space,account:binding.account,model:label,aspect,resolution,thinking};
}

export class FlowClient {
  constructor(credentials,post=postFlow,wait=sleep) {
    this.wait=wait;
    this.call=(route,data)=>post(credentials.apiKey,route,data);
    this.request=credentials.flow;
  }
  async submit(id,prompt,images,active=()=>true,onBusy=()=>{}) {
    const data={...this.request,id,client:'ai-table',prompt,images};
    for (let i=0;;i++) {
      if (!await active()) throw Error('已停止等待 Flow');
      try { return await this.call('generate',data); }
      catch(e) {
        if (e.recoverable || e.submissionUnknown) return {id};
        if (e.httpStatus!==409 || e.waiting || !(e.code==='FLOW_BUSY' || e.message.startsWith('Flow 正忙'))) throw e;
        if (i>=540) throw Error('Flow 持续占用，等待超时，本单未提交');
        await onBusy();
        await this.wait(5000);
      }
    }
  }
  async getTaskStatus(id) {
    const task=await this.call('status',{id});
    if (task.status==='complete') return {state:'success',result_url:'ps-flow://result/'+id+'.png'};
    if (task.status==='failed') return {state:'failed',error:task.error,recoverable:!!task.recoverable};
    return {state:'running'};
  }
  async recover(id) {
    return this.call('recover',{...this.request,id});
  }
  async download(id,path) {
    const bytes=await this.call('result',{id});
    if (!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) throw Error('Flow 未返回有效 PNG');
    await fs.writeFile(path,bytes);
    return {size:bytes.length,totalBytes:bytes.length,contentType:'image/png'};
  }
}
