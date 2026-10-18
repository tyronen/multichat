begin;
-- This transaction uses an isolated test credential and rolls all changes back.
insert into pc_private.pc_auth_config(id,credential_hash) values(true,encode(sha256(convert_to(repeat('f',64),'UTF8')),'hex')) on conflict(id) do update set credential_hash=excluded.credential_hash;
set local role anon;
do $$ declare a text:=repeat('A',43); b text:=repeat('B',43); result jsonb;begin
 begin perform public.pc_auth_handoff('create','{}','wrong');raise exception 'Invalid server credential accepted';exception when insufficient_privilege then null;end;
 perform public.pc_auth_handoff('create',jsonb_build_object('id',a,'proof_hash',repeat('c',64),'verifier','encrypted-verifier'),repeat('f',64));
 result:=public.pc_auth_handoff('claim',jsonb_build_object('id',a,'proof_hash',repeat('c',64)),repeat('f',64));
 if result->>'status'<>'pending' then raise exception 'Pending sign-in was not retained';end if;
 perform public.pc_auth_handoff('complete',jsonb_build_object('id',a,'session','encrypted-session'),repeat('f',64));
 result:=public.pc_auth_handoff('claim',jsonb_build_object('id',a,'proof_hash',repeat('d',64)),repeat('f',64));
 if result->>'status'<>'expired' then raise exception 'Wrong browser can claim a session';end if;
 result:=public.pc_auth_handoff('claim',jsonb_build_object('id',a,'proof_hash',repeat('c',64)),repeat('f',64));
 if result->>'session'<>'encrypted-session' then raise exception 'Requesting browser cannot claim session';end if;
 result:=public.pc_auth_handoff('claim',jsonb_build_object('id',a,'proof_hash',repeat('c',64)),repeat('f',64));
 if result->>'status'<>'expired' then raise exception 'Session can be claimed twice';end if;
 perform public.pc_auth_handoff('create',jsonb_build_object('id',b,'proof_hash',repeat('c',64),'verifier','encrypted-verifier'),repeat('f',64));
 if has_table_privilege('anon','pc_private.pc_auth_attempts','SELECT') then raise exception 'Attempt storage exposed';end if;
 if has_table_privilege('anon','public.pc_messages','SELECT') or has_function_privilege('anon','public.pc_command(text,jsonb)','EXECUTE') then raise exception 'Guest access expanded to chat data';end if;
end $$;
reset role;
update pc_private.pc_auth_attempts set expires_at=now()-interval '1 second' where id=repeat('B',43);
set local role anon;
do $$ declare result jsonb;begin
 result:=public.pc_auth_handoff('claim',jsonb_build_object('id',repeat('B',43),'proof_hash',repeat('c',64)),repeat('f',64));
 if result->>'status'<>'expired' then raise exception 'Expired sign-in accepted';end if;
end $$;
reset role;
rollback;
select 'Handoff database checks passed; fixtures rolled back' as result;
