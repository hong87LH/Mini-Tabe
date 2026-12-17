const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'table-export-'));
app.setPath('userData',dir);
app.whenReady().then(async()=>{
 const {initGroup}=await import('../agent_api/layer_model.js');
 const win=new BrowserWindow({show:false,width:1150,height:820,webPreferences:{backgroundThrottling:false}});
 const run=s=>win.webContents.executeJavaScript(s);
 const load=()=>win.loadFile(path.join(__dirname,'../dist/index.html'));
 const group=initGroup([{url:'a.png',rating:5},{url:'bg.png'},{url:'brand.svg',rating:5},{url:'pic.png',rating:3}]);
 const png=await require('sharp')({create:{width:8,height:8,channels:4,background:'#ff0000'}}).png().toBuffer();
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>';
 for(const item of group){
   const filename=path.join(dir,item.url);
   fs.writeFileSync(filename,item.url.endsWith('.svg')?svg:png);
   item.url=require('node:url').pathToFileURL(filename).href;
 }
 const tables=[{id:'table_1',name:'Test',viewStates:{},data:{fields:[{id:'f',type:'aiImage',width:660,name:'图片'}],records:[{id:'r',f:[...group,{url:group[0].url,rating:5,name:'other.png'}]}]}}];
 const out=path.join(dir,'test.zip');
 const downloaded=new Promise(resolve=>win.webContents.session.once('will-download',(_,item)=>{
   item.setSavePath(out);item.once('done',(_,state)=>resolve(state));
 }));
 await load();
 await run("localStorage.setItem('bitable_project_cache',"+JSON.stringify(JSON.stringify(tables))+")");
 await load();
 console.log(await run(`(async()=>{
 const wait=()=>new Promise(r=>setTimeout(r,150));
 const btn=t=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===t);
 const click=async t=>{const b=btn(t);if(!b)throw Error('missing '+t+' '+document.body.innerText.slice(-250));b.click();await wait()};
 await wait();
 document.querySelector('#cell-r-f').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:200,clientY:180}));
 await wait();
 await click('批量打包/导出附件');
 await click('5');
 const counts=[];
 for(const mode of ['仅成品','整组导出','仅源图层','全部独立筛选']){
  await click(mode);
  counts.push(btn(mode).closest('fieldset').parentElement.querySelector('strong').textContent);
 }
 if(counts.join()!=='2,5,2,3')throw Error('counts '+counts);
 await click('整组导出');
 await click('打包下载 (ZIP)');
 return 'EXPORT_WINDOW_OK '+counts;
 })()`));
 const state=await Promise.race([downloaded,new Promise(resolve=>setTimeout(()=>resolve('timeout'),4500))]);
 if(state!=='completed')throw Error(String(state));
 const zip=await require('jszip').loadAsync(fs.readFileSync(out));
 const files=Object.keys(zip.files).filter(name=>!zip.files[name].dir);
 console.log('ZIP',files);
 if(files.length!==5 || !files.some(f=>f.endsWith('[02].svg')))throw Error('unexpected ZIP entries');
 for(const f of files){
   const bytes=await zip.file(f).async('nodebuffer');
   if(!bytes.equals(f.endsWith('.svg')?Buffer.from(svg):png))throw Error('unexpected bytes '+f);
 }
 win.destroy();app.quit();
}).catch(e=>{console.error(e);app.exit(1)});
