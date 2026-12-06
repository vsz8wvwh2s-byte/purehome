// Server-side preparation for a future authenticated/verified guest photo endpoint.
// Never invoke this before anti-bot verification and rate limiting.
import {detectImageType} from '../../../src/quote-photo-signature.js';
const MAX_FILE=5*1024*1024;
const MAX_TOTAL=15*1024*1024;
const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic'};
export async function prepareQuotePhotos(files) {
  if(!Array.isArray(files)||files.length>5) throw new Error('At most five photos are permitted.');
  let total=0;
  const prepared=[];
  for(const file of files){
    if(!file||!Number.isSafeInteger(file.size)||file.size<=0||file.size>MAX_FILE||typeof file.arrayBuffer!=='function') throw new Error('Invalid photo size.');
    total+=file.size;
    if(total>MAX_TOTAL) throw new Error('Combined photo size exceeds 15 MB.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(bytes.length!==file.size) throw new Error('Photo size mismatch.');
    const type=detectImageType(bytes.subarray(0,32));
    if(!extensions[type]||!(file.type===type||(type==='image/heic'&&file.type==='image/heif'))) throw new Error('Unsupported or mismatched photo format.');
    prepared.push({bytes,type,extension:extensions[type]});
  }
  return prepared;
}
// Storage path must be server-generated, never supplied by the guest.
// The caller must persist the returned paths with the associated request.
export async function storeQuotePhotos(bucket, requestId, prepared, makeId=()=>crypto.randomUUID()) {
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw new Error('Invalid request identifier.');
  const paths=[];
  try {
    for(const photo of prepared){
      const path=requestId+'/'+makeId()+'.'+photo.extension;
      const {error}=await bucket.upload(path,photo.bytes,{contentType:photo.type,upsert:false});
      if(error) throw new Error('Photo storage failed.');
      paths.push(path);
    }
    return paths;
  }catch(error){
    if(paths.length){
      try {const result=await bucket.remove(paths);if(result.error) throw result.error;}
      catch {throw new Error('Photo upload failed; cleanup requires operator review.');}
    }
    throw error;
  }
}
