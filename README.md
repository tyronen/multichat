# MultiChat

A private chat app for a Mac browser or an iPhone Home Screen. It supports editable prompts, switching models within a conversation, rewinding history, and per-turn and conversation costs. Chats sync through Supabase; all model requests use OpenRouter.

Responses render LaTeX maths with KaTeX: `$…$` or `\(…\)` for inline maths, and `$$…$$` (on separate lines) or `\[…\]` for display equations. Code examples remain literal; wide display equations scroll horizontally on mobile. Invalid or unsupported expressions remain readable as source.

- **App:** [multichat-topaz.vercel.app](https://multichat-topaz.vercel.app)
- **Vercel project:** `multichat`
- **Supabase project:** `vwnoukiccjbwhfbwsypg` ([dashboard](https://supabase.com/dashboard/project/vwnoukiccjbwhfbwsypg))
- **Owner account:** `tyrone.nicholas@gmail.com`
- **Google Auth project:** `formidable-pact-464910-h9`, displayed as MultiChat ([OAuth clients](https://console.cloud.google.com/auth/clients?project=formidable-pact-464910-h9), [Audience/test users](https://console.cloud.google.com/auth/audience?project=formidable-pact-464910-h9))
- **Codebase guide:** [AGENTS.md](AGENTS.md)

The existing production database and sign-in settings are already provisioned. For local development against that project, use its existing environment values and handoff secret. Do not generate a replacement secret or reapply the initial schema. The fresh-install steps below also cover deploying your own instance.

## Returning to the existing installation

Use Node.js **24.x**. From the repository root, inspect `git status --short` to see work already in progress. Run `npm ci` on a fresh checkout or after dependency/lockfile changes. With the existing `.env.local` in place, start the app:

```sh
npm run dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000), then choose **Continue with Google**. Each browser, origin and installed PWA needs its own session. Refresh/reopen an older app window to load the current login screen; sign out first if you want to test another sign-in method.

**Localhost and production currently use the same database.** The same owner account sees the same chats, prompt library and spending history in both. Edits, rewinds, imports and model calls made locally affect those real records and costs. There is no separate development database for the normal app. The Google/email configuration and email quota are shared too.

`npm run dev` uses the Supabase URL in `.env.local`. A `supabase/config.toml` file does not change that connection. Automated auth tests explicitly use a fake backend; SQL tests require a disposable database.

If `.env.local` is missing, obtain the existing values securely and use `.env.example` as a list of required names. The OpenRouter key and handoff secret are not in Git. Copying the example alone will not reconnect an existing installation. The handoff secret must match the database hash and the production environment. Google's OAuth client secret is already managed in Supabase, not in `.env.local`.

As of **18 October 2026**, Google sign-in and the email fallback are deployed, and the owner has confirmed that their Google account is already on the app's test-user list. Mobile email sign-in has been confirmed by the owner. Automated Google popup/same-window flows and the live provider redirect have been checked; a completed real Google login still needs owner confirmation. Future sessions should preserve this distinction rather than repeat initial provisioning.

OpenRouter requests identify the app as **MultiChat** using `X-OpenRouter-Title` and the production URL in `HTTP-Referer`, including local requests. `X-OpenRouter-App-Visibility: hidden` requests private attribution when OpenRouter first registers the app, keeping usage identifiable in your analytics without a public app listing. This header does not change an existing app’s visibility.

## Code formatting

`npm ci` (or `npm install`) enables the Git pre-commit hook. Each commit formats staged TypeScript files (`.ts`, `.tsx`, `.mts` and `.cts`) with Prettier and includes the formatting in the commit. Partially staged files keep their unstaged edits separate. A formatting error stops the commit; fix the reported file and commit again.

In VS Code, install the recommended **Prettier - Code formatter** extension (`esbenp.prettier-vscode`) and trust this project. TypeScript formats on save using the same local Prettier version and project rules as the hook: double quotes, semicolons and 100-column wrapping.

Run `npm run format` to format all TypeScript, or `npm run format:check` to check it without changes. Existing files adopt formatting when saved or committed unless you run the full formatting command. Generated Next.js files and build/test output are excluded.

## 1. Install the development environment

You need Node.js **24.x**, npm, a Supabase project, and an OpenRouter API key with available credit. Deployment additionally needs a Vercel account and CLI.

From the repository root:

```sh
npm ci
cp .env.example .env.local
```

Copy the example only when `.env.local` does not already exist. Edit `.env.local` with your own values:

| Variable | Value/purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Project API URL, such as `https://YOUR_PROJECT.supabase.co`. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key from the project's API settings; not a secret/service-role key. |
| `OWNER_EMAIL` | The single email address allowed to use the app. Must match the database configuration below. |
| `OPENROUTER_API_KEY` | Server-only OpenRouter key. |
| `AUTH_HANDOFF_SECRET` | Server-only random 32-byte base64url secret for mobile sign-in. Must match the database credential hash. |
| `SUPABASE_DASHBOARD_URL` | Direct project dashboard URL, used for recovery links. |
| `MAX_TURN_USD` | Maximum estimated cost per turn; default `0.50`. |
| `DAILY_BUDGET_USD` | Daily allowance including pending reservations; default `5`. |
| `MONTHLY_BUDGET_USD` | Monthly allowance including pending reservations; default `20`. |

For a **new instance**, generate the handoff secret once, then paste it into `.env.local`:

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'
```

Use this same secret locally and in production when they share a database. Keep it private. `.env.local` and `.vercel/` are ignored by Git. Never prefix either server secret with `NEXT_PUBLIC_`; no Supabase service-role key is required by the app.

## 2. Provision Supabase

Skip initial provisioning for the existing MultiChat project. For a new instance, create an empty Supabase project and keep its database password for CLI access.

Apply the files in [supabase/migrations/](supabase/migrations/) in timestamp order. With the Supabase CLI:

```sh
npx --yes supabase login
# Once per checkout, if supabase/config.toml does not exist:
npx --yes supabase init
npx --yes supabase link --project-ref YOUR_PROJECT_REF
npx --yes supabase db push --linked --dry-run
npx --yes supabase db push --linked
```

Inspect the dry run before pushing. On an existing database, apply only migrations missing from its history. The initial `commonplace` filename is historical; do not rename it. Alternatively, execute the SQL files in order through Supabase's SQL editor; this does not register CLI migration history, so reconcile that history before later using CLI pushes.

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

For the existing installation, the Google client and Supabase provider are already configured; reuse the project linked above. For a new instance, Google sign-in avoids the email quota. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), select/create a project and create a **Web application** OAuth client. Register the Supabase project's callback, such as:

```text
https://vwnoukiccjbwhfbwsypg.supabase.co/auth/v1/callback
```

This is Google's redirect back to Supabase, distinct from the app callbacks below. A local Next.js app using the same hosted Supabase project uses this same Google callback. JavaScript origins are not needed for this server OAuth flow; if you also configure them, use the actual origins (`https://multichat-topaz.vercel.app` and `http://127.0.0.1:3000`).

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

Open [127.0.0.1:3000](http://127.0.0.1:3000). The frontend runs locally but uses the Supabase project configured in `.env.local`; sharing production configuration means using real production chats. Restart the server after environment changes.

Changing local TypeScript/CSS updates the local app; production code changes only after a Vercel deployment. Changes to shared database records appear in both apps when they refresh.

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

Upload the environment and deploy:

```sh
node scripts/configure-vercel.mjs
vercel deploy --prod
```

For later code-only deployments, run the relevant checks and `vercel deploy --prod` from the already-linked project. Rerun `configure-vercel.mjs` when environment values change, not on every session. Verify the CLI is linked to `multichat` under `tyronenicholas-7726s-projects`; do not create another project for an ordinary update.

For the recovery and prompt version update, apply [the migration](supabase/migrations/20261127111131_recovery_queries_and_prompt_versions.sql) before deploying. The updated app uses its charge lookup and title-context commands.

The configuration script reads `.env.local`, uploads only the allowlisted app variables to **Production**, and marks the OpenRouter key and handoff secret sensitive. It passes values through stdin and prints variable names only. Fill every variable in the example, including the handoff secret. It does not configure Preview/Development or upload unrelated Vercel credentials.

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

The request lasts ten minutes and survives an app reload. The email browser is only used for approval; it does not receive access to your chats. If automatic sign-in fails, **Having trouble?** accepts a copied original email link, or a code if your email template supplies one. Links from before the mobile sign-in update need to be replaced with a fresh request.

### Conversations and models

Choose a prompt from the vertical list, write a message and tap Send. On Mac, **⌘ Enter** sends; **Ctrl Enter** also works. **New conversation** starts a separate chat. Select a model in the composer to change the next response; older responses keep their model attribution.

The **Reasoning** dropdown below the model lists its supported efforts from least to most. It starts at the least option and resets whenever the model changes. Models with optional reasoning include **none**; models without effort levels show **off** and **on**. Mandatory reasoning models cannot be switched off. Your selection applies to upcoming responses, including regeneration, and stays selected while you keep using the same model. This setting is held in memory and resets on page reload. Capabilities are a checked-in OpenRouter snapshot in `lib/models.ts`, checked **29 October 2026**, with the November additions and replacements checked **16 November 2026** and Gemini 3.8 Flash checked **26 November 2026**.

The configured list includes GLM Latest, GLM Flash Latest, Muse Spark 1.3, DeepSeek Pro Latest, DeepSeek Flash Latest, Kimi K3.1 Pro, MiMo v2.6 Pro, MiMo v2.6 Flash, Gemini 3.8 Flash, Gemini 4 Hydrogen, Qwen4 Max, Qwen 3.8 Flash, Claude Sonnet Latest, Muse Ember, GPT Sol Latest, GPT Terra Latest, GPT Luna Latest, and Claude Haiku Latest. New chats default to the cheapest model by the picker's blended estimate (currently GLM Flash Latest). Edit [lib/models.ts](lib/models.ts) and redeploy to change the list.

The picker is sorted by estimated USD per million **total input + output tokens**, using a **3.48:1 input/output token ratio** and **53.9% input cache hit rate**. The estimate is `(3.48 × (0.461 × input price + 0.539 × cached input price) + output price) / 4.48`. All three rates are a checked-in snapshot from OpenRouter's [model catalogue](https://openrouter.ai/api/v1/models), checked **26 November 2026**, so picker prices require no runtime fetch. The snapshot uses base advertised rates and excludes tool and cache-write fees. Actual prices and cache hits vary by provider, context and time. Runtime preflight checks live pricing and capacity, and OpenRouter's reported charges remain authoritative.

All chat models and automatic title requests use `provider.data_collection: 'deny'`. The former Contributor model and its data-collection exception have been removed.

Chat models can choose to search the web or read URLs using OpenRouter's [Web Search](https://openrouter.ai/docs/guides/features/server-tools/web-search) and [Web Fetch](https://openrouter.ai/docs/guides/features/server-tools/web-fetch) server tools. OpenRouter executes them with its default engine selection; no extra API keys are needed. The tool loop stops after four steps or when its reported spending reaches the per-turn estimate limit, then allows a final answer. Search results and fetched text are bounded where the engine supports those controls. Automatic title requests do not enable these tools.

After the first completed exchange in a new chat, MultiChat makes one short title request using `~deepseek/deepseek-v4-flash-latest` through OpenRouter. This uses only bounded excerpts of that exchange, without your system prompt. Title calls use the same budget checks, appear as **Chat title** in usage details, and count in conversation totals. If the title request fails or is skipped, the app uses a short excerpt of the opening message at no model cost. A later completed answer also repairs an older chat still called **New conversation**. Existing specific titles are preserved, and reopening does not retry the paid request.

### Edit prompts

Open **Prompt library** to browse the vertical list. **New prompt** and selecting an existing prompt open a separate editor, with a **Prompt library** back button. The editor supports saving, duplicating and archiving. Saving affects the **next turn of every linked conversation** immediately, without redeployment. An already-running response retains its original instructions. Existing messages stay unchanged.

A starter message is prefilled when starting a conversation. **Version history → Load revision** loads old text into the editor; **Save prompt** makes it current. Duplicate a prompt when you want an independent variation. Archive hides it from new-chat choices while preserving existing conversations.

### Rewind or regenerate

On a message, choose **Keep through this message** and confirm. It keeps that message and discards everything after it. To regenerate a response, rewind to its preceding user message, optionally change the model or prompt, then choose **Generate a response**. Spending already incurred stays in the totals.

To revise a previous user message, choose its pencil **Edit message** button, change the text, then choose **Save changes**. Saving keeps the revised message and all earlier history, and removes every later user and assistant message from the conversation and future model context. It preserves spending records and does not automatically request another response; choose **Generate a response** when ready. **Cancel** leaves the conversation unchanged. Stop any active response before editing. If another device changes the conversation before you save, the edit is rejected and your draft stays available to copy before reopening the editor.

Use **Stop response** to interrupt generation. Locking the phone, closing the app or losing connectivity can also interrupt it. Reopen the chat to retrieve saved text. Background completion is not guaranteed, and the app never silently repeats a paid call.

### Costs, backups and settings

Every assistant turn shows its charge and cumulative conversation cost. All amounts are USD charges reported by OpenRouter, including web tools, excluding hosting and OpenRouter credit-purchase fees. Unknown charges show **Cost pending**. **Settings & usage → Refresh costs** checks up to five eligible charges, prioritizing charges that have waited longest for a lookup. Unresolved lookups become eligible to retry after one minute. Reservations can block new turns until costs resolve.

Budgets use UTC days/months. Defaults are $0.50 estimated per turn, $5/day and $20/month; adjust the environment values and redeploy. Database ceilings are $50/day, $500/month and 12 generation starts/minute. Long conversations or expensive models may be rejected before generation because the maximum estimated response would exceed the per-turn limit. Web tool fees, repeated model steps, and retrieved content can exceed that initial estimate and its reservation. OpenRouter checks the tool-loop spending threshold between steps and may execute pending tools and generate a final answer afterward; it is not a hard dollar ceiling. Actual reported charges still count toward subsequent budget checks. History is not silently truncated.

In **Settings & usage**, change text size, inspect usage, export a JSON backup or import one. Imports create independent copies; they do not replace existing records, and imported historical costs count toward usage/budgets. The conversation header's download button exports that chat as Markdown. Use **Sign out** to end the app session.

Chats are private authenticated storage, not end-to-end encrypted: the app server, OpenRouter and selected model provider process plaintext. When a model uses web tools, search queries and requested URLs are also processed by the selected tool backend under its own data policies; the model-provider data-collection restriction does not extend to those backends. Chat content is not saved in browser storage or the service-worker cache. Offline mode shows a recovery page; it does not support chatting. Exported backups contain private content, so store them accordingly.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| “Please wait before requesting another email” | The current UI uses this message for email-related HTTP 429s. Avoid repeated requests. The built-in sender may have used its two-email hourly quota; there is also a per-user cooldown. Auth logs show which limit was hit. |
| Google cannot sign in | Use the configured owner account. Check the matching Google client/Supabase provider and callback. If Google reports a Testing/audience restriction, check the existing test-user entry before adding or recreating anything. |
| Link expired or approval did not reach the app | Return to the app that requested it, within ten minutes. Verify the callback entries and matching handoff secret/hash. Start Google sign-in again, or request a fresh email if using the fallback, respecting the email quota. |
| Approval was rejected by the browser | Reload the approval page. The app distinguishes this from expiry. Maintainers should check the approval-page referrer policy and origin validation; do not disable security checks. |
| Sign-in approved, but the app stays at login | Return to the original app or choose Open MultiChat if using the same window. Reload to get the current app. Maintainers should run the same-window auth regression and check one-time session-claim handling. |
| Localhost and production show different chats | Confirm both use the same Supabase project and the same owner identity; sessions are separate. Refresh to fetch current shared state. Do not import a backup merely to synchronise the two views. |
| “This app is private” | Confirm the sign-in address, `OWNER_EMAIL` and `public.pc_config.owner_email` agree. |
| Database unavailable | Use **Open Supabase dashboard**. If paused, resume the project, wait for it to become ready and retry. Other connectivity failures can produce the same recovery screen. |
| Costs remain pending | Refresh costs in Settings. Some failures never expose enough provider metadata to resolve automatically; the app keeps the reservation instead of inventing a charge. |
| Model unavailable or preflight rejected | Choose another configured model, shorten/rewind the conversation, or review the spending limit. Check OpenRouter credits and model availability. |
| Server configuration incomplete | Check `.env.local` or Vercel Production variables and restart/redeploy. `/api/health` checks only basic variable presence, not all integrations. |

## Development checks

```sh
npm test
npm run test:auth
npm run build
npm run typecheck
```

The auth harness requires Google Chrome, starts its own local server on port **3001**, uses a fake Supabase service and sends no real emails or Google requests. It exercises the Google button/popup, popup-blocked same-window return, PKCE redirect, actual approval forms, original-app polling and non-owner rejection in desktop and mobile-sized browser contexts. Run it separately from build/typecheck because it temporarily adjusts generated Next type paths.

For UI checks, have Google Chrome installed, start `npm run dev` in another terminal, then run:

```sh
npm run test:browser
```

These tests use desktop and iPhone-sized Chrome contexts with mocked authenticated responses. They do not validate physical iPhone installation or a full live owner session. Screenshots/traces are stored under ignored `test-results/`.

For database changes, run the applicable integration fixtures listed in [AGENTS.md](AGENTS.md#checks) through a privileged SQL session against a **disposable database** with the migrations applied. Each fixture rolls back its changes. The main database test expects its fixed owner fixture.

An optional live OpenRouter check is available:

```sh
node scripts/smoke-openrouter.mjs
```

This makes a **paid** request using `.env.local` to its hardcoded smoke-test model, outside the app's model selector and conversation ledger. Do not use it as a routine documentation/UI check or send automatic sign-in emails for testing.
