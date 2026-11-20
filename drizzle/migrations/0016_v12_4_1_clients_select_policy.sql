-- Media Buying Hub V12.4.1 — correção do cadastro manual de clientes
--
-- SINTOMA
--   "new row violates row-level security policy for table \"clients\"" ao criar
--   um cliente pelo formulário, inclusive com uma conta manager ativa.
--
-- CAUSA
--   A policy de leitura criada na 0012 é auto-referente:
--
--       FOR SELECT USING (public.can_access_client(id))
--
--   e can_access_client() confere o acesso procurando a linha dentro de
--   public.clients. O PostgreSQL aplica as policies de SELECT também à cláusula
--   RETURNING de um INSERT, e o app insere com .select("id").single(), ou seja,
--   INSERT ... RETURNING id. Durante esse INSERT a linha nova ainda não é
--   visível para a função (STABLE, snapshot do início do comando), então o
--   EXISTS devolve false e o INSERT é rejeitado.
--
--   O problema não é de permissão: is_active_user() e is_manager() retornam
--   true. Reproduzido em PostgreSQL 16 — INSERT ... RETURNING falha,
--   INSERT sem RETURNING passa.
--
--   As tabelas filhas não são afetadas: can_access_client(client_id) aponta
--   para um cliente que já existe.
--
-- CORREÇÃO
--   Avaliar a autorização nas colunas da própria linha, sem consultar a tabela.
--   Para uma linha de clients, EXISTS (SELECT 1 FROM clients c WHERE c.id = id
--   AND <cond>) é exatamente <cond>. As duas policies abaixo são equivalentes às
--   anteriores para linhas existentes, funcionam com RETURNING e eliminam uma
--   chamada de função SECURITY DEFINER por linha na listagem da carteira.
--
--   can_access_client() continua existindo e em uso pelas tabelas filhas.
--
-- Re-executável: rode inteiro quantas vezes quiser.

BEGIN;

DROP POLICY IF EXISTS "portfolio members can read clients" ON public.clients;
CREATE POLICY "portfolio members can read clients" ON public.clients
  FOR SELECT TO authenticated
  USING (
    public.is_active_user()
    AND (public.is_manager() OR assigned_am_id = auth.uid())
  );

DROP POLICY IF EXISTS "portfolio members can update clients" ON public.clients;
CREATE POLICY "portfolio members can update clients" ON public.clients
  FOR UPDATE TO authenticated
  USING (
    public.is_active_user()
    AND (public.is_manager() OR assigned_am_id = auth.uid())
  )
  WITH CHECK (
    public.is_active_user()
    AND (public.is_manager() OR assigned_am_id = auth.uid())
  );

COMMENT ON FUNCTION public.can_access_client(uuid) IS
  'Autorização por carteira para tabelas que referenciam um cliente existente. '
  'Não use em policies de public.clients: a consulta auto-referente falha na '
  'cláusula RETURNING de um INSERT, porque a linha nova ainda não está visível.';

COMMIT;


-- ---------------------------------------------------------------------------
-- CONFERÊNCIA — as três primeiras colunas devem vir "true"
-- ---------------------------------------------------------------------------

SELECT
  -- nenhuma policy de clients pode voltar a consultar a própria tabela
  NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'clients'
      AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%can_access_client%'
  ) AS clients_sem_policy_autorreferente,

  -- as tabelas filhas continuam usando a função
  EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'client_setup_checks'
      AND coalesce(qual, '') LIKE '%can_access_client%'
  ) AS filhas_mantem_a_funcao,

  -- o guardrail de exclusão continua de pé
  EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'clients'
      AND cmd = 'DELETE' AND coalesce(qual, '') LIKE '%is_manager%'
  ) AS apenas_manager_apaga,

  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'clients') AS policies_em_clients;


-- Estado dos perfis, para descartar conta inativa como causa secundária.
SELECT full_name, is_manager, is_active
FROM public.profiles
ORDER BY full_name;
