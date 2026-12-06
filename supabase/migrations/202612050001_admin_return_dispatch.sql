-- Older clients may call the reviewer endpoint from an administrator session.
-- Delegate to the existing admin workflow so reviewer credit and auditing survive.
do $migration$
declare f text; guard text := 'if not public.is_reviewer() then raise exception ''Reviewer access required''; end if;';
begin
 f := pg_get_functiondef('public.reviewer_return_clips_to_participant(uuid,text)'::regprocedure);
 if position(guard in f)=0 then raise exception 'Unexpected reviewer return function; inspect before migrating'; end if;
 f := replace(f,guard,'if public.is_admin() then
    perform public.admin_return_clips_to_participant(p_submission_id,p_comments);
    return;
  end if;
  ' || guard);
 execute f;
end; $migration$;
