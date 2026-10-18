// Print only the derived RPC credential hash for privileged database setup.
import {readFile} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {handoffCredential,proofHash} from '../lib/auth-handoff-crypto.ts';
const env=parseEnv(await readFile('.env.local','utf8'));
if(!env.AUTH_HANDOFF_SECRET)throw new Error('Set AUTH_HANDOFF_SECRET first.');
const hash=proofHash(handoffCredential(env.AUTH_HANDOFF_SECRET));
console.log(`insert into pc_private.pc_auth_config(id,credential_hash) values(true,'${hash}') on conflict(id) do update set credential_hash=excluded.credential_hash;`);
