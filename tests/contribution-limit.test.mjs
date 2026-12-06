import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('three contributions maximum, withdrawn excluded, corrections and existing work preserved',async()=>{
 const db=new PGlite();
 try {
 await db.exec("create table submissions(id integer primary key,user_id uuid,status text);");
 await db.exec(await readFile(new URL('../supabase/migrations/202612050003_contribution_limit.sql',import.meta.url),'utf8'));
 const user='00000000-0000-0000-0000-000000000001';
 await db.exec(`insert into submissions values(1,'${user}','paid'),(2,'${user}','rejected'),(3,'${user}','withdrawn'),(4,'${user}','changes_requested');`);
 await assert.rejects(()=>db.exec(`insert into submissions values(5,'${user}','recording')`),/Contribution limit reached/);
 await db.exec("update submissions set status='resubmitted' where id=4");
 assert.equal((await db.query('select count(*) as n from submissions')).rows[0].n,4);
 await db.exec(`insert into submissions values(6,'00000000-0000-0000-0000-000000000002','recording')`);
 await db.exec("update submissions set status='withdrawn' where id=4");
 await db.exec(`insert into submissions values(7,'${user}','recording')`);
 }finally{await db.close();}
});
