import test from 'node:test';
import assert from 'node:assert/strict';
import {initGroup} from '../agent_api/layer_model.js';
import {layerFilename,exportUnits,nameUnits,avoidGroupCollisions} from '../agent_api/layer_export.js';
const group=initGroup([{url:'a.png',rating:5},{url:'bg.png'},{url:'brand.svg',rating:5},{url:'pic.png',rating:3}]);
const mixed=[group[0],group[2],group[1],group[3],{url:'normal.jpg',rating:5},{type:'networkJob',jobId:'x'}];
const select=(mode,ratings=[5])=>exportUnits(mixed,mode,ratings).flatMap(u=>u.files.map(f=>f.index));
test('ratings apply at cover or individual level and retain unrelated photos',()=>{
 assert.deepEqual(select('cover'),[0,4]);
 assert.deepEqual(select('group'),[0,2,1,3,4]);
 assert.deepEqual(select('sources'),[1,4]);
 assert.deepEqual(select('individual'),[0,1,4]);
 assert.deepEqual(select('group',[3]),[]);
 assert.deepEqual(select('sources',[0,3]),[2,3]);
 assert.deepEqual(select('individual',[]),[0,2,1,3,4]);
 assert.equal(exportUnits(group,'sources',[5],()=>5)[0].files.length,1);
});
test('order determines suffix, duplicate ZIP names and disk collisions rename the complete group',async()=>{
 const unit={...exportUnits(mixed,'group')[0],stem:'海报'};
 const files=nameUnits([unit,unit]);
 assert.deepEqual(files.slice(0,4).map(f=>f.filename),['海报.png','海报[01].png','海报[02].svg','海报[03].png']);
 assert.equal(new Set(files.map(f=>f.filename)).size,8);
 const checked=await avoidGroupCollisions(files,async(_,name)=>name==='海报[02].svg');
 assert.deepEqual(checked.slice(0,4).map(f=>f.filename),['海报-2.png','海报-2[01].png','海报-2[02].svg','海报-2[03].png']);
 assert.deepEqual(nameUnits([{...exportUnits(group,'sources',[5])[0],stem:'品牌'}]).map(f=>f.filename),['品牌[02].svg']);
});
test('ordinary images and incomplete groups remain independent',()=>{
 for(const mode of ['cover','group','sources','individual']){
  assert.equal(exportUnits([group[2],'solo.jpg'],mode,[]).length,2);
 }
});

test('layer export preserves literal hash in local paths and strips URL query and fragment',()=>{
 for(const [url,ext] of [['C:\\#素材\\图.JPG','jpg'],['\\\\nas\\share\\#1\\a.svg','svg'],['https://example.org/a.jpeg?size=1#x.png','jpeg'],['file:///C:/a.svg#icon','svg']]){
   assert.equal(layerFilename('poster',{order:1,url}),'poster[01].'+ext);
 }
});
