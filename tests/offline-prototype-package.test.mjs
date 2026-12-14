import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('offline package embeds scripts and styles, hashes them, and disables network and staging transport',()=>{
 const out=mkdtempSync(join(tmpdir(),'purehome-offline-test-'));
 try{
  execFileSync(process.execPath,['scripts/build-offline-prototype.mjs',out],{timeout:30000});
  assert.deepEqual(readdirSync(out).sort(),['START-HERE.txt','guest-payment.html','index.html']);
  const hash=s=>'sha256-'+createHash('sha256').update(s).digest('base64');
  for(const name of ['index.html','guest-payment.html']){
   const html=readFileSync(join(out,name),'utf8');
   assert.match(html,/connect-src 'none'/);
   assert.match(html,/form-action 'none'/);
   assert.match(html,/img-src blob: data:/);
   const script=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
   assert.ok(script);
   assert.ok(html.includes("'"+hash(script)+"'"));
   for(const [,style] of html.matchAll(/<style>([\s\S]*?)<\/style>/g))assert.ok(html.includes("'"+hash(style)+"'"));
   assert.doesNotMatch(html,/<(?:script|link)\b[^>]*(?:src|href)=|type="module"|\/api\/guest\/|\bfetch\(/i);
  }
  assert.match(readFileSync(join(out,'index.html'),'utf8'),/href="\.\/guest-payment\.html"/);
  assert.match(readFileSync(join(out,'guest-payment.html'),'utf8'),/href="\.\/index\.html"/);
 }finally{rmSync(out,{recursive:true,force:true});}
});
