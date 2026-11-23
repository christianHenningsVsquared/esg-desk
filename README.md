# ESG Desk

ESG Desk is a tool for venture capital funds to collect non-financial (ESG) data from their portfolio companies and report it in standard formats. It supports the Invest Europe ESG data templates (2025 and 2026) and the SFDR PAI indicators. Data is collected once and mapped to several frameworks.

You run it on your own infrastructure. There is no shared service.

## What it does

- Models your structure: management company (GP), funds, portfolio companies, and which fund holds which company.
- Runs reporting campaigns: choose the frameworks per fund and company, set a period and a deadline, invite the companies.
- Lets portfolio companies answer in a web form or import an Invest Europe workbook.
- Keeps drafts, review, approval, evidence files and an audit trail.
- Exports Invest Europe workbooks and machine-readable files, and CSV.
- Sends reminders by email.

## Stack

Next.js 15 (App Router), React 19, Tailwind, Supabase (Postgres, Auth, Storage), Resend for email, Vercel for hosting.

## Install

Read [`docs/SELF-HOSTING.md`](docs/SELF-HOSTING.md). In short:

```sh
git clone <this repository> esg-desk
cd esg-desk
npm install
npm run setup
```

The setup asks for your Supabase and email values, prepares the database, creates the first owner and imports the templates. It can be run again safely. If you prefer to be guided, [`SETUP-PROMPTS.md`](SETUP-PROMPTS.md) has prompts for Claude Code.

Update later with `npm run update`.

## Develop

```sh
cp .env.example .env.local   # fill in
npm run dev                  # http://localhost:3000
npm run typecheck
npm test
```

For a local demo with sample data and a Supabase in Docker, see [`local-demo/README.md`](local-demo/README.md).

Other docs: [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) (data model, in German), [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md).

## Licence

Apache-2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). The official Invest Europe workbooks are copyright Invest Europe and are not distributed here. Download them from Invest Europe and place them as described in [`docs/SELF-HOSTING.md`](docs/SELF-HOSTING.md) (the app runs without them; only the official workbook and machine-readable exports and imports need them). See `NOTICE`.
