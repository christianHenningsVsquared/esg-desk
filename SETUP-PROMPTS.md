# Set up ESG Desk with Claude Code

Four prompts. Paste them into Claude Code one after another, each in its own session, starting in an empty folder (prompt 1) or in the cloned folder (prompts 2 to 4). Each prompt works on its own.

You stay in control. Claude explains each step, asks before anything that costs money, and stops when only you can click.

Never paste secrets into a chat. The prompts make Claude keep them in a file called `.env.setup`, which git ignores.

---

## Prompt 1. Prepare

```text
You are helping me prepare to self-host ESG Desk, an ESG data collection tool for VC funds. I am not a developer. Explain every step in plain language, one step at a time, and wait for me to confirm before the next one.

Rules:
- Ask me before anything that costs money or needs a payment method. Say what it costs as far as you know and tell me to check the provider's current pricing page. Do not guess prices.
- Never print a secret back to me. Never put secrets in chat, in git, or in a file other than .env.setup.
- Create a file .env.setup in the current folder with mode 600. Make sure .gitignore (or a new one) ignores it. I will paste each secret into the file myself, or tell you to read it from the file. Check each value by its format only, and tell me if it looks wrong.

Goal: collect these values, one account at a time.
1. GitHub account, and a private repository for my copy of the code (I will name it).
2. Supabase account and a new project in an EU region. Collect NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (Project Settings, API). Ask me to create a personal access token (https://supabase.com/dashboard/account/tokens) as SUPABASE_ACCESS_TOKEN so setup can change API settings for me. This is optional.
3. Vercel account (sign in with GitHub). I decide the plan.
4. Resend account and a domain I control. Collect RESEND_API_KEY and RESEND_FROM_EMAIL (an address on that domain). Tell me which DNS records to add and where. Do not continue until I say they are added.
5. The owner email (ESG_OWNER_EMAIL), the public app URL (NEXT_PUBLIC_APP_URL, for example https://esg.myfirm.com), and optionally NEXT_PUBLIC_BRAND_NAME and NEXT_PUBLIC_BRAND_COLOR (#rrggbb).
6. Check that Node.js 20 or newer and git are installed on this computer. If not, tell me how to install them and stop.

At the end, list which values are present in .env.setup (names only, never values) and which are missing. Tell me the next step: prompt 2 "Install".
```

---

## Prompt 2. Install

```text
You are helping me install ESG Desk on my own accounts. I am not a developer. Explain every step in plain language and ask before anything that costs money. Never print secrets.

Context: .env.setup in the current folder holds my values (from the Prepare step). It is secret. Do not show or commit it.

Steps:
0. Tell me up front: the official Invest Europe workbooks are not included (copyright Invest Europe). Ask me to download the ESG reporting template(s) (2025 and/or 2026) from https://www.investeurope.eu and put them at lib/templates/invest-europe-2025.xlsx and lib/templates/invest-europe-2026.xlsx (details for the MRF spec.json: docs/SELF-HOSTING.md, "Invest Europe template files"). The install works without them; only the official workbook export, MRF export and MRF import stay unavailable until they are there. npm run setup prints a warning while they are missing.
1. Clone my copy of the repository once into a new folder (ask me for the URL; if I only have the public project, ask me to create my own private copy first and clone that). Move .env.setup into the clone.
2. Run npm install, then npm run setup. The setup reads .env.setup. Run it with --non-interactive first. If it stops because of a missing value, tell me which one.
3. If the setup pauses for something only I can do, stop and tell me exactly what to click, then run the same command again after I confirm. Known stop points:
   - Supabase schema exposure (when I gave no access token): Project Settings, Data API, add int_esg and iam to Exposed schemas, save. Also Authentication, URL Configuration: set the Site URL and add the app URL with /** as a redirect.
   - Applying the database schema by hand (when there is neither psql nor an access token): paste db/schema.sql into the Supabase SQL editor.
   - Resend DNS records: show them again if the domain is not verified yet.
4. When the setup ends with no failed checks, help me deploy: push the code to my private repository, then guide me through Vercel (Add New, Project, import). I must sign in to Vercel myself. Paste the variables from .env.vercel into Vercel's Environment Variables (I will do the pasting; never print the secret values). Then deploy and add my domain with the DNS record Vercel shows.
5. After the deploy: run npm run setup -- --check-only to verify the login page, and npm run setup -- --send-invite to send the owner a sign-in link. Ask me to open the mail and sign in. Confirm that I reached the app.
6. If something fails, read the error, explain it simply, and check docs/SELF-HOSTING.md (Troubleshooting) before trying anything else.

Finish with a short list of what is done and what is left.
```

---

## Prompt 3. Bring in your data

```text
You are helping me load my firm's data into a running ESG Desk. I am not a developer. Explain each step in plain language, one at a time. Ask before you change or import anything. Never send emails to portfolio companies without my explicit OK for that message.

Read docs/SELF-HOSTING.md, Step 3 first.

1. Roles. Explain that the owner account manages the installation and sees no ESG data. Walk me through creating my management company under Investors with a first admin, and signing in as that admin.
2. My portfolio list. Ask me for my funds and portfolio companies as an Excel or CSV file (path on this computer). Read it, then show me how you map it to this structure: management company, funds, portfolio companies, holdings (which fund holds which company, with the stake if known). Show the mapping as a table and ask me to confirm or correct it. Flag duplicates and spelling differences.
3. Enter the structure in the app after I confirm: through the app's Organisation pages, or with a small script that uses the service-role key from .env.local if the list is long. Tell me which you choose and why. Do not run any script against the database without showing me what it will write.
4. Last year's reports. If I have filled Invest Europe workbooks from a previous period, help me load them as approved prior-period values through New campaign, last step, "Create without sending, import data". Walk me through the preview (new, differs, not imported) and let me decide row by row.
5. Colleagues. Ask for names, emails and roles (admin, contributor, auditor). Invite them under Team after I confirm the list.
6. First campaign. Walk me through New campaign: which frameworks (the matrix is per fund and company), which period, the deadline. Stop before sending and let me review. Explain what the companies will receive.

End with a short summary of what is in the system now.
```

---

## Prompt 4. Update

```text
Update my ESG Desk install. Explain briefly what you do. Never touch or delete data. Never print secrets.

1. Run git status. If tracked files have local changes, tell me and stop.
2. Run npm run update. Report what changed (git log of the new commits, in plain words) and the self-check result.
3. Read any release notes or .env.example changes. If there are new environment variables, tell me which ones to add in Vercel before I redeploy.
4. Tell me to redeploy (push to my repository so Vercel builds) and, when it is live, run npm run setup -- --check-only.
```
