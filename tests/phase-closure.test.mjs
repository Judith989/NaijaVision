import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

test("Lagos deadline closes submissions, uploads and reviews but preserves admin payments", async () => {
 const db = new PGlite();
 try {
  await db.exec(`create schema auth; create schema storage; create role authenticated;
  create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
  create function public.is_admin() returns boolean language sql as $$select current_setting('test.role')='admin'$$;
  create table submissions(status text);
  create table recordings(object_path text,checksum_sha256 text);
  create table reviews(decision text);
  create table submission_recommendations(recommendation text);
  create table storage.objects(bucket_id text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated;
  grant insert on storage.objects to authenticated;
  create policy allow_insert on storage.objects for insert to authenticated with check(true);
  set test.role='participant'; set test.instant='2027-01-05T22:59:59Z';`);
  const sql=await readFile(new URL("../supabase/migrations/202612170001_phase_closure.sql",import.meta.url),"utf8");
  await db.exec(sql.replace("clock_timestamp()", "current_setting('test.instant')::timestamptz"));
  await db.exec("insert into submissions values('recording'); insert into recordings values('original','hash'); insert into reviews values('redo'); set test.instant='2027-01-05T23:00:00Z'");
  for(const q of ["insert into submissions values('recording')","update submissions set status='automated_qc'","update recordings set object_path='replacement'"]) await assert.rejects(db.exec(q),/closed/);
  await db.exec("set role authenticated");
  await assert.rejects(db.exec("insert into storage.objects values('raw-recordings')"),/row-level security/);
  await db.exec("reset role; set test.role='reviewer'");
  for(const q of ["update reviews set decision='approved'","insert into submission_recommendations values('approved')"]) await assert.rejects(db.exec(q),/closed/);
  await db.exec("set test.role='admin'; update submissions set status='payment_processing'; update submissions set status='paid'");
  assert.equal((await db.query("select status from submissions")).rows[0].status,"paid");
 } finally {await db.close();}
});
