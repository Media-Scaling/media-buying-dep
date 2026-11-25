# Contributing to Media Buying Hub

This is the internal platform of the Media Scaling Media Buying department. Follow these rules so anyone on the team can work on it.

## Branches
- `main` is production. Every push to `main` deploys to Vercel automatically.
- For anything bigger than a small fix, work on a branch and open a pull request into `main`:
  - `feat/<short-name>`: new feature
  - `fix/<short-name>`: bug fix
  - `chore/<short-name>`: tooling, deps, config
  - `docs/<short-name>`: documentation only
- Never force-push `main` or rewrite published history.

## Commit messages (Conventional Commits)
Format:

```
<type>(<scope>): <summary in imperative, lower case, no period>

<optional body: what changed and why>

<optional footer: BREAKING CHANGE: ..., Refs: ...>
```

**Types:** `feat`, `fix`, `refactor`, `perf`, `style` (formatting only), `docs`, `test`, `chore`, `db` (schema/migrations).

**Scopes** (use the area you touched): `overview`, `pipeline`, `clients`, `assets`, `ad-tests`, `reports`, `settings`, `auth`, `team`, `import`, `data` (views, rules, query keys), `ui` (design system), `db`.

Examples:
- `feat(auth): add Google sign-in for mediascaling.com accounts`
- `fix(assets): keep the grid in sync after an inline status change`
- `db(data): add client_overview as the single source for client rules`
- `docs: explain the commit convention`

Keep one logical change per commit. Summary line up to 72 characters.

## Versions
Every commit on `main` gets a version in the format `vMAJOR.MINOR.PATCH`, with a three-digit patch: `v1.0.000`, `v1.0.001`, …
- Each commit adds 1 to the patch (`v1.0.007` → `v1.0.008`).
- Minor and major change only when Jesiel decides (e.g. a big release); the patch then restarts at `000`.
- The version goes in the commit footer as `Version: v1.0.008` and as an annotated git tag on that commit (`git tag -a v1.0.008 -m "<commit summary>"`), pushed with `git push --follow-tags`.
- To find the next version: `git describe --tags --abbrev=0`.
- `v1.0.000` marks the state of `main` before this rule (commit `e1010fc`).

## Database changes
- Every schema change is a forward migration in `drizzle/migrations/NNNN_short_name.sql`, numbered in order. Never edit a migration that is already applied.
- Apply it to Supabase, then regenerate `src/integrations/supabase/types.ts`.
- Business rules (stages, progress, "stalled", "needs attention", metrics) live in the database views described in `docs/DATA_MODEL.md`. Don't recompute them in the UI.
- Never change or delete real client data while testing. Run test SQL inside a transaction that rolls back.

## Before you push
```sh
npm run typecheck
npm run build
npm run test:overview   # plus any test:* script related to your change
```

## Secrets
Never commit `.env` or any key. Public Supabase values live in Vercel env vars; `SUPABASE_SERVICE_ROLE_KEY` is server-only and marked Sensitive.
