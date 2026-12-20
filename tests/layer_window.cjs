const {app,BrowserWindow,ipcMain}=require('electron');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'table-layer-check-'));
app.setPath('userData',dir);
app.whenReady().then(async()=>{
  const {layerCommand}=await import('../layer_composer.js');
  ipcMain.handle('layer-command',(_e,request)=>layerCommand(request));
  const sharp=require('sharp');
  const {startPolling}=await import('../network_polling.js');
  const png=await sharp({create:{width:120,height:160,channels:4,background:'#ec735577'}}).png().toBuffer();
  const server=require('node:http').createServer((req,res)=>{
    if(req.url.startsWith('/v1/media/status')){
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({state:'success',is_final:true,result_url:endpoint+'/unused',result_urls:Array.from({length:6},(_,i)=>endpoint+'/'+i+'.png')}));
    }else{res.setHeader('Content-Type','image/png');res.end(png)}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+server.address().port;
  const job={phase:'polling',provider:'lingwu',model:'banana-3',localJobId:'smoke',mediaType:'image',credentials:{endpoint,apiKey:'test'},downloadConfig:{folderPath:dir,filename:'test'}};
  startPolling('smoke',1,{getJob:async()=>({...job}),patch:async(k,p)=>Object.assign(job,p)});
  for(let i=0;i<100&&!job.lastError&&job.phase!=='completed';i++)await new Promise(r=>setTimeout(r,100));
  server.close();
  if(job.layerItems?.length!==7)throw Error(JSON.stringify(job.lastError||job.phase));
  const list=job.layerItems;
  if(job.localPath!==path.join(dir,'test.png'))throw Error('download naming');
  list[2].cropData={unit:'ratio',x:0.1,y:0.2,width:0.8,height:0.6};
  console.log('LOCAL_POLL_DOWNLOAD_OK',list.length);
  await layerCommand({items:list,mode:'refresh'});
  const win=new BrowserWindow({show:false,width:process.argv.includes("--narrow")?600:1200,height:process.argv.includes("--narrow")?640:820,webPreferences:{backgroundThrottling:false,preload:path.join(__dirname,'layer_smoke_preload.cjs')}});
  win.webContents.on('console-message',(_e,l,m)=>{if(l>=2)console.log(m.slice(0,160))});
  const run=s=>win.webContents.executeJavaScript(s);
  const load=()=>win.loadFile(path.join(__dirname,'../dist/index.html'));
  await load();
  const tables=[{id:'table_1',name:'Test',viewStates:{},data:{fields:[{id:'f',type:'aiImage',width:660,name:'图片',aiImageConfig:{folderPath:dir,filenameTemplate:'versions/{编号}'}},{id:'code',type:'text',name:'编号'}],records:[{id:'r',code:'new-poster',f:list},{id:'target',code:'cross-cell',f:[]}]}}];
  await run("localStorage.setItem('bitable_project_cache',"+JSON.stringify(JSON.stringify(tables))+")");
  await load();
  console.log(await run(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const find=async s=>{for(let i=0;i<30;i++){let el=document.querySelector(s);if(el)return el;await wait(100)}throw Error(s+' missing '+document.body.innerText.slice(0,160))};
    const click=async s=>{(await find(s)).click();await wait(90)};
    const badge=await find('[title="展开 6 层"]');
    const box=badge.closest('[data-layer-id]')||badge.parentElement.parentElement;
    if(badge.getBoundingClientRect().right>box.getBoundingClientRect().right+1)throw Error('badge outside');
    await find('[title="复制整组"]');
    const cell=badge.closest('td'),height=cell.getBoundingClientRect().height;
    await click('[title="展开 6 层"]');
    await find('[title="复制单张"]');
    const strip=await find('#cell-r-f [role="group"]');
    const frame=strip.getBoundingClientRect(),cover=strip.firstElementChild.getBoundingClientRect();
    const gaps=[cover.left-frame.left,cover.top-frame.top,frame.bottom-cover.bottom];
    if(cell.getBoundingClientRect().height!==height||gaps.some(n=>Math.abs(n-4)>1))throw Error('row or padding '+[height,cell.getBoundingClientRect().height,...gaps]);
    const style=getComputedStyle(strip);
    if(style.backgroundColor!=='rgb(213, 232, 255)'||!style.boxShadow.includes('inset')||!style.boxShadow.includes('255, 255, 255'))throw Error('group outline '+style.boxShadow);
    console.log('Layer spacing',height,...gaps);
    if(getComputedStyle(strip).borderTopWidth!=='0px'||strip.querySelector('[aria-hidden].border-l'))throw Error('unexpected group lines');
    const count=document.querySelectorAll('#cell-r-f [data-table-thumbnail]').length;
    if(count!==7)throw Error('thumbnails '+count);
    if(document.querySelectorAll('#cell-r-f [role="group"] [data-layer-id]').length!==7)throw Error('missing group outline');
    await click('[title="收起图层"]');
    await click('#cell-r-f [data-table-thumbnail]');
    await click('[title="图层"]');
    const active=document.querySelector('aside button img').closest('button').parentElement;
    if(!getComputedStyle(active).boxShadow.includes('inset'))throw Error('layer selection can be clipped');
    const rows=document.querySelectorAll('aside button[title="临时显隐"]').length;
    if(rows!==6)throw Error('panel '+rows);
    await click('aside button[title="临时显隐"]');
    await find('img[src^="data:image/png;base64,"]');
    await click('aside button[title$="[02].png"]');
    const mask=await find('.zoom-scroll-area .border-dashed');
    const bounds=mask.getBoundingClientRect(), panel=document.querySelector('aside').getBoundingClientRect();
    if(bounds.right>panel.left || Math.abs(bounds.width-bounds.height)>1)throw Error('crop geometry '+JSON.stringify(bounds));
    await click('aside button[title$="[03].png"]');
    if(document.querySelector('.zoom-scroll-area .border-dashed')) throw Error('stale crop on uncropped layer');
    await click('aside button[title$="[02].png"]');
    await find('.zoom-scroll-area .border-dashed');
    const order=()=>Array.from(document.querySelectorAll('aside button img'),el=>el.nextElementSibling.textContent).join(',');
    if(order()!=='合成预览,图层 6,图层 5,图层 4,图层 3,图层 2,底图')throw Error(order());
    await click('aside button[title="上移一层"]');
    const selected=()=>document.querySelector('aside button[title$="[02].png"] span').textContent;
    if(selected()!=='图层 3')throw Error('move up');
    await click('aside button[title="下移一层"]');
    if(selected()!=='图层 2')throw Error('move down');
    for(const b of document.querySelectorAll('aside fieldset>button')){
      if(b.scrollWidth>b.clientWidth||getComputedStyle(b).display!=='flex')throw Error('action layout');
    }
    const checkCopies=()=>{
      const buttons=document.querySelectorAll('aside [aria-label="新版本"] button');
      const panel=document.querySelector('aside').getBoundingClientRect();
      if(buttons.length!==2)throw Error('missing direct version actions');
      const ungroup=document.querySelector('aside button[title^="解除分组"]');
      const iconX=b=>b.querySelector('svg').getBoundingClientRect().left;
      if(Math.abs(iconX(buttons[0])-iconX(ungroup))>0.5)throw Error('misaligned actions');
      for(const b of buttons){
        if(getComputedStyle(b).backgroundColor!=='rgba(0, 0, 0, 0)'||!b.querySelector('svg'))throw Error('copy action styling');
        const box=b.getBoundingClientRect();
        if(b.scrollWidth>b.clientWidth||!b.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))||box.bottom>panel.bottom)throw Error('version action hidden');
      }
    };
    checkCopies();
    await click('aside button[title^="关联复制"]');
    await wait(400);
    if(document.querySelectorAll('#cell-r-f [title="展开 6 层"]').length!==2)throw Error('duplicate group failed');
    await click('[title="图层"]');
    checkCopies();
    await click('aside button[title^="独立复制"]');
    await wait(500);
    if(document.querySelectorAll('#cell-r-f [title="展开 6 层"]').length!==3)throw Error('full version failed');
    return 'LAYER_WINDOW_OK '+count+' / '+rows;
  })()`));
  if(!fs.existsSync(path.join(dir,'versions','new-poster.png')))throw Error('column version path');
  for(let i=0;i<=6;i++){
    if(!fs.existsSync(path.join(dir,'versions','new-poster-1'+(i?'[0'+i+']':'')+'.png')))throw Error('missing full copy '+i);
  }
  process.env.HONGS_TABLE_COMPOSE_ROOT=dir;
  const {createTableActionServer}=await import('../agent_api/table_action_server.js');
  const bridge=createTableActionServer({app,BrowserWindow,ipcMain});
  const assert=require('node:assert/strict');
  for(const mode of ['reference','linked','independent']){
    const request={version:'0.1',action:'media.layer_duplicate',params:{
      tableId:'table_1',rowId:'r',fieldId:'f',group:list[0].layer.group,mode,target:{rowId:'target',fieldId:'f'}
    }};
    const before=fs.readdirSync(path.join(dir,'versions'));
    const plan=await bridge.dispatchToRenderer({...request,dryRun:true});
    assert.ok(plan.ok,JSON.stringify(plan.error));
    assert.deepEqual(fs.readdirSync(path.join(dir,'versions')),before);
    if(mode!=='reference')assert.equal(plan.data.outputConfig.filename,'cross-cell');
    const result=await bridge.dispatchToRenderer({...request,confirmed:true});
    assert.ok(result.ok,JSON.stringify(result.error));
    assert.equal(result.data.items.length,7);
    assert.notEqual(result.data.group,list[0].layer.group);
    assert.equal(result.data.items[1].url===list[1].url,mode!=='independent');
    assert.equal(fs.readdirSync(path.join(dir,'versions')).length-before.length,plan.data.newFiles);
    console.log('AGENT_LAYER_OK',mode,plan.data.newFiles);
  }
  const plain=path.join(dir,'single.png');
  fs.writeFileSync(plain,png);
  const attached=await bridge.dispatchToRenderer({version:'0.1',action:'media.attach',confirmed:true,
    params:{tableId:'table_1',rowId:'target',fieldId:'f',items:[{type:'image',url:plain}]}});
  assert.ok(attached.ok,JSON.stringify(attached.error));
  const coverCrop=await bridge.dispatchToRenderer({version:'0.1',action:'media.set_crop',confirmed:true,
    params:{tableId:'table_1',rowId:'r',fieldId:'f',index:0,crop:{unit:'ratio',x:.1,y:.1,width:.6,height:.5}}});
  assert.ok(coverCrop.ok,JSON.stringify(coverCrop.error));
  await run(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const click=async s=>{const el=document.querySelector(s);if(!el)throw Error('missing '+s);el.click();await wait(240)};
    await click('button[title="Close"]');
    await click('[class*="group/viewmode"] button');
    await wait(400);
    const cards=document.querySelectorAll('[data-review-image]');
    if(cards.length!==6)throw Error('review unique covers '+cards.length);
    await click('[data-review-image] [title="图层组"]');
    const checkPanel=open=>{
      if(document.querySelectorAll('aside [title="临时显隐"]').length!==(open?6:0))throw Error('review panel expected '+open);
    };
    const step=async key=>{
      window.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
      await wait(300);
    };
    checkPanel(false);
    await click('button[title="图层"]');
    checkPanel(true);
    await step('ArrowRight');
    checkPanel(true);
    await step('ArrowLeft');
    checkPanel(true);
    await step('ArrowLeft');
    if(document.querySelector('button[title="图层"]'))throw Error('ordinary image has layers');
    checkPanel(false);
    await step('ArrowRight');
    checkPanel(true);
    await click('button[title="图层"]');
    await step('ArrowRight');
    checkPanel(false);
    await step('ArrowLeft');
    checkPanel(false);
    await click('button[title="图层"]');
    const cropped=()=>!!document.querySelector('.zoom-scroll-area .border-dashed');
    if(cropped())throw Error('cover should open full');
    const activeLayer=()=>document.querySelector('aside button[aria-pressed="true"] span')?.textContent;
    for(const expected of ['图层 6','图层 5','图层 4','图层 3','图层 2','底图','合成预览']){
      await step('ArrowDown');
      if(activeLayer()!==expected||cropped()!==(expected==='图层 2'))throw Error('down '+expected+' got '+activeLayer());
    }
    await step('ArrowUp');
    if(activeLayer()!=='底图')throw Error('up from composite');
    await step('ArrowDown');
    if(activeLayer()!=='合成预览'||cropped())throw Error('back to composite');
    await click('aside button[title$="[02].png"]');
    if(!cropped())throw Error('missing layer crop');
    await click('aside button[title="临时显隐"]');
    if(cropped())throw Error('stale crop');
    await click('button[title="Close"]');
    await click('[data-review-image] [title="图层组"]');
    checkPanel(false);
  })()`);
  delete process.env.HONGS_TABLE_ACTION_PERMISSIONS;
  delete process.env.HONGS_TABLE_COMPOSE_ROOT;
  ipcMain.handle('test-select-directory',()=>dir);
  ipcMain.handle('get-layer-access',()=>bridge.layerAccess());
  ipcMain.handle('set-layer-access',(_,value)=>bridge.setLayerAccess(value));
  await run(` (async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    document.querySelector('button[title="Close"]').click();
    await wait(150);
    document.querySelector('button[title="Settings"]').click();
    await wait(180);
    const button=word=>Array.from(document.querySelectorAll('button')).find(b=>word.test(b.textContent));
    button(/Agent 权限|Agent permissions/).click();
    await wait(250);
    if(button(/关闭全部授权|Revoke all/))throw Error('layer permission not off');
    if(document.querySelector('fieldset details')?.open)throw Error('folders should start collapsed');
    // Production auto-detection is Windows-only. Exercise the manual picker on Linux.
    if(${process.platform==='win32'})button(/一键授权图片目录|Allow image folders/).click();
    else{
      window.confirm=()=>true;
      button(/其他目录|Other folder/).click();
    }
    await wait(350);
  })()`);
  assert.ok(bridge.layerAccess().enabled);
  assert.deepEqual(bridge.layerAccess().roots,[dir]);
  await run(`Array.from(document.querySelectorAll('button')).find(b=>/关闭全部授权|Revoke all/.test(b.textContent)).click()`);
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(bridge.layerAccess().enabled,false);
  assert.deepEqual(bridge.layerAccess().roots,[]);
  console.log('LAYER_SETTINGS_OK');
  const photo=path.join(dir,'scene.JPG'),ref=path.join(dir,'ref.jpeg');
  await sharp(png).jpeg().toFile(photo);
  fs.copyFileSync(photo,ref);
  const sources=[photo,plain,ref].map(url=>({url}));
  tables[0].data.records=[{id:'r',code:'mixed',f:sources}];
  await run("localStorage.setItem('bitable_project_cache',"+JSON.stringify(JSON.stringify(tables))+")");
  await load();
  await run(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    await wait(600);
    const cell=document.querySelector('#cell-r-f');
    cell.click();await wait(100);
    cell.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    await wait(200);
    const click=text=>{
      const el=Array.from(cell.querySelectorAll('button')).find(b=>b.textContent===text);
      if(!el||el.disabled)throw Error('missing '+text+' '+cell.innerText);
      el.click();
    };
    click('组合为图层');
    await wait(120);
    click('设为底图');
    await wait(120);
    if(cell.querySelectorAll('fieldset input:checked').length!==2)throw Error('reference selected');
    click('确认组合');
    await wait(600);
    if(!cell.querySelector('[title="展开 2 层"]'))throw Error('mixed group not created');
  })()`);
  assert.ok(fs.existsSync(path.join(dir,'scene-合成.png')));
  console.log('JPEG_PICKER_OK');
  // Reuse the same three source files for the Action in a clean cell.
  tables[0].data.records=[{id:'r',code:'agent',f:sources}];
  await run("localStorage.setItem('bitable_project_cache',"+JSON.stringify(JSON.stringify(tables))+")");
  await load();
  await new Promise(r=>setTimeout(r,600));
  const params={tableId:'table_1',rowId:'r',fieldId:'f',sourceIndices:[0,1]};
  const request={version:'0.1',action:'media.layer_create',params};
  const plan=await bridge.dispatchToRenderer({...request,dryRun:true});
  assert.ok(plan.ok,JSON.stringify(plan.error));
  assert.equal(plan.data.outputConfig.filename,'agent');
  const output=path.join(dir,'versions','agent.png');
  assert.equal(fs.existsSync(output),false);
  const denied=await bridge.dispatchToRenderer({...request,confirmed:true});
  assert.equal(denied.ok,false);
  assert.match(denied.error.message,/未授权/);
  assert.equal(fs.existsSync(output),false);
  process.env.HONGS_TABLE_COMPOSE_ROOT=dir;
  const created=await bridge.dispatchToRenderer({...request,confirmed:true,expectedRevision:plan.workspaceRevision});
  assert.ok(created.ok,JSON.stringify(created.error));
  assert.equal(created.data.url,output);
  assert.equal(fs.existsSync(output),true);
  const read=await bridge.dispatchToRenderer({version:'0.1',action:'media.layer_get',params:{tableId:'table_1',rowId:'r',fieldId:'f'}});
  assert.deepEqual(read.data.groups[0].map(v=>v.url),[output,photo,plain]);
  console.log('AGENT_CREATE_OK');
  await run(`(async()=>{
    const click=async s=>{
      const el=document.querySelector(s);
      if(!el)throw Error('missing '+s);
      el.click();await new Promise(r=>setTimeout(r,250));
    };
    await click('#cell-r-f [data-table-thumbnail]');
    if(!document.querySelector('aside'))await click('[title="图层"]');
    const toggle='aside [role="switch"][aria-label="图层 2参与正式合成"]';
    const enabled=()=>document.querySelector(toggle)?.getAttribute('aria-checked')==='true';
    if(!enabled()||document.querySelectorAll('aside [role="switch"]').length!==2)throw Error('switch count/default');
    const button=document.querySelector(toggle);
    const eye=button.nextElementSibling;
    const label=button.parentElement.previousElementSibling.querySelector('span');
    if(eye.title!=='临时显隐'||button.getBoundingClientRect().right>eye.getBoundingClientRect().left||label.scrollWidth>label.clientWidth)throw Error('switch layout');
    const selected=()=>document.querySelector('aside [aria-pressed="true"]').title;
    const before=selected();
    await click(toggle);
    if(enabled()||selected()!==before||!document.querySelector('aside').innerText.includes('不合成'))throw Error('toggle not reflected');
    await click(toggle);
    if(!enabled())throw Error('switch restore failed');
    await click(toggle);
    await click('button[title="Close"]');
  })()`);
  const locate={tableId:'table_1',rowId:'r',fieldId:'f'};
  const getGroup=async()=> (await bridge.dispatchToRenderer({version:'0.1',action:'media.layer_get',params:locate})).data.groups[0];
  const disabled=(await getGroup())[2].layer;
  assert.equal(disabled.includeInComposite,false);
  const restored=await bridge.dispatchToRenderer({version:'0.1',action:'media.layer_configure',confirmed:true,params:{
    ...locate,group:disabled.group,id:disabled.id,type:'set_visibility',includeInComposite:true
  }});
  assert.ok(restored.ok,JSON.stringify(restored.error));
  assert.equal((await getGroup())[2].layer.includeInComposite,undefined);
  console.log('VISIBILITY_UI_API_OK');
  bridge.dispose();
  console.log('REVIEW_GROUP_OK');
  win.destroy();app.quit();
}).catch(e=>{console.error(e);app.exit(1)});
