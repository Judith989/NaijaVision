-- Keep history, but evaluate a clip only once across reviewer assignments.
create or replace function public.latest_clip_reviews(p_id uuid)
returns setof public.reviews language sql stable set search_path='' as $$
 select distinct on (r.recording_id) r.* from public.reviews r
 where r.submission_id=p_id order by r.recording_id,r.reviewed_at desc,r.id desc
$$;
revoke all on function public.latest_clip_reviews(uuid) from public,anon,authenticated;

-- Administrators may finish a stalled return without becoming the credited reviewer.
create or replace function public.admin_return_clips_to_participant(p_submission_id uuid,p_comments text)
returns void language plpgsql security definer set search_path='' as $$
declare s public.submissions; v_redo integer;
begin
 if not public.is_admin() then raise exception 'Administrator access required'; end if;
 if length(trim(coalesce(p_comments,'')))<10 then raise exception 'Explain the corrections in at least 10 characters'; end if;
 select * into s from public.submissions where id=p_submission_id for update;
 if s.id is null then raise exception 'Submission not found'; end if;
 if s.status not in ('submitted','automated_qc','awaiting_review','resubmitted') then
   raise exception 'This submission is not awaiting review';
 end if;
 if s.assigned_reviewer_id is null then raise exception 'Assign a reviewer before returning these clips'; end if;
 select count(distinct recording_id) into v_redo from public.latest_clip_reviews(s.id)
 where decision in ('rejected','changes_requested');
 if v_redo=0 then raise exception 'Mark at least one recording for redo first'; end if;
 update public.submissions set status='changes_requested',reviewed_at=now(),updated_at=now() where id=s.id;
 insert into public.submission_recommendations(submission_id,reviewer_id,recommendation,comments,admin_review_status,updated_at)
 values(s.id,s.assigned_reviewer_id,'changes_requested',trim(p_comments),'participant_returned',now())
 on conflict(submission_id) do update set reviewer_id=excluded.reviewer_id,recommendation=excluded.recommendation,
 comments=excluded.comments,admin_review_status='participant_returned',updated_at=now();
 -- Existing earnings logic retains paid/processing records and restores eligibility on final approval.
 -- Neither the assignment nor reviewer identity is transferred to the acting administrator.
 insert into public.notifications(user_id,type,title,message) values
 (s.user_id,'submission_decision','Recordings need to be redone',trim(p_comments)),
 (s.assigned_reviewer_id,'reviewer_update','Administrator returned clips to participant',
  'An administrator completed the return for '||s.participant_id||'. You remain the assigned reviewer. Review the corrected recordings when the participant resubmits.');
 perform public.write_audit_event('submission.clips_returned_by_admin','submission',s.id::text,
  jsonb_build_object('status',s.status,'assigned_reviewer_id',s.assigned_reviewer_id),
  jsonb_build_object('status','changes_requested','actor_id',auth.uid(),'credited_reviewer_id',s.assigned_reviewer_id,'redo_count',v_redo,'comments',trim(p_comments)));
end; $$;
revoke all on function public.admin_return_clips_to_participant(uuid,text) from public,anon;
grant execute on function public.admin_return_clips_to_participant(uuid,text) to authenticated;
-- Permit the administrator handoff while retaining the assigned reviewer as author.
create or replace function public.enforce_reviewer_only_recommendation_authorship()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_admin() and public.has_active_account()
    and new.recommendation = 'changes_requested'
    and new.admin_review_status = 'participant_returned'
    and length(trim(coalesce(new.comments,''))) >= 10
    and exists (select 1 from public.submissions s where s.id=new.submission_id
      and s.status='changes_requested' and s.assigned_reviewer_id=new.reviewer_id)
    and exists (select 1 from public.latest_clip_reviews(new.submission_id) r where r.decision in ('rejected','changes_requested')) then
    return new;
  end if;
  if not public.has_active_account() or public.current_app_role() <> 'reviewer'::public.app_role then
    raise exception 'Only an active reviewer account can author a reviewer recommendation';
  end if;
  return new;
end;
$$;

do $migration$
declare f text := pg_get_functiondef('public.reviewer_return_clips_to_participant(uuid,text)'::regprocedure);
begin
 if position('from public.reviews' in f)=0 then raise exception 'Unexpected reviewer return definition'; end if;
 execute replace(f,'from public.reviews','from public.latest_clip_reviews(p_submission_id)');
end; $migration$;
