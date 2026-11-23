# Self-hosting ESG Desk

This guide installs ESG Desk on your own accounts: your Supabase project (database and sign-in), your Vercel project (the web app) and your Resend account (email). Nothing is shared with anyone else. You can do it by hand, or let Claude Code walk you through it with the prompts in [`SETUP-PROMPTS.md`](../SETUP-PROMPTS.md).

Plan about one to two hours for a first install, most of it spent creating accounts and waiting for DNS.

## Step 0. Before you start

### Accounts

| Account | Used for | Notes |
| --- | --- | --- |
| GitHub | Holds your copy of the code. Vercel deploys from it. | Any Git host Vercel supports also works. |
| Supabase | Database, sign-in, file storage. | Create the project in an EU region if your data must stay in the EU. The region cannot be changed later. |
| Vercel | Runs the web app and the daily reminder job. | The free Hobby plan is meant for non-commercial use. Check Vercel's terms for your case. |
| Resend, plus a domain you control | Sends sign-in links, invitations and reminders. | You must add DNS records to the domain you send from. You need access to those DNS settings. |
| Microsoft Entra (optional) | Lets people sign in with a Microsoft work account. | Only if you want it. Email sign-in works without it. |

Costs: every one of these has a free tier and paid tiers. Prices and limits change, so check each provider's current pricing page before you pick a plan. The app itself has no licence fee.

On your computer you need Node.js 20 or newer (https://nodejs.org, LTS) and git.

### Values to collect

Fill this in as you go. Keep the secrets in a password manager. Never put them in a chat or in the Git repository.

| # | Value | Where to find it | Secret? |
| --- | --- | --- | --- |
| 1 | Supabase project URL | Supabase, Project Settings, API | no |
| 2 | Supabase anon (public) key | same page | no |
| 3 | Supabase service-role key | same page | **yes** |
| 4 | Database connection string | Supabase, Connect, Session pooler (needs psql, see Step 1) | **yes** |
| 5 | Supabase access token (optional, lets setup change API settings for you) | https://supabase.com/dashboard/account/tokens | **yes** |
| 6 | Owner email | The person who administers the install | no |
| 7 | App URL | The address people will open, for example `https://esg.yourfirm.com` | no |
| 8 | Brand name and colour (optional) | Your choice, colour as `#rrggbb` | no |
| 9 | Resend API key | Resend, API Keys | **yes** |
| 10 | From address | An address on the domain you verified in Resend | no |

You need either value 4 (with `psql` installed) or value 5. Without both, the setup asks you to paste one SQL file into the Supabase SQL editor. That also works.

## Step 1. Install

```bash
git clone <your copy of the repository> esg-desk
cd esg-desk
npm install
npm run setup
```

### Invest Europe template files (not included)

The official Invest Europe workbooks are copyright Invest Europe and are not distributed with this project (see `NOTICE`). The app builds, starts and works without them. Only these features need them and answer with "Invest Europe template not installed: download it from Invest Europe and place it at <path> (see docs/SELF-HOSTING.md)" until you add them:

- official workbook export (needs the workbook of the edition you report in),
- machine-readable format (MRF) export and MRF CSV import (needs `spec.json`).

Download the ESG reporting template(s) from https://www.investeurope.eu and save them under exactly these names:

- `lib/templates/invest-europe-2025.xlsx` (edition 2025)
- `lib/templates/invest-europe-2026.xlsx` (edition 2026)
- `lib/templates/ie-mrf/spec.json`: generated from the three MRF specification sheets. Save them as `lib/templates/ie-mrf/spec-pc.xlsx`, `spec-fund.xlsx` and `spec-gp.xlsx` (link on the Invest Europe machine-readable-format page), then run `node scripts/mrf-spec.mjs`.

The metric catalogues (`lib/templates/invest-europe*.ts`) are included and the Invest Europe questions are imported from them, with or without the workbooks. `npm run setup` prints a warning while files are missing. Restart the app after adding them.

`npm run setup` asks for the values above and then:

1. checks Node and git,
2. writes `.env.local`,
3. applies `db/schema.sql` to your database,
4. exposes the schemas `int_esg` and `iam` to the Supabase API and sets the sign-in URLs (with an access token), otherwise tells you exactly where to click,
5. creates the owner account and grants it the `owner` role,
6. imports the templates: Invest Europe 2025, Invest Europe 2026 and SFDR PAI additional indicators,
7. writes `.env.vercel` and prints the variables for Vercel (secrets are masked on screen),
8. runs a self-check.

You can run it again at any time. It does not change existing data. If a step needs you, it stops and says what to do. Run the same command afterwards.

You can also pass everything as flags or put it in a file called `.env.setup` (git ignores it). `node scripts/self-host-setup.mjs --help` lists them all. With `--non-interactive` it never asks and fails if a value is missing.

### How the schema gets applied

The setup has three ways to write the schema, and picks the first that works:

1. **psql.** Install PostgreSQL client tools, give the connection string (value 4). For a local Docker Supabase you can pass `--psql-cmd "docker exec -i <db-container> psql -U postgres -d postgres"`.
2. **Management API.** Give the access token (value 5). The setup sends the SQL through Supabase's API.
3. **By hand.** Open Supabase, SQL Editor, new query, paste the content of `db/schema.sql`, Run.

The schema is written to run more than once: it uses `IF NOT EXISTS`, `CREATE OR REPLACE` and `ON CONFLICT`. It does not delete data. It does re-create functions, views and policies to the shipped version. If you changed those by hand, the update overwrites your change.

### Exposing the schemas by hand

Only needed if you gave no access token. In Supabase: Project Settings, Data API (older projects: Settings, API). Under "Exposed schemas" add `int_esg` and `iam`, keep the existing ones, Save. Then Authentication, URL Configuration: set Site URL to your app URL and add `https://<your app URL>/**` to Redirect URLs.

## Step 2. Deploy to Vercel

1. Push your copy of the repository to your Git host (a private repository is fine).
2. In Vercel: Add New, Project, import the repository. The framework is detected as Next.js. Do not change the build settings.
3. Before the first deploy, open Settings, Environment Variables, and paste the content of `.env.vercel` (Production). The variables are:
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VSQ_APP_KEY`, `NEXT_PUBLIC_APP_URL`, `CRON_SECRET`, and if set: brand values, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.
   `VSQ_APP_KEY=esg` is an old variable name. Keep it as it is.
   Leave `NEXT_PUBLIC_VSQ_COOKIE_DOMAIN` and `NEXT_PUBLIC_CENTRAL_LOGIN_URL` unset. They are for shared-login setups only.
4. Deploy. In Settings, Domains, add your app URL's domain and set the DNS record Vercel shows. The app URL in the variables must match this domain. `NEXT_PUBLIC_*` values are fixed at build time, so redeploy after changing one.
5. The daily reminder job is already declared in `vercel.json` (`/api/cron/notifications`, 06:00 UTC). It uses `CRON_SECRET`. Check under Settings, Cron Jobs that it is listed.
6. **Email.** In Resend, Domains, add your domain and create the DNS records it lists (SPF, DKIM). Wait until it shows "Verified". The from address must be on that domain.
7. Sign in. Open `https://<your app URL>/auth/forgot?welcome=1`, enter the owner email and follow the link in the mail. Set a password. Or run `npm run setup -- --send-invite` after the deploy.

If the mail does not arrive, see Troubleshooting.

## Step 3. Bring in your data

### Understand the two admin roles

The owner you created is the **platform operator**. This account manages the installation: it creates investor firms. It deliberately sees no ESG data.

Your firm's own work happens in an **investor** (management company, GP). So:

1. Sign in as the owner. Open **Investors**.
2. Create your management company. Enter the name, optionally the allowed email domains, and the first admin (name, email, a temporary password). Use a person who will run the campaigns. If you use the same email as the owner, the account can hold both grants, and you switch with **Switch account** in the menu. This path is not covered by the automated checks, so use a second address if the switch does not work for you.
3. Sign in as that admin. This is the account you use for everything below.

### Build the structure

The hierarchy is: management company (GP), funds, portfolio companies, holdings (which fund holds which company). In the app, open **Organisation** and add your funds, then the companies, then link them with holdings. Do this first. Campaigns and reports use this structure.

### Bring in earlier years

If you reported to Invest Europe before, you can load last year's workbook so companies start from approved prior-year values:

1. Open **New campaign** and walk to the last step.
2. Choose "Create without sending, import data" and upload the filled Invest Europe workbook for the earlier period.
3. Check the preview (new, differs, not imported). Import the rows you accept.

### Invite your team

Open **Team**. Add colleagues by email and choose a role: `admin`, `contributor` (can fill in and review) or `auditor` (read only). Portfolio companies are invited from the campaign.

### First campaign

Open **New campaign**. Pick the frameworks you need (the matrix lets you choose a framework per fund and company), set the period and the deadline, and send. The first reminder goes out seven days before the deadline through the daily job.

## Step 4. Updates

```bash
npm run update
```

This runs `git pull`, installs new dependencies if `package.json` changed, applies the schema again and re-imports the templates. It never deletes or changes your data. It stops if you have local changes in tracked files. Commit or stash them first.

After an update, redeploy: pushing to your Git host does it in Vercel. If the release notes mention new environment variables, add them in Vercel first.

Before large updates, take a backup: Supabase, Database, Backups (availability depends on your plan).

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Setup says "service-role key was rejected" | Wrong key or a different project | Copy the key again from Project Settings, API. Use the one labelled service_role (secret). |
| Setup stops at "API still does not see the schemas" | `int_esg` and `iam` not exposed, or schema not applied | Add them under Exposed schemas and save, or apply `db/schema.sql`. Run again. |
| `psql failed` | Wrong connection string, or IPv6 only | Use the Session pooler string from Supabase, Connect. Or use the access token or manual method. |
| Management API HTTP 401 or 403 | Token wrong, or no access to the project | Create a new token while signed in to the account that owns the project. |
| Login page works but "no access" after sign-in | No active grant | Run `npm run setup` again (it re-grants the owner). For other people: invite them under Team. |
| Owner sees empty pages | The owner is the platform operator | Create your firm under Investors and use its admin account (Step 3). |
| No email arrives | Resend domain not verified, wrong from address, or no Resend key | Check Resend, Domains. Check the Email log in the app. Without a Resend key, links appear only in the Vercel function log. |
| Sign-in link opens but returns to the login page | Site URL or Redirect URLs missing in Supabase | Authentication, URL Configuration: add your app URL with `/**`. |
| Changed a `NEXT_PUBLIC_*` value, nothing changed | Value is fixed at build time | Redeploy. |
| Reminders do not run | `CRON_SECRET` missing in Vercel, or cron not listed | Set it, redeploy, check Settings, Cron Jobs. |
| `npm run update` skips `git pull` | Local changes in tracked files | Commit or stash, run again. |

## What is not verified by the setup

- The Microsoft Entra sign-in. It is optional and set up inside Supabase, Authentication, Providers.
- Your DNS and your Resend domain. The self-check only reports whether a key is present.
- The Management API accepts the full schema in one request on the projects we tested. Very large future schemas may hit a size limit. Then use psql or the manual method.

## Licence and third-party material

ESG Desk is Apache-2.0 (see `LICENSE`). The official Invest Europe workbooks and the MRF specification are copyright Invest Europe and are not distributed here; you download them yourself (see "Invest Europe template files" above and `NOTICE`). The catalogues derived from them (`lib/templates/invest-europe*.ts`) are included.
