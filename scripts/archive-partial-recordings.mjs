// Download first, then optionally remove cloud copies after disk verification and live eligibility recheck.
import {createClient} from '@supabase/supabase-js';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {recordingArchivePath} from './archive-recordings-lib.mjs';
import {exportResearchMetadata} from './archive-research-metadata.mjs';
const root=path.resolve(process.env.ARCHIVE_ROOT || 'partial-approved-recordings');
const remove=process.argv.includes('--delete-after-verify');
if(!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY required');
const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const checked=async(q)=>{const {data,error}=await q;if(error)throw error;return data;};
const hash=(b)=>createHash('sha256').update(b).digest('hex');
const candidates=await checked(db.rpc('list_partial_archive_candidates'));
const researchMetadata=await exportResearchMetadata(db,root,candidates.map(r=>r.submission_id));
const run='partial-archive-'+new Date().toISOString().replaceAll(':','-');
const logDir=path.join(root,'logs',run);await mkdir(logDir,{recursive:true});
const log={run,created_at:new Date().toISOString(),research_metadata:researchMetadata,recordings:[],cloud_deleted:[],candidate_count:candidates.length};
const save=()=>writeFile(path.join(logDir,'manifest.json'),JSON.stringify(log,null,2));await save();
const subs=new Map();
for(const r of candidates){
 if(!subs.has(r.submission_id)){
  const s=await checked(db.from('submissions').select('*').eq('id',r.submission_id).single());
  const payments=await checked(db.from('payments').select('*').eq('submission_id',r.submission_id));
  const reviewerPayments=await checked(db.from('reviewer_payments').select('*').eq('submission_id',r.submission_id));
  subs.set(s.id,{s,payments,reviewerPayments});
 }
 const a=await checked(db.from('prompt_assignments').select('prompt_id,prompts(safe_speech)').eq('id',r.prompt_assignment_id).single());
 const acceptance=await checked(db.from('recording_archive_acceptances').select('*').eq('recording_id',r.id).single());
 const record={...r,prompt_id:a.prompt_id,safe_speech:Boolean(a.prompts?.safe_speech)};
 const rel=recordingArchivePath(subs.get(r.submission_id).s,record),dest=path.resolve(root,rel);
 if(!dest.startsWith(root+path.sep))throw new Error('Invalid archive path');
 let bytes;try{bytes=await readFile(dest);}catch(e){if(e.code!=='ENOENT')throw e;const blob=await checked(db.storage.from('raw-recordings').download(r.object_path));bytes=Buffer.from(await blob.arrayBuffer());
  if(bytes.length!==r.file_size || hash(bytes)!==r.checksum_sha256)throw new Error('Download verification failed: '+r.id);
  await mkdir(path.dirname(dest),{recursive:true});await writeFile(dest,bytes,{flag:'wx'});
 }
 if(bytes.length!==r.file_size || hash(await readFile(dest))!==r.checksum_sha256)throw new Error('Local verification failed: '+r.id);
 log.recordings.push({...record,participant_id:subs.get(r.submission_id).s.participant_id,acceptance,local_path:rel,verified_sha256:r.checksum_sha256});await save();
}
await writeFile(path.join(logDir,'preserved-records.json'),JSON.stringify([...subs.values()],null,2));
if(remove && candidates.length){
 const live=new Map((await checked(db.rpc('list_partial_archive_candidates'))).map(r=>[r.id,r]));
 for(const r of log.recordings){
  const current=live.get(r.id);if(!current || ['object_path','checksum_sha256','file_size','submission_id'].some(k=>current[k]!==r[k]))throw new Error('Eligibility changed: '+r.id);
  const dest=path.join(root,r.local_path);if(hash(await readFile(dest))!==r.verified_sha256)throw new Error('Local file changed');
  const audit=(action)=>checked(db.from('audit_events').insert({actor_id:r.acceptance.approved_by,action,entity_type:'recording',entity_id:r.id,request_id:run,before_data:{object_path:r.object_path,submission_id:r.submission_id},after_data:{archive_path:dest,sha256:r.verified_sha256,admin_acceptance:r.acceptance}}));
  await audit('recording.partial_archive_verified');
  await checked(db.from('recordings').update({archived_at:new Date().toISOString(),archive_path:dest}).eq('id',r.id));
  await checked(db.storage.from('raw-recordings').remove([r.object_path]));
  const folder=r.object_path.slice(0,r.object_path.lastIndexOf('/')),name=r.object_path.split('/').at(-1);
  const objects=await checked(db.storage.from('raw-recordings').list(folder,{search:name,limit:1000}));
  if(objects.some(o=>o.name===name))throw new Error('Cloud copy still exists');
  await checked(db.from('recordings').update({storage_deleted_at:new Date().toISOString()}).eq('id',r.id));
  await audit('recording.partial_cloud_copy_deleted');log.cloud_deleted.push(r.id);await save();
 }
}
// Payment and approval tables are never written by this tool. Their before snapshot is retained.
console.log(JSON.stringify({run,candidates:candidates.length,verified:log.recordings.length,deleted:log.cloud_deleted.length,bytes:log.recordings.reduce((n,r)=>n+r.file_size,0),manifest:path.join(logDir,'manifest.json')}));
