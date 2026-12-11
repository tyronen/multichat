-- Run only on a disposable database, after all migrations.
begin;
insert into auth.users(id,email) values ('70db91f7-7e0a-4a70-a070-96e130562666','tyrone.nicholas@gmail.com');
select set_config('request.jwt.claims','{"sub":"70db91f7-7e0a-4a70-a070-96e130562666","email":"tyrone.nicholas@gmail.com","role":"authenticated"}',true);
set local role authenticated;
do $$
declare state jsonb; p jsonb; c jsonb; t jsonb; title_call jsonb; again jsonb; state jsonb; mid uuid; scenario text;
begin
  select x into p from jsonb_array_elements(public.pc_command('state')->'prompts') x where x->>'kind'='chat' limit 1;
 foreach scenario in array array['success','rewind','edit','pending','budget'] loop
  c:=public.pc_command('conversation_create',jsonb_build_object('prompt_id',p->>'id','model','~z-ai/glm-latest'));
  t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',1,'model','~z-ai/glm-latest','content','Help me prepare for a difficult discussion','request_id',gen_random_uuid(),'reserve','0.5','daily_budget','5','monthly_budget','20'));
  perform public.pc_command('finish',jsonb_build_object('generation_id',t->>'generation_id','status','completed','content','Let us plan the discussion.','cost','0.001'));
  title_call:=public.pc_command('title_begin',jsonb_build_object('generation_id',t->>'generation_id','reserve','0.001','daily_budget',case when scenario='budget' then '0' else '5' end,'monthly_budget','20'));
  if scenario='budget' then
   if title_call->>'skip'<>'true' then raise exception 'Title exceeded budget'; end if;
   continue;
  end if;
  again:=public.pc_command('title_begin',jsonb_build_object('generation_id',t->>'generation_id','reserve','0.001','daily_budget','5','monthly_budget','20'));
  if again->>'skip'<>'true' then raise exception 'Title not deduplicated'; end if;
  state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
  if jsonb_array_length(state->'messages')<>2 then raise exception 'Title created chat messages'; end if;
  if scenario='rewind' then
   select (x->>'id')::uuid into mid from jsonb_array_elements(state->'messages') x where x->>'role'='user';
   perform public.pc_command('rewind',jsonb_build_object('conversation_id',c->>'id','version',2,'message_id',mid));
  elsif scenario='edit' then
   perform public.pc_command('conversation_update',jsonb_build_object('conversation_id',c->>'id','version',2,'title','My chosen title'));
  end if;
  perform public.pc_command('title_finish',jsonb_build_object('generation_id',title_call->>'generation_id','title','Preparing for a Difficult Discussion','provider_id','title-test','cost',case when scenario='pending' then null else '0.00002' end));
  state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
  select x into again from jsonb_array_elements(state->'conversations') x where x->>'id'=c->>'id';
  if scenario in ('success','pending') and again->>'title'<>'Preparing for a Difficult Discussion' then raise exception 'Title not saved'; end if;
  if scenario='rewind' and again->>'title'<>'New conversation' then raise exception 'Late title overwrote rewind'; end if;
  if scenario='edit' and again->>'title'<>'My chosen title' then raise exception 'Late title overwrote edit'; end if;
  select x into again from jsonb_array_elements(state->'usage') x where x->>'generation_id'=title_call->>'generation_id';
  if scenario='pending' then
   if again->>'cost' is not null then raise exception 'Unknown title cost became zero'; end if;
   perform public.pc_command('reconcile',jsonb_build_object('generation_id',title_call->>'generation_id','cost','0.00002'));
  elsif (again->>'cost')::numeric<>0.00002 then raise exception 'Title charge lost'; end if;
 end loop;
 state:=public.pc_command('export');
 perform public.pc_command('import',state);
 state:=public.pc_command('export');
 if (select count(*) from jsonb_array_elements(state->'generations') x where x->>'purpose'='title' and (x->>'imported')::boolean)<>4 then raise exception 'Import lost title costs/purpose'; end if;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"70db91f7-7e0a-4a70-a070-96e130562666","email":"intruder@example.com","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 begin perform public.pc_command('title_begin','{}');raise exception 'Non-owner title accepted';exception when insufficient_privilege then null;end;
end $$;
rollback;
