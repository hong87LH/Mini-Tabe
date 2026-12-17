import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createTableActionServer, rendererActionTimeoutMs } from './table_action_server.js';
import { executeTableActionRequest } from './table_action_api.js';

test('renderer bridge separates unavailable windows and gives smart crop a cold-start budget', async () => {
  const ipcMain = new EventEmitter();
  const server = createTableActionServer({
    app: { getPath: () => os.tmpdir() },
    BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
    ipcMain
  });
  try {
    await assert.rejects(
      server.dispatchToRenderer({ version: '0.1', action: 'media.smart_crop_preview', params: {} }),
      error => error.code === 'RENDERER_UNAVAILABLE' && error.retryable === true
    );
    assert.equal(rendererActionTimeoutMs('media.smart_crop_preview'), 60000);
    assert.equal(rendererActionTimeoutMs('media.smart_crop_apply'), 60000);
    assert.equal(rendererActionTimeoutMs('generation.run'), 120000);
    assert.equal(rendererActionTimeoutMs('table.list'), 12000);
  } finally {
    server.dispose();
  }
});

test('HTTP bridge enforces auth/schema and exposes health/SSE/audit', async () => {
  const previous = {
    enabled: process.env.HONGS_TABLE_ACTION_API,
    token: process.env.HONGS_TABLE_ACTION_TOKEN,
    port: process.env.HONGS_TABLE_ACTION_PORT,
    permissions: process.env.HONGS_TABLE_ACTION_PERMISSIONS
  };
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-table-phase45-'));
  const port = 19000 + Math.floor(Math.random() * 1000);
  process.env.HONGS_TABLE_ACTION_API = '1';
  process.env.HONGS_TABLE_ACTION_TOKEN = 'phase45-server-test';
  process.env.HONGS_TABLE_ACTION_PORT = String(port);
  process.env.HONGS_TABLE_ACTION_PERMISSIONS = 'read,write:data';

  const ipcMain = new EventEmitter();
  let snapshot = {
    workspaceRevision: 0,
    activeTableId: 'table_1',
    projectName: 'HTTP Test',
    tables: [{ id: 'table_1', name: 'Master', data: { fields: [{ id: 'layout_field', name: 'Layout', type: 'text' }], records: [] } }]
  };
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      send: (_channel, payload) => {
        const result = executeTableActionRequest(payload.request, snapshot);
        if (result.response.ok && result.nextWorkspace) snapshot = result.nextWorkspace;
        setImmediate(() => ipcMain.emit('table-action-api:response', {}, { bridgeId: payload.bridgeId, response: result.response }));
      }
    }
  };
  const server = createTableActionServer({
    app: { getPath: () => tempRoot },
    BrowserWindow: { getFocusedWindow: () => fakeWindow, getAllWindows: () => [fakeWindow] },
    ipcMain
  });

  try {
    await server.startIfEnabled();
    let baseUrl = `http://127.0.0.1:${port}`;
    const health = await fetch(`${baseUrl}/health`).then(response => response.json());
    assert.equal(health.phase, 'phase4.7');

    const unauthorized = await fetch(`${baseUrl}/v0.1/actions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: '0.1', action: 'system.get_capabilities', params: {} })
    });
    assert.equal(unauthorized.status, 401);

    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer phase45-server-test' };
    const invalid = await fetch(`${baseUrl}/v0.1/actions`, {
      method: 'POST', headers, body: JSON.stringify({ version: '0.1', action: 'not.real', params: {} })
    }).then(response => response.json());
    assert.equal(invalid.error.code, 'SCHEMA_VALIDATION_FAILED');

    const valid = await fetch(`${baseUrl}/v0.1/actions`, {
      method: 'POST', headers, body: JSON.stringify({ version: '0.1', action: 'system.get_capabilities', params: {} })
    }).then(response => response.json());
    assert.equal(valid.ok, true);
    assert.equal(valid.data.phase, 'phase4.7');
    const full=await fetch(baseUrl+'/v0.1/actions',{method:'POST',headers,body:JSON.stringify({
      version:'0.1',action:'system.get_capabilities',params:{detail:'full'}
    })}).then(r=>r.json());
    const supports=name=>full.data.implementedActions.find(item=>item.name===name).supportsTransaction;
    assert.equal(supports('media.clear_crop'),true);
    assert.equal(supports('media.smart_crop_apply'),false);
    assert.equal(supports('media.layer_configure'),true);
    assert.equal(supports('media.layer_compose'),false);
    assert.deepEqual(valid.data.permissions,['read','write:data']);
    assert.equal(typeof valid.data.composeRootConfigured,'boolean');
    const denied=await fetch(baseUrl+'/v0.1/actions',{method:'POST',headers,body:JSON.stringify({
      version:'0.1',action:'media.layer_duplicate',params:{tableId:'t',rowId:'r',fieldId:'f',group:'g'}
    })}).then(r=>r.json());
    assert.deepEqual(denied.error.details.missingPermissions,['filesystem:compose','write:media']);

    for (const [action, params] of [
      ['field.set_hidden', { tableId: 'table_1', fieldIds: ['layout_field'], hidden: true }],
      ['field.freeze_to', { tableId: 'table_1', fieldId: 'layout_field' }],
      ['field.set_individual_frozen', { tableId: 'table_1', fieldIds: ['layout_field'], frozen: true }]
    ]) {
      const result = await fetch(`${baseUrl}/v0.1/actions`, {
        method: 'POST', headers, body: JSON.stringify({ version: '0.1', action, params })
      }).then(response => response.json());
      assert.equal(result.ok, true, JSON.stringify(result));
    }
    assert.equal(snapshot.tables[0].data.fields[0].hidden, true);
    assert.equal(snapshot.tables[0].data.frozenColId, 'layout_field');
    assert.deepEqual(snapshot.tables[0].data.individualFrozenColIds, ['layout_field']);

    const described = await fetch(`${baseUrl}/v0.1/actions`, {
      method: 'POST', headers, body: JSON.stringify({ version: '0.1', action: 'system.describe_action', params: { action: 'media.move' } })
    }).then(response => response.json());
    assert.equal(described.ok, true);
    assert.match(described.data.action.summary, /不会移动硬盘文件/);

    const escalated = await fetch(`${baseUrl}/v0.1/actions`, {
      method: 'POST', headers, body: JSON.stringify({
        version: '0.1', action: 'transaction.execute', confirmed: true, params: {
          actions: [{ action: 'field.create', params: { tableId: 'table_1', name: 'Forbidden', type: 'text', config: {} } }]
        }
      })
    });
    const escalatedBody = await escalated.json();
    assert.equal(escalated.status, 403);
    assert.equal(escalatedBody.error.code, 'PERMISSION_DENIED');
    assert.deepEqual(escalatedBody.error.details.missingPermissions, ['write:schema']);

    const copyRequest=async (mode,dryRun)=>fetch(baseUrl+'/v0.1/actions',{method:'POST',headers,body:JSON.stringify({
      version:'0.1',action:'media.layer_duplicate',confirmed:true,dryRun,
      params:{tableId:'table_1',rowId:'r',fieldId:'f',group:'g',mode}
    })}).then(r=>r.json());
    assert.deepEqual((await copyRequest('reference',false)).error.details.missingPermissions,['write:media']);
    assert.deepEqual((await copyRequest('independent',true)).error.details.missingPermissions,['filesystem:compose','write:media']);
    await server.stop();
    process.env.HONGS_TABLE_ACTION_PERMISSIONS='read,write:media';
    process.env.HONGS_TABLE_ACTION_PORT=String(port+1000);
    baseUrl='http://127.0.0.1:'+(port+1000);
    await server.startIfEnabled();
    snapshot.tables[0].data.fields.push({id:'f',type:'attachment',name:'Photos'});
    snapshot.tables[0].data.records.push({id:'r',f:['cover.png','source.png'].map((url,order)=>({url,layer:{order,group:'g',id:String(order)}}))});
    const preview=await copyRequest('independent',true);
    assert.deepEqual(preview.data.missingPermissions,['filesystem:compose']);
    assert.equal(preview.data.newFiles,2);
    assert.equal((await copyRequest('independent',false)).error.code,'PERMISSION_DENIED');
    assert.ok((await copyRequest('reference',false)).undoToken);
    assert.equal(snapshot.tables[0].data.records[0].f.length,4);
    await assert.rejects(server.setLayerAccess({enabled:true,roots:[tempRoot]}),/filesystem:compose/);
    await server.stop();
    delete process.env.HONGS_TABLE_ACTION_PERMISSIONS;
    process.env.HONGS_TABLE_ACTION_PORT=String(port+2000);
    baseUrl='http://127.0.0.1:'+(port+2000);
    await server.startIfEnabled();
    await assert.rejects(server.setLayerAccess({enabled:true,roots:[]}));
    await server.setLayerAccess({enabled:true,roots:[tempRoot]});
    assert.deepEqual((await copyRequest('independent',true)).data.missingPermissions,[]);
    const session=()=>JSON.parse(fs.readFileSync(path.join(tempRoot,'table-action-api-session.json'),'utf8'));
    assert.ok(session().permissions.includes('filesystem:compose'));
    await server.setLayerAccess({enabled:false,roots:[tempRoot]});
    assert.ok(!session().permissions.includes('filesystem:compose'));
    assert.equal((await copyRequest('independent',false)).error.code,'PERMISSION_DENIED');
    const controller = new AbortController();
    const events = await fetch(`${baseUrl}/v0.1/events`, { headers: { Authorization: 'Bearer phase45-server-test' }, signal: controller.signal });
    const firstEvent = await events.body.getReader().read();
    controller.abort();
    assert.match(new TextDecoder().decode(firstEvent.value), /event: connected/);

    await new Promise(resolve => setTimeout(resolve, 50));
    const auditPath = path.join(tempRoot, 'table-action-api-audit.jsonl');
    assert.equal(fs.existsSync(auditPath), true);
    assert.match(fs.readFileSync(auditPath, 'utf8'), /system\.get_capabilities/);
  } finally {
    await server.stop();
    server.dispose();
    if (previous.enabled === undefined) delete process.env.HONGS_TABLE_ACTION_API; else process.env.HONGS_TABLE_ACTION_API = previous.enabled;
    if (previous.token === undefined) delete process.env.HONGS_TABLE_ACTION_TOKEN; else process.env.HONGS_TABLE_ACTION_TOKEN = previous.token;
    if (previous.port === undefined) delete process.env.HONGS_TABLE_ACTION_PORT; else process.env.HONGS_TABLE_ACTION_PORT = previous.port;
    if (previous.permissions === undefined) delete process.env.HONGS_TABLE_ACTION_PERMISSIONS; else process.env.HONGS_TABLE_ACTION_PERMISSIONS = previous.permissions;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
