-- Superseded reviewer decisions remain in history but must not create correction tasks.
create or replace function public.get_my_correction_recordings(p_submission_id uuid)
returns table(recording_id uuid,prompt_id text,language text,prompt_type text,original_text text,
 english_translation text,response_seconds integer,comments text,needs_redo boolean)
language plpgsql security definer set search_path='' as $$
declare s public.submissions;
begin
 select * into s from public.submissions where id=p_submission_id and user_id=auth.uid();
 if s.id is null then raise exception 'Contribution owner required'; end if;
 if s.status <> 'changes_requested' then raise exception 'Contribution is not returned for correction'; end if;
 return query
 select r.id,p.id,p.language,p.prompt_type,p.original_text,p.english_translation,p.response_seconds,
   feedback.comments,coalesce(feedback.marked,false)
 from public.recordings r
 join public.prompt_assignments a on a.id=r.prompt_assignment_id
 join public.prompts p on p.id=a.prompt_id
 left join lateral (
   select v.decision in ('rejected','changes_requested') as marked,
     case when v.decision in ('rejected','changes_requested') then nullif(trim(v.comments),'') end as comments
   from public.reviews v where v.recording_id=r.id
   order by v.reviewed_at desc, v.id desc limit 1
 ) feedback on true
 where r.submission_id=s.id and (feedback.marked or r.uploaded_at>s.reviewed_at)
 order by a.sequence_number;
end; $$;
revoke all on function public.get_my_correction_recordings(uuid) from public,anon;
grant execute on function public.get_my_correction_recordings(uuid) to authenticated;

-- A return cannot be submitted again while any marked recordings remain unchanged.
create or replace function public.guard_unfinished_corrections()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.status='changes_requested' and new.status in ('submitted','automated_qc','awaiting_review','resubmitted')
 and exists(
   select 1 from (
     select distinct on (recording_id) decision
     from public.reviews where submission_id=old.id
     order by recording_id, reviewed_at desc, id desc
   ) latest where latest.decision in ('rejected','changes_requested')
 ) then
   raise exception 'Replace every recording marked for redo before resubmitting';
 end if;
 return new;
end; $$;
drop trigger if exists guard_unfinished_corrections on public.submissions;
create trigger guard_unfinished_corrections before update of status on public.submissions
for each row execute function public.guard_unfinished_corrections();
