# Database

`schema.sql` creates everything the app needs in one file: the schemas `int_esg` (all ESG data) and `iam` (a small access table set), row level security policies, functions, and the storage bucket `esg-evidence`.

- It is safe to run more than once. It does not delete data.
- `npm run setup` and `npm run update` apply it for you.
- Apply by hand: Supabase, SQL Editor, paste, Run.
- After a change to the exposed schemas, PostgREST must reload. The file ends with `NOTIFY pgrst, 'reload schema'`.
- Both `int_esg` and `iam` must be listed under Exposed schemas in the Supabase API settings.

The data model is described in `docs/DATA_MODEL.md` (German).

Make schema changes in `schema.sql` itself and keep them idempotent. Add new tables with `CREATE TABLE IF NOT EXISTS`, new columns with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, and policies with `DROP POLICY IF EXISTS` followed by `CREATE POLICY`.
