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

Keep one logical change per commit. Title line up to 72 characters.

## Releases and versions (SemVer, from 2026-12-04)
Work ships in **releases**: one theme from the backlog in `CLAUDE.md`, either a feature release or a fix release, never both. Each release gets one version, `vMAJOR.MINOR.PATCH` (no zero padding):
- Feature release: MINOR + 1, PATCH back to 0 (`v1.1.0` -> `v1.2.0`).
- Fix release: PATCH + 1 (`v1.1.0` -> `v1.1.1`).
- MAJOR only when Jesiel decides (a breaking or very large release); MINOR and PATCH go back to 0.
- The first release under this rule follows `v1.0.017`: a feature release is `v1.1.0`, a fix release is `v1.0.18`.

How a release reaches production:
1. Work on one branch for the whole release: `feat/<release-name>` or `fix/<release-name>`. Commits on it use the format above, with no version.
2. With Jesiel's OK, merge into `main` with a merge commit titled `vX.Y.Z release(<track>): <release name>` and a body listing the items shipped, e.g. `v1.1.0 release(feature): roles and access`. Vercel names the deploy after this title, so it shows the live version.
3. Tag that merge commit: `git tag -a vX.Y.Z -m "<release name>"`, then `git push --follow-tags origin main`.
4. Mark the release `Shipped` with version and date in the `CLAUDE.md` backlog (in the release branch, before the merge).

A hotfix that cannot wait for the next fix release is a fix release of its own (PATCH + 1).

History: up to `v1.0.017` every commit got its own version (`v1.0.000` to `v1.0.017`, three-digit patch, version at the start of the title and in a `Version:` footer). `v1.0.000` marks `main` before that rule (commit `e1010fc`). To find the last version: `git describe --tags --abbrev=0`.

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
