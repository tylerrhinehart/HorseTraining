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
-- The Phase 4 paper sheet and prototype place Sensitivity before Energy.
-- Apply this only when queuing Temperament. Keep already saved question sequences intact.
create or replace function public._guided_temperament_remaining(d public.ride_drafts)
returns uuid[] language sql stable set search_path=public,pg_temp as $$
  select coalesce(array_agg(q.id order by
    case
      when p.code='phase_4' and q.position=2 and q.text='Energy (motivation and determination)' then 3
      when p.code='phase_4' and q.position=3 and q.text='Sensitivity (response to light pressure)' then 2
      else q.position
    end,q.id),'{}'::uuid[])
  from public.questions q
  join public.phases p on p.id=q.phase_id and p.facility_id=q.facility_id
  where q.facility_id=d.facility_id and q.phase_id=d.phase_id and q.axis='temperament'
    and d.guided_cursor=cardinality(d.guided_question_ids) and d.guided_cursor>0
    and not exists (
      select 1 from public.questions prior where prior.id=any(d.guided_question_ids) and prior.axis='temperament'
    )
    and not exists (
      select 1 from jsonb_array_elements(d.ratings) rating where (rating->>'question_id')::uuid=q.id
    )
$$;
revoke all on function public._guided_temperament_remaining(public.ride_drafts) from public, anon, authenticated;
commit;
