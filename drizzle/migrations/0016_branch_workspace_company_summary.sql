DROP POLICY IF EXISTS "members read company" ON public.companies;
CREATE POLICY "members read company" ON public.companies FOR SELECT TO authenticated
USING (public.is_company_member(id));

CREATE OR REPLACE FUNCTION public.branch_workspace_summary(_company uuid)
RETURNS TABLE(company_id uuid, name text, slug text, business_type text, country text, currency text, created_by uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.name, c.slug, c.business_type, c.country, c.currency, c.created_by, c.created_at
  FROM public.companies c
  WHERE c.id = _company
    AND EXISTS (
      SELECT 1 FROM public.branch_members bm
      WHERE bm.company_id = c.id AND bm.user_id = auth.uid()
    )
$$;
REVOKE EXECUTE ON FUNCTION public.branch_workspace_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.branch_workspace_summary(uuid) TO authenticated;