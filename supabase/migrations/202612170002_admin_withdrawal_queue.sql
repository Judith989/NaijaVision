-- Authenticate once, then aggregate the administrator's existing access without per-clip RLS overhead.
create or replace function public.list_admin_submission_pipeline(p_offset integer default 0,p_limit integer default 50)
returns setof jsonb language plpgsql security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Administrator access required'; end if;
 if p_offset<0 or p_limit<1 or p_limit>100 then raise exception 'Invalid page size'; end if;
 return query
 select jsonb_build_object('id',s.id,'participant_id',s.participant_id,'user_id',s.user_id,'status',s.status,
  'assigned_reviewer_id',s.assigned_reviewer_id,'created_at',s.created_at,'submitted_at',s.submitted_at,'reviewed_at',s.reviewed_at,'updated_at',s.updated_at,
  'recordings',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'language',r.language,'prompt_assignments',jsonb_build_object('prompt_id',a.prompt_id))) from public.recordings r left join public.prompt_assignments a on a.id=r.prompt_assignment_id where r.submission_id=s.id),'[]'::jsonb),
  'withdrawal_pending',exists(select 1 from public.withdrawal_requests w where w.submission_id=s.id and w.status='requested'),
  'reviews',coalesce((select jsonb_agg(jsonb_build_object('recording_id',v.recording_id,'decision',v.decision,'comments',v.comments,'reviewed_at',v.reviewed_at)) from public.latest_clip_reviews(s.id) v),'[]'::jsonb),
  'submission_recommendations',coalesce((select jsonb_agg(jsonb_build_object('recommendation',sr.recommendation,'admin_review_status',sr.admin_review_status,'comments',sr.comments,'admin_feedback',sr.admin_feedback,'updated_at',sr.updated_at)) from public.submission_recommendations sr where sr.submission_id=s.id),'[]'::jsonb))
 from (select * from public.submissions order by created_at desc,id limit p_limit offset p_offset) s
 order by s.created_at desc,s.id;
end; $$;
revoke all on function public.list_admin_submission_pipeline(integer,integer) from public,anon;
grant execute on function public.list_admin_submission_pipeline(integer,integer) to authenticated;
