import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {reviewStage,reviewStageLabel} from '../src/app/lib/reviewWorkflow.ts';
test('marked redo requires a handoff and never mislabels a participant return',()=>{
 assert.equal(reviewStage({status:'awaiting_review',marked_clips:3}),'handoff_pending');
 assert.equal(reviewStage({status:'changes_requested',marked_clips:3}),'participant');
 assert.equal(reviewStage({status:'awaiting_review',marked_clips:3,recommendation_status:'returned'}),'reviewer_correction');
 assert.equal(reviewStage({status:'paid',marked_clips:3}),'completed');
 const label=reviewStageLabel({status:'awaiting_review',marked_clips:3});
 assert.match(label,/not sent/);
 assert.match(label,/admin or reviewer/);
});
test('redo survives replacement and reload, preserves feedback, blocks premature resubmission and other users',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
 create table submissions(id uuid primary key,user_id uuid,status text,reviewed_at timestamptz);
 create table prompts(id text primary key,language text,prompt_type text,original_text text,english_translation text,response_seconds integer);
 create table prompt_assignments(id uuid primary key,prompt_id text,sequence_number integer);
 create table recordings(id uuid primary key,submission_id uuid,prompt_assignment_id uuid,object_path text,uploaded_at timestamptz,quality_status text,human_validation_status text);
 create table reviews(recording_id uuid,submission_id uuid,decision text,comments text);
 create table recording_quality(recording_id uuid);
 create table submission_recommendations(submission_id uuid,admin_review_status text);
 create table audit_events(action text);
 create function write_audit_event(text,text,text,jsonb,jsonb) returns void language sql as $$insert into public.audit_events values($1)$$;
 insert into submissions values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','changes_requested',now()-interval '1 day');
 insert into prompts values('OLD-001','Hausa','Reading','original assigned text',null,20);
 insert into prompt_assignments values('00000000-0000-0000-0000-000000000003','OLD-001',1);
 insert into recordings values('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','old.webm',now()-interval '2 days','pending','pending');
 insert into reviews values('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','changes_requested','Please speak clearly');
 insert into submission_recommendations values('00000000-0000-0000-0000-000000000001','participant_returned');`);
 await db.exec(await readFile(new URL('../supabase/migrations/202612030001_review_pipeline_resume.sql',import.meta.url),'utf8'));
 await db.exec("alter table reviews add column id uuid default gen_random_uuid(); alter table reviews add column reviewed_at timestamptz default now();");
 await db.exec(await readFile(new URL('../supabase/migrations/202612100001_current_correction_decisions.sql',import.meta.url),'utf8'));
 await db.exec('create trigger reset_review before update on recordings for each row execute function reset_replaced_recording_review();');
 const query="select * from get_my_correction_recordings('00000000-0000-0000-0000-000000000001')";
 await assert.rejects(()=>db.query(query),/owner required/);
 await db.exec("set request.uid='00000000-0000-0000-0000-000000000002'");
 assert.equal((await db.query(query)).rows[0].needs_redo,true);
 assert.equal((await db.query(query)).rows[0].original_text,'original assigned text');
 // A later approval supersedes the previous reviewer's redo without deleting history.
 await db.exec("insert into reviews(recording_id,submission_id,decision,comments,reviewed_at) select recording_id,submission_id,'approved',null,now()+interval '1 second' from reviews limit 1");
 assert.equal((await db.query(query)).rows.length,0);
 await db.exec("update submissions set status='automated_qc'; update submissions set status='changes_requested'");
 assert.equal((await db.query('select * from reviews')).rows.length,2);
 // A subsequent return must still block until the replacement is saved.
 await db.exec("insert into reviews(recording_id,submission_id,decision,comments,reviewed_at) select recording_id,submission_id,'changes_requested','New correction',now()+interval '2 seconds' from reviews limit 1");
 assert.equal((await db.query(query)).rows[0].comments,'New correction');
 await db.exec("alter table submission_recommendations add column admin_reviewed_by uuid; create function public.is_admin() returns boolean language sql as $$select coalesce(current_setting('request.admin',true),'false')='true'$$");
 await db.exec(await readFile(new URL('../supabase/migrations/202612100002_admin_recall_corrections.sql',import.meta.url),'utf8'));
 await db.exec("update submission_recommendations set admin_review_status='returned',admin_reviewed_by='00000000-0000-0000-0000-000000000002'");
 await assert.rejects(()=>db.exec("update submissions set status='awaiting_review'"),/Replace every/);
 await db.exec("set request.admin='true'; update submissions set status='awaiting_review'");
 assert.equal((await db.query('select count(*)::int n from reviews')).rows[0].n,3);
 await db.exec("set request.admin='false'; update submissions set status='changes_requested'; update submission_recommendations set admin_review_status='participant_returned'");


 await assert.rejects(()=>db.exec("update submissions set status='automated_qc'"),/Replace every/);
 await db.exec("update recordings set object_path='replacement.webm'");
 assert.equal((await db.query(query)).rows[0].needs_redo,false);
 assert.equal((await db.query('select * from submission_recommendations')).rows.length,1);
 assert.equal((await db.query('select * from audit_events')).rows[0].action,'recording.review_replaced');
 await db.exec("update submissions set status='automated_qc'");
 await assert.rejects(()=>db.query(query),/not returned/);
 } finally {await db.close();}
});
