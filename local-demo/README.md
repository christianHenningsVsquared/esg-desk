# Local demo

Two ways to run the app on http://localhost:3000. Node.js 20 or newer is required.

## A. Against an existing Supabase project (no Docker)

Put a `.env.local` in the repository root (see `.env.example`; the service-role key is needed for the template import). Leave `NEXT_PUBLIC_VSQ_COOKIE_DOMAIN` empty. Then:

```sh
bash local-demo/start-remote.sh
```

Everything you enter is stored in that project.

## B. Demo with its own Supabase in Docker

A complete copy on your computer with made-up sample data (funds, portfolio companies, a reporting period). It touches no shared database. Docker Desktop must be running.

```sh
bash local-demo/setup.sh   # once, 5-15 minutes the first time
bash local-demo/start.sh   # every time afterwards
```

Windows: `local-demo\start-windows.cmd`. macOS: double-click the `.command` files.

Sign in with `demo@example.com`. The password is `demo-esg-2026` (local demo only, never use it anywhere else). Add more users with `bash local-demo/add-user.sh`. Reset everything with `reset.sql`.

The sample data is fictional.
