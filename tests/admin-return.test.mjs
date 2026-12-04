import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const sid='00000000-0000-0000-0000-000000000001', reviewer='00000000-0000-0000-0000-000000000002', admin='00000000-0000-0000-0000-000000000003';
test('admin return preserves reviewer attribution and paid earnings, requires marked clips and rejects other actors',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create type public.submission_status as enum('submitted','automated_qc','resubmitted','awaiting_review','changes_requested','payment_eligible','payment_processing','paid');
 create type public.payment_status as enum('eligible','processing','paid','cancelled');
 create function auth.uid() returns uuid language sql as $$select '${admin}'::uuid$$;
 create function is_admin() returns boolean language sql as $$select coalesce(current_setting('test.admin',true),'false')='true'$$;
 create table submissions(id uuid primary key,user_id uuid,participant_id text,assigned_reviewer_id uuid,status submission_status,reviewed_at timestamptz,updated_at timestamptz);
 create table reviews(recording_id uuid,submission_id uuid,reviewer_id uuid,decision text);
 create table recordings(id uuid,prompt_assignment_id uuid);
 create table submission_recommendations(submission_id uuid primary key,reviewer_id uuid,recommendation text,comments text,admin_review_status text,updated_at timestamptz);
 create table notifications(user_id uuid,type text,title text,message text);
 create table audit_events(action text,after_data jsonb);
 create function write_audit_event(text,text,text,jsonb,jsonb) returns void language sql as $$insert into public.audit_events values($1,$5)$$;
 create table reviewer_compensation_policies(id uuid,amount_per_video numeric,currency text,effective_at timestamptz,retired_at timestamptz);
 create table payout_accounts(id uuid,user_id uuid,verified_at timestamptz);
 create table reviewer_payments(submission_id uuid,reviewer_id uuid,payout_account_id uuid,reviewed_video_count integer,rate_per_video numeric,amount numeric,currency text,status payment_status,updated_at timestamptz,unique(submission_id,reviewer_id));
 insert into submissions values('${sid}','00000000-0000-0000-0000-000000000004','NV-TEST','${reviewer}','awaiting_review',null,now());
 insert into submission_recommendations values('${sid}','${reviewer}','approved','Old review','returned',now());
 insert into reviewer_payments(submission_id,reviewer_id,amount,status) values('${sid}','${reviewer}',1400,'paid');`);
 // Use the production earnings trigger to test interaction, not a mocked payment write.
 const earnings=(await readFile(new URL('../supabase/migrations/202610010001_reviewer_payment_after_final_approval.sql',import.meta.url),'utf8')).split('-- Cancel premature')[0];
 await db.exec(earnings);
 await db.exec('create trigger earnings after insert or update on submission_recommendations for each row execute function record_reviewer_earnings();');
 await db.exec(await readFile(new URL('../supabase/migrations/202612030002_admin_return_handoff.sql',import.meta.url),'utf8'));
 const call=()=>db.query('select admin_return_clips_to_participant($1,$2)',[sid,'Please redo the marked clips with clear audio.']);
 await assert.rejects(call,/Administrator access required/);
 await db.exec("set test.admin='true'");
 await assert.rejects(call,/Mark at least one/);
 await db.exec(`insert into reviews values('00000000-0000-0000-0000-000000000005','${sid}','${reviewer}','changes_requested')`);
 await assert.rejects(()=>db.query('select admin_return_clips_to_participant($1,$2)',[sid,'short']),/10 characters/);
 await call();
 const s=(await db.query('select * from submissions')).rows[0];
 assert.equal(s.status,'changes_requested');assert.equal(s.assigned_reviewer_id,reviewer);
 const rec=(await db.query('select * from submission_recommendations')).rows[0];
 assert.equal(rec.reviewer_id,reviewer);assert.equal(rec.admin_review_status,'participant_returned');
 const payments=(await db.query('select * from reviewer_payments')).rows;
 assert.equal(payments.length,1);assert.equal(payments[0].reviewer_id,reviewer);assert.equal(payments[0].status,'paid');assert.equal(Number(payments[0].amount),1400);
 assert.equal((await db.query('select * from notifications')).rows.length,2);
 const audit=(await db.query('select * from audit_events')).rows[0];assert.equal(audit.after_data.actor_id,admin);assert.equal(audit.after_data.credited_reviewer_id,reviewer);
 await assert.rejects(call,/not awaiting review/);
 }finally{await db.close();}
});
