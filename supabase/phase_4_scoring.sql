-- Apply after guided_phase_4.sql on a facility-aware database.
begin;

-- Unconstrained numeric retains the input exactly so validation can reject off-step values.
alter table public.ratings alter column score type numeric using score::numeric;

create function public._valid_ride_score(p_score numeric,p_scale text,p_program text,p_code text)
returns boolean language sql immutable set search_path=pg_catalog as $$
  select coalesce(case
    when p_scale='tqa' and p_program='foundation' and p_code='phase_4'
      then p_score between -3 and 3 and mod(p_score*2,1)=0
    when p_scale='tqa' then p_score between -3 and 3 and mod(p_score,1)=0
    when p_scale='five' then p_score between 1 and 5 and mod(p_score,1)=0
    else false
  end,false)
$$;

create or replace function public.validate_owned_references()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'horses' then
    if new.current_phase_id is not null and not exists (select 1 from phases where id = new.current_phase_id and facility_id = new.facility_id and program = new.training_type) then
      raise exception 'Horse phase must belong to the same facility and training program';
    end if;
  elsif tg_table_name = 'questions' then
    if not exists (select 1 from phases where id = new.phase_id and facility_id = new.facility_id) then raise exception 'Question phase facility mismatch'; end if;
  elsif tg_table_name = 'sessions' then
    if not exists (select 1 from horses h join phases p on p.id = new.phase_id where h.id = new.horse_id and h.facility_id = new.facility_id and p.facility_id = new.facility_id) then
      raise exception 'Session horse and phase must belong to the same facility';
    end if;
    if tg_op = 'INSERT' and not exists (select 1 from horses h join phases p on p.id = new.phase_id where h.id = new.horse_id and h.training_type = p.program) then
      raise exception 'New session phase must match the horse training program';
    end if;
    -- A historical session may retain its old program after a horse changes programs.
  elsif tg_table_name = 'ratings' then
    if not exists (select 1 from sessions s join questions q on q.id = new.question_id join phases p on p.id = s.phase_id where s.id = new.session_id and s.facility_id = new.facility_id and q.facility_id = new.facility_id and q.phase_id = s.phase_id and q.axis = new.axis_snapshot and public._valid_ride_score(new.score,p.scale,p.program,p.code)) then
      raise exception 'Rating facility, phase, axis or scale mismatch';
    end if;
  elsif tg_table_name = 'trifecta_evaluations' then
    if not exists (select 1 from horses where id = new.horse_id and facility_id = new.facility_id) then raise exception 'Evaluation horse facility mismatch'; end if;
  elsif tg_table_name = 'trifecta_scores' then
    if not exists (select 1 from trifecta_evaluations where id = new.evaluation_id and facility_id = new.facility_id) then raise exception 'Evaluation score facility mismatch'; end if;
  elsif tg_table_name = 'resources' then
    if new.phase_id is not null and not exists (select 1 from phases where id = new.phase_id and facility_id = new.facility_id) then raise exception 'Resource phase facility mismatch'; end if;
    if new.question_id is not null and not exists (select 1 from questions where id = new.question_id and facility_id = new.facility_id) then raise exception 'Resource question facility mismatch'; end if;
  end if;
  return new;
end;
$$;

create or replace function public.create_session_with_ratings(
  p_horse_id uuid, p_phase_id uuid, p_occurred_at timestamptz, p_notes text,
  p_rider text, p_bit text, p_task_completions jsonb, p_ratings jsonb
) returns public.sessions language plpgsql as $$
declare v_session public.sessions;
begin
  insert into public.sessions (facility_id, horse_id, phase_id, occurred_at, notes, rider, bit, task_completions)
  select h.facility_id, h.id, p_phase_id, coalesce(p_occurred_at, now()), p_notes, p_rider, p_bit, coalesce(p_task_completions, '[]'::jsonb)
  from public.horses h where h.id = p_horse_id and h.status = 'in_training'
  returning * into v_session;
  if not found then raise exception 'Horse not found or unavailable'; end if;
  insert into public.ratings (facility_id, session_id, question_id, axis_snapshot, question_text_snapshot, score, comment)
  select v_session.facility_id, v_session.id, (r->>'question_id')::uuid, r->>'axis',
         r->>'question_text_snapshot', (r->>'score')::numeric, nullif(r->>'comment','')
  from jsonb_array_elements(coalesce(p_ratings, '[]'::jsonb)) as r;
  return v_session;
end $$;

create or replace function public.update_session_with_ratings(
  p_session_id uuid, p_occurred_at timestamptz, p_notes text,
  p_rider text, p_bit text, p_task_completions jsonb, p_ratings jsonb
) returns void language plpgsql as $$
declare v_facility uuid;
begin
  update public.sessions set
    occurred_at = coalesce(p_occurred_at, occurred_at),
    notes = p_notes,
    rider = p_rider,
    bit = p_bit,
    task_completions = coalesce(p_task_completions, task_completions)
  where id = p_session_id returning facility_id into v_facility;
  if not found then raise exception 'Session not found or unavailable'; end if;
  if p_ratings is not null then
    delete from public.ratings where session_id = p_session_id;
    insert into public.ratings (facility_id, session_id, question_id, axis_snapshot, question_text_snapshot, score, comment)
    select v_facility, p_session_id, (r->>'question_id')::uuid, r->>'axis',
           r->>'question_text_snapshot', (r->>'score')::numeric, nullif(r->>'comment','')
    from jsonb_array_elements(p_ratings) as r;
  end if;
end $$;

create or replace function public._validate_ride_draft(p_draft public.ride_drafts)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb; q public.questions; v_phase public.phases; seen uuid[] := '{}'; qid uuid; n numeric; kv record;
begin
 if jsonb_typeof(p_draft.ratings) is distinct from 'array' or jsonb_array_length(p_draft.ratings)>200
 or jsonb_typeof(p_draft.stage_notes) is distinct from 'object'
 or jsonb_typeof(p_draft.task_completions) is distinct from 'array'
 or length(coalesce(p_draft.notes,''))>20000 or pg_column_size(p_draft.stage_notes)>50000
 or pg_column_size(p_draft.task_completions)>50000 then raise exception 'Invalid draft payload' using errcode='22023'; end if;
 for kv in select * from jsonb_each(p_draft.stage_notes) loop
  if jsonb_typeof(kv.value)<>'string' or length(kv.key)>100 or length(kv.value #>> '{}')>10000 then raise exception 'Invalid stage note' using errcode='22023'; end if;
 end loop;
 select * into v_phase from public.phases where id=p_draft.phase_id;
 for r in select * from jsonb_array_elements(p_draft.ratings) loop
  if jsonb_typeof(r)<>'object' or exists(select 1 from jsonb_object_keys(r) k where k not in ('question_id','score','comment')) then raise exception 'Invalid rating fields' using errcode='22023'; end if;
  qid := (r->>'question_id')::uuid;
  if qid is null or qid=any(seen) then raise exception 'Each metric may be rated once' using errcode='22023'; end if;
  seen := array_append(seen,qid);
  select * into q from public.questions where id=qid and phase_id=p_draft.phase_id and facility_id=p_draft.facility_id for share;
  if not found then raise exception 'Metric does not belong to draft phase' using errcode='22023'; end if;
  if jsonb_typeof(r->'score') is distinct from 'number' then raise exception 'Score must be numeric' using errcode='22023'; end if;
  n := (r->>'score')::numeric;
  if not public._valid_ride_score(n,v_phase.scale,v_phase.program,v_phase.code) then raise exception 'Score outside phase scale' using errcode='22023'; end if;
  if length(coalesce(r->>'comment',''))>10000 then raise exception 'Comment too long' using errcode='22023'; end if;
 end loop;
end $$;

create or replace function public.finalize_ride_draft(p_draft_id uuid,p_expected_version bigint,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.ride_drafts; prior public.ride_draft_requests; payload jsonb; result jsonb; sid uuid; final_notes text;
begin
 d:=public._lock_ride_draft(p_draft_id);
 payload:=jsonb_build_object('op','finalize','version',p_expected_version);
 if p_request_id is null then raise exception 'Request ID required'; end if;
 select * into prior from public.ride_draft_requests where draft_id=d.id and request_id=p_request_id;
 if found then
  if prior.payload<>payload then raise exception 'Request ID reused'; end if;
  return prior.response;
 end if;
 if d.status='completed' then return to_jsonb(d); end if;
 if d.status<>'draft' then raise exception 'Draft is closed'; end if;
 if d.version is distinct from p_expected_version then raise exception 'Draft changed. Reload before finishing.' using errcode='40001'; end if;
 perform public._validate_ride_draft(d);
 final_notes:=concat_ws(E'\n\n',nullif(d.notes,''),(select string_agg(key||': '||value,E'\n' order by key) from jsonb_each_text(d.stage_notes)));
 insert into public.sessions(facility_id,user_id,horse_id,phase_id,occurred_at,notes,rider,bit,task_completions)
 values(d.facility_id,d.trainer_id,d.horse_id,d.phase_id,d.occurred_at,nullif(final_notes,''),d.rider,d.bit,d.task_completions) returning id into sid;
 insert into public.ratings(facility_id,user_id,session_id,question_id,axis_snapshot,question_text_snapshot,score,comment)
 select d.facility_id,d.trainer_id,sid,q.id,q.axis,q.text,(r->>'score')::numeric,nullif(r->>'comment','') from jsonb_array_elements(d.ratings) r join public.questions q on q.id=(r->>'question_id')::uuid;
 update public.ride_drafts set status='completed',session_id=sid,version=version+1,updated_at=now() where id=d.id returning * into d;
 result:=to_jsonb(d);
 insert into public.ride_draft_requests values(d.id,p_request_id,payload,result);
 return result;
end $$;

create function public.record_phase_4_answer(p_draft_id uuid,p_expected_version bigint,p_turn_id uuid,p_question_id uuid,p_score numeric,
 p_notes text,p_stage_notes jsonb,p_ratings jsonb,p_occurred_at timestamptz,p_rider text,p_bit text,p_task_completions jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.ride_drafts; prior public.ride_draft_requests; payload jsonb; result jsonb;
begin
 d:=public._lock_ride_draft(p_draft_id);
 payload:=jsonb_build_object('op','phase_4_answer','version',p_expected_version,'question',p_question_id,'score',p_score,'notes',p_notes,'stage_notes',p_stage_notes,'ratings',p_ratings,'occurred_at',p_occurred_at,'rider',p_rider,'bit',p_bit,'tasks',p_task_completions);
 if p_turn_id is null then raise exception 'Turn ID required'; end if;
 select * into prior from public.ride_draft_requests where draft_id=d.id and request_id=p_turn_id;
 if found then
  if prior.payload<>payload then raise exception 'Turn ID reused'; end if;
  -- Never replay an obsolete cursor/version snapshot after another tab advanced.
  return to_jsonb(d);
 end if;
 perform public.authorize_guided_turn(d.id,p_expected_version,p_question_id,p_turn_id,false);
 if not exists(select 1 from public.phases where id=d.phase_id and facility_id=d.facility_id
   and program='foundation' and code='phase_4' and scale='tqa') then
   raise exception 'Phase 4 answer requires a Foundation Phase 4 draft' using errcode='22023';
 end if;
 d.ratings:=coalesce(p_ratings,'[]'); d.notes:=p_notes; d.stage_notes:=coalesce(p_stage_notes,'{}');
 d.occurred_at:=coalesce(p_occurred_at,d.occurred_at); d.rider:=p_rider; d.bit:=p_bit; d.task_completions:=coalesce(p_task_completions,'[]');
 perform public._validate_ride_draft(d);
 -- A skipped question has no score row. The saved cursor records that it was visited.
 if p_score is null then
   if exists(select 1 from jsonb_array_elements(d.ratings) r where (r->>'question_id')::uuid=p_question_id) then
     raise exception 'Skipped question cannot have a score' using errcode='22023';
   end if;
 elsif not exists(select 1 from jsonb_array_elements(d.ratings) r
   where (r->>'question_id')::uuid=p_question_id and (r->>'score')::numeric=p_score) then
   raise exception 'Confirmed score missing from draft' using errcode='22023';
 end if;
 update public.ride_drafts set ratings=d.ratings,notes=d.notes,stage_notes=d.stage_notes,occurred_at=d.occurred_at,rider=d.rider,bit=d.bit,task_completions=d.task_completions,
 guided_cursor=guided_cursor+1,active_voice_turn=null,version=version+1,updated_at=now() where id=d.id returning * into d;
 result:=to_jsonb(d);
 insert into public.ride_draft_requests values(d.id,p_turn_id,payload,result);
 return result;
end $$;

revoke all on function public.record_phase_4_answer(uuid,bigint,uuid,uuid,numeric,text,jsonb,jsonb,timestamptz,text,text,jsonb) from public,anon;
grant execute on function public.record_phase_4_answer(uuid,bigint,uuid,uuid,numeric,text,jsonb,jsonb,timestamptz,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
