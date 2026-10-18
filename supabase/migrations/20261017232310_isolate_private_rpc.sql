-- The exposed API wrappers use caller privileges. Privileged implementation stays
-- in an unexposed schema, with an explicit owner check before accessing data.
create schema pc_private;
revoke all on schema pc_private from public, anon;
grant usage on schema pc_private to authenticated;
alter function public.pc_is_owner() set schema pc_private;
alter function public.pc_command(text,jsonb) set schema pc_private;
revoke all on function pc_private.pc_is_owner() from public, anon;
revoke all on function pc_private.pc_command(text,jsonb) from public, anon;
grant execute on function pc_private.pc_is_owner() to authenticated;
grant execute on function pc_private.pc_command(text,jsonb) to authenticated;
create function public.pc_is_owner() returns boolean language sql stable security invoker set search_path='' as $$
 select pc_private.pc_is_owner();
$$;
create function public.pc_command(action text,payload jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select pc_private.pc_command(action,payload);
$$;
revoke all on function public.pc_is_owner() from public,anon,authenticated;
revoke all on function public.pc_command(text,jsonb) from public,anon,authenticated;
grant execute on function public.pc_is_owner() to authenticated;
grant execute on function public.pc_command(text,jsonb) to authenticated;
create policy config_not_readable on public.pc_config for all to anon,authenticated using(false) with check(false);
