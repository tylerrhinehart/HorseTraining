-- Additive upgrade for facility-aware guided scoring. Preserve existing draft sequences and scores.
begin;

create or replace function public._guided_question(p_draft public.ride_drafts) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  question_id uuid := p_draft.guided_question_ids[p_draft.guided_cursor+1];
begin
  if p_draft.status<>'draft' then raise exception 'Draft is closed'; end if;
  if not exists (
    select 1 from public.phases
    where id=p_draft.phase_id and facility_id=p_draft.facility_id
      and program='foundation' and code in ('phase_1','phase_4') and scale='tqa'
  ) or not exists (
    select 1 from public.facilities where id=p_draft.facility_id and voice_enabled
  ) then
    raise exception 'Guided voice is unavailable' using errcode='42501';
  end if;

  if question_id is not null then
    perform 1 from public.questions q
    where q.id=question_id and q.phase_id=p_draft.phase_id and q.facility_id=p_draft.facility_id
      and q.axis in ('foundation','temperament') for share;
    if not found then
      raise exception 'Guided question no longer belongs to the draft sheet' using errcode='40001';
    end if;
  end if;
  return question_id;
end $$;

revoke all on function public._guided_question(public.ride_drafts) from public,anon,authenticated;
commit;
