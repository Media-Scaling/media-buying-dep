-- 0005: add the read-only 'viewer' role.
-- ALTER TYPE ... ADD VALUE cannot be used in the same transaction that adds it,
-- so everything that references 'viewer' lives in 0006.

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'viewer';
