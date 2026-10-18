-- Private owner-only chat. All writes go through the transactional RPC.
create table public.pc_config (id boolean primary key default true check(id), owner_email text not null);
insert into public.pc_config values (true, 'tyrone.nicholas@gmail.com');
revoke all on public.pc_config from anon, authenticated;
alter table public.pc_config enable row level security;

create function public.pc_is_owner() returns boolean language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists(select 1 from public.pc_config where lower(owner_email)=lower(auth.jwt()->>'email'));
$$;
revoke all on function public.pc_is_owner() from public, anon, authenticated;
grant execute on function public.pc_is_owner() to authenticated;

create table public.pc_prompts (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users,
 title text not null check(length(title) between 1 and 120), instructions text not null check(length(instructions)<=40000),
 starter text not null default '' check(length(starter)<=20000), version integer not null default 1,
 archived boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.pc_prompt_revisions (
 id uuid primary key default gen_random_uuid(), prompt_id uuid not null references public.pc_prompts,
 owner_id uuid not null references auth.users, version integer not null, title text not null, instructions text not null, starter text not null,
 created_at timestamptz not null default now(), unique(prompt_id,version)
);
create table public.pc_conversations (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users,
 title text not null default 'New conversation', prompt_id uuid not null references public.pc_prompts,
 model text not null, version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.pc_generations (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users,
 conversation_id uuid not null references public.pc_conversations, request_id uuid not null unique,
 model text not null, prompt_revision_id uuid not null references public.pc_prompt_revisions,
 conversation_version integer not null, status text not null default 'pending' check(status in ('pending','streaming','completed','interrupted','failed','cancelled')),
 provider_id text, error text, imported boolean not null default false,
 lease_until timestamptz not null default now()+interval '290 seconds', created_at timestamptz not null default now(), finished_at timestamptz
);
create table public.pc_messages (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users,
 conversation_id uuid not null references public.pc_conversations, seq integer not null,
 role text not null check(role in ('user','assistant')), content text not null default '',
 generation_id uuid references public.pc_generations, created_at timestamptz not null default now(), unique(conversation_id,seq)
);
create table public.pc_usage (
 generation_id uuid primary key references public.pc_generations, owner_id uuid not null references auth.users,
 cost numeric(24,12) check(cost>=0), reserved numeric(24,12) not null check(reserved>=0), tokens jsonb,
 created_at timestamptz not null default now()
);
create index on public.pc_prompts(owner_id);
create index on public.pc_prompt_revisions(owner_id,prompt_id);
create index on public.pc_conversations(owner_id,updated_at desc);
create index on public.pc_conversations(prompt_id);
create index on public.pc_generations(owner_id,created_at);
create index on public.pc_generations(conversation_id);
create index on public.pc_generations(prompt_revision_id);
create index on public.pc_messages(owner_id,conversation_id,seq);
create index on public.pc_messages(generation_id);
create index on public.pc_usage(owner_id,created_at);

do $$ declare t text; begin
 foreach t in array array['pc_prompts','pc_prompt_revisions','pc_conversations','pc_generations','pc_messages','pc_usage'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon, authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('create policy owner_read on public.%I for select to authenticated using ((select public.pc_is_owner()) and owner_id=(select auth.uid()))',t);
 end loop;
end $$;

create function public.pc_command(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 uid uuid := auth.uid(); p public.pc_prompts; c public.pc_conversations; g public.pc_generations;
 r public.pc_prompt_revisions; m public.pc_messages; lastm public.pc_messages;
 gid uuid; pid uuid; cid uuid; n integer; reserve numeric; spend numeric;
 result jsonb; item jsonb; child jsonb; mapping jsonb := '{}'; new_id uuid;
begin
 if not public.pc_is_owner() then raise exception 'Owner access required' using errcode='42501'; end if;
 -- One short owner lock serialises budgets, prompt edits, and conversation mutations.
 perform 1 from public.pc_config where id=true for update;
 update public.pc_generations set status='interrupted', finished_at=now(), error='Connection ended before completion.'
 where owner_id=uid and status in ('pending','streaming') and lease_until<now();

 if action='state' or action='export' then
   if not exists(select 1 from public.pc_prompts where owner_id=uid) then
     insert into public.pc_prompts(owner_id,title,instructions) values(uid,'Everyday','Be a thoughtful, clear, and useful conversational partner. Answer directly. Ask for clarification when it materially improves the answer.') returning * into p;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
     insert into public.pc_prompts(owner_id,title,instructions) values(uid,'Thinking partner','Help me think carefully. Explore assumptions, point out tradeoffs, and challenge weak reasoning. Prefer concrete examples and plain language.') returning * into p;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
     insert into public.pc_prompts(owner_id,title,instructions) values(uid,'Writing desk','Help me write and edit. Preserve my voice, use plain language, and make each sentence earn its place. Explain significant editorial choices briefly.') returning * into p;
     insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
   end if;
   return jsonb_build_object(
    'prompts',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.pc_prompts x where owner_id=uid),'[]'),
    'revisions',coalesce((select jsonb_agg(to_jsonb(x) order by x.version desc) from public.pc_prompt_revisions x where owner_id=uid),'[]'),
    'conversations',coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from public.pc_conversations x where owner_id=uid),'[]'),
    'messages',coalesce((select jsonb_agg(to_jsonb(x) order by x.seq) from public.pc_messages x where owner_id=uid and (action='export' or conversation_id=nullif(payload->>'conversation_id','')::uuid)),'[]'),
    'generations',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.pc_generations x where owner_id=uid),'[]'),
    'usage',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('cost',x.cost::text,'reserved',x.reserved::text) order by x.created_at) from public.pc_usage x where owner_id=uid),'[]')
   );
 elsif action='prompt_save' then
   if payload->>'id' is null then
     insert into public.pc_prompts(owner_id,title,instructions,starter) values(uid,payload->>'title',payload->>'instructions',coalesce(payload->>'starter','')) returning * into p;
   else
     select * into p from public.pc_prompts where id=(payload->>'id')::uuid and owner_id=uid for update;
     if not found or p.version<>(payload->>'version')::int then raise exception 'Prompt changed on another device. Reload and try again.' using errcode='40001'; end if;
     update public.pc_prompts set title=payload->>'title',instructions=payload->>'instructions',starter=coalesce(payload->>'starter',''),version=version+1,updated_at=now() where id=p.id returning * into p;
   end if;
   insert into public.pc_prompt_revisions(owner_id,prompt_id,version,title,instructions,starter) values(uid,p.id,p.version,p.title,p.instructions,p.starter);
   return to_jsonb(p);
 elsif action='prompt_archive' then
   update public.pc_prompts set archived=(payload->>'archived')::boolean,updated_at=now() where id=(payload->>'id')::uuid and owner_id=uid returning * into p;
   if not found then raise exception 'Prompt not found'; end if;
   return to_jsonb(p);
 elsif action='conversation_create' then
   select * into p from public.pc_prompts where id=(payload->>'prompt_id')::uuid and owner_id=uid and not archived;
   if not found then raise exception 'Choose an available prompt'; end if;
   insert into public.pc_conversations(owner_id,prompt_id,model) values(uid,p.id,payload->>'model') returning * into c;
   return to_jsonb(c);
 elsif action in ('conversation_update','rewind','turn_begin') then
   if action='turn_begin' then
     select * into g from public.pc_generations where request_id=(payload->>'request_id')::uuid and owner_id=uid;
     if found then return jsonb_build_object('duplicate',true,'generation_id',g.id); end if;
   end if;
   select * into c from public.pc_conversations where id=(payload->>'conversation_id')::uuid and owner_id=uid for update;
   if not found then raise exception 'Conversation not found'; end if;
   if c.version<>(payload->>'version')::int then raise exception 'Conversation changed on another device. Reload and try again.' using errcode='40001'; end if;
   if action='conversation_update' then
     if payload ? 'prompt_id' then
       perform 1 from public.pc_prompts where id=(payload->>'prompt_id')::uuid and owner_id=uid;
       if not found then raise exception 'Prompt not found'; end if;
     end if;
     update public.pc_conversations set prompt_id=coalesce((payload->>'prompt_id')::uuid,prompt_id),model=coalesce(payload->>'model',model),title=coalesce(nullif(left(payload->>'title',120),''),title),version=version+1,updated_at=now() where id=c.id returning * into c;
     update public.pc_generations set conversation_version=c.version where conversation_id=c.id and status in ('pending','streaming');
    return to_jsonb(c);
   elsif action='rewind' then
     select * into m from public.pc_messages where id=(payload->>'message_id')::uuid and conversation_id=c.id;
     if not found then raise exception 'Message not found'; end if;
     update public.pc_generations set status='cancelled',finished_at=now() where conversation_id=c.id and status in ('pending','streaming');
     delete from public.pc_messages where conversation_id=c.id and seq>m.seq;
     update public.pc_conversations set version=version+1,updated_at=now() where id=c.id;
     return jsonb_build_object('ok',true);
   end if;
   if exists(select 1 from public.pc_generations where conversation_id=c.id and status in ('pending','streaming')) then raise exception 'A response is already in progress.' using errcode='40001'; end if;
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
   update public.pc_conversations set model=payload->>'model',version=version+1,updated_at=now(),title=case when title='New conversation' then left(coalesce(nullif(payload->>'content',''),lastm.content,'New conversation'),70) else title end where id=c.id returning * into c;
   insert into public.pc_generations(owner_id,conversation_id,request_id,model,prompt_revision_id,conversation_version) values(uid,c.id,(payload->>'request_id')::uuid,c.model,r.id,c.version) returning * into g;
   insert into public.pc_usage(generation_id,owner_id,reserved) values(g.id,uid,reserve);
   insert into public.pc_messages(owner_id,conversation_id,seq,role,generation_id) values(uid,c.id,n,'assistant',g.id);
   return jsonb_build_object('generation_id',g.id,'version',c.version,'instructions',p.instructions,'messages',coalesce((select jsonb_agg(jsonb_build_object('role',x.role,'content',x.content) order by x.seq) from public.pc_messages x where conversation_id=c.id and seq<n and (role='user' or exists(select 1 from public.pc_generations z where z.id=x.generation_id and z.status='completed'))),'[]'));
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
   -- A portable import creates fresh IDs and retains source costs without live reconciliation.
   for item in select * from jsonb_array_elements(payload->'prompts') loop
     insert into public.pc_prompts(owner_id,title,instructions,starter,archived,version) values(uid,item->>'title',item->>'instructions',item->>'starter',(item->>'archived')::boolean,(item->>'version')::int) returning id into new_id;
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
     insert into public.pc_generations(owner_id,conversation_id,request_id,model,prompt_revision_id,conversation_version,status,imported,created_at,finished_at)
     values(uid,(mapping->>(item->>'conversation_id'))::uuid,gen_random_uuid(),item->>'model',(mapping->>(item->>'prompt_revision_id'))::uuid,0,case when item->>'status' in ('pending','streaming') then 'interrupted' else item->>'status' end,true,(item->>'created_at')::timestamptz,now()) returning id into new_id;
     mapping:=mapping||jsonb_build_object(item->>'id',new_id);
   end loop;
   for item in select * from jsonb_array_elements(payload->'usage') loop
     insert into public.pc_usage(owner_id,generation_id,cost,reserved,tokens,created_at) values(uid,(mapping->>(item->>'generation_id'))::uuid,(item->>'cost')::numeric,(item->>'reserved')::numeric,item->'tokens',(item->>'created_at')::timestamptz);
   end loop;
   for item in select * from jsonb_array_elements(payload->'messages') loop
     insert into public.pc_messages(owner_id,conversation_id,seq,role,content,generation_id,created_at) values(uid,(mapping->>(item->>'conversation_id'))::uuid,(item->>'seq')::int,item->>'role',item->>'content',(mapping->>(item->>'generation_id'))::uuid,(item->>'created_at')::timestamptz);
   end loop;
   return jsonb_build_object('ok',true);
 else raise exception 'Unknown operation';
 end if;
end $$;
revoke all on function public.pc_command(text,jsonb) from public, anon, authenticated;
grant execute on function public.pc_command(text,jsonb) to authenticated;
