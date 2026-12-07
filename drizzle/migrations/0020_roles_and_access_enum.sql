-- 0020 - Roles and access (part 1 of 2): new role values
--
-- Release "Roles and access" (backlog, decided by Jesiel 2026-11-30 / 2026-12-04).
-- Roles, highest first: admin > manager > media_buyer > client_partner > viewer.
--
-- Postgres cannot use an enum value in the same transaction that adds it, so the new
-- values ship alone here and 0021 (policies, functions, data) uses them.
--
-- Why ADD VALUE and not RENAME VALUE account_manager -> media_buyer: the deployed app
-- filters profiles with role IN ('admin','manager','account_manager'). A renamed label
-- would make those requests fail (invalid enum input) until the new front ships.
-- Instead 0021 maps the legacy values 'account_manager' and 'tech' to 'media_buyer' on
-- every write and forbids them by CHECK, so no profile can hold them. Dropping the two
-- legacy labels belongs to the Database cleanup release.
--
-- Purely additive: no row changes, no behavior changes.

BEGIN;

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'media_buyer' BEFORE 'account_manager';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'client_partner' BEFORE 'viewer';

COMMIT;
