begin;
-- No messages are sent and no fixtures survive this transaction.
insert into auth.users(id,email) values ('70db91f7-7e0a-4a70-a070-96e130562666','tyrone.nicholas@gmail.com');
select set_config('request.jwt.claims','{"sub":"70db91f7-7e0a-4a70-a070-96e130562666","email":"tyrone.nicholas@gmail.com","role":"authenticated"}',true);
set local role authenticated;
do $$
declare state jsonb; p jsonb; base jsonb; c jsonb; t jsonb; t2 jsonb; mid uuid; usage jsonb; exported jsonb; p2 jsonb; c2 jsonb; base_rev uuid;
begin
 state:=public.pc_command('state');
 if jsonb_array_length(state->'prompts')<>4 then raise exception 'Default prompts missing';end if;
 select x into base from jsonb_array_elements(state->'prompts') x where x->>'kind'='base' limit 1;
 if base is null or base->>'title'<>'Base' then raise exception 'Base prompt missing';end if;
 if (state->'prompts'->0->>'kind')<>'base' then raise exception 'Base not first';end if;
 select x into p from jsonb_array_elements(state->'prompts') x where x->>'kind'='chat' limit 1;
 -- The Base row can never start or join a conversation.
 begin
  perform public.pc_command('conversation_create',jsonb_build_object('prompt_id',base->>'id','model','~z-ai/glm-latest'));
  raise exception 'Base conversation accepted';exception when raise_exception then if sqlerrm not like 'Choose an available prompt%' then raise;end if;end;
 begin
  perform public.pc_command('prompt_archive',jsonb_build_object('id',base->>'id','archived',true));
  raise exception 'Base archive accepted';exception when raise_exception then if sqlerrm not like 'The Base prompt cannot%' then raise;end if;end;
 -- Base edits keep the hardcoded name and drop the starter.
 p2:=public.pc_command('prompt_save',jsonb_build_object('id',base->>'id','version',(base->>'version')::int,'title','Renamed','instructions','Base rules.','starter','ignored'));
 if p2->>'title'<>'Base' or p2->>'starter'<>'' or p2->>'instructions'<>'Base rules.' then raise exception 'Base edit not forced';end if;
 state:=public.pc_command('state');
 select x into base from jsonb_array_elements(state->'prompts') x where x->>'kind'='base' limit 1;
 c:=public.pc_command('conversation_create',jsonb_build_object('prompt_id',p->>'id','model','~z-ai/glm-latest'));
 -- Switching a conversation to Base is rejected.
 begin
  perform public.pc_command('conversation_update',jsonb_build_object('conversation_id',c->>'id','version',1,'prompt_id',base->>'id'));
  raise exception 'Base switch accepted';exception when raise_exception then if sqlerrm not like 'Prompt not found%' then raise;end if;end;
 t:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',1,'model','~z-ai/glm-latest','content','First question','request_id','946f89e7-e903-4bd5-8ac3-1e8db7530211','reserve','0.5','daily_budget','5','monthly_budget','20'));
 if t->>'instructions'<>'Base rules.'||E'\n\n'||(p->>'instructions') then raise exception 'Base not merged';end if;
 select base_revision_id::text into base_rev from public.pc_generations where id=(t->>'generation_id')::uuid;
 if base_rev is null then raise exception 'Base revision not recorded';end if;
 t2:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',1,'model','~z-ai/glm-latest','content','First question','request_id','946f89e7-e903-4bd5-8ac3-1e8db7530211','reserve','0.5','daily_budget','5','monthly_budget','20'));
 if t2->>'duplicate'<>'true' then raise exception 'Duplicate request not deduplicated';end if;
 p2:=public.pc_command('prompt_save',jsonb_build_object('id',p->>'id','version',1,'title','Updated','instructions','New live instructions','starter',''));
 if t->>'instructions'='New live instructions' then raise exception 'In-flight instructions changed';end if;
 perform public.pc_command('finish',jsonb_build_object('generation_id',t->>'generation_id','status','completed','content','First answer','cost','0.000123456789','provider_id','test'));
 state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
 select (x->>'id')::uuid into mid from jsonb_array_elements(state->'messages') x where x->>'role'='user';
 perform public.pc_command('rewind',jsonb_build_object('conversation_id',c->>'id','version',2,'message_id',mid));
 state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
 if jsonb_array_length(state->'messages')<>1 then raise exception 'Rewind did not remove assistant';end if;
 if state->'usage'->0->>'cost'<>'0.000123456789' then raise exception 'Rewind lost cost precision';end if;
 perform public.pc_command('checkpoint',jsonb_build_object('generation_id',t->>'generation_id','content','Late result'));
 state:=public.pc_command('state',jsonb_build_object('conversation_id',c->>'id'));
 if jsonb_array_length(state->'messages')<>1 then raise exception 'Late result recreated deleted content';end if;
 t2:=public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',3,'model','qwen/qwen4-max','reserve','0.5','daily_budget','5','monthly_budget','20'));
 if t2->>'instructions'<>'Base rules.'||E'\n\n'||'New live instructions' then raise exception 'Next turn missed live prompt edit';end if;
 perform public.pc_command('finish',jsonb_build_object('generation_id',t2->>'generation_id','status','completed','content','Second answer','cost','0.01'));
 begin
 perform public.pc_command('prompt_save',jsonb_build_object('id',p->>'id','version',1,'title','Stale','instructions','bad','starter',''));
 raise exception 'Stale edit accepted';exception when serialization_failure then null;end;
 begin
 perform public.pc_command('turn_begin',jsonb_build_object('conversation_id',c->>'id','version',4,'model','qwen/qwen4-max','content','Overspend','request_id',gen_random_uuid(),'reserve','0.5','daily_budget','0.1','monthly_budget','20'));
 raise exception 'Budget not enforced';exception when raise_exception then if sqlerrm not like 'Daily spending limit%' then raise;end if;end;
 exported:=public.pc_command('export');
 if jsonb_array_length(exported->'prompts')<>4 then raise exception 'Export lost Base';end if;
 perform public.pc_command('import',exported);
 state:=public.pc_command('export');
 -- Import replaces the destination instead of duplicating it.
 if jsonb_array_length(state->'conversations')<>1 then raise exception 'Import did not replace';end if;
 if jsonb_array_length(state->'messages')<>2 then raise exception 'Import messages missing';end if;
 if jsonb_array_length(state->'prompts')<>4 then raise exception 'Import lost prompts';end if;
 if not exists(select 1 from jsonb_array_elements(state->'generations') x where x->>'base_revision_id' is not null) then raise exception 'Import lost Base attribution';end if;
 -- Authenticated access is read-only outside the owner-checking RPC.
 if has_table_privilege(current_user,'public.pc_messages','INSERT') then raise exception 'Direct writes exposed';end if;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"70db91f7-7e0a-4a70-a070-96e130562666","email":"intruder@example.com","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if (select count(*) from public.pc_messages)<>0 then raise exception 'Non-owner can read messages';end if;
 begin perform public.pc_command('state');raise exception 'Non-owner can execute commands';exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.pc_command(text,jsonb)','EXECUTE') then raise exception 'Anonymous RPC exposed';end if;
 if has_table_privilege('anon','public.pc_messages','SELECT') then raise exception 'Anonymous reads exposed';end if;
end $$;
rollback;
select 'Database integration checks passed (fixtures rolled back)' as result;
