-- Count contributions, not retries or replacement recordings. Keep existing work editable.
create or replace function public.enforce_contribution_limit()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status::text in ('withdrawn','deleted') then return new; end if;
 -- Serialize creation per participant, including concurrent requests through different RPCs.
 perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 314159));
 if (select count(*) from public.submissions s where s.user_id=new.user_id
     and s.status::text not in ('withdrawn','deleted') and s.id is distinct from new.id) >= 3 then
   raise exception 'Contribution limit reached: each participant may have up to 3 contributions. You can still finish existing contributions and redo returned recordings.';
 end if;
 return new;
end; $$;
create trigger enforce_contribution_limit before insert on public.submissions
for each row execute function public.enforce_contribution_limit();
