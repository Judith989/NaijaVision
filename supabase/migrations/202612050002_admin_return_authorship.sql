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
    and exists (select 1 from public.reviews r where r.submission_id=new.submission_id
      and r.decision in ('rejected','changes_requested')) then
    return new;
  end if;
  if not public.has_active_account() or public.current_app_role() <> 'reviewer'::public.app_role then
    raise exception 'Only an active reviewer account can author a reviewer recommendation';
  end if;
  return new;
end;
$$;
