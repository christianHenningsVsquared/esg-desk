# Contributing

Thanks for helping. This is a small project; keep changes small and focused.

## Setup

```sh
git clone <repo-url> esg-desk
cd esg-desk
npm install
npm run setup        # guided setup against your own Supabase project
npm run dev
```

For a throwaway local copy with demo data, see `local-demo/README.md`.

## Before you open a pull request

```sh
npm run typecheck
npm test
```

- One topic per pull request. Describe what changes for the user.
- `db/schema.sql` and `lib/db/types.ts` change together. The schema file must stay
  safe to run twice (idempotent).
- Do not commit secrets, `.env*` files, real company data or real people's data.
  Use made-up names in tests and samples.
- UI work follows `DESIGN.md`: use the token classes (`bg-surface`, `text-ink`, ...),
  not raw colours.

## Licence

By contributing you agree that your contribution is licensed under the Apache License 2.0
(see `LICENSE`). Do not add third-party material (for example reporting templates) without
checking that you may redistribute it, and list it in `NOTICE`.
