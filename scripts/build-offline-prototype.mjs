// Build self-contained, file://-compatible demo pages outside the live Vite build.
import {build} from 'vite';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const prototype=resolve(root,'prototype');
const destination=resolve(process.argv[2]||'offline-prototype');
const hash=text=>"'sha256-"+createHash('sha256').update(text).digest('base64')+"'";
async function bundle(entry){
 const result=await build({
  root,configFile:false,publicDir:false,logLevel:'silent',
  define:{__PUREHOME_OFFLINE__:'true'},
  build:{write:false,emptyOutDir:false,sourcemap:false,target:'es2022',
   lib:{entry:resolve(prototype,entry),name:'PureHomeDemo',formats:['iife']},
   minify:'esbuild',reportCompressedSize:false}
 });
 const outputs=(Array.isArray(result)?result:[result]).flatMap(r=>r.output);
 if(outputs.length!==1||outputs[0].type!=='chunk')throw Error('Expected one standalone script');
 return outputs[0].code.replace(/<\/script/gi,'<\\/script');
}
await mkdir(destination,{recursive:true});
for(const [page,entry] of [['index.html','app.js'],['guest-payment.html','guest-payment-page.js']]){
 let html=await readFile(resolve(prototype,page),'utf8');
 if(page==='guest-payment.html'){
  const css=await readFile(resolve(prototype,'guest-payment.css'),'utf8');
  html=html.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/,'')
   .replace('<link rel="stylesheet" href="./guest-payment.css">','<style>'+css+'</style>')
   .replace('href="./"','href="./index.html"');
 }
 const styles=[...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m=>hash(m[1]));
 if(!styles.length)throw Error('Missing embedded stylesheet');
 const script=await bundle(entry);
 const policy="default-src 'none'; script-src "+hash(script)+"; style-src "+styles.join(' ')+"; img-src blob: data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
 const meta='<meta http-equiv="Content-Security-Policy" content="'+policy+'">';
 html=html.replace('<meta charset="utf-8">','<meta charset="utf-8">'+meta)
  .replace('<script type="module" src="./'+entry+'"></script>','<script>'+script+'</script>');
 if(html.includes('type="module"')||/<(?:script|link)\b[^>]*(?:src|href)=/i.test(html))throw Error('External script or stylesheet remains');
 await writeFile(resolve(destination,page),html);
}
await writeFile(resolve(destination,'START-HERE.txt'),`PUREHOME OFFLINE PROTOTYPE
1. Extract this ZIP into a folder. Keep both HTML files together.
2. Double-click index.html (use a current Chrome, Edge, Firefox or Safari).
3. Enter fictional customer details and select a non-sensitive sample JPG/PNG.
4. Switch to Owner demo, set a quote, then Customer view to accept it and simulate the 30% deposit.
5. Switch to Owner demo to confirm the date, complete cleaning and request the 70% balance.
6. Switch to Customer view, simulate the balance and verify the demo receipt.
7. Use the quote/payment link for a separate sample job with quote revisions and an owner payment ledger. The two demos do not share a booking.

No installation or account is needed. No real payment, upload, email, database, or server access.
Owner demo is not authentication. Data is in memory and disappears when refreshed or closed.
Use fictional data only. This is NOT a production app.
`);
console.log('Offline prototype generated in '+destination);
