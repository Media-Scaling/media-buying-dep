-- AM Manager V9.1 — Segurança de usuários e papéis
--
-- Ordem de deploy recomendada:
--   1) publique o app que usa set_account_manager_role();
--   2) aplique esta migration no Supabase;
--   3) valide com uma conta manager e uma conta AM.
--
-- A função nova é aditiva, mas o REVOKE no final fecha a vulnerabilidade antiga:
-- usuários deixam de poder atualizar diretamente is_manager/is_active no próprio perfil.

BEGIN;

-- Um perfil inativo nunca deve conservar poderes administrativos, mesmo enquanto
-- um access token emitido antes do banimento ainda estiver válido.
CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT coalesce((
    SELECT p.is_manager AND p.is_active
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_manager() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_manager() TO service_role;

-- Invariante de último recurso: nem uma chamada administrativa/service-role pode
-- deixar o sistema sem pelo menos um manager ativo.
CREATE OR REPLACE FUNCTION public.protect_last_active_manager()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.is_manager
     AND OLD.is_active
     AND (NOT NEW.is_manager OR NOT NEW.is_active) THEN
    -- Serializa rebaixamentos/desativações concorrentes.
    PERFORM pg_advisory_xact_lock(91001);

    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id <> OLD.id
        AND p.is_manager
        AND p.is_active
    ) THEN
      RAISE EXCEPTION 'The last active manager cannot be demoted or deactivated.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_last_active_manager ON public.profiles;
CREATE TRIGGER trg_protect_last_active_manager
BEFORE UPDATE OF is_manager, is_active ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_last_active_manager();

-- Único caminho autenticado para promover/rebaixar alguém. A checagem vive no
-- banco para continuar válida mesmo se a API for chamada fora da interface.
CREATE OR REPLACE FUNCTION public.set_account_manager_role(
  target_user_id uuid,
  make_manager boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can change roles.'
      USING ERRCODE = '42501';
  END IF;

  IF target_user_id = actor.id THEN
    RAISE EXCEPTION 'You cannot change your own role.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target
  FROM public.profiles
  WHERE id = target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT target.is_active THEN
    RAISE EXCEPTION 'Restore this account before changing its role.'
      USING ERRCODE = '23514';
  END IF;

  IF target.is_manager = make_manager THEN
    RETURN;
  END IF;

  UPDATE public.profiles
  SET is_manager = make_manager
  WHERE id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_account_manager_role(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_account_manager_role(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_manager_role(uuid, boolean) TO service_role;

-- V5 concedeu UPDATE da tabela inteira. Depois que is_manager/is_active foram
-- adicionados, isso permitiu que qualquer usuário alterasse o próprio papel via API.
-- A partir daqui a escrita direta fica limitada ao nome; papéis usam a função acima
-- e desligamento/reativação continuam nas server functions com service role.
REVOKE UPDATE ON TABLE public.profiles FROM authenticated;
GRANT UPDATE (full_name) ON TABLE public.profiles TO authenticated;

COMMIT;

