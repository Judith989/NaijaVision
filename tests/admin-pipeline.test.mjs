import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('admin pipeline query is admin-only, paginated and retains clip feedback',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role anon;create role authenticated;
 create function public.is_admin() returns boolean language sql as $$select coalesce(current_setting('test.admin',true),'false')='true'$$;
 create table submissions(id uuid,user_id uuid,participant_id text,status text,assigned_reviewer_id uuid,created_at timestamptz,submitted_at timestamptz,reviewed_at timestamptz,updated_at timestamptz);
 create table recordings(id uuid,submission_id uuid,language text,prompt_assignment_id uuid);
 create table prompt_assignments(id uuid,prompt_id text);
 create table reviews(recording_id uuid,submission_id uuid,decision text,comments text,reviewed_at timestamptz);
 create table submission_recommendations(submission_id uuid,recommendation text,admin_review_status text,comments text,admin_feedback text,updated_at timestamptz);
 insert into submissions(id,participant_id,status,created_at) values('00000000-0000-0000-0000-000000000001','NV-ONE','awaiting_review',now()),('00000000-0000-0000-0000-000000000002','NV-TWO','paid',now()-interval '1 day');
 insert into prompt_assignments values('00000000-0000-0000-0000-000000000003','TEST-001');
 insert into recordings values('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','Hausa','00000000-0000-0000-0000-000000000003');
 insert into reviews values('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','changes_requested','Please repeat clearly',now());`);
 await db.exec(await readFile(new URL('../supabase/migrations/202612030003_admin_pipeline_query.sql',import.meta.url),'utf8'));
 await db.exec('set role anon');await assert.rejects(()=>db.query('select * from public.list_admin_submission_pipeline()'),/permission denied/);
 await db.exec('set role authenticated');await assert.rejects(()=>db.query('select * from public.list_admin_submission_pipeline()'),/Administrator access/);
 await db.exec("set test.admin='true'");
 const first=(await db.query('select * from public.list_admin_submission_pipeline(0,1)')).rows[0].list_admin_submission_pipeline;
 assert.equal(first.participant_id,'NV-ONE');assert.equal(first.reviews[0].comments,'Please repeat clearly');assert.equal(first.recordings[0].prompt_assignments.prompt_id,'TEST-001');
 assert.deepEqual(first.submission_recommendations,[]);
 const second=(await db.query('select * from public.list_admin_submission_pipeline(1,1)')).rows[0].list_admin_submission_pipeline;
 assert.equal(second.participant_id,'NV-TWO');assert.deepEqual(second.recordings,[]);
 assert.equal((await db.query('select * from public.list_admin_submission_pipeline(2,1)')).rows.length,0);
 await assert.rejects(()=>db.query('select * from public.list_admin_submission_pipeline(0,101)'),/Invalid page size/);
 }finally{await db.close();}
});
