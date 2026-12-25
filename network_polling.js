import {withFlowOrder} from './flow_client.js';
import { isRetryableNetworkError, isRetryableHttpStatus } from './network_utils.js';
import { createMediaProviderClient } from './provider_registry.js';
import { ensureComfyUIAvailable } from './comfyui_launcher.js';

const activePolls = new Set();

function stripSensitiveInfo(job) {
  if (!job) return job;
  const { encryptedCredentials, credentials, ...safeJob } = job;
  if (credentials?.ossConfig?.bucket) {
    safeJob.ossBucket = credentials.ossConfig.bucket;
  }
  return safeJob;
}

export async function notifyRenderer(jobStore, localJobId) {
    try {
        const { BrowserWindow } = await import('electron');
        const job = await jobStore.getJob(localJobId);
        if (job) {
            const safeJob = stripSensitiveInfo(job);
            BrowserWindow.getAllWindows().forEach(win => {
                if (!win.isDestroyed()) {
                    win.webContents.send('network-job-updated', safeJob);
                }
            });
            if (typeof globalThis.__publishTableActionEvent === 'function') {
                globalThis.__publishTableActionEvent('job.updated', { job: safeJob });
                if (['completed', 'failed', 'cancelled', 'submission_unknown'].includes(safeJob.phase)) {
                    globalThis.__publishTableActionEvent('generation.completed', {
                        jobId: safeJob.localJobId,
                        batchId: safeJob.agentBatchId || null,
                        phase: safeJob.phase,
                        tableId: safeJob.tableId || null,
                        rowId: safeJob.recordId || null,
                        fieldId: safeJob.fieldId || null
                    });
                }
            }
        }
    } catch (e) {
        // electron not available or error
    }
}

export function startPolling(localJobId, taskId, jobStore, onEnd) {
  if (activePolls.has(localJobId)) { onEnd?.(); return; }
  const finish=(reason)=>{ activePolls.delete(localJobId); onEnd?.(reason); };
  activePolls.add(localJobId);

  const poll = async () => {
    try {
      const job = await jobStore.getJob(localJobId);
      if (!job || job.phase !== 'polling') {
        finish();
        return;
      }
      
      const creds = job.credentials || {};
      const client = createMediaProviderClient(job.provider, creds);

      let statData;
      try {
        statData = await client.getTaskStatus(taskId);
      } catch (error) {
        if (job.provider !== 'flow' || error.httpStatus !== 400 || (job.flowRecovered && !job.flowCheckOriginal)) throw error;
        // After a restart only an explicit original-order lookup may retry a previously used recovery.
        if(job.flowCheckOriginal) {
          if(!await jobStore.patch(localJobId,{flowCheckOriginal:false,flowRecovered:false},'polling')) return finish();
          job.flowRecovered=false;
        }
        statData = {recoverable:true};
      }
      if (job.provider==='flow' && statData.waiting && onEnd && !job.flowRecovered) {
        finish('waiting');
        return;
      }
      if (job.provider === 'flow' && statData.recoverable && !job.flowRecovered) {
        try {
          await withFlowOrder(taskId,async()=>{
            const latest=await jobStore.getJob(localJobId);
            if(latest?.phase!=='polling'||latest.flowRecovered) return;
            if(!await jobStore.patch(localJobId,{flowRecovered:true},'polling')) return;
            try { await client.recover(taskId); }
            catch(error) {
              if(error.code==='FLOW_BUSY') await jobStore.patch(localJobId,{flowRecovered:false},'polling');
              throw error;
            }
          });
        } catch (error) {
          if (error.code !== 'FLOW_BUSY') throw error;
        }
        setTimeout(poll, 3000);
        return;
      }
      const status = statData.data || statData;
      const state = status.state || status.status;

      // ComfyUI runs a local serial queue. Queue waiting is not a request timeout and
      // can legitimately exceed 30 minutes when long H3 jobs are ahead of this task.
      // Keep polling queued/running ComfyUI tasks; retain the legacy 30-minute guard
      // only for remote providers that do not expose a durable local queue.
      if (job.provider !== 'comfyui') {
        const startTime = job.pollingStartedAt ? new Date(job.pollingStartedAt).getTime() : (job.createdAt ? new Date(job.createdAt).getTime() : Date.now());
        const timeout = 600 * 1000 * 3;
        if (Date.now() - startTime > timeout) {
          await jobStore.patch(localJobId, { phase: 'failed', ...(job.provider==='flow'?{flowNeedsReview:true}:{}), lastError: { stage: 'polling', message: 'Timeout' } });
          await notifyRenderer(jobStore, localJobId);
          finish();
          return;
        }
      }
      
      if (state === 'failed' || state === 'error' || state === 'cancelled') {
         const errMsg = status.error || status.message || status.msg || "Generation failed";
         await jobStore.patch(localJobId, { phase: 'failed', ...(job.provider==='flow'?{flowAbandoned:!!status.abandoned,flowNeedsReview:!!status.recoverable && !status.abandoned}:{}), lastError: { stage: 'polling', message: errMsg } });
         await notifyRenderer(jobStore, localJobId);
         finish();
         return;
      }

      if(job.model==='banana-3' && status.is_final===false){setTimeout(poll,4000);return}
      if (status.is_final || state === 'success' || state === 'completed') {
        const resultOutput = status.result_url || status.url || status.output || (status.result && status.result.video) || (status.result && status.result.videos && status.result.videos[0]) || (status.result_urls && status.result_urls[0]);
        if (resultOutput) {
          const layers = job.model === 'banana-3' && job.provider !== 'comfyui' && Array.isArray(status.result_urls) && status.result_urls.length > 1;
          const saved=await jobStore.patch(localJobId, { phase: 'generated', resultUrl: resultOutput, ...(layers ? {resultUrls: status.result_urls} : {}) },job.provider==='flow'?'polling':undefined);
          if(job.provider==='flow'&&!saved) return finish();
          await notifyRenderer(jobStore, localJobId);
          startDownload(localJobId, jobStore);
          finish();
          return;
        } else if (status.is_final) {
          const errMsg = status.error || status.message || status.msg || "Generation failed without error message";
          await jobStore.patch(localJobId, { phase: 'failed', lastError: { stage: 'polling', message: errMsg } });
          await notifyRenderer(jobStore, localJobId);
          finish();
          return;
        }
      }
      
      // still polling
      await notifyRenderer(jobStore, localJobId);
      setTimeout(poll, 3000);
    } catch (e) {
      console.error('Polling error', e);
      const failedJob = await jobStore.getJob(localJobId).catch(() => null);
      if (failedJob?.provider === 'comfyui' && failedJob.credentials?.comfyuiBatPath) {
        try {
          await ensureComfyUIAvailable({ endpoint: failedJob.credentials.endpoint, batPath: failedJob.credentials.comfyuiBatPath });
          setTimeout(poll, 1000);
          return;
        } catch (restartError) {
          console.error('ComfyUI automatic restart failed', restartError);
        }
      }
      let isTemp = false;
      if (e && e.httpStatus) {
         isTemp = isRetryableHttpStatus(e.httpStatus);
      } else {
         isTemp = isRetryableNetworkError(e);
      }
      
      if (isTemp) {
         setTimeout(poll, 5000);
      } else {
         try {
             await jobStore.patch(localJobId, { phase: 'failed', ...(failedJob?.provider==='flow'?{flowNeedsReview:true}:{}), lastError: { stage: 'polling', message: e.message } });
             await notifyRenderer(jobStore, localJobId);
         } catch(e2) {}
         finish();
      }
    }
  };

  poll();
}

export async function startDownload(localJobId, jobStore) {
    try {
        const { ResumableDownloader } = await import('./resumable_downloader.js');
        const downloader = new ResumableDownloader(jobStore);
        await downloader.download(localJobId);
        await notifyRenderer(jobStore, localJobId);
    } catch (err) {
        console.error("Download start failed:", err);
    }
}

export async function resumePendingJobs(jobStore) {
  const jobs = await jobStore.listAll();
  for (const job of jobs) {
    if (job.phase === 'polling' && job.taskId) {
      startPolling(job.localJobId, job.taskId, jobStore);
    } else if (job.phase === 'creating' && job.provider === 'flow' && job.flowWaiting && !job.taskId) {
      await jobStore.patch(job.localJobId,{phase:'failed',flowBlocked:false,flowWaiting:false,lastError:{stage:'creating',message:'退出时仍在排队，未提交 Flow，请重新发起'}});
    } else if (job.phase === 'creating' && job.provider === 'flow' && job.taskId) {
      await jobStore.patch(job.localJobId, {phase:'polling',flowWaiting:false});
      startPolling(job.localJobId, job.taskId, jobStore);
    } else if (job.phase === 'creating' && !job.taskId) {
      await jobStore.patch(job.localJobId, {
        phase: 'submission_unknown',
        lastError: { stage: 'creating', message: 'App closed during creation, task ID unknown' }
      });
    } else if ((job.phase === 'generated' || job.phase === 'downloading') && job.resultUrl) {
      startDownload(job.localJobId, jobStore);
    }
  }
}
