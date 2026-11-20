-- AM Manager V5 — Account Managers reais (login próprio) + atribuição de AM por cliente
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)
-- Visibilidade: todo mundo logado continua vendo a carteira inteira — o campo de AM é só informativo.
-- Novos AMs: você cria o login deles direto em Authentication > Users no painel do Supabase;
-- este SQL cuida de criar o perfil (nome) automaticamente a partir daí.

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read profiles" ON public.profiles FOR SELECT TO authenticated USING (true);
CREATE POLICY "users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- Cria automaticamente um perfil (com nome) sempre que um novo usuário for criado na Auth
-- (seja por você no painel do Supabase, seja por um convite). O nome vem do metadata "full_name"
-- se você preencher ao criar o usuário; senão, usa a parte antes do @ do e-mail como fallback.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    new.id,
    new.email,
    COALESCE(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill: cria o perfil do(s) usuário(s) que já existem na Auth (ex: seu próprio login)
INSERT INTO public.profiles (id, email, full_name)
SELECT id, email, COALESCE(raw_user_meta_data->>'full_name', split_part(email, '@', 1))
FROM auth.users
ON CONFLICT (id) DO NOTHING;

-- Troca o campo de texto livre assigned_am por uma referência de verdade a um usuário (profiles)
ALTER TABLE public.clients ADD COLUMN assigned_am_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Melhor esforço: casa o texto antigo (ex: "Jesiel") com o nome do perfil correspondente
UPDATE public.clients c
SET assigned_am_id = p.id
FROM public.profiles p
WHERE c.assigned_am_id IS NULL
  AND lower(trim(c.assigned_am)) = lower(trim(p.full_name));

ALTER TABLE public.clients DROP COLUMN assigned_am;

CREATE INDEX idx_clients_assigned_am ON public.clients(assigned_am_id);
