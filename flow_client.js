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

const handling = new Set();
export async function withFlowOrder(id, action) {
  if (handling.has(id)) throw Object.assign(Error('原单正在处理，请稍后刷新'), {code:'FLOW_BUSY',httpStatus:409});
  handling.add(id);
  try { return await action(); } finally { handling.delete(id); }
}

// Isolated renderer owns Google credentials. Only fixed labels return to the service.
let diagnosticReader;
export function setFlowReviewer(reader){diagnosticReader=reader;}
async function requestRepair(client,id,hint){
  if(!diagnosticReader||hint.client!=='ai-table'||!/^[a-f0-9]{32}$/.test(hint.ticket))return;
  const choice=await diagnosticReader({mode:'repair',decision:hint.decision,state:hint.state,reason:hint.reason});
  if(typeof choice==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(choice))
    await client.call('control-repair',{id,client:'ai-table',ticket:hint.ticket,choice});
}
async function reviewHint(client,hint) {
  if(!diagnosticReader||hint.client!=='ai-table'||!/^[a-f0-9]{32}$/.test(hint.ticket))return;
  const label=await diagnosticReader({decision:hint.decision,phase:hint.phase,signals:hint.signals,outcome:hint.outcome});
  if(typeof label==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(label))
    await client.call('case-review',{id:'table-review',client:'ai-table',ticket:hint.ticket,label});
}
export class FlowClient {
  constructor(credentials,post=postFlow,wait=sleep) {
    this.wait=wait;
    this.call=(route,data)=>post(credentials.apiKey,route,data);
    this.request=credentials.flow;
  }
  async blockers() {
    const health=await this.call('health',{id:'table-health'});
    if(health.service!=='PS-Flow'||health.blockerManagement!==1)
      throw Error('共享服务不支持阻塞管理，请在两端空闲时升级并重启 PS-Flow 0.8.25 或更高版本');
    const {items}=await this.call('blockers',{id:'table-blockers',client:'ai-table'});
    if(!Array.isArray(items)||items.some(x=>!x?.id||!x.revision||!x.status))
      throw Error('共享任务列表无效，请重新刷新');
    return items;
  }
  async manage(action,item,confirm) {
    const {id,revision}=item;
    const data={id,revision,client:'ai-table'};
    if(action==='recover-blocker' && item.canRecover===true) {
      const result=await this.call(action,data);
      if(result.id!==id) throw Error('补抓编号不匹配，请刷新');
      for(let i=0;i<90;i++){
        await this.wait(2000);
        const task=await this.call('status',{id});
        if(task.status==='failed') throw Error(task.error||'补抓失败，请检查原单');
        if(task.status==='complete') return task;
      }
      throw Error('补抓仍未确认，请稍后按原编号刷新');
    }
    if(action==='abandon' && item.canAbandon===true && item.status==='uncertain' && confirm===true) {
      const result=await this.call(action,{...data,confirm:true});
      if(result.id===id && result.status==='abandoned') return result;
      throw Error('放弃结果未确认，请刷新');
    }
    throw Error('当前原单不允许此操作或尚未确认');
  }
  async submit(id,prompt,images,active=()=>true,onBusy=()=>{}) {
    const data={...this.request,id,client:'ai-table',prompt,images};
    if(diagnosticReader)data.repairVersion=1;
    for (let i=0;;i++) {
      if (!await active()) throw Error('已停止等待 Flow');
      try { return await this.call('generate',data); }
      catch(e) {
        if (e.recoverable || e.submissionUnknown) return {id};
        if (e.httpStatus!==409 || e.waiting || e.code!=='FLOW_BUSY') throw e;
        if (i>=540) throw Error('Flow 持续占用，等待超时，本单未提交');
        await onBusy();
        await this.wait(5000);
      }
    }
  }
  async getTaskStatus(id) {
    const task=await this.call('status',diagnosticReader?{id,reviewClient:'ai-table',repairVersion:1,decisionVersion:2}:{id});
    if(task.status==='running'&&task.repair)requestRepair(this,id,task.repair).catch(()=>{});
    if(task.status==='failed'&&task.diagnosis)reviewHint(this,task.diagnosis).catch(()=>{});
    if (task.status==='complete') return {state:'success',result_url:'ps-flow://result/'+id+'.png'};
    if (task.status==='failed') return {state:'failed',error:task.error,recoverable:!task.abandoned && !!task.recoverable,waiting:task.waiting===true,abandoned:task.abandoned===true};
    return {state:'running'};
  }
  async recover(id) {
    return this.call('recover',{...this.request,id});
  }
  async result(id) {
    const bytes=await this.call('result',{id});
    if (!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) throw Error('Flow 未返回有效 PNG');
    return bytes;
  }
  async download(id,path) {
    const bytes=await this.result(id);
    await fs.writeFile(path,bytes);
    return {size:bytes.length,totalBytes:bytes.length,contentType:'image/png'};
  }
}
