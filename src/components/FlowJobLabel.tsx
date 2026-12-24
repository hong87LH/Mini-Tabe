import React, {useSyncExternalStore} from 'react';

// Transient queue state belongs to the job, never to the saved attachment.
const waiting = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function updateFlowWaiting(job: {provider?:string; localJobId:string; phase:string; flowWaiting?:boolean}) {
  if (job.provider !== 'flow') return;
  const queued = job.phase === 'creating' && !!job.flowWaiting;
  if (waiting.has(job.localJobId) === queued) return;
  if (queued) waiting.add(job.localJobId);
  else waiting.delete(job.localJobId);
  listeners.forEach(listener => listener());
}

export function FlowJobLabel({jobs,compact=false}: {jobs:{jobId:string}[];compact?:boolean}) {
  const count = useSyncExternalStore(subscribe, () => jobs.filter(j => waiting.has(j.jobId)).length);
  if (!count) return compact ? null : <span>Generating...</span>;
  const text = count < jobs.length ? '生成中 · '+count+' 张排队' : 'Flow 排队中'+(count>1?' · '+count:'');
  return compact ? <span title={text} className="text-[10px] text-blue-600">排队</span> : <span>{text}</span>;
}
