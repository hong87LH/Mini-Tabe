import test from 'node:test';
import assert from 'node:assert/strict';
import {flowParams,modelId,FlowClient} from '../flow_client.js';
import {normalizeProviderName} from '../provider_registry.js';
import {getLingwuImageModelProfile} from '../lingwu_image_model_profiles.js';
const binding={models:['🍌 Nano Banana 3','🍌 Nano Banana 2.1','🍌 Nano Banana 2 Lite'],enhanced:true};
test('Flow models keep cloud names separate',()=>{
  assert.equal(normalizeProviderName('Flow'),'flow');
  assert.deepEqual(binding.models.map(modelId),['banana-3-flow','banana-2.1-flow','banana-2-lite-flow']);
  assert.equal(modelId('Nano Banana 2 Pro'),'');
  assert.throws(()=>flowParams(binding,'banana-3',{}));
});
test('validate profile ratios, references and thinking',()=>{
  for(const label of binding.models){
    const model=modelId(label);
    for(const aspectRatio of getLingwuImageModelProfile(model).allowedAspectRatios){
      const q=flowParams(binding,model,{aspectRatio,thinkingLevel:'medium'});
      assert.deepEqual([q.aspect,q.model,q.thinking],[aspectRatio,label,'中']);
    }
  }
  for(const params of [{aspectRatio:'12:7'},{images:Array(5)},{imageSize:'4K'}])assert.throws(()=>flowParams(binding,'banana-3-flow',params));
  assert.throws(()=>flowParams(binding,'banana-2-lite-flow',{aspectRatio:'4:5'}));
});
test('unknown submission uses original ID and never regenerates',async()=>{
  const calls=[];
  const client=new FlowClient({},async(token,route,payload)=>{
    calls.push([route,payload.id]);
    if(route==='generate') throw Object.assign(Error('disconnect'),{submissionUnknown:true});
    return {status:'complete'};
  });
  await client.submit('unique','test',[]);
  assert.equal((await client.getTaskStatus('unique')).state,'success');
  assert.deepEqual(calls,[['generate','unique'],['status','unique']]);
});
test('waiting for recovery must not create another generation',async()=>{
  const client=new FlowClient({},async()=>{throw Object.assign(Error('待补抓'),{httpStatus:409,waiting:true})});
  await assert.rejects(client.submit('unique','test',[]),/待补抓/);
});

test('Flow busy retries the same request past the old 6 minute cutoff',async()=>{
  const ids=[];
  const client=new FlowClient({},async(_,route,data)=>{
    assert.equal(route,'generate');
    ids.push(data.id);
    if(ids.length<=121) throw Object.assign(Error('Flow 正忙，请等当前任务完成'),{httpStatus:409});
    return {id:data.id};
  },async()=>{});
  await client.submit('same','test',[]);
  assert.equal(ids.length,122);
  assert.equal(new Set(ids).size,1);
});
test('cancelling during a busy response stops resubmission',async()=>{
  let active=true,attempts=0;
  const client=new FlowClient({},async()=>{
    attempts++;
    throw Object.assign(Error('Flow 正忙'),{httpStatus:409});
  },async()=>{active=false});
  await assert.rejects(client.submit('stopped','test',[],()=>active),/已停止/);
  assert.equal(attempts,1);
});
test('unresolved previous task is never mistaken for transient busy',async()=>{
  let attempts=0;
  const client=new FlowClient({},async()=>{
    attempts++;
    throw Object.assign(Error('Flow 正忙'),{httpStatus:409,waiting:true});
  },async()=>{});
  await assert.rejects(client.submit('wait','test',[]));
  assert.equal(attempts,1);
});
