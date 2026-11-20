CREATE VIEW public.client_progress WITH (security_invoker = true) AS
SELECT
  c.id AS client_id,
  COUNT(ci.id)::int AS total_count,
  COUNT(ci.id) FILTER (WHERE ci.status = 'Feito')::int AS done_count,
  COALESCE(MIN(t.phase_number) FILTER (WHERE ci.status = 'Pendente'), 10)::int AS current_phase,
  MAX(ci.updated_at) AS last_checklist_update
FROM public.clients c
LEFT JOIN public.client_checklist_items ci ON ci.client_id = c.id
LEFT JOIN public.checklist_template_items t ON t.id = ci.template_item_id
GROUP BY c.id;

GRANT SELECT ON public.client_progress TO authenticated;
GRANT ALL ON public.client_progress TO service_role;