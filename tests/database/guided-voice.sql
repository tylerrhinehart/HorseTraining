-- Synthetic-only transaction in a new disposable database. Never production.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('30000000-0000-0000-0000-000000000001','guided-a@example.invalid',now()),
 ('30000000-0000-0000-0000-000000000002','guided-b@example.invalid',now());
create function public.test_guided_receipt_failure() returns trigger language plpgsql as $$ begin
 if current_setting('tqa.fail_guided_receipt',true)='true' and new.payload->>'op'='guided' then raise exception 'Injected receipt failure'; end if; return new; end $$;
create trigger guided_receipt_failure before insert on public.ride_draft_requests for each row execute function public.test_guided_receipt_failure();
set local role authenticated;
select set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000001',true);
select public.create_facility('Guided fixture');
create temporary table guided_ids(k text primary key,v uuid);
insert into guided_ids select 'facility',id from public.facilities where name='Guided fixture';
insert into guided_ids select 'phase',id from public.phases where facility_id=(select v from guided_ids where k='facility') and program='foundation' and code='phase_1';
with h as(insert into public.horses(facility_id,name,training_type,current_phase_id) values((select v from guided_ids where k='facility'),'Guided synthetic horse','foundation',(select v from guided_ids where k='phase')) returning id)
insert into guided_ids select 'horse',id from h;
reset role;
update public.facilities set voice_enabled=true where id=(select v from guided_ids where k='facility');
insert into public.facility_memberships(facility_id,user_id,role) values((select v from guided_ids where k='facility'),'30000000-0000-0000-0000-000000000002','trainer');
set local role authenticated;
do $$ declare d jsonb; saved jsonb; retry jsonb; t uuid:=gen_random_uuid(); stale uuid:=gen_random_uuid(); q uuid; q2 uuid; payload jsonb; did uuid; ver bigint; i int;
begin
 d:=public.create_ride_draft((select v from guided_ids where k='facility'),(select v from guided_ids where k='horse'),(select v from guided_ids where k='phase'),gen_random_uuid()); did:=(d->>'id')::uuid;
 insert into guided_ids values('draft',did);
 select id into q from public.questions where phase_id=(select v from guided_ids where k='phase') and axis='foundation' order by position,id limit 1;
 select id into q2 from public.questions where phase_id=(select v from guided_ids where k='phase') and axis='foundation' order by position,id offset 1 limit 1;
 begin perform public.bind_guided_turn(did,1,q2,t); raise exception 'Expected wrong question'; exception when serialization_failure then null; end;
 perform public.bind_guided_turn(did,1,q,stale);
 perform public.bind_guided_turn(did,1,q,t);
 -- Another recording invalidates the previous turn before either provider may answer.
 begin perform public.authorize_guided_turn(did,1,q,stale,false); raise exception 'Expected stale turn'; exception when serialization_failure then null; end;
 if not public.authorize_guided_turn(did,1,q,t,true) then raise exception 'Authorization failed'; end if;
 if public.get_ride_draft(did)->>'guided_cursor'<>'0' or jsonb_array_length(public.get_ride_draft(did)->'ratings')<>0 then raise exception 'Binding advanced/wrote a score'; end if;
 payload:=jsonb_build_array(jsonb_build_object('question_id',q,'score',-2,'comment','synthetic manual note'));
 begin perform public.confirm_guided_score(did,1,t,q,2::smallint,null,'{}',payload,null,null,null,'[]'); raise exception 'Expected mismatched payload'; exception when raise_exception then if sqlerrm<>'Confirmed score missing from draft' then raise; end if; end;
 if public.get_ride_draft(did)->>'guided_cursor'<>'0' then raise exception 'Failed confirmation advanced'; end if;
 perform set_config('tqa.fail_guided_receipt','true',true);
 begin perform public.confirm_guided_score(did,1,t,q,-2::smallint,'Synthetic notes','{}',payload,null,'Trainer',null,'[]'); raise exception 'Expected injected receipt failure'; exception when raise_exception then if sqlerrm<>'Injected receipt failure' then raise; end if; end;
 perform set_config('tqa.fail_guided_receipt','false',true);
 if public.get_ride_draft(did)->>'guided_cursor'<>'0' or public.get_ride_draft(did)->>'version'<>'1' or public.get_ride_draft(did)->'ratings'<>'[]'::jsonb then raise exception 'Persistence failure did not roll back score and cursor'; end if;
 saved:=public.confirm_guided_score(did,1,t,q,-2::smallint,'Synthetic notes','{}',payload,null,'Trainer',null,'[]');
 if saved->>'guided_cursor'<>'1' or saved->>'version'<>'2' or saved->'ratings'<>payload then raise exception 'Score/cursor not atomic'; end if;
 if public.confirm_guided_score(did,1,t,q,-2::smallint,'Synthetic notes','{}',payload,null,'Trainer',null,'[]')<>saved then raise exception 'Exact retry changed state'; end if;
 begin perform public.confirm_guided_score(did,1,t,q,-1::smallint,'Synthetic notes','{}',payload,null,'Trainer',null,'[]'); raise exception 'Expected turn reuse'; exception when raise_exception then if sqlerrm<>'Turn ID reused' then raise; end if; end;
 begin perform public.bind_guided_turn(did,1,q2,gen_random_uuid()); raise exception 'Expected stale version'; exception when serialization_failure then null; end;
 begin perform public.authorize_guided_turn(did,1,q,t,false); raise exception 'Expected late response denial'; exception when serialization_failure then null; end;
 -- Re-fetch the durable next question/cursor. A historical retry never replays an old cursor.
 d:=public.get_ride_draft(did);
 if d->>'guided_cursor'<>'1' or (d->'guided_question_ids'->>1)::uuid<>q2 then raise exception 'Resume lost cursor'; end if;
 stale:=gen_random_uuid();perform public.bind_guided_turn(did,2,q2,stale);
 d:=public.confirm_guided_score(did,2,stale,q2,0::smallint,'Synthetic notes','{}',payload||jsonb_build_array(jsonb_build_object('question_id',q2,'score',0)),null,'Trainer',null,'[]');
 retry:=public.confirm_guided_score(did,1,t,q,-2::smallint,'Synthetic notes','{}',payload,null,'Trainer',null,'[]');
 if retry<>d or retry->>'guided_cursor'<>'2' then raise exception 'Historical retry regressed cursor'; end if;
 -- Finish the remaining sequence; no session is created until explicit final Save ride.
 for i in 3..jsonb_array_length(d->'guided_question_ids') loop
  q:=(d->'guided_question_ids'->>(i-1))::uuid;ver:=(d->>'version')::bigint;t:=gen_random_uuid();
  perform public.bind_guided_turn(did,ver,q,t);
  d:=public.confirm_guided_score(did,ver,t,q,3::smallint,null,'{}',(d->'ratings')||jsonb_build_array(jsonb_build_object('question_id',q,'score',3)),null,'Trainer',null,'[]');
 end loop;
 if exists(select 1 from public.sessions where horse_id=(select v from guided_ids where k='horse')) then raise exception 'Guided scoring finalized early'; end if;
 begin perform public.bind_guided_turn(did,(d->>'version')::bigint,q,gen_random_uuid()); raise exception 'Expected end of sequence'; exception when serialization_failure then null; end;
 d:=public.finalize_ride_draft(did,(d->>'version')::bigint,gen_random_uuid());
 if (select count(*) from public.sessions where horse_id=(select v from guided_ids where k='horse'))<>1 then raise exception 'Final ride missing'; end if;
 begin perform public.bind_guided_turn(did,(d->>'version')::bigint,q,gen_random_uuid()); raise exception 'Expected closed draft'; exception when raise_exception then if sqlerrm<>'Draft is closed' then raise; end if; end;
end $$;
-- A Phase 4 draft uses its own saved sequence and the same signed-in RPCs.
do $$
declare
  d jsonb;
  reopened jsonb;
  phase1_draft jsonb;
  facility uuid := (select v from guided_ids where k='facility');
  horse uuid := (select v from guided_ids where k='horse');
  phase uuid;
  foundation_ids uuid[];
  temperament_ids uuid[];
  q uuid;
  other_q uuid;
  turn uuid;
  version bigint;
  score numeric;
  ratings jsonb;
  manual public.sessions;
  i int;
begin
  select id into phase from public.phases where facility_id=facility and program='foundation' and code='phase_4';
  select array_agg(id order by position,id) into foundation_ids from public.questions where phase_id=phase and axis='foundation';
  select array_agg(q.id order by rubric.ordinality) into temperament_ids
  from unnest(array[
    'Self-preservation (fight or flight)', 'Confidence', 'Sensitivity (response to light pressure)',
    'Energy (motivation and determination)', 'Willingness (response to request)', 'Reaction to social separation'
  ]) with ordinality as rubric(label,ordinality)
  join public.questions q on q.phase_id=phase and q.axis='temperament' and q.text=rubric.label;
  if cardinality(foundation_ids)<>8 or cardinality(temperament_ids)<>6 then raise exception 'Unexpected Phase 4 rubric'; end if;
  select id into other_q from public.questions where phase_id=(select v from guided_ids where k='phase') and axis='foundation' order by position,id limit 1;
  phase1_draft := public.create_ride_draft(facility,horse,(select v from guided_ids where k='phase'),gen_random_uuid());
  d := public.create_ride_draft(facility,horse,phase,gen_random_uuid());
  insert into guided_ids values('phase4-draft',(d->>'id')::uuid);
  if (d->>'phase_id')::uuid<>phase or d->'guided_question_ids'<>'null'::jsonb then
    raise exception 'Phase 4 draft has the wrong initial state';
  end if;
  begin
    perform public.authorize_ride_prompt((d->>'id')::uuid,1,other_q,false);
    raise exception 'Phase 4 readback accepted a Phase 1 question';
  exception when serialization_failure then null;
  end;
  begin
    perform public.bind_guided_turn((d->>'id')::uuid,1,other_q,gen_random_uuid());
    raise exception 'Phase 4 bound a Phase 1 question';
  exception when serialization_failure then null;
  end;
  if (public.authorize_ride_prompt((d->>'id')::uuid,1,foundation_ids[1],false)->>'question_text')
      is distinct from (select text from public.questions where id=foundation_ids[1]) then
    raise exception 'Phase 4 first readback is not the canonical Phase 4 prompt';
  end if;
  for i in 1..14 loop
    if i=9 then
      version := (d->>'version')::bigint;
      if not public.authorize_temperament_reply((d->>'id')::uuid,version,false) then raise exception 'Phase 4 Temperament unavailable'; end if;
      d := public.begin_guided_temperament((d->>'id')::uuid,version,gen_random_uuid());
      if d->'guided_question_ids'<>to_jsonb(foundation_ids||temperament_ids) then raise exception 'Phase 4 Temperament order must match the paper sheet'; end if;
      if public.create_ride_draft(facility,horse,phase,gen_random_uuid()) is distinct from d then
        raise exception 'Resuming Phase 4 lost the persisted Temperament order';
      end if;
    end if;
    q := (foundation_ids||temperament_ids)[i];
    version := (d->>'version')::bigint;
    turn := gen_random_uuid();
    perform public.bind_guided_turn((d->>'id')::uuid,version,q,turn);
    if not public.authorize_guided_turn((d->>'id')::uuid,version,q,turn,false) then raise exception 'Phase 4 turn unavailable'; end if;
    if i=1 then
      begin
        perform public.record_phase_4_answer((d->>'id')::uuid,version,turn,q,1.25,null,'{}',
          jsonb_build_array(jsonb_build_object('question_id',q,'score',1.25)),null,null,null,'[]');
        raise exception 'Phase 4 accepted an off-step rating';
      exception when invalid_parameter_value then null;
      end;
      begin
        perform public.record_phase_4_answer((d->>'id')::uuid,version,turn,q,null,null,'{}',
          jsonb_build_array(jsonb_build_object('question_id',q,'score',0)),null,null,null,'[]');
        raise exception 'Skip wrote an explicit zero';
      exception when invalid_parameter_value then null;
      end;
    end if;
    score := case when i in (1,2,8,14) then null when i=3 then 0 when i=9 then -2.5 else 1.5 end;
    ratings := d->'ratings';
    if score is not null then ratings := ratings||jsonb_build_array(jsonb_build_object('question_id',q,'score',score)); end if;
    d := public.record_phase_4_answer((d->>'id')::uuid,version,turn,q,score,null,'{}',ratings,null,'Trainer',null,'[]');
    if (d->>'guided_cursor')::int<>i or d->'ratings' is distinct from ratings then
      raise exception 'Phase 4 score or skip did not advance atomically';
    end if;
    if i=1 then
      if public.record_phase_4_answer((d->>'id')::uuid,version,turn,q,null,null,'{}',ratings,null,'Trainer',null,'[]') is distinct from d then
        raise exception 'Skip retry changed the saved draft';
      end if;
      begin
        perform public.authorize_guided_turn((d->>'id')::uuid,version,q,turn,false);
        raise exception 'A late voice response was accepted following a skip';
      exception when serialization_failure then null;
      end;
    end if;
    if i=1 then
      reopened := public.create_ride_draft(facility,horse,phase,gen_random_uuid());
      if reopened<>d or reopened->'guided_question_ids'<>to_jsonb(foundation_ids) or reopened->>'guided_cursor'<>'1' then
        raise exception 'Phase 4 resume lost the saved sequence or cursor';
      end if;
    end if;
  end loop;
  if exists(select 1 from public.sessions where horse_id=horse and phase_id=phase) then raise exception 'Phase 4 finalized before review'; end if;
  d := public.finalize_ride_draft((d->>'id')::uuid,(d->>'version')::bigint,gen_random_uuid());
  if (select count(*) from public.ratings where session_id=(d->>'session_id')::uuid)<>10
    or not exists(select 1 from public.sessions where id=(d->>'session_id')::uuid and horse_id=horse and phase_id=phase) then
    raise exception 'Phase 4 final ride or ratings missing';
  end if;
  if not exists(select 1 from public.ratings r where r.session_id=(d->>'session_id')::uuid and r.question_id=foundation_ids[3] and r.score=0)
    or not exists(select 1 from public.ratings r where r.session_id=(d->>'session_id')::uuid and r.question_id=foundation_ids[4] and r.score=1.5)
    or not exists(select 1 from public.ratings r where r.session_id=(d->>'session_id')::uuid and r.question_id=temperament_ids[1] and r.score=-2.5) then
    raise exception 'Saved Phase 4 results lost an exact score or zero';
  end if;
  manual := public.create_session_with_ratings(horse,phase,now(),'Manual half-point regression',null,null,'[]',
    jsonb_build_array(jsonb_build_object('question_id',foundation_ids[1],'axis','foundation','question_text_snapshot','Test','score',2.5)));
  if (select r.score from public.ratings r where r.session_id=manual.id) is distinct from 2.5 then
    raise exception 'Manual create changed a half-point rating';
  end if;
  perform public.update_ride_record(manual.id,manual.updated_at,phase,now(),null,null,null,'[]',
    jsonb_build_array(jsonb_build_object('question_id',temperament_ids[1],'axis','temperament','question_text_snapshot','Test','score',-0.5)));
  if (select r.score from public.ratings r where r.session_id=manual.id) is distinct from -0.5 then
    raise exception 'Manual edit changed a half-point rating';
  end if;
  begin
    perform public.create_session_with_ratings(horse,(select v from guided_ids where k='phase'),now(),null,null,null,'[]',
      jsonb_build_array(jsonb_build_object('question_id',other_q,'axis','foundation','question_text_snapshot','Test','score',1.5)));
    raise exception 'Phase 1 accepted a fractional rating';
  exception when raise_exception then
    if sqlerrm<>'Rating facility, phase, axis or scale mismatch' then raise; end if;
  end;
  if public.create_ride_draft(facility,horse,(select v from guided_ids where k='phase'),gen_random_uuid()) is distinct from phase1_draft then
    raise exception 'Phase 4 changed the active Phase 1 draft';
  end if;
end $$;
-- Same facility does not grant access to another trainer's draft or voice turn table.
select set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin perform public.bind_guided_turn((select v from guided_ids where k='draft'),1,gen_random_uuid(),gen_random_uuid()); raise exception 'Expected trainer denial'; exception when insufficient_privilege then null; end;
 begin perform public.authorize_guided_turn((select v from guided_ids where k='draft'),1,gen_random_uuid(),gen_random_uuid(),true); raise exception 'Expected trainer denial'; exception when insufficient_privilege then null; end;
 begin perform public.confirm_guided_score((select v from guided_ids where k='draft'),1,gen_random_uuid(),gen_random_uuid(),1::smallint,null,'{}','[]',null,null,null,'[]'); raise exception 'Expected trainer denial'; exception when insufficient_privilege then null; end;
 begin perform 1 from public.ride_voice_turns; raise exception 'Expected private table denial'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'PASS: Phase 1 and Phase 4 guided binding, stale/late turns, atomic score/cursor, exact/historical retries, resume, exact Phase 4 scores, skips, manual edits, explicit final save and trainer isolation' as result;
