-- Run on a disposable database with all migrations applied.
begin;
insert into auth.users(id,email)
values ('8700e798-b040-4a9c-9e36-d5e8355e9864','tyrone.nicholas@gmail.com');
select set_config('request.jwt.claims',
  '{"sub":"8700e798-b040-4a9c-9e36-d5e8355e9864","email":"tyrone.nicholas@gmail.com","role":"authenticated"}', true);

do $$
declare
  owner_id uuid := auth.uid();
  prompt_id uuid;
  revision_id uuid;
  conversation_id uuid;
  generation_id uuid;
begin
  insert into public.pc_prompts(owner_id,title,instructions)
  values(owner_id,'Recovery fixture','Explain.') returning id into prompt_id;
  insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter)
  values(owner_id,prompt_id,1,'Recovery fixture','Explain.','') returning id into revision_id;
  insert into public.pc_conversations(owner_id,prompt_id,model)
  values(owner_id,prompt_id,'fixture') returning id into conversation_id;
  insert into public.pc_messages(owner_id,conversation_id,seq,role,content)
  values(owner_id,conversation_id,1,'user','Opening question'),(owner_id,conversation_id,2,'user','Later question');
  for n in 1..8 loop
    insert into public.pc_generations(owner_id,conversation_id,request_id,model,prompt_revision_id,
      conversation_version,status,provider_id,imported,created_at)
    values(owner_id,conversation_id,gen_random_uuid(),'fixture',revision_id,1,
      case when n=7 then 'pending' else 'completed' end,'fixture-' || n,n=8,now()+n*interval '1 second')
    returning id into generation_id;
    insert into public.pc_usage(generation_id,owner_id,reserved) values(generation_id,owner_id,0.5);
  end loop;
  perform set_config('multichat.fixture_conversation',conversation_id::text,true);
  perform set_config('multichat.fixture_prompt',prompt_id::text,true);
end $$;

set local role authenticated;
do $$
declare
  first_batch jsonb;
  second_batch jsonb;
  conversation_id text := current_setting('multichat.fixture_conversation');
  prompt_id text := current_setting('multichat.fixture_prompt');
  other_conversation jsonb;
  backup jsonb;
begin
  first_batch := public.pc_command('reconcile_candidates');
  second_batch := public.pc_command('reconcile_candidates');
  if jsonb_array_length(first_batch)<>5 or exists(
    select 1 from jsonb_array_elements(first_batch) candidate
    where candidate->>'provider_id' not in ('fixture-1','fixture-2','fixture-3','fixture-4','fixture-5')
  ) then raise exception 'First reconciliation batch did not take the five oldest eligible claims'; end if;
  if jsonb_array_length(second_batch)<>1 or second_batch->0->>'provider_id'<>'fixture-6'
  then raise exception 'Unresolved older costs blocked the next eligible charge'; end if;
  if public.pc_command('reconcile_candidates')<>'[]'::jsonb
  then raise exception 'Recently claimed or ineligible generations were selected again'; end if;
  if (select count(*) from public.pc_usage where cost is null)<>8
  then raise exception 'Claiming lookups modified unknown charges'; end if;
  if (public.pc_command('state')->'generations'->0) ? 'last_reconcile_attempt_at'
  then raise exception 'Lookup metadata escaped into the application state'; end if;
  if public.pc_command('title_context',jsonb_build_object('conversation_id',conversation_id,'version',1))
       is distinct from '"Opening question"'::jsonb
     or public.pc_command('title_context',jsonb_build_object('conversation_id',conversation_id,'version',2)) is not null
  then raise exception 'The title lookup lost the opening message or version condition'; end if;
  begin
    perform public.pc_command('prompt_save',jsonb_build_object(
      'id',prompt_id,'title','Stale change','instructions','Changed','starter',''));
    raise exception 'An unversioned prompt edit was accepted';
  exception when serialization_failure then null;
  end;
  other_conversation := public.pc_command('conversation_create',
    jsonb_build_object('prompt_id',prompt_id,'model','fixture'));
  backup := public.pc_command('export');
  backup := jsonb_set(backup,'{messages,0,conversation_id}',other_conversation->'id');
  backup := jsonb_set(backup,'{messages,0,generation_id}',first_batch->0->'id');
  begin
    perform public.pc_command('import',backup);
    raise exception 'A backup linked a generation to a different conversation';
  exception when raise_exception then
    if sqlerrm <> 'Backup contains a generation linked to a message in another conversation.' then raise; end if;
  end;
end $$;
reset role;

update public.pc_generations set last_reconcile_attempt_at=now()-interval '2 minutes'
where provider_id='fixture-1';
set local role authenticated;
do $$ begin
  if (public.pc_command('reconcile_candidates')->0->>'provider_id') is distinct from 'fixture-1'
  then raise exception 'A still-unknown charge did not become eligible for a later retry'; end if;
end $$;
reset role;

select set_config('request.jwt.claims',
  '{"sub":"8700e798-b040-4a9c-9e36-d5e8355e9864","email":"intruder@example.com","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  begin
    perform public.pc_command('reconcile_candidates');
    raise exception 'A non-owner could claim charge lookups';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.pc_command('title_context');
    raise exception 'A non-owner could read a title context';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
