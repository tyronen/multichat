-- Run only on a disposable database. All fixtures are rolled back; no model calls.
begin;
insert into auth.users(id,email) values ('8bfa5803-c51b-4e33-a94f-c334a465aa33','tyrone.nicholas@gmail.com');
select set_config('request.jwt.claims','{"sub":"8bfa5803-c51b-4e33-a94f-c334a465aa33","email":"tyrone.nicholas@gmail.com","role":"authenticated"}',true);
set local role authenticated;
do $$
declare state jsonb; p jsonb; c jsonb; other_chat jsonb; t jsonb;
 edited_id uuid; assistant_id uuid; late jsonb; payload jsonb; bad jsonb;
begin
 state:=public.pc_command('state');
 select x into p from jsonb_array_elements(state->'prompts') x where x->>'kind'='chat' limit 1;
 c:=public.pc_command('conversation_create',jsonb_build_object('prompt_id',p->>'id','model','~z-ai/glm-latest'));
 t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',1,'model','~z-ai/glm-latest','content','Keep this question','request_id',gen_random_uuid(),'reserve','0.1','daily_budget','5','monthly_budget','20'));
 perform public.pc_command('finish',jsonb_build_object('generation_id',t->>'generation_id','status','completed','content','Keep this answer','cost','0.000123456789'));
 t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',2,'model','~z-ai/glm-latest','content','Original second question','request_id',gen_random_uuid(),'reserve','0.1','daily_budget','5','monthly_budget','20'));
 perform public.pc_command('finish',jsonb_build_object('generation_id',t->>'generation_id','status','completed','content','Discard this answer','cost','0.01'));
 t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',3,'model','~z-ai/glm-latest','content','Discard this later question','request_id',gen_random_uuid(),'reserve','0.1','daily_budget','5','monthly_budget','20'));
 perform public.pc_command('checkpoint',jsonb_build_object('generation_id',t->>'generation_id','content','Discard this partial answer'));
 state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
 select (x->>'id')::uuid into edited_id from jsonb_array_elements(state->'messages') x where (x->>'seq')::int=3;
 select (x->>'id')::uuid into assistant_id from jsonb_array_elements(state->'messages') x where (x->>'seq')::int=4;
 other_chat:=public.pc_command('conversation_create',jsonb_build_object('prompt_id',p->>'id','model','~z-ai/glm-latest'));
 payload:=jsonb_build_object('conversation_id',c->>'id','version',4,'message_id',edited_id,'content',E'Revised second question\nMore detail.');
 -- Invalid operations must leave the original text and all later history intact.
 for bad in select value from jsonb_array_elements(jsonb_build_array(
   payload||jsonb_build_object('message_id',assistant_id),
   payload||jsonb_build_object('content',''),
   payload||jsonb_build_object('content',E' \n\t\r'),
   payload||jsonb_build_object('content',repeat('x',100001)),
   payload||jsonb_build_object('content',null),
   payload||jsonb_build_object('content',123),
   payload-'content',
   payload||jsonb_build_object('message_id',gen_random_uuid()),
   payload||jsonb_build_object('conversation_id',other_chat->>'id','version',1)
 )) loop
   begin
     perform public.pc_command('message_edit',bad);
     raise exception 'Invalid edit accepted';
   exception when raise_exception then
     if sqlerrm='Invalid edit accepted' then raise; end if;
   end;
 end loop;
 begin
   perform public.pc_command('message_edit',payload||jsonb_build_object('version',3));
   raise exception 'Stale edit accepted';
 exception when serialization_failure then null; end;
 begin
   perform public.pc_command('message_edit',payload-'version');
   raise exception 'Unversioned edit accepted';
 exception when serialization_failure then null; end;
 state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
 if jsonb_array_length(state->'messages')<>6 or state->'messages'->2->>'content'<>'Original second question' then raise exception 'Rejected edit changed history'; end if;
 perform public.pc_command('message_edit',payload);
 state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
 if jsonb_array_length(state->'messages')<>3
   or state->'messages'->0->>'content'<>'Keep this question'
   or state->'messages'->1->>'content'<>'Keep this answer'
   or state->'messages'->2->>'content'<>payload->>'content'
 then raise exception 'Edit did not retain earlier history and replace selected text'; end if;
 if (select version from public.pc_conversations where id=(c->>'id')::uuid)<>5 then raise exception 'Edit did not increment version'; end if;
 if (select status from public.pc_generations where id=(t->>'generation_id')::uuid)<>'cancelled' then raise exception 'Active generation not invalidated'; end if;
 late:=public.pc_command('checkpoint',jsonb_build_object('generation_id',t->>'generation_id','content','Late partial answer'));
 if late->>'active'<>'false' then raise exception 'Late checkpoint accepted'; end if;
 late:=public.pc_command('finish',jsonb_build_object('generation_id',t->>'generation_id','status','completed','content','Late answer','cost','0.02'));
 if late->>'active'<>'false' then raise exception 'Late completion accepted'; end if;
 if (select count(*) from public.pc_messages where conversation_id=(c->>'id')::uuid)<>3 then raise exception 'Late output restored removed history'; end if;
 if (select count(*) from public.pc_generations where conversation_id=(c->>'id')::uuid)<>3
   or (select sum(cost) from public.pc_usage)<>0.030123456789
 then raise exception 'Edit lost generation or charge records'; end if;
 t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',5,'model','~z-ai/glm-latest','request_id',gen_random_uuid(),'reserve','0.1','daily_budget','5','monthly_budget','20'));
 if t->'messages'<>jsonb_build_array(
   jsonb_build_object('role','user','content','Keep this question'),
   jsonb_build_object('role','assistant','content','Keep this answer'),
   jsonb_build_object('role','user','content',payload->>'content')
 ) then raise exception 'Model context contains discarded history or old text'; end if;
 -- Editing the latest user message also works, without adding a duplicate user turn.
 perform public.pc_command('message_edit',payload||jsonb_build_object('version',6,'content','Edit again'));
 if (select count(*) from public.pc_messages where conversation_id=(c->>'id')::uuid)<>3 then raise exception 'Repeated edit duplicated user message'; end if;
 -- An older conversation with one user message and no assistant is editable too.
 t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',other_chat->>'id','version',1,'model','~z-ai/glm-latest','content','Lone user message','request_id',gen_random_uuid(),'reserve','0.1','daily_budget','5','monthly_budget','20'));
 state:=public.pc_command('state',jsonb_build_object('conversation_id',other_chat->>'id'));
 edited_id:=(state->'messages'->0->>'id')::uuid;
 perform public.pc_command('rewind',jsonb_build_object('conversation_id',other_chat->>'id','version',2,'message_id',edited_id));
 perform public.pc_command('message_edit',jsonb_build_object('conversation_id',other_chat->>'id','version',3,'message_id',edited_id,'content','Revised lone user message'));
 state:=public.pc_command('state',jsonb_build_object('conversation_id',other_chat->>'id'));
 if jsonb_array_length(state->'messages')<>1 or state->'messages'->0->>'content'<>'Revised lone user message' then raise exception 'Lone user message edit failed'; end if;
 if has_table_privilege(current_user,'public.pc_messages','UPDATE') then raise exception 'Direct writes exposed'; end if;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"8bfa5803-c51b-4e33-a94f-c334a465aa33","email":"intruder@example.com","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 begin
   perform public.pc_command('message_edit','{}');
   raise exception 'Non-owner edit accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.pc_command(text,jsonb)','EXECUTE')
   or has_function_privilege('anon','pc_private.pc_command(text,jsonb)','EXECUTE')
 then raise exception 'Anonymous commands exposed'; end if;
 if (select prosecdef from pg_proc where oid='public.pc_command(text,jsonb)'::regprocedure) then raise exception 'Public wrapper bypasses caller privileges'; end if;
end $$;
rollback;
select 'Message edit integration checks passed (fixtures rolled back)' as result;
