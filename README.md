# Media Buying Hub

Internal operations platform for managing client portfolios, onboarding, setup,
commitments, test slots, pricing and media-buying reports.

## Local development

Requirements: Node.js, npm and access to the project in Supabase.

```sh
cp .env.example .env
npm ci
npm run dev
```

Fill `.env` with the public Supabase settings. Team-management operations also require
`SUPABASE_SERVICE_ROLE_KEY` in the server environment. Never prefix that key with `VITE_`
or commit its value.

## Validation

```sh
npm run typecheck
npm run test:client-import
npm run test:query-keys
npm run build
```

Lint changed TypeScript files with:

```sh
npm run lint:files -- path/to/file.ts path/to/file.tsx
```

## Technical documentation

- [Development guide](docs/DEVELOPMENT_GUIDE.md)
- [Client CSV import contract](docs/CLIENT_IMPORT_SCHEMA.md)

Use forward-only migrations and never rewrite published Git history.
