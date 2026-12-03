-- Keep return instructions while replacements are uploaded, and audit superseded reviews.
create or replace function public.reset_replaced_recording_review()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.object_path is distinct from new.object_path then
    perform public.write_audit_event('recording.review_replaced','recording',new.id::text,
      jsonb_build_object('submission_id',new.submission_id,'reviews',
        (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.reviews r where r.recording_id=new.id)),
      jsonb_build_object('submission_id',new.submission_id,'replaced_at',now()));
    delete from public.reviews where recording_id=new.id;
    delete from public.recording_quality where recording_id=new.id;
    delete from public.submission_recommendations where submission_id=new.submission_id
      and admin_review_status <> 'participant_returned';
    new.quality_status := 'pending';
    new.human_validation_status := 'pending';
    new.uploaded_at := now();
  end if;
  return new;
end; $$;

-- Assigned prompt text is authoritative, including older prompts no longer in the frontend catalogue.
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
   select true as marked,string_agg(distinct nullif(trim(v.comments),''), E'\n\n') as comments
   from public.reviews v where v.recording_id=r.id and v.decision in ('rejected','changes_requested')
   having count(*)>0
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
 and exists(select 1 from public.reviews where submission_id=old.id and decision in ('rejected','changes_requested')) then
   raise exception 'Replace every recording marked for redo before resubmitting';
 end if;
 return new;
end; $$;
drop trigger if exists guard_unfinished_corrections on public.submissions;
create trigger guard_unfinished_corrections before update of status on public.submissions
for each row execute function public.guard_unfinished_corrections();
