begin;
-- Admin acceptance is separate from reviewer decisions and never approves a whole submission.
create table public.recording_archive_acceptances (
 recording_id uuid primary key references public.recordings(id),
 approved_by uuid not null references auth.users(id),
 approved_at timestamptz not null default now(),
 checksum_sha256 text not null,
 object_path text not null
);
alter table public.recording_archive_acceptances enable row level security;
create policy archive_acceptance_read on public.recording_archive_acceptances for select to authenticated
 using (exists(select 1 from public.recordings r where r.id=recording_id));
grant select on public.recording_archive_acceptances to authenticated;
grant all on public.recording_archive_acceptances to service_role;

create function public.admin_accept_clip_for_archive(p_recording_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare r public.recordings; s public.submissions;
begin
 if not public.is_admin() then raise exception 'Administrator access required'; end if;
 select * into r from public.recordings where id=p_recording_id for update;
 if r.id is null then raise exception 'Recording not found'; end if;
 select * into s from public.submissions where id=r.submission_id;
 if s.status not in ('changes_requested','awaiting_review','submitted','resubmitted','automated_qc') then raise exception 'Submission is not in the review pipeline'; end if;
 if r.storage_deleted_at is not null then raise exception 'Recording is already archived or deleted'; end if;
 if not exists(select 1 from public.reviews where recording_id=r.id and decision='approved')
 or exists(select 1 from public.reviews where recording_id=r.id and decision in ('rejected','changes_requested')) then
  raise exception 'Only reviewed, approved clips with no redo request can be accepted';
 end if;
 insert into public.recording_archive_acceptances(recording_id,approved_by,checksum_sha256,object_path)
 values(r.id,auth.uid(),r.checksum_sha256,r.object_path) on conflict(recording_id) do nothing;
 perform public.write_audit_event('recording.admin_accepted_for_archive','recording',r.id::text,null,
  jsonb_build_object('submission_id',r.submission_id,'checksum_sha256',r.checksum_sha256,'approved_by',auth.uid()));
end; $$;
revoke all on function public.admin_accept_clip_for_archive(uuid) from public,anon;
grant execute on function public.admin_accept_clip_for_archive(uuid) to authenticated;

-- Serialize reviewer edits with acceptance. Retain decisions for counts and payment attribution.
create function public.guard_accepted_clip_review() returns trigger language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
 rid:=case when tg_op='DELETE' then old.recording_id else new.recording_id end;
 perform 1 from public.recordings where id=rid for update;
 if exists(select 1 from public.recording_archive_acceptances where recording_id=rid)
 or (tg_op='UPDATE' and exists(select 1 from public.recording_archive_acceptances where recording_id=old.recording_id)) then
  raise exception 'Admin-accepted clips are locked for archiving; review only the remaining clips';
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end; $$;
create trigger guard_accepted_clip_review before insert or update or delete on public.reviews
 for each row execute function public.guard_accepted_clip_review();
create function public.guard_accepted_clip_recording() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.recording_archive_acceptances where recording_id=old.id) then
  if tg_op='DELETE' then raise exception 'Admin-accepted recording metadata must be retained'; end if;
  if (new.object_path,new.checksum_sha256,new.submission_id,new.prompt_assignment_id,new.file_size,new.user_id)
    is distinct from (old.object_path,old.checksum_sha256,old.submission_id,old.prompt_assignment_id,old.file_size,old.user_id) then
   raise exception 'Admin-accepted clips cannot be replaced';
  end if;
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end; $$;
create trigger guard_accepted_clip_recording before update or delete on public.recordings
 for each row execute function public.guard_accepted_clip_recording();

-- Only the trusted archive worker receives candidates. Redo and unaccepted clips are excluded.
create function public.list_partial_archive_candidates() returns setof public.recordings
language sql security definer set search_path='' as $$
 select r.* from public.recordings r join public.recording_archive_acceptances a on a.recording_id=r.id
 join public.submissions s on s.id=r.submission_id
 where r.storage_deleted_at is null and r.checksum_sha256=a.checksum_sha256 and r.object_path=a.object_path
 and s.status in ('changes_requested','awaiting_review','submitted','resubmitted','automated_qc')
 and exists(select 1 from public.reviews v where v.recording_id=r.id and v.decision='approved')
 and not exists(select 1 from public.reviews v where v.recording_id=r.id and v.decision in ('rejected','changes_requested'));
$$;
revoke all on function public.list_partial_archive_candidates() from public,anon,authenticated;
grant execute on function public.list_partial_archive_candidates() to service_role;

-- Accepted clips remain complete after reassignment; do not overwrite other workflow changes.
do $patch$
declare f text; old_count text; new_count text;
begin
f:=replace(pg_get_functiondef('public.submit_review_recommendation(uuid,public.review_decision,text)'::regprocedure),chr(13),'');
old_count:=$old$select count(*) into v_approved from public.reviews
    where submission_id = p_submission_id and reviewer_id = auth.uid() and decision = 'approved';$old$;
new_count:=$new$select count(*) into v_approved from public.recordings r where r.submission_id=p_submission_id and (exists(select 1 from public.recording_archive_acceptances a where a.recording_id=r.id) or exists(select 1 from public.reviews v where v.recording_id=r.id and v.reviewer_id=auth.uid() and v.decision='approved'));$new$;
old_count:=replace(replace(replace(old_count,'(',E'\\('),')',E'\\)'),'*',E'\\*');
old_count:=regexp_replace(old_count,'[[:space:]]+','[[:space:]]+','g');
if f !~ old_count then raise exception 'Unexpected submit_review_recommendation definition; inspect before migrating'; end if;
execute regexp_replace(f,old_count,new_count);
f:=replace(pg_get_functiondef('public.decide_submission(uuid,public.review_decision,text)'::regprocedure),chr(13),'');
old_count:=$old$select count(*) into v_approved from public.reviews
    where submission_id = p_submission_id
      and reviewer_id = v_recommendation.reviewer_id
      and decision = 'approved';$old$;
new_count:=$new$select count(*) into v_approved from public.recordings r where r.submission_id=p_submission_id and (exists(select 1 from public.recording_archive_acceptances a where a.recording_id=r.id) or exists(select 1 from public.reviews v where v.recording_id=r.id and v.reviewer_id=v_recommendation.reviewer_id and v.decision='approved'));$new$;
old_count:=replace(replace(replace(old_count,'(',E'\\('),')',E'\\)'),'*',E'\\*');
old_count:=regexp_replace(old_count,'[[:space:]]+','[[:space:]]+','g');
if f !~ old_count then raise exception 'Unexpected decide_submission definition; inspect before migrating'; end if;
execute regexp_replace(f,old_count,new_count);
end; $patch$;

commit;
