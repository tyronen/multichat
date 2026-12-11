-- Base system prompt as a singleton prompt row plus per-turn attribution.
alter table public.pc_prompts add column kind text not null default 'chat' check (kind in ('chat','base'));
create unique index pc_prompts_owner_base_unique on public.pc_prompts(owner_id) where kind='base';
alter table public.pc_generations add column base_revision_id uuid references public.pc_prompt_revisions;
create index on public.pc_generations(base_revision_id);

create or replace function pc_private.pc_command(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 uid uuid := auth.uid(); p public.pc_prompts; b public.pc_prompts; c public.pc_conversations; g public.pc_generations;
 r public.pc_prompt_revisions; m public.pc_messages; lastm public.pc_messages;
 gid uuid; pid uuid; cid uuid; n integer; reserve numeric; spend numeric;
 base_rev_id uuid; base_instructions text; merged_instructions text;
 result jsonb; item jsonb; child jsonb; mapping jsonb := '{}'; new_id uuid;
begin
 if not public.pc_is_owner() then raise exception 'Owner access required' using errcode='42501'; end if;
 if action='title_context' then
   return (
     select to_jsonb(message.content)
     from public.pc_conversations conversation
     join public.pc_messages message on message.conversation_id=conversation.id and message.owner_id=uid and message.role='user'
     where conversation.owner_id=uid and conversation.id=(payload->>'conversation_id')::uuid
       and conversation.version=(payload->>'version')::int and conversation.title='New conversation'
     order by message.seq limit 1
   );
 end if;
 if action='reconcile_candidates' then
   -- Claim a bounded batch before calling the provider. A failed lookup keeps its
   -- charge unknown and moves behind other eligible work on subsequent attempts.
   with candidates as (
     select generation.id
     from public.pc_generations generation
     join public.pc_usage charge on charge.generation_id=generation.id and charge.owner_id=uid and charge.cost is null
     where generation.owner_id=uid and generation.provider_id is not null and not generation.imported
       and (generation.status not in ('pending','streaming') or generation.lease_until<now())
       and (generation.last_reconcile_attempt_at is null or generation.last_reconcile_attempt_at<=now()-interval '1 minute')
     order by generation.last_reconcile_attempt_at nulls first, generation.created_at, generation.id
     limit 5 for update of generation skip locked
   ), claimed as (
     update public.pc_generations generation set last_reconcile_attempt_at=now()
     from candidates where generation.id=candidates.id returning generation.id, generation.provider_id
   )
   select coalesce(jsonb_agg(to_jsonb(claimed)),'[]') into result from claimed;
   return result;
 end if;
 -- One short owner lock serialises budgets, prompt edits, and conversation mutations.
 perform 1 from public.pc_config where id=true for update;
 update public.pc_generations set status='interrupted', finished_at=now(), error='Connection ended before completion.'
 where owner_id=uid and status in ('pending','streaming') and lease_until<now();

 if action='state' or action='export' then
   if not exists(select 1 from public.pc_prompts where owner_id=uid and kind='base') then
     insert into public.pc_prompts(owner_id,kind,title,instructions) values(uid,'base','Base','') returning * into b;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,b.id,b.version,b.title,b.instructions,b.starter);
   end if;
   if not exists(select 1 from public.pc_prompts where owner_id=uid and kind='chat') then
     insert into public.pc_prompts(owner_id,kind,title,instructions) values(uid,'chat','Everyday','Be a thoughtful, clear, and useful conversational partner. Answer directly. Ask for clarification when it materially improves the answer.') returning * into p;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
     insert into public.pc_prompts(owner_id,kind,title,instructions) values(uid,'chat','Thinking partner','Help me think carefully. Explore assumptions, point out tradeoffs, and challenge weak reasoning. Prefer concrete examples and plain language.') returning * into p;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
     insert into public.pc_prompts(owner_id,kind,title,instructions) values(uid,'chat','Writing desk','Help me write and edit. Preserve my voice, use plain language, and make each sentence earn its place. Explain significant editorial choices briefly.') returning * into p;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
   end if;
   return jsonb_build_object(
    'prompts',coalesce((select jsonb_agg(to_jsonb(x) order by (x.kind='base') desc, x.created_at) from public.pc_prompts x where owner_id=uid),'[]'),
    'revisions',coalesce((select jsonb_agg(to_jsonb(x) order by x.version desc) from public.pc_prompt_revisions x where owner_id=uid),'[]'),
    'conversations',coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from public.pc_conversations x where owner_id=uid),'[]'),
    'messages',coalesce((select jsonb_agg(to_jsonb(x) order by x.seq) from public.pc_messages x where owner_id=uid and (action='export' or conversation_id=nullif(payload->>'conversation_id','')::uuid)),'[]'),
    'generations',coalesce((select jsonb_agg((to_jsonb(x)-'last_reconcile_attempt_at') order by x.created_at) from public.pc_generations x where owner_id=uid),'[]'),
    'usage',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('cost',x.cost::text,'reserved',x.reserved::text) order by x.created_at) from public.pc_usage x where owner_id=uid),'[]')
   );
 elsif action='title_begin' then
   select * into g from public.pc_generations where id=(payload->>'generation_id')::uuid and owner_id=uid and purpose='chat' and status='completed';
   if not found then return jsonb_build_object('skip',true); end if;
   select * into c from public.pc_conversations where id=g.conversation_id and owner_id=uid for update;
   if c.version<>g.conversation_version or c.title<>'New conversation'
     or (select count(*) from public.pc_generations where conversation_id=c.id and purpose='chat')<>1
     or exists(select 1 from public.pc_generations where conversation_id=c.id and purpose='title')
     or not exists(select 1 from public.pc_messages where generation_id=g.id)
   then return jsonb_build_object('skip',true); end if;
   reserve:=greatest(0.001,least(0.01,(payload->>'reserve')::numeric));
   select coalesce(sum(coalesce(cost,reserved)),0) into spend from public.pc_usage where owner_id=uid and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
   if spend+reserve>least(50,(payload->>'daily_budget')::numeric) then return jsonb_build_object('skip',true); end if;
   select coalesce(sum(coalesce(cost,reserved)),0) into spend from public.pc_usage where owner_id=uid and created_at>=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC';
   if spend+reserve>least(500,(payload->>'monthly_budget')::numeric) then return jsonb_build_object('skip',true); end if;
   insert into public.pc_generations(owner_id,conversation_id,request_id,model,prompt_revision_id,conversation_version,purpose,lease_until)
     values(uid,c.id,gen_random_uuid(),'~deepseek/deepseek-v4-flash-latest',g.prompt_revision_id,c.version,'title',now()+interval '30 seconds') returning id into gid;
   insert into public.pc_usage(generation_id,owner_id,reserved) values(gid,uid,reserve);
   return jsonb_build_object('generation_id',gid);
 elsif action='title_finish' then
   select * into g from public.pc_generations where id=(payload->>'generation_id')::uuid and owner_id=uid and purpose='title' for update;
   if not found then raise exception 'Title generation not found'; end if;
   -- Charges survive a concurrent rewind or edit; a late title must not overwrite it.
   update public.pc_generations set provider_id=coalesce(provider_id,payload->>'provider_id') where id=g.id;
   if payload->>'cost' is not null then
     update public.pc_usage set cost=greatest(0,(payload->>'cost')::numeric),tokens=payload->'tokens' where generation_id=g.id and cost is null;
   end if;
   if g.status<>'pending' then return jsonb_build_object('ok',true); end if;
   update public.pc_generations set status=case when nullif(btrim(payload->>'title'),'') is null then 'failed' else 'completed' end,finished_at=now() where id=g.id;
   update public.pc_conversations set title=left(btrim(payload->>'title'),120),version=version+1
     where id=g.conversation_id and owner_id=uid and version=g.conversation_version and title='New conversation' and nullif(btrim(payload->>'title'),'') is not null;
   return jsonb_build_object('ok',true);
 elsif action='prompt_save' then
   if payload->>'id' is null then
     insert into public.pc_prompts(owner_id,kind,title,instructions,starter) values(uid,'chat',payload->>'title',payload->>'instructions',coalesce(payload->>'starter','')) returning * into p;
   else
     select * into p from public.pc_prompts where id=(payload->>'id')::uuid and owner_id=uid for update;
     if not found or p.version is distinct from (payload->>'version')::int then raise exception 'Prompt changed on another device. Reload and try again.' using errcode='40001'; end if;
     if p.kind='base' then
       update public.pc_prompts set title='Base',instructions=payload->>'instructions',starter='',version=version+1,updated_at=now() where id=p.id returning * into p;
     else
       update public.pc_prompts set title=payload->>'title',instructions=payload->>'instructions',starter=coalesce(payload->>'starter',''),version=version+1,updated_at=now() where id=p.id returning * into p;
     end if;
   end if;
   insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
   return to_jsonb(p);
 elsif action='prompt_archive' then
   select * into p from public.pc_prompts where id=(payload->>'id')::uuid and owner_id=uid;
   if not found then raise exception 'Prompt not found'; end if;
   if p.kind='base' then raise exception 'The Base prompt cannot be archived.'; end if;
   update public.pc_prompts set archived=(payload->>'archived')::boolean,updated_at=now() where id=p.id returning * into p;
   return to_jsonb(p);
 elsif action='conversation_create' then
   select * into p from public.pc_prompts where id=(payload->>'prompt_id')::uuid and owner_id=uid and kind='chat' and not archived;
   if not found then raise exception 'Choose an available prompt'; end if;
   insert into public.pc_conversations(owner_id,prompt_id,model) values(uid,p.id,payload->>'model') returning * into c;
   return to_jsonb(c);
 elsif action in ('conversation_update','rewind','message_edit','turn_begin') then
   if action='turn_begin' then
     select * into g from public.pc_generations where request_id=(payload->>'request_id')::uuid and owner_id=uid;
     if found then return jsonb_build_object('duplicate',true,'generation_id',g.id); end if;
   end if;
   select * into c from public.pc_conversations where id=(payload->>'conversation_id')::uuid and owner_id=uid for update;
   if not found then raise exception 'Conversation not found'; end if;
   if c.version is distinct from (payload->>'version')::int then raise exception 'Conversation changed on another device. Reload and try again.' using errcode='40001'; end if;
   if action='conversation_update' then
     if payload ? 'prompt_id' then
       perform 1 from public.pc_prompts where id=(payload->>'prompt_id')::uuid and owner_id=uid and kind='chat';
       if not found then raise exception 'Prompt not found'; end if;
     end if;
     update public.pc_conversations set prompt_id=coalesce((payload->>'prompt_id')::uuid,prompt_id),model=coalesce(payload->>'model',model),title=coalesce(nullif(left(payload->>'title',120),''),title),version=version+1,updated_at=now() where id=c.id returning * into c;
     update public.pc_generations set conversation_version=c.version where conversation_id=c.id and status in ('pending','streaming');
    return to_jsonb(c);
   elsif action in ('rewind','message_edit') then
     select * into m from public.pc_messages where id=(payload->>'message_id')::uuid and conversation_id=c.id;
     if not found then raise exception 'Message not found'; end if;
     if action='message_edit' then
       if m.role<>'user' then raise exception 'Only user messages can be edited'; end if;
       if jsonb_typeof(payload->'content') is distinct from 'string'
         or nullif(btrim(payload->>'content', E' \t\n\r'), '') is null
         or length(payload->>'content')>100000
       then raise exception 'Message must contain between 1 and 100000 characters'; end if;
       update public.pc_messages set content=payload->>'content' where id=m.id;
     end if;
     update public.pc_generations set status='cancelled',finished_at=now() where conversation_id=c.id and status in ('pending','streaming');
     delete from public.pc_messages where conversation_id=c.id and seq>m.seq;
     update public.pc_conversations set version=version+1,updated_at=now() where id=c.id;
     return jsonb_build_object('ok',true);
   end if;
   if exists(select 1 from public.pc_generations where conversation_id=c.id and purpose='chat' and status in ('pending','streaming')) then raise exception 'A response is already in progress.' using errcode='40001'; end if;
   if (select count(*) from public.pc_generations where owner_id=uid and created_at>now()-interval '1 minute')>=12 then raise exception 'Please wait a minute before trying again.'; end if;
   reserve:=greatest(0.001,least(5,(payload->>'reserve')::numeric));
   select coalesce(sum(coalesce(cost,reserved)),0) into spend from public.pc_usage where owner_id=uid and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
   if spend+reserve>least(50,(payload->>'daily_budget')::numeric) then raise exception 'Daily spending limit reached (including pending costs).'; end if;
   select coalesce(sum(coalesce(cost,reserved)),0) into spend from public.pc_usage where owner_id=uid and created_at>=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC';
   if spend+reserve>least(500,(payload->>'monthly_budget')::numeric) then raise exception 'Monthly spending limit reached (including pending costs).'; end if;
   select * into lastm from public.pc_messages where conversation_id=c.id order by seq desc limit 1;
   if nullif(payload->>'content','') is not null then
     insert into public.pc_messages(owner_id,conversation_id,seq,role,content) values(uid,c.id,coalesce(lastm.seq,0)+1,'user',payload->>'content');
     n:=coalesce(lastm.seq,0)+2;
   else
     if lastm.id is null or lastm.role<>'user' then raise exception 'Rewind to a user message to regenerate.'; end if;
     n:=lastm.seq+1;
   end if;
   select * into p from public.pc_prompts where id=c.prompt_id;
   select * into r from public.pc_prompt_revisions where prompt_id=p.id and version=p.version;
   base_rev_id:=null; base_instructions:=null;
   if p.kind<>'base' then
     select * into b from public.pc_prompts where owner_id=uid and kind='base';
     if found then
       select rev.id, rev.instructions into base_rev_id, base_instructions from public.pc_prompt_revisions rev where rev.prompt_id=b.id and rev.version=b.version;
     end if;
   end if;
   if nullif(btrim(coalesce(base_instructions,'')),'') is null or p.kind='base' then
     merged_instructions:=r.instructions;
     base_rev_id:=null;
   elsif nullif(btrim(coalesce(r.instructions,'')),'') is null then
     merged_instructions:=base_instructions;
   else
     merged_instructions:=base_instructions||E'\n\n'||r.instructions;
   end if;
   update public.pc_conversations set model=payload->>'model',version=version+1,updated_at=now() where id=c.id returning * into c;
   insert into public.pc_generations(owner_id,conversation_id,request_id,model,prompt_revision_id,base_revision_id,conversation_version) values(uid,c.id,(payload->>'request_id')::uuid,c.model,r.id,base_rev_id,c.version) returning * into g;
   insert into public.pc_usage(generation_id,owner_id,reserved) values(g.id,uid,reserve);
   insert into public.pc_messages(owner_id,conversation_id,seq,role,generation_id) values(uid,c.id,n,'assistant',g.id);
   return jsonb_build_object('generation_id',g.id,'version',c.version,'instructions',merged_instructions,'messages',coalesce((select jsonb_agg(jsonb_build_object('role',x.role,'content',x.content) order by x.seq) from public.pc_messages x where conversation_id=c.id and seq<n and (role='user' or exists(select 1 from public.pc_generations z where z.id=x.generation_id and z.status='completed'))),'[]'));
 elsif action in ('checkpoint','finish','cancel','reconcile') then
   select * into g from public.pc_generations where id=(payload->>'generation_id')::uuid and owner_id=uid for update;
   if not found then raise exception 'Generation not found'; end if;
   if action='reconcile' then
     if nullif(payload->>'cost','') is not null then
       update public.pc_usage set cost=(payload->>'cost')::numeric,tokens=payload->'tokens' where generation_id=g.id and cost is null;
     end if;
     return jsonb_build_object('ok',true);
   end if;
   -- Metadata and charges survive rewind, but removed content must never be recreated.
   update public.pc_generations set provider_id=coalesce(provider_id,payload->>'provider_id') where id=g.id;
   if payload->>'cost' is not null then
     update public.pc_usage set cost=(payload->>'cost')::numeric,tokens=payload->'tokens' where generation_id=g.id and cost is null;
   end if;
   if action='cancel' then
     update public.pc_generations set status='cancelled',finished_at=now() where id=g.id and status in ('pending','streaming');
     return jsonb_build_object('ok',true);
   end if;
   if g.status not in ('pending','streaming') or not exists(select 1 from public.pc_conversations where id=g.conversation_id and version=g.conversation_version) then
     return jsonb_build_object('active',false);
   end if;
   update public.pc_messages set content=coalesce(payload->>'content',content) where generation_id=g.id;
   if action='finish' then
     if payload->>'status' not in ('completed','failed','interrupted','cancelled') then raise exception 'Invalid completion state'; end if;
     update public.pc_generations set status=payload->>'status',error=left(payload->>'error',300),finished_at=now() where id=g.id;
     update public.pc_conversations set updated_at=now() where id=g.conversation_id;
   else
     update public.pc_generations set status='streaming' where id=g.id;
   end if;
   return jsonb_build_object('active',true);
 elsif action='import' then
   -- A portable backup replaces the destination account. Fresh IDs keep the payload portable.
   delete from public.pc_usage where owner_id=uid;
   delete from public.pc_messages where owner_id=uid;
   delete from public.pc_generations where owner_id=uid;
   delete from public.pc_conversations where owner_id=uid;
   delete from public.pc_prompt_revisions where owner_id=uid;
   delete from public.pc_prompts where owner_id=uid;
   for item in select * from jsonb_array_elements(payload->'prompts') loop
     insert into public.pc_prompts(owner_id,kind,title,instructions,starter,archived,version) values(uid,coalesce(nullif(item->>'kind',''),'chat'),item->>'title',item->>'instructions',item->>'starter',(item->>'archived')::boolean,(item->>'version')::int) returning id into new_id;
     mapping:=mapping||jsonb_build_object(item->>'id',new_id);
   end loop;
   for item in select * from jsonb_array_elements(payload->'revisions') loop
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter,created_at) values(uid,(mapping->>(item->>'prompt_id'))::uuid,(item->>'version')::int,item->>'title',item->>'instructions',item->>'starter',(item->>'created_at')::timestamptz) returning id into new_id;
     mapping:=mapping||jsonb_build_object(item->>'id',new_id);
   end loop;
   for item in select * from jsonb_array_elements(payload->'conversations') loop
     insert into public.pc_conversations(owner_id,prompt_id,title,model,created_at,updated_at) values(uid,(mapping->>(item->>'prompt_id'))::uuid,item->>'title',item->>'model',(item->>'created_at')::timestamptz,(item->>'updated_at')::timestamptz) returning id into new_id;
     mapping:=mapping||jsonb_build_object(item->>'id',new_id);
   end loop;
   for item in select * from jsonb_array_elements(payload->'generations') loop
     insert into public.pc_generations(owner_id,conversation_id,request_id,model,prompt_revision_id,base_revision_id,conversation_version,status,imported,created_at,finished_at,purpose)
     values(uid,(mapping->>(item->>'conversation_id'))::uuid,gen_random_uuid(),item->>'model',(mapping->>(item->>'prompt_revision_id'))::uuid,case when item->>'base_revision_id' is null then null else (mapping->>(item->>'base_revision_id'))::uuid end,0,case when item->>'status' in ('pending','streaming') then 'interrupted' else item->>'status' end,true,(item->>'created_at')::timestamptz,now(),coalesce(item->>'purpose','chat')) returning id into new_id;
     mapping:=mapping||jsonb_build_object(item->>'id',new_id);
   end loop;
   for item in select * from jsonb_array_elements(payload->'usage') loop
     insert into public.pc_usage(owner_id,generation_id,cost,reserved,tokens,created_at) values(uid,(mapping->>(item->>'generation_id'))::uuid,(item->>'cost')::numeric,(item->>'reserved')::numeric,item->'tokens',(item->>'created_at')::timestamptz);
   end loop;
   for item in select * from jsonb_array_elements(payload->'messages') loop
     if item->>'generation_id' is not null and not exists (
       select 1 from public.pc_generations
       where id=(mapping->>(item->>'generation_id'))::uuid
         and conversation_id=(mapping->>(item->>'conversation_id'))::uuid and owner_id=uid
     ) then raise exception 'Backup contains a generation linked to a message in another conversation.'; end if;
     insert into public.pc_messages(owner_id,conversation_id,seq,role,content,generation_id,created_at) values(uid,(mapping->>(item->>'conversation_id'))::uuid,(item->>'seq')::int,item->>'role',item->>'content',(mapping->>(item->>'generation_id'))::uuid,(item->>'created_at')::timestamptz);
   end loop;
   if not exists(select 1 from public.pc_prompts where owner_id=uid and kind='base') then
     insert into public.pc_prompts(owner_id,kind,title,instructions) values(uid,'base','Base','') returning * into b;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,b.id,b.version,b.title,b.instructions,b.starter);
   end if;
   return jsonb_build_object('ok',true);
 else raise exception 'Unknown operation';
 end if;
end $$;
revoke all on function public.pc_command(text,jsonb) from public, anon, authenticated;
grant execute on function public.pc_command(text,jsonb) to authenticated;

revoke all on function pc_private.pc_command(text,jsonb) from public,anon;
grant execute on function pc_private.pc_command(text,jsonb) to authenticated;
