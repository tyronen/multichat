# MultiChat codebase guide

MultiChat is a private, single-owner chat PWA built with Next.js App Router, React, TypeScript, Supabase Auth/Postgres, and OpenRouter. Vercel runs the frontend and Node.js API routes. All model calls go through OpenRouter; its key stays on the server. OpenRouter executes its web search/fetch server tools for chat answers. There is no shared memory, application-executed model tooling, or offline chat storage.

Use [README.md](README.md) for environment setup, provisioning, deployment, and app usage. This file explains where behaviour lives and how to investigate or change it. Read `package.json` and the lockfile for installed versions.

## Resume work in a new session

1. Read this guide and the README's **Returning to the existing installation** section. Run `git status --short` and inspect changes relevant to the task; preserve work already in progress.
2. Reuse the existing Vercel/Supabase/Google projects below. The schema and Google provider are already configured. Do not repeat fresh-install provisioning, create replacement OAuth clients, or regenerate `AUTH_HANDOFF_SECRET` merely because the chat session is new.
3. Check the target environment without printing `.env.local`, secret values or credential-bearing URLs. The current local app uses the live database. `.env.local` and `.vercel/` are not committed; a fresh checkout needs the existing configuration supplied securely.
4. Follow the file map and relevant flow below, then run checks appropriate to the change. Use `npm run test:auth` for auth work; it uses fixtures. SQL tests belong on a disposable database. Documentation-only edits need link/format checks, not live sign-ins or paid model calls.
5. Distinguish local changes from deployed changes, and automated fixtures from a real owner login. Keep these guides current when changing auth, configuration, migrations or deployment behaviour.

### Existing installation and environments

| Resource | Current target |
| --- | --- |
| Production app | `https://multichat-topaz.vercel.app` |
| Vercel | Project `multichat`, team `tyronenicholas-7726s-projects` |
| Supabase | Project `vwnoukiccjbwhfbwsypg`, `tyronen's Org`, London |
| Database/API origin | `https://vwnoukiccjbwhfbwsypg.supabase.co` |
| Owner identity | `tyrone.nicholas@gmail.com`; must match server `OWNER_EMAIL` and `public.pc_config.owner_email` |
| Google Auth Platform | Project `formidable-pact-464910-h9`, displayed as MultiChat; Web application OAuth client configured in Supabase |
| Local app | `http://127.0.0.1:3000`, started with `npm run dev` |

**Localhost and production currently share the same Supabase project and owner data.** Local prompt edits, rewinds, imports and model calls affect real records and spending. Authentication sessions are separate per origin/browser/PWA, but chats, prompts and usage are shared for the same owner identity. There is no separate development database configured for the normal Next.js app.

The app reads its database target from environment variables, not `supabase/config.toml`. That file does not switch `npm run dev` to local Supabase. The auth test harness explicitly supplies its own fake backend on port 3001. Preview deployments receive no production environment from the repository's configuration script; check actual Vercel settings before assuming a preview has access.

### Setup and validation status (18 October 2026)

- Google sign-in and the email fallback are implemented and deployed. Google is the practical default because it sends no email; the built-in email quota is shared by localhost and production.
- The Google client ID/provider/callback match. The owner has confirmed that their Google account is already listed under **Audience → Test users**. Do not treat the earlier empty-list observation as an outstanding setup task.
- The owner confirmed a successful mobile email sign-in. A completed real Google login has not yet been reported in this session history; verify that separately when needed instead of claiming the fixture tests prove it.
- Automated auth tests cover desktop/mobile-sized browser forms, separate browser contexts, Google popup and popup-blocked same-window navigation, reloads, non-owner denial and one-time session claims. Builds and public production guard checks passed. These are not physical-iPhone Google-login acceptance tests.

## Start here

1. Read `lib/types.ts` for the state returned to the client and `lib/validation.ts` for accepted requests and backups.
2. Follow `app/page.tsx` into `components/chat-app.tsx`. The app composes dedicated login, prompt library, prompt editor, and settings components. `hooks/use-chat-turn.ts` owns the client stream lifecycle.
3. Trace UI requests into `app/api/`, then through `lib/server.ts` to Supabase RPCs.
4. Read the migrations in timestamp order. Most transactional application behaviour is SQL, not TypeScript.
5. For generation behaviour, read `app/api/turn/route.ts`, `lib/openrouter.ts`, and the `turn_begin`, `checkpoint`, and `finish` branches of `pc_command` together.

## File map

| Area | Entry points and responsibility |
| --- | --- |
| App shell | `app/page.tsx`, `app/layout.tsx`, `app/globals.css`: client entry, metadata, viewport and responsive styling. |
| UI and client state | `components/chat-app.tsx` owns conversation selection, drafts and foreground refresh. `hooks/use-chat-turn.ts` consumes SSE. `components/login.tsx`, `components/prompt-library.tsx`, `components/prompt-editor.tsx` and `components/settings-view.tsx` own their screens. |
| Response rendering | `components/markdown.tsx`: GFM and KaTeX maths, raw HTML omitted, remote images replaced with text, external links isolated. `lib/markdown-math.ts` normalizes LaTeX delimiters outside code; KaTeX CSS/fonts are bundled locally. |
| API foundations | `lib/server.ts`: Supabase cookie adapter, `owner()`, `command()`, origin checks, bounded JSON reads, safe errors and no-store responses. |
| Data API | `app/api/data/route.ts`: state/export GET; validated mutations and backup import POST. |
| Generation API | `app/api/turn/route.ts` authenticates and validates requests. `lib/chat-turn.ts` runs preflight, streams responses, checkpoints and persists results. |
| OpenRouter integration | `lib/openrouter.ts` validates and caches model pricing, runs context/cost preflight and looks up charges. `lib/openrouter-completions.ts` applies the shared chat and title provider policy. |
| Accounting and streaming helpers | `lib/core.ts`: decimal costs, display rounding, conservative input estimate and SSE parsing. |
| Model configuration | `lib/models.ts`: curated allowlist, default, blended token-price estimates, context and output limits. Shared with UI and server validation. |
| Automatic chat titles | `lib/conversation-title.ts`: one bounded first-exchange title request using `~deepseek/deepseek-v4-flash-latest`, awaited after answer persistence; separate generation/usage entry and no chat message. A free opening-message excerpt replaces missing titles after completed turns, guarded by the turn version. |
| Authentication | `app/api/auth/route.ts`, `app/api/auth/handoff/route.ts`, `app/auth/`: start Google/email sign-in, approve in the provider/email browser, claim in the original app, cancel, manual fallback and logout. |
| Auth handoff implementation | `lib/auth/handoff.ts`, `lib/auth/pkce-client.ts`, `lib/auth/handoff-crypto.ts`: RPC orchestration, in-memory PKCE storage, encryption and requesting-device proof. |
| Cost recovery | `app/api/reconcile/route.ts` claims up to five eligible unknown charges per call via `reconcile_candidates`. Lookups that stay unresolved can retry after a one-minute cooldown. |
| Health/recovery | `app/api/health/route.ts`: basic configuration presence and dashboard URL; not a database, email or OpenRouter connectivity test. |
| PWA | `app/manifest.ts`, `public/sw.js`, `public/offline.html`, icons: install metadata and limited offline fallback. |
| Deployment/security | `next.config.ts`, `vercel.json`, `.env.example`, `scripts/configure-vercel.mjs`: headers, runtime settings and allowlisted production variables. |

## Database: read beyond the first migration

The `pc_` prefix and the first migration's `commonplace` filename are historical. The app is named MultiChat. Keep applied migration names/versions intact.

| Migration | What it contributes |
| --- | --- |
| `20261017230040_commonplace.sql` | Tables, indexes, RLS, owner configuration and original command implementation. |
| `20261017230718_permissions_and_selection.sql` | Replaces `pc_command`, adjusts permissions and selected-conversation behaviour. Superseded by later command migrations below. |
| `20261017232310_isolate_private_rpc.sql` | Moves privileged command/owner functions to `pc_private`; leaves public SECURITY INVOKER wrappers. |
| `20261018010258_auth_handoff.sql` | Private encrypted sign-in attempts and credential-hash configuration; separate server-credential-gated RPC. |
| `20261018105741_conversation_titles.sql` | Adds generation purpose (`chat`/`title`) and updates `pc_private.pc_command`: one title attempt per new chat, budget reservations, stale-title rejection, and independent cost reconciliation/import. |
| `20261029123107_edit_user_messages.sql` | Adds `message_edit` to atomically replace a user message and discard later history, with version checks, active-generation cancellation and retained costs. Applied to the shared Supabase database on 29 October 2026. |
| `20261127111131_recovery_queries_and_prompt_versions.sql` | Latest local `pc_private.pc_command` body. Adds fair charge lookup claims and a narrow title-context query. Requires prompt versions on update and rejects backups that link messages to another chat’s generation. Apply before deploying the routes that use these commands. |

Application records live in `public.pc_prompts`, `pc_prompt_revisions`, `pc_conversations`, `pc_messages`, `pc_generations`, and `pc_usage`. `public.pc_config` holds the owner email. The handoff tables are `pc_private.pc_auth_config` and `pc_private.pc_auth_attempts`.

The application calls `public.pc_command(action, payload)`, which delegates to `pc_private.pc_command`. That implementation checks ownership and locks the single config row to serialise short mutations, budget checks and prompt revisions. Authenticated table reads are owner-restricted by RLS; direct client writes are not granted. Handoff RPC access is separate: the anonymous role can execute it only with a server-derived credential whose hash matches private configuration. This does not grant access to chat commands or tables.

`state` includes all prompts, revisions, conversation summaries, generations and usage, but messages only for the requested conversation. `export` includes all messages. Initial state access seeds three default prompts if the owner has none. SQL returns monetary values as strings to preserve precision.

Make database changes in new migrations. Check function grants, RLS and the public/private wrapper boundary after changes; changing only the TypeScript validation does not change SQL behaviour. Keep local migration history aligned with the deployed database.

## Trace a chat turn

1. `ChatApp.send()` creates a conversation if necessary, then posts its ID, expected version, model, request UUID and optional new user text to `/api/turn`.
2. The route checks origin, owner, input and model allowlist. SQL `turn_begin` deduplicates the request, checks versions, one-active-generation and budgets, saves the user/assistant placeholder, and reserves spending.
3. SQL loads the conversation's current prompt revision and retained history. Only completed assistant turns enter future model context. The generation records its prompt revision and selected model.
4. OpenRouter preflight checks current metadata (cached for 15 minutes), conservative UTF-8 input size, context capacity and maximum configured output cost. A rejected preflight finishes the placeholder as failed with zero model cost.
5. The server calls OpenRouter with the selected model, provider price ceilings and data-collection restrictions. Chat requests enable `openrouter:web_search` and `openrouter:web_fetch` with automatic engine selection, per-tool use/content limits, and `stop_server_tools_when` conditions for four steps or the configured turn estimate. OpenRouter executes tools and may make a final model call after a stop condition; these are loop stopping rules, not a hard dollar cap. The initial preflight/reservation does not bound retrieved context, repeated inference, or tool fees. Persist OpenRouter's reported usage/cost, including tool charges, and keep unknown charges pending. Tool backends have their own data policies; `provider.data_collection` restricts inference providers only. Title requests do not enable web tools. Provider fallback within that model is allowed; fallback to another model is not.
6. The route emits SSE `start`, `delta`, `done` or `error` events, saves the provider generation ID early, and checkpoints partial output about every 1.2 seconds while chunks arrive.
7. Final persistence precedes `done`. After the first completed exchange, a title call is awaited with a ten-second timeout and the remaining turn deadline. `title_begin` reserves spending and deduplicates; `title_finish` saves its charge even after rewind, but only applies the title if the conversation version still matches. Title failures do not fail the saved answer. After completed answers, `fillMissingTitle` replaces a remaining placeholder with an opening-message excerpt through the existing version-checked update; it preserves specific titles and concurrent edits/rewinds, and makes no model call. Only `purpose=chat` generations block chat turns in SQL/UI. A 275-second abort leaves time within the route's 300-second limit. Disconnects and Stop abort the request; a database lease lets later commands recover abandoned generations.

There are no durable background jobs or WebSockets. Reopening refreshes saved state; it must not automatically repeat a paid request.

## Trace Google and email sign-in

Google authentication or an email link may open in another browser while the user started in an installed PWA. Those browsers need not share cookies. Both methods use the same encrypted handoff and require an explicit approval before the original app can claim a session.

- `/api/auth` prepares PKCE storage, encrypts it into a ten-minute database attempt, sends the email and sets a separate random proof in the requesting app's HttpOnly cookie.
- Its `google` action instead calls `signInWithOAuth`, returns a Supabase authorization URL and marks the proof cookie with `.google` so pending UI survives reloads. The client opens an isolated provider window, with same-window navigation if popups are blocked. No email is sent. `cancel_signin` cancels the pending attempt when switching methods.
- GET `/auth/callback?attempt=…&code=…` stages an encrypted approval cookie in the provider/email browser, then redirects to `/auth/approve`. GET alone must never approve the original app; email scanners may visit links.
- The user posts **Approve sign-in**. The server exchanges the code using the saved verifier, verifies the owner and stores the encrypted session. This callback does not issue a chat session; the requesting app must claim it.
- The credential-free approval page uses `Referrer-Policy: same-origin` so native form submissions retain their `Origin` header. Callback URLs keep `no-referrer`. Do not set `no-referrer` on the approval form page or relax the origin check to accept `null`.
- The original app polls `/api/auth/handoff` and checks on foregrounding. Only its proof can claim the session, once. The server sets normal HttpOnly session cookies there.
- Keep `ChatApp`'s `loginReady` callback stable and share an in-flight claim through `Login`'s `claimRef`. Effect restarts must not consume a one-time session twice or discard its successful result. This previously broke the return from same-window Google sign-in; the popup-blocked regression covers it. **Open MultiChat** on the completion page supports that return path.
- Google client credentials live in Supabase's provider configuration, not the app environment. Only the configured owner email can finish either method; other Google accounts are rejected before a session is saved. Keep Google nonce validation enabled and request only basic identity scopes.
- Expiry, cancellation and claim remove attempts; expired rows are also cleaned on subsequent handoff operations. The manual copied-link/code fallback remains in `/api/auth`.

`AUTH_HANDOFF_SECRET` derives separate encryption and RPC keys. The database holds only the RPC credential hash. Changing that secret requires updating the database hash and deployed environment together. The PKCE storage adapter depends on the pinned Supabase SDK's verifier-storage behaviour; run the handoff tests after SDK upgrades.

## Behaviour to preserve

- **Live prompts:** saving creates an immutable revision; the next turn in every linked conversation uses it. In-flight turns retain their captured revision. A starter message is prefilled once, not injected repeatedly. Restoring a revision means loading it and saving a new version.
- **Switching models:** the choice applies to the next turn; historical model attribution remains. Picker labels/order use checked-in input, cached-input and output prices weighted by a 3.48:1 input/output token ratio and 53.9% input cache hit rate, per million total tokens. New chats default to the cheapest model in that order. Preflight uses fetched metadata. Preserve OpenRouter's leading `~` on family aliases.
- **Reasoning:** `lib/models.ts` holds the effort and mandatory-reasoning snapshot. The composer lists efforts ascending, prepends `none` for optional reasoning, and uses `off`/`on` when effort levels are unavailable. Changing models resets to the least option; an explicit choice persists in memory while the model stays the same. The turn route validates the model/option combination and maps `none`/`off` to `reasoning.enabled: false`, `on` to `enabled: true`, and efforts to `reasoning.effort`. This applies to normal and regenerated chat turns; title configuration is independent. Reasoning selections are not stored in the database or backups.
- **Rewind:** retain the selected message and remove later content, invalidate active output and reject late writes. Keep generation/usage records and lifetime spending. Rewind does not restore an old prompt.
- **Message editing:** only user messages can be edited. `message_edit` replaces the selected message and removes all later user/assistant messages in one transaction, using rewind's version checks and cancellation safeguards. Earlier history and lifetime costs remain. The UI captures the conversation version when editing starts, preserves a rejected draft and waits for an explicit response request after saving.
- **Costs:** OpenRouter's reported charge is authoritative. Unknown cost is `null`/pending, not zero. Use `decimal.js` and Postgres numeric values. Pending costs reserve budget; imported historical costs count too.
- **Concurrency:** expected versions reject stale edits; request IDs deduplicate starts. Do not replace these with client-only checks.
- **Privacy:** authenticate the owner server-side and in SQL. No service-role key is needed by the running app. Keep secrets out of public variables, client bundles, logs and errors. Keep mutation origin checks and private/no-store responses.
- **Provider data collection:** all chat models and title requests use `data_collection: 'deny'`. Muse Spark 1.3 Contributor and its former exact-model exception were removed on 16 November 2026; do not reintroduce or broaden that exception.
- **PWA:** the service worker caches only icons and the offline page. API/auth responses and personalised HTML are never cached. Chats/drafts are not persisted in browser storage; font size is. A selected chat is remembered in the URL.

## Where to investigate

| Symptom/change | Follow this path |
| --- | --- |
| Layout, composer, navigation or settings | Local components in `components/chat-app.tsx` → `app/globals.css`. |
| Add/reorder a model | `lib/models.ts` → validation/preflight → selector and model fixtures in tests. Check IDs/prices against OpenRouter before changing the snapshot. |
| Prompt edit not affecting a turn | `PromptLibrary` save/version → data route → SQL `prompt_save` and `turn_begin` → recorded revision. |
| Missing or late streamed output | Turn route → `lib/chat-turn.ts` → OpenRouter SSE → SQL checkpoint/finish status/version checks → client refresh. |
| Cost pending or budget rejection | `pc_usage` reservation → turn usage/provider ID → reconcile route → UTC budget checks in SQL. |
| Mobile login or expired link | Login polling → auth routes → handoff RPC/key hash/cookies → Supabase Auth logs and callback allowlist. |
| Google provider or client configuration | Existing Google Auth Platform project → matching Supabase Google provider. Google redirects to Supabase `/auth/v1/callback`; Supabase redirects to the app `/auth/callback`. Credentials stay in Supabase. |
| Approval succeeds but the app stays logged out | Stable `loginReady`/shared `claimRef` → one-time claim result → app state refresh. Check the same-window auth regression before changing database expiry or weakening origin checks. |
| Email rate limit | Supabase Auth logs distinguish email quota from per-user cooldown. The current app shows a generic wait message for HTTP 429; it does not know the exact reset time. |
| Recovery screen/configuration | Health route and `lib/server.ts` errors → actual Supabase availability. Health's `configured` flag does not prove integrations work. |

## Validation and tools

### Formatting and commit hooks

Prettier is pinned in `devDependencies`. `.prettierrc.json` is the shared editor/CLI configuration: double quotes, semicolons and 100-column wrapping. `.vscode/settings.json` enables the recommended Prettier extension and format-on-save for TypeScript/TSX; keep formatting options in the shared config. `.prettierignore` excludes generated Next.js files and build/test output.

The npm `prepare` lifecycle installs Husky's `.husky/pre-commit` hook, which runs local lint-staged to format staged `.ts`, `.tsx`, `.mts` and `.cts` files at any depth. lint-staged handles restaging and partially staged edits; do not replace it with `git add .` or format the entire working tree during commits. `npm run format` and `npm run format:check` cover all TypeScript. Existing files adopt the style when saved or committed; adding the hook does not require a full formatting sweep. Formatting does not replace the checks below.

### Checks

Run from the repository root. Setup and full command instructions are in the README.

| Check | Purpose and boundary |
| --- | --- |
| `npm test` | Pure accounting/SSE/validation helpers, handoff crypto and pinned-SDK PKCE behaviour. No live calls. |
| `npm run test:auth` | Actual Next auth routes against a local Supabase fixture, independent email/PWA cookies, real Chrome desktop/mobile-sized approval forms, Google popup and popup-blocked same-window PKCE flows, browser-generated Origin, null/foreign-origin and non-owner rejection, claim proof, replay, logout and expiry. Requires Google Chrome; starts port 3001 and uses `.next-handoff-test/`; sends no emails or Google requests. |
| `npm run typecheck` / `npm run build` | Type and production-build checks. Run sequentially with the auth harness, which temporarily adjusts generated Next type paths and restores them. |
| `npm run test:browser` | Desktop and iPhone-sized Chrome UI tests; requires a separately running app on port 3000. Authenticated data/streams are mocked; unauthenticated API guards are real. Not physical-iPhone validation. |
| `tests/database.sql`, `tests/conversation-titles.sql`, `tests/auth-handoff.sql`, `tests/message-edits.sql`, `tests/recovery-queries.sql` | SQL integration checks in rolled-back transactions using privileged access. Use a disposable database. These cover owner access, retained model context, version checks, cancellation, late writes, costs, retry eligibility, title context and backup references. |
| `node scripts/check-deployment.mjs [URL]` | Public route/config-presence and unauthenticated/origin rejection checks; no owner emails or paid calls. Not a complete integration health check. |
| `node scripts/smoke-openrouter.mjs` | Optional live, paid request to a hardcoded smoke-test model outside the chat allowlist and accounting ledger. |

Do not send automatic test sign-in emails to the owner. Use the fixtures for auth development; the built-in email quota is very small. A full real-owner login → database → model acceptance check and actual iPhone behaviour require separate validation.

Other helpers: `scripts/configure-vercel.mjs` uploads allowlisted production environment variables through stdin; `scripts/handoff-config-sql.mjs` prints only the derived credential-hash SQL; `scripts/generate-icons.mjs` regenerates raster icons from the SVG. Never commit `.env.local`, `.vercel/`, generated builds or test artifacts.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
