import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareQuotePhotos,storeQuotePhotos} from '../supabase/functions/_shared/quote-photo-upload.js';
const png=new Uint8Array([137,80,78,71,13,10,26,10]);
const file=(type='image/png',bytes=png)=>new Blob([bytes],{type});
const id='12345678-1234-1234-1234-123456789abc';
test('server preparation independently rejects mismatched and oversized files',async()=>{
 assert.equal((await prepareQuotePhotos([file()]))[0].extension,'png');
 await assert.rejects(prepareQuotePhotos([file('image/jpeg')]));
 await assert.rejects(prepareQuotePhotos(Array(6).fill(file())));
 await assert.rejects(prepareQuotePhotos([file('image/png',new Uint8Array(5*1024*1024+1))]));
 await assert.rejects(prepareQuotePhotos([file('image/png',new Uint8Array(0))]));
});
test('server storage uses request-scoped non-overwriting keys and rolls back partial uploads',async()=>{
 const photos=await prepareQuotePhotos([file(),file()]);
 const stored=[],removed=[];
 let attempt=0;
 const bucket={upload:async(path,bytes,opts)=>{assert.equal(opts.upsert,false);assert.equal(opts.contentType,'image/png');if(++attempt===2)return {error:'failure'};stored.push(path);return {error:null};},remove:async(paths)=>{removed.push(...paths);return {error:null};}};
 let counter=0;
 await assert.rejects(storeQuotePhotos(bucket,id,photos,()=>String(++counter)),/Photo storage failed/);
 assert.deepEqual(stored,[id+'/1.png']);
 assert.deepEqual(removed,stored);
 await assert.rejects(storeQuotePhotos(bucket,'../bad',photos));
});
