create or replace function public.guard_unfinished_corrections()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- An administrator may recall a participant return for the assigned reviewer to reconsider.
 -- The admin's returned recommendation and feedback must already be saved.
 if old.status='changes_requested' and new.status='awaiting_review' and public.is_admin()
 and exists(select 1 from public.submission_recommendations sr
   where sr.submission_id=old.id and sr.admin_review_status='returned'
   and sr.admin_reviewed_by=auth.uid()) then
   return new;
 end if;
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
