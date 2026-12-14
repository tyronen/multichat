# MultiChat codebase guide

MultiChat is a private, single-owner chat PWA. Vercel runs the Next.js App Router frontend and Node.js API routes. Supabase Auth and Postgres handle identity and transactional data. Server-side OpenRouter calls handle model inference and hosted web tools. Chats have no shared memory, app-executed model tools, or offline storage.

## Resume work in a new session

1. Run `git status --short`, inspect relevant changes and preserve work in progress. Check `package.json` and `package-lock.json` for installed versions.
2. Follow [Returning to the existing installation](README.md#returning-to-the-existing-installation) for project IDs and setup. Reuse the existing projects, OAuth client and handoff secret. **Localhost shares live owner data and spending.** Check the target environment without printing `.env.local`, secrets or credential-bearing URLs.
3. Use the checks below for the affected area. Distinguish local changes from deployed changes, and fixtures from real owner sign-in. Keep these guides current when changing auth, configuration, migrations or deployment.

## File map

| Area               | Entry points and responsibility                                                                                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App shell and UI   | `app/page.tsx` opens `components/chat-app.tsx` (selection, drafts and foreground refresh). Prompt library, editor and settings components live alongside it. `app/layout.tsx` and `app/globals.css` own the shell and responsive styles. `hooks/use-chat-turn.ts` consumes SSE.          |
| Response rendering | `components/markdown.tsx`: GFM and KaTeX maths, raw HTML omitted, remote images replaced with text, external links isolated. `lib/markdown-math.ts` normalizes LaTeX delimiters outside code; KaTeX CSS/fonts are bundled locally.                                                       |
| API and data       | `lib/server.ts` owns the Supabase cookie adapter, `owner()`, `command()`, origin checks, bounded JSON reads and safe errors. `app/api/data/route.ts` reads state/exports and handles mutations/imports. See `lib/types.ts` for state and `lib/validation.ts` for requests and backups.   |
| Generation API     | `app/api/turn/route.ts` authenticates and validates requests. `lib/chat-turn.ts` runs preflight, streams responses, checkpoints and persists results.                                                                                                                                    |
| OpenRouter         | `lib/openrouter.ts` handles metadata, preflight and charge lookup. `lib/openrouter-completions.ts` shares provider policy across chat and `lib/conversation-title.ts`. `lib/core.ts` handles decimal costs, display rounding, input estimates and SSE parsing.                           |
| Models             | `models.txt` is the allowlist. `scripts/generate-models.mts` (via `npm run models:generate`, run by `npm run build`) fetches OpenRouter metadata into `lib/models.generated.ts`. `lib/models.ts` owns the experimental blend ratios, default and reasoning helpers; `lib/model-spec.ts` owns shared types. Preserve the leading `~` on family aliases and check picker fixtures. |
| Authentication     | `components/login.tsx` uses `app/api/auth/` and `app/auth/`. `lib/auth/handoff.ts` coordinates RPCs, with PKCE storage in `lib/auth/pkce-client.ts` and encryption/proof in `lib/auth/handoff-crypto.ts`.                                                                                |
| Recovery           | `app/api/reconcile/route.ts` claims up to five eligible charges via `reconcile_candidates`, prioritising charges never checked, then the oldest attempts. Unresolved charges can retry after one minute. `app/api/health/route.ts` reports configuration presence and the dashboard URL. |
| PWA and hosting    | `app/manifest.ts`, `public/sw.js`, `public/offline.html` and icons cover installation and offline fallback. `next.config.ts`, `vercel.json` and `scripts/configure-vercel.mjs` control headers, runtime and deployment variables.                                                        |

## Database: read beyond the first migration

Read [migrations](supabase/migrations/) in order. The `pc_` prefix and initial `commonplace` filename are historical. The [latest local command body](supabase/migrations/20261211000000_base_prompt.sql) adds the singleton Base prompt merged into every turn, per-turn base attribution, and replace-style imports. It requires versions on prompt updates, forces the Base title/starter, rejects Base archiving and Base conversations, and rejects backups linking messages to another chat's generation. See [deployment order](README.md#4-deploy-to-vercel) before shipping dependent routes.

`public.pc_command(action, payload)` is a SECURITY INVOKER wrapper over `pc_private.pc_command`. The private command checks ownership and locks the `public.pc_config` row to serialise mutations, budget checks and prompt revisions. RLS restricts table reads to the owner. Direct client writes are denied. The anonymous handoff RPC requires a server-derived credential matching the hash in `pc_private.pc_auth_config`; attempts live in `pc_private.pc_auth_attempts`. This credential grants no chat or table access.

`state` returns all prompts (Base first), revisions, conversation summaries, generations and usage, with messages scoped to the selected conversation. `export` includes all messages. First state access seeds the Base prompt and three chat prompts when missing. SQL returns money as strings for precision. `import` wipes existing owner data and reinserts the backup with fresh IDs; older backups without Base gain an empty one.

Make database changes in new migrations. Keep applied names and versions intact and local history aligned with deployment. Check SQL behaviour, grants, RLS and the public/private wrapper after changes.

## Trace a chat turn

1. `ChatApp.send()` creates a chat as needed, then posts its ID, expected version, model, request UUID and optional user text to `/api/turn`. The route validates origin, owner and input. SQL `turn_begin` deduplicates, checks version, active chat generation and budgets, creates the messages and reserves spending. It captures the current chat and Base prompt revisions, merges them into one system message, records both revision IDs, and retains model and history. Only completed assistant turns enter future context.
2. Preflight uses metadata cached for 15 minutes, a conservative UTF-8 input estimate, context limits and maximum output cost. Rejected preflights finish the placeholder with zero model cost. Use provider price ceilings and allow fallback only within the selected model. Chat uses `openrouter:web_search`, `openrouter:web_fetch` and `stop_server_tools_when`. Actual charges can exceed the turn estimate. [Costs and limits](README.md#costs-backups-and-settings)
3. The server sends SSE `start`, `delta`, `done` or `error`. Save the provider generation ID early, checkpoint about every 1.2 seconds while chunks arrive and persist `finish` before `done`. The 275-second abort leaves time within the 300-second route limit. Stop and disconnect abort the request. Later commands can recover abandoned generations after their database lease expires. Reopening refreshes saved state and must never repeat a paid request.
4. After the first persisted answer, await one title request to `~deepseek/deepseek-v4-flash-latest` without web tools, bounded by ten seconds and the remaining turn deadline. `title_begin` reserves spending and deduplicates. `title_finish` records its charge even after rewind and applies the title only at the captured version. Title failure never fails the saved answer. `fillMissingTitle` fills a remaining placeholder from the opening message without a model call, using a version-checked update that preserves specific titles. Only `purpose=chat` generations block new chat turns.

## Trace Google and email sign-in

- `/api/auth` encrypts PKCE storage into a ten-minute attempt and sets an independent random proof in the requesting app's HttpOnly cookie. Email sends a link. Google uses `signInWithOAuth` and marks the proof with `.google` to restore pending UI on reload. It opens an isolated popup or navigates in the same window if blocked. `cancel_signin` cancels when switching methods.
- GET `/auth/callback?attempt=…&code=…` stages an encrypted approval cookie and redirects to `/auth/approve`. GET must never approve an attempt because email scanners can follow links. The approval POST exchanges the code, verifies the owner and stores the encrypted session for the original app to claim.
- Keep `Referrer-Policy: same-origin` on the credential-free approval form so native submissions send `Origin`. Keep `no-referrer` on callback URLs and reject `null` origins.
- The requesting app polls `/api/auth/handoff` and checks on foregrounding. Only its proof can claim the session once and receive HttpOnly session cookies. Keep `ChatApp`'s `loginReady` stable and share the in-flight claim through `Login`'s `claimRef` so effect restarts cannot discard a successful claim. The popup-blocked regression covers this return path.
- Cancellation and claim remove attempts, and later handoff operations clean up expired rows. The copied-link/code fallback remains in `/api/auth`. Run auth fixtures after Supabase SDK upgrades because the PKCE adapter depends on verifier storage behaviour.

`AUTH_HANDOFF_SECRET` derives separate encryption and RPC keys. The database holds only the RPC credential hash. See [Supabase setup](README.md#2-provision-supabase) for coordinated rotation and Google provider settings.

## Behaviour to preserve

- **Prompts and models.** `prompt_save` creates immutable revisions. The next turn in every linked chat picks up the new revision, while in-flight turns retain the old one. The Base prompt is a singleton `kind='base'` row: its title and starter are forced, it cannot be archived or used for conversations, and its revision is merged into every turn with per-turn attribution. Prefill starters once. Restoring a revision creates a new revision on save. Model changes affect future turns only. Keep historical attribution.
- **Reasoning.** Validate the model/option pair on new and regenerated turns. Map `none`/`off` to `reasoning.enabled: false`, `on` to `enabled: true` and effort levels to `reasoning.effort`. Keep title configuration independent and reasoning choices out of storage and backups.
- **History and concurrency.** `rewind` retains the selected message and prompt association, so regenerating an assistant response rewinds to its preceding user message and starts a fresh turn. `message_edit` replaces only a user message and starts a fresh turn immediately. Both discard later content, cancel active output, reject late writes and retain lifetime costs. Enforce expected versions and request deduplication server-side. Capture the edit version when the editor opens and preserve rejected drafts.
- **Costs.** Use `decimal.js` and Postgres numeric values. Persist OpenRouter's reported charges, including tool fees. Unknown costs stay `null` and reserve budget. Imported costs count toward usage and budgets.
- **Privacy.** Verify the owner both server-side and in SQL. Keep mutation origin checks and private/no-store responses. Keep secrets out of public variables, client bundles, logs and errors. Never commit `.env.local`, `.vercel/`, generated builds or test artifacts. Chat and title requests must use `data_collection: 'deny'`; keep the former Muse Spark 1.3 Contributor exception removed. Tool backends have their own policies.
- **PWA.** Cache only icons and the offline page. Never cache API/auth responses or personalised HTML, or store chats or drafts in the browser. Font size persists locally and the URL remembers the selected chat. Regenerate raster icons with `scripts/generate-icons.mjs`.

## Checks

See [formatting](README.md#code-formatting) and [development checks](README.md#development-checks) for commands and fixture setup. Keep formatting options in `.prettierrc.json` and let lint-staged preserve partial staging. Never stage unrelated files or format the whole tree in the commit hook.

- Use `npm test` for logic, `npm run typecheck` or `npm run build` for TypeScript, `npm run test:browser` for UI and picker changes, and `npm run test:auth` for auth. Run the auth harness separately from typecheck/build. Never send automatic test sign-in emails.
- Run applicable SQL fixtures in a privileged session on a **disposable database** with migrations applied. [Database](tests/database.sql), [conversation titles](tests/conversation-titles.sql), [auth handoff](tests/auth-handoff.sql), [message edits](tests/message-edits.sql) and [recovery queries](tests/recovery-queries.sql) roll back their changes. The main fixture expects its fixed owner.
- Documentation-only changes need link and format checks. Live sign-ins and paid model calls are outside those checks.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
