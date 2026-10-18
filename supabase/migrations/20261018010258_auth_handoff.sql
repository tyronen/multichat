-- Ephemeral, encrypted PKCE/session handoffs for independent email/PWA browsers.
-- No app tables are exposed to signed-out users. The RPC additionally requires
-- a server-only credential whose hash is installed separately.
create table pc_private.pc_auth_config (
 id boolean primary key default true check(id), credential_hash text not null check(credential_hash ~ '^[a-f0-9]{64}$')
);
create table pc_private.pc_auth_attempts (
 id text primary key check(id ~ '^[A-Za-z0-9_-]{43}$'),
 proof_hash text not null check(proof_hash ~ '^[a-f0-9]{64}$'),
 verifier text check(length(verifier)<=32768),
 session text check(length(session)<=32768),
 status text not null default 'pending' check(status in ('pending','ready')),
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '10 minutes'
);
create index on pc_private.pc_auth_attempts(expires_at);
alter table pc_private.pc_auth_config enable row level security;
alter table pc_private.pc_auth_attempts enable row level security;
revoke all on pc_private.pc_auth_config,pc_private.pc_auth_attempts from public,anon,authenticated;
create policy no_client_access on pc_private.pc_auth_config for all to anon,authenticated using(false) with check(false);
create policy no_client_access on pc_private.pc_auth_attempts for all to anon,authenticated using(false) with check(false);

create function pc_private.pc_auth_handoff(action text,payload jsonb,credential text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare attempt pc_private.pc_auth_attempts; result jsonb;
begin
 if credential is null or not exists(select 1 from pc_private.pc_auth_config where credential_hash=encode(sha256(convert_to(credential,'UTF8')),'hex')) then
  raise exception 'Handoff access denied' using errcode='42501';
 end if;
 delete from pc_private.pc_auth_attempts where expires_at<=now();
 if action='create' then
  if (select count(*) from pc_private.pc_auth_attempts)>=20 then raise exception 'Too many pending sign-ins';end if;
  insert into pc_private.pc_auth_attempts(id,proof_hash,verifier) values(payload->>'id',payload->>'proof_hash',payload->>'verifier');
  return jsonb_build_object('ok',true);
 elsif action='verifier' then
  select * into attempt from pc_private.pc_auth_attempts where id=payload->>'id';
  if not found then return jsonb_build_object('status','expired');end if;
  return jsonb_build_object('status',attempt.status,'verifier',attempt.verifier);
 elsif action='complete' then
  update pc_private.pc_auth_attempts set session=payload->>'session',verifier=null,status='ready' where id=payload->>'id' and status='pending';
  return jsonb_build_object('ok',found);
 elsif action in ('claim','cancel') then
  select * into attempt from pc_private.pc_auth_attempts where id=payload->>'id' and proof_hash=payload->>'proof_hash' for update;
  if not found then return jsonb_build_object('status','expired');end if;
  if action='cancel' then
   delete from pc_private.pc_auth_attempts where id=attempt.id;
   return jsonb_build_object('ok',true);
  end if;
  if attempt.status='pending' then return jsonb_build_object('status','pending');end if;
  result:=jsonb_build_object('status','ready','session',attempt.session);
  delete from pc_private.pc_auth_attempts where id=attempt.id;
  return result;
 else raise exception 'Unknown handoff operation';end if;
end $$;
revoke all on function pc_private.pc_auth_handoff(text,jsonb,text) from public,anon,authenticated;
grant usage on schema pc_private to anon;
grant execute on function pc_private.pc_auth_handoff(text,jsonb,text) to anon;
create function public.pc_auth_handoff(action text,payload jsonb,credential text) returns jsonb
language sql security invoker set search_path='' as $$ select pc_private.pc_auth_handoff(action,payload,credential); $$;
revoke all on function public.pc_auth_handoff(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.pc_auth_handoff(text,jsonb,text) to anon;
