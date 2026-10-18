# MultiChat

A private chat app for a Mac browser or an iPhone Home Screen. It supports editable prompts, switching models within a conversation, rewinding history, and per-turn and conversation costs. Chats sync through Supabase; all model requests use OpenRouter.

- **App:** [multichat-topaz.vercel.app](https://multichat-topaz.vercel.app)
- **Vercel project:** `multichat`
- **Supabase project:** `vwnoukiccjbwhfbwsypg` ([dashboard](https://supabase.com/dashboard/project/vwnoukiccjbwhfbwsypg))
- **Codebase guide:** [AGENTS.md](AGENTS.md)

The existing production database and sign-in settings are already provisioned. For local development against that project, use its existing environment values and handoff secret. Do not generate a replacement secret or reapply the initial schema. The fresh-install steps below also cover deploying your own instance.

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

1. Enter the configured owner email in MultiChat and choose **Send sign-in email**.
2. Open the newest email link. Gmail's in-app browser is fine.
3. Tap **Approve sign-in** on the page that opens, only if you requested it.
4. Return to the original MultiChat window or iPhone Home Screen app. It signs in automatically; **Check sign-in** can check again.

The request lasts ten minutes and survives an app reload. The email browser is only used for approval; it does not receive access to your chats. If automatic sign-in fails, **Having trouble?** accepts a copied original email link, or a code if your email template supplies one. Links from before the mobile sign-in update need to be replaced with a fresh request.

### Conversations and models

Choose a prompt card, write a message and tap Send. On Mac, **⌘ Enter** sends; **Ctrl Enter** also works. **New conversation** starts a separate chat. Select a model in the composer to change the next response; older responses keep their model attribution.

The configured list is GLM Latest, DeepSeek Pro Latest, Kimi K3, MiMo v2.6 Pro, Qwen 3.8 Max 0902, Claude Sonnet Latest, and Muse Wonder. GLM is the default. Edit [lib/models.ts](lib/models.ts) and redeploy to change the list. Input-price labels/order are a checked-in snapshot; runtime preflight checks fetched pricing and capacity.

### Edit prompts

Open **Prompt library** to create, edit, duplicate or archive a prompt. Saving affects the **next turn of every linked conversation** immediately, without redeployment. An already-running response retains its original instructions. Existing messages stay unchanged.

A starter message is prefilled when starting a conversation. **Version history → Load revision** loads old text into the editor; **Save prompt** makes it current. Duplicate a prompt when you want an independent variation. Archive hides it from new-chat choices while preserving existing conversations.

### Rewind or regenerate

On a message, choose **Keep through this message** and confirm. It keeps that message and discards everything after it. To regenerate a response, rewind to its preceding user message, optionally change the model or prompt, then choose **Generate a response**. Spending already incurred stays in the totals.

Use **Stop response** to interrupt generation. Locking the phone, closing the app or losing connectivity can also interrupt it. Reopen the chat to retrieve saved text. Background completion is not guaranteed, and the app never silently repeats a paid call.

### Costs, backups and settings

Every assistant turn shows its charge and cumulative conversation cost. All amounts are USD model charges, excluding hosting and OpenRouter credit-purchase fees. Unknown charges show **Cost pending**; **Settings & usage → Refresh costs** retries lookup. Reservations can block new turns until costs resolve.

Budgets use UTC days/months. Defaults are $0.50 per turn, $5/day and $20/month; adjust the environment values and redeploy. Database ceilings are $50/day, $500/month and 12 generation starts/minute. Long conversations or expensive models may be rejected before generation because the maximum estimated response would exceed the per-turn limit. History is not silently truncated.

In **Settings & usage**, change text size, inspect usage, export a JSON backup or import one. Imports create independent copies; they do not replace existing records, and imported historical costs count toward usage/budgets. The conversation header's download button exports that chat as Markdown. Use **Sign out** to end the app session.

Chats are private authenticated storage, not end-to-end encrypted: the app server, OpenRouter and selected model provider process plaintext. Chat content is not saved in browser storage or the service-worker cache. Offline mode shows a recovery page; it does not support chatting. Exported backups contain private content, so store them accordingly.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| “Please wait before requesting another email” | The current UI uses this message for email-related HTTP 429s. Avoid repeated requests. The built-in sender may have used its two-email hourly quota; there is also a per-user cooldown. Auth logs show which limit was hit. |
| Link expired or approval did not reach the app | Return to the app that requested it, within ten minutes. Verify the callback entries and matching handoff secret/hash. Request a fresh email when necessary, respecting the email quota. |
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

The auth harness requires Google Chrome, starts its own local server on port **3001**, uses a fake Supabase service and sends no real emails. It submits the actual approval form in desktop and mobile-sized browser contexts, including browser-generated headers. Run it separately from build/typecheck because it temporarily adjusts generated Next type paths.

For UI checks, have Google Chrome installed, start `npm run dev` in another terminal, then run:

```sh
npm run test:browser
```

These tests use desktop and iPhone-sized Chrome contexts with mocked authenticated responses. They do not validate physical iPhone installation or a full live owner session. Screenshots/traces are stored under ignored `test-results/`.

For database changes, run [tests/database.sql](tests/database.sql) and [tests/auth-handoff.sql](tests/auth-handoff.sql) through a privileged SQL session against a **disposable database** with the migrations applied. Both roll back fixtures; they are not production setup scripts. The main database test expects its fixed owner fixture.

An optional live OpenRouter check is available:

```sh
node scripts/smoke-openrouter.mjs
```

This makes a **paid** request using `.env.local` to its hardcoded smoke-test model, outside the app's model selector and conversation ledger. Do not use it as a routine documentation/UI check or send automatic sign-in emails for testing.
