# ESG Desk

ESG data collection for VC funds and their portfolio companies (Invest Europe, SFDR PAI).
Next.js 15 App Router, React 19, Tailwind, Supabase SSR. Default branch `main`.

Start with [`README.md`](README.md). To install, see [`docs/SELF-HOSTING.md`](docs/SELF-HOSTING.md).

Things that are easy to get wrong:

- **Own database.** The schema lives in [`db/schema.sql`](db/schema.sql), including the small `iam` tables (section 7). It must stay idempotent: it is re-applied on every `npm run update`. Use `IF NOT EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT`. Never add a statement that deletes data.
- **No shared login.** `NEXT_PUBLIC_VSQ_COOKIE_DOMAIN` and `NEXT_PUBLIC_CENTRAL_LOGIN_URL` stay empty on a normal install. The app has its own `/auth/login`. `VSQ_APP_KEY=esg` is a legacy variable name; keep it.
- **Roles.** `owner` without a scope is the platform operator. It creates investor firms and sees no ESG data. Firm work happens under `admin`, `contributor`, `external_contributor` (portfolio company) and `auditor` grants.
- **[`lib/nav.ts`](lib/nav.ts) lists only routes that exist.**
- **Setup script.** `scripts/self-host-setup.mjs` has no dependencies on purpose. Pure logic goes in `scripts/self-host-lib.mjs` with tests in `scripts/self-host-lib.test.mjs`. Run `npm test`.
- **Operator details.** The imprint and privacy text in `lib/legal.ts` use placeholders from `lib/legal-operator.ts`. Replace them with your own and have the text reviewed before going live.

UI work follows [`DESIGN.md`](DESIGN.md): components from `components/esg`, colours and radii only through the token classes (`bg-surface`, `text-ink`, `bg-brand`).
