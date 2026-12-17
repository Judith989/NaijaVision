-- January 6 midnight in Lagos. Keep staff payment processing and background work available.
create or replace function public.phase_submission_open()
returns boolean language sql volatile set search_path='' as $$
 select clock_timestamp() < timestamptz '2027-01-06 00:00:00+01'
$$;

create or replace function public.guard_phase_submission()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not public.phase_submission_open() and auth.uid() is not null and not public.is_admin() then
   if tg_table_name='submissions' and tg_op='UPDATE' then
     if new.status=old.status or new.status='withdrawn' then return new; end if;
   end if;
   raise exception 'Submissions and reviews closed after January 5, 2027 (WAT).';
 end if;
 return new;
end; $$;

create trigger phase_submission before insert or update of status on public.submissions
for each row execute function public.guard_phase_submission();
create trigger phase_media before insert or update of object_path,checksum_sha256 on public.recordings
for each row execute function public.guard_phase_submission();
create trigger phase_review before insert or update on public.reviews
for each row execute function public.guard_phase_submission();
create trigger phase_recommendation before insert or update on public.submission_recommendations
for each row execute function public.guard_phase_submission();
create policy phase_upload on storage.objects as restrictive for insert to authenticated
with check (bucket_id <> 'raw-recordings' or public.phase_submission_open() or public.is_admin());
