# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Send a private report to **security@example.com** (placeholder: replace with the
maintainers' real address before the first public release). Include:

- what you found and where (file, route or setting),
- the steps to reproduce it,
- what an attacker could do with it.

We aim to answer within 5 working days and to tell you when a fix is released.
Please give us a reasonable time to fix the problem before you publish details.

## What is in scope

- The application code in this repository.
- The database schema and its row level security policies (`db/schema.sql`).
- The setup and update scripts.

Problems in your own Supabase, Vercel or Resend account settings are not
vulnerabilities in this code, but we are happy to improve the documentation.

## Running your own installation

- The Supabase **service-role key** bypasses all row level security. Keep it only in
  server-side environment variables (Vercel, `.env.local`). Never commit it and
  never put it in a variable that starts with `NEXT_PUBLIC_`.
- Do not commit `.env*` files. The repository ignores them by default.
- Keep your installation up to date with `npm run update`.
