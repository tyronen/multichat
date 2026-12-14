# MultiChat

A private chat app for a Mac browser or an iPhone Home Screen. It supports editable prompts, switching models within a conversation, rewinding history, and per-turn and conversation costs. Chats sync through Supabase; all model requests use OpenRouter.

See [AGENTS.md](AGENTS.md) for the codebase guide.

## Returning to the existing installation

- **App:** [multichat-topaz.vercel.app](https://multichat-topaz.vercel.app)
- **Vercel project:** `multichat` under `tyronenicholas-7726s-projects`
- **Supabase project:** `vwnoukiccjbwhfbwsypg` in `tyronen's Org`, London. API origin `https://vwnoukiccjbwhfbwsypg.supabase.co`. [Dashboard](https://supabase.com/dashboard/project/vwnoukiccjbwhfbwsypg)
- **Owner account:** `tyrone.nicholas@gmail.com`
- **Google Auth project:** `formidable-pact-464910-h9`, displayed as MultiChat ([OAuth clients](https://console.cloud.google.com/auth/clients?project=formidable-pact-464910-h9), [Audience/test users](https://console.cloud.google.com/auth/audience?project=formidable-pact-464910-h9))

Use Node.js **24.x** and run `npm ci` on a fresh checkout or after lockfile changes. Obtain existing `.env.local` values securely using [`.env.example`](.env.example) as the list of names. Reuse the configured projects, OAuth client and `AUTH_HANDOFF_SECRET`. Skip initial provisioning and [run locally](#3-run-locally).

**Localhost shares production data and spending.** The Next.js app takes its Supabase target from `.env.local`. Changing `supabase/config.toml` has no effect on that target. Chats, prompts, usage and the sign-in email quota are shared. Each browser, origin and installed PWA needs its own session.

As of **18 October 2026**, the owner is already listed as a Google test user and has confirmed mobile email sign-in. Google fixture flows and the live provider redirect passed. Full owner Google sign-in still needs confirmation.

OpenRouter requests identify the app as **MultiChat** using `X-OpenRouter-Title` and the production URL in `HTTP-Referer`, including local requests. `X-OpenRouter-App-Visibility: hidden` requests private attribution when OpenRouter first registers the app, keeping usage identifiable in your analytics without a public app listing. This header does not change an existing app’s visibility.

## Code formatting

`npm ci` installs the Husky hook. It runs lint-staged and Prettier on staged `.ts`, `.tsx`, `.mts` and `.cts` files, preserves unstaged edits in partially staged files and stops on formatting errors. VS Code format-on-save uses the same project settings with the recommended Prettier extension enabled.

Use `npm run format` to format all TypeScript or `npm run format:check` to check it. Generated Next.js files and build/test output are excluded.

## 1. Install the development environment

You need Node.js **24.x**, npm, a Supabase project, and an OpenRouter API key with available credit. Deployment additionally needs a Vercel account and CLI.

From the repository root, install dependencies and copy the example only if `.env.local` is missing.

```sh
npm ci
cp .env.example .env.local
```

Set these values in `.env.local`.

| Variable                               | Value/purpose                                                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Project API URL, such as `https://YOUR_PROJECT.supabase.co`.                                             |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key from the project's API settings; not a secret/service-role key.                 |
| `OWNER_EMAIL`                          | The single email address allowed to use the app. Must match the database configuration below.            |
| `OPENROUTER_API_KEY`                   | Server-only OpenRouter key.                                                                              |
| `AUTH_HANDOFF_SECRET`                  | Server-only random 32-byte base64url secret for mobile sign-in. Must match the database credential hash. |
| `SUPABASE_DASHBOARD_URL`               | Direct project dashboard URL, used for recovery links.                                                   |
| `MAX_TURN_USD`                         | Maximum estimated cost per turn; default `0.50`.                                                         |
| `DAILY_BUDGET_USD`                     | Daily allowance including pending reservations; default `5`.                                             |
| `MONTHLY_BUDGET_USD`                   | Monthly allowance including pending reservations; default `20`.                                          |

For a **new instance**, generate the handoff secret once, then paste it into `.env.local`:

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'
```

Use this same secret locally and in production when they share a database. Keep it private. `.env.local` and `.vercel/` are ignored by Git. Never prefix either server secret with `NEXT_PUBLIC_`; no Supabase service-role key is required by the app.

## 2. Provision Supabase

For a new instance, create an empty Supabase project and keep its database password for CLI access.

Apply the files in [supabase/migrations/](supabase/migrations/) in timestamp order. With the Supabase CLI:

```sh
npx --yes supabase login
# Once per checkout, if supabase/config.toml does not exist:
npx --yes supabase init
npx --yes supabase link --project-ref YOUR_PROJECT_REF
npx --yes supabase db push --linked --dry-run
npx --yes supabase db push --linked
```

Inspect the dry run before pushing. On an existing database, apply only missing migrations. If you apply the SQL files through Supabase's SQL editor, reconcile the migration history before using CLI pushes.

In the Supabase SQL editor, set the owner to the **same address as `OWNER_EMAIL`**:

```sql
update public.pc_config
set owner_email = 'you@example.com'
where id = true;
```

The initial migration contains the original owner's address, so this step is necessary for a different owner. Changing this address later does not transfer records between Auth user IDs.

Next, prepare the mobile sign-in credential:

```sh
node scripts/handoff-config-sql.mjs
```

Execute the printed SQL in the Supabase SQL editor. It installs only a derived credential hash, not the secret. Complete this before testing mobile sign-in. A replacement `AUTH_HANDOFF_SECRET` requires rerunning this step, updating the Vercel environment and redeploying; outstanding sign-in requests become invalid.

Keep Supabase email authentication and email confirmation enabled. Initial sign-in can create the owner's Auth user; the app API and database independently restrict access to the configured owner. Never disable RLS or email verification to get past a setup error.

### Configure Google sign-in

In [Google Auth Platform](https://console.cloud.google.com/auth/clients), create a **Web application** OAuth client for your new instance. Register your Supabase project's callback:

```text
https://YOUR_PROJECT.supabase.co/auth/v1/callback
```

Local and deployed apps using the same Supabase project share this Google callback. The server OAuth flow requires only the redirect URI.

Complete Google's Branding/Audience configuration. If the app is in Testing mode, add the owner email as a test user. Request only basic identity scopes (openid, email, profile). In Supabase **Authentication → Sign In / Providers → Google**, enable Google and save the matching client ID and secret. Keep **Skip nonce checks** and **Allow users without an email** off. The Google secret belongs only in Supabase; no extra app environment variable is required.

### Configure sign-in URLs

In Supabase **Authentication → URL Configuration**, set the Site URL to your production origin. For the existing deployment it is:

```text
https://multichat-topaz.vercel.app
```

Allow these redirects, replacing the production origin if you deploy elsewhere:

```text
https://multichat-topaz.vercel.app/auth/callback
https://multichat-topaz.vercel.app/auth/callback?attempt=*
http://127.0.0.1:3000/auth/callback
http://127.0.0.1:3000/auth/callback?attempt=*
```

The wildcard covers the random sign-in attempt query on the callback path. Do not allow wildcard hosts or unrelated paths. Use `127.0.0.1:3000` locally to match these entries. A different local origin needs its own entries.

### Email delivery and limits

Supabase's built-in email provider currently sends only to project-team addresses and allows **2 emails per hour per project**, with a default **60-second cooldown** between requests for the same user. This can block repeated setup attempts. It limits sign-in emails, not chat messages. See [email delivery restrictions](https://supabase.com/docs/guides/auth/auth-smtp) and [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits).

For delivery outside the project team or more frequent sign-ins, configure custom SMTP in Supabase using your email provider's host, port, credentials and verified sender. SMTP credentials belong in Supabase, not the app environment. This replaces the built-in sender's quota; your provider and Supabase's configured rate limits still apply. The default email contains a link. The app does not require a numeric code.

## 3. Run locally

```sh
npm run dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000) and [sign in](#sign-in-on-mac-or-iphone). Restart after environment changes.

To run a local production build instead:

```sh
npm run build
npm start
```

## 4. Deploy to Vercel

Install the Vercel CLI if needed, then sign in and link the intended project:

```sh
npm install --global vercel
vercel login
# Existing deployment:
vercel link --project multichat
```

For your own instance, use `vercel link` and choose/create your own project instead. Run from the repository root and use Node.js 24.x. The repository config selects Next.js and the London function region.

Apply the [recovery and prompt version migration](supabase/migrations/20261127111131_recovery_queries_and_prompt_versions.sql) if missing before deploying routes that use its charge lookup and title-context commands.

Upload the environment and deploy.

```sh
node scripts/configure-vercel.mjs
vercel deploy --prod
```

For later deployments, check that the CLI is linked to the intended project and run the relevant checks before `vercel deploy --prod`. Rerun `configure-vercel.mjs` when environment values change.

The script reads the allowlisted variables from `.env.local`, passes them to the CLI through stdin and targets **Production**. It prints only variable names and marks the OpenRouter key and handoff secret sensitive. Fill every variable in the example.

Once you know the production URL, ensure the Supabase Site URL and callbacks match it. Changing a domain requires updating those settings. Environment changes require another deployment to take effect. Keep preview deployments isolated from production secrets and data.

Check the deployment:

```sh
# Defaults to the existing MultiChat URL:
node scripts/check-deployment.mjs
# Or check your own deployment:
node scripts/check-deployment.mjs https://YOUR_APP.vercel.app
```

This checks public routes, basic configuration presence and rejection of unauthenticated/cross-origin operations. It sends no owner emails or paid model calls. A successful check does not prove email delivery, database access or model generation; finish with one owner sign-in and a short chat.

## 5. Install and use the app

### iPhone Home Screen

1. Open the deployed URL in Safari.
2. Choose **Share → Add to Home Screen** and enable **Open as Web App** if offered.
3. Launch MultiChat from its Home Screen icon and sign in there. The installed app has its own sign-in context.

### Sign in on Mac or iPhone

Choose **Continue with Google**, select the owner's Google account in the window that opens, then tap **Approve sign-in**. Return to the original app or its Home Screen icon to finish. If the browser blocks a new window, sign-in continues in the same window; **Open MultiChat** returns to the app after approval. This sends no email. Other Google accounts cannot access the app.

Email remains available as a fallback:

1. Enter the configured owner email in MultiChat and choose **Send sign-in email**.
2. Open the newest email link. Gmail's in-app browser is fine.
3. Tap **Approve sign-in** on the page that opens, only if you requested it.
4. Return to the original MultiChat window or iPhone Home Screen app. It signs in automatically; **Check sign-in** can check again.

The request lasts ten minutes and survives an app reload. The email browser only handles approval. If automatic sign-in fails, **Having trouble?** accepts the original link or a code if your email template supplies one.

### Conversations and models

Choose a prompt, write a message and tap **Send**. On Mac, use **⌘ Enter** or **Ctrl Enter**. **New conversation** starts a separate chat. Changing the model in the composer affects the next response and preserves attribution on older responses.

The **Reasoning** dropdown starts at the least supported option. Optional reasoning can be disabled. Your choice applies to upcoming responses and regenerations until you switch models or reload.

New chats default to the cheapest model by the picker's blended estimate. The allowlist lives in [models.txt](models.txt); `npm run models:generate`, which also runs during `npm run build`, fetches each model's current OpenRouter metadata into [lib/models.generated.ts](lib/models.generated.ts). Pricing helpers and reasoning rules stay in [lib/models.ts](lib/models.ts).

The picker sorts by estimated USD per million **input and output tokens combined**, assuming a **3.48:1 input/output ratio** and **53.9% input cache hit rate**. It uses base advertised rates from the catalogue fetched at build time and excludes tool and cache-write fees. Preflight checks current pricing and capacity. [OpenRouter model catalogue](https://openrouter.ai/api/v1/models)

Chat models can search the web and read URLs through OpenRouter, using the app's existing API key. OpenRouter bounds results and fetched text when the engine supports those controls. [Web Search](https://openrouter.ai/docs/guides/features/server-tools/web-search) · [Web Fetch](https://openrouter.ai/docs/guides/features/server-tools/web-fetch)

MultiChat can generate one title after the first completed exchange, using only excerpts of that exchange. It counts toward budgets and appears as **Chat title** in usage. If the request fails or is skipped, the opening message supplies the title at no model cost. A later completed answer can fill older placeholder titles.

Responses render LaTeX maths with KaTeX. Use `$…$` or `\(…\)` inline and `$$…$$` (on separate lines) or `\[…\]` for display equations. Code stays literal, unsupported expressions remain readable as source, and wide equations scroll on mobile.

### Edit prompts

In **Prompt library**, **Base** holds the instructions prepended to every conversation, followed by
that conversation's prompt. Saving Base affects the next turn of all conversations. Its name,
starter, and archive state are fixed; empty instructions turns it off. Select **New prompt** or
open an existing prompt to edit chat prompts. Saving affects the **next turn of every linked
conversation**. In-flight responses retain their original instructions.

The starter message is prefilled for new chats. To restore earlier text, use **Version history → Load revision**, then **Save prompt**. Duplication creates an independent prompt. Archiving hides the prompt from new-chat choices and preserves existing conversations.

### Rewind or regenerate

On an assistant response, choose **Regenerate this response** and confirm. It discards that response and everything after it, then generates a new response using the currently selected model and reasoning. Spending already incurred stays in the totals.

To revise a user message, stop any active response and choose **Edit message**, then **Save changes**. Saving discards that message's later turns and immediately regenerates the assistant response with the selected model and reasoning, while retaining incurred costs. If another device changes the conversation before you save, the app rejects the edit and keeps your draft available to copy.

Use **Stop response** to interrupt generation. Locking the phone, closing the app or losing connectivity can also interrupt it. Reopen the chat to retrieve saved text. Background completion is not guaranteed, and the app never silently repeats a paid call.

### Costs, backups and settings

Every assistant turn shows its charge and cumulative conversation cost in USD. Totals include OpenRouter model and web-tool charges and exclude hosting and credit-purchase fees. Use **Settings & usage → Refresh costs** to check pending charges. Reservations can block new turns until costs resolve.

Budgets use UTC days and months. Adjust the limits in the environment and redeploy. Database ceilings are $50/day, $500/month and 12 generation starts/minute. Preflight rejects turns whose estimated maximum exceeds the per-turn limit and keeps history intact. OpenRouter stops the tool loop after four steps or when reported spending reaches the turn estimate. It can still execute pending tools and generate a final answer, so actual charges can exceed the estimate and reservation. The reported charge counts toward later budget checks.

In **Settings & usage**, change text size, inspect usage, export a JSON backup or import one. Imports replace all existing prompts, conversations, generations, messages, and usage with the backup contents; imported historical costs count toward usage and budgets. Older backups without a Base prompt gain an empty one on import. The conversation header's download button exports that chat as Markdown. Use **Sign out** to end the app session.

The app server, OpenRouter and the selected model provider process chat plaintext. Chat and title requests deny model-provider data collection. Web tool backends process queries and URLs under their own policies. Chats stay out of browser storage and the offline cache. Exported backups contain private content.

## Troubleshooting

| Problem                                        | What to do                                                                                                                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| “Please wait before requesting another email”  | Check Supabase Auth logs for the hourly quota or per-user cooldown. [Email limits](#email-delivery-and-limits)                                                                                                                  |
| Google cannot sign in                          | Check the owner account, existing test-user entry, Google client, Supabase provider and callback. [Google setup](#configure-google-sign-in)                                                                                     |
| Link expired or approval did not reach the app | Return to the requesting app within ten minutes or choose **Open MultiChat** after same-window approval. Reload to get the current app. If needed, check the callbacks and handoff secret/hash before starting a fresh sign-in. |
| Approval was rejected by the browser           | Reload the approval page. For persistent failures, check the [approval form's origin handling](AGENTS.md#trace-google-and-email-sign-in).                                                                                       |
| Localhost and production show different chats  | Confirm both apps use the same Supabase project and owner, then refresh.                                                                                                                                                        |
| “This app is private”                          | Confirm the sign-in address, `OWNER_EMAIL` and `public.pc_config.owner_email` agree.                                                                                                                                            |
| Database unavailable                           | Use **Open Supabase dashboard**. If paused, resume the project, wait for it to become ready and retry. Other connectivity failures can produce the same recovery screen.                                                        |
| Costs remain pending                           | Refresh costs in Settings. Some failures never expose enough provider metadata to resolve automatically; the app keeps the reservation instead of inventing a charge.                                                           |
| Model unavailable or preflight rejected        | Choose another configured model, shorten/rewind the conversation, or review the spending limit. Check OpenRouter credits and model availability.                                                                                |
| Server configuration incomplete                | Check `.env.local` or Vercel Production variables and restart/redeploy. `/api/health` checks only basic variable presence, not all integrations.                                                                                |

## Development checks

```sh
npm test
npm run test:auth
npm run build
npm run typecheck
```

`npm run build` first runs `npm run models:generate`, which needs access to the public OpenRouter catalogue and rewrites [lib/models.generated.ts](lib/models.generated.ts) when [models.txt](models.txt) changes.

The auth harness requires Google Chrome and starts a local fixture server on port **3001**. It covers email handoff, Google popup and same-window return, approval forms and one-time session claims, with no real emails or Google requests. Run it separately from build/typecheck because it temporarily adjusts generated Next type paths.

For UI checks, have Google Chrome installed, start `npm run dev` in another terminal, then run:

```sh
npm run test:browser
```

These tests use desktop and iPhone-sized Chrome contexts with mocked authenticated responses. They do not validate physical iPhone installation or a full live owner session. Screenshots/traces are stored under ignored `test-results/`.

For database changes, use the [SQL fixtures](AGENTS.md#checks) on a **disposable database**.

An optional live OpenRouter check is available:

```sh
node scripts/smoke-openrouter.mjs
```

This makes a **paid** request using `.env.local` to its hardcoded smoke-test model, outside the app's model selector and conversation ledger. Do not use it as a routine documentation/UI check or send automatic sign-in emails for testing.
