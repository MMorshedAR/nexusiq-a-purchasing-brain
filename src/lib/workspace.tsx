import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { claimPendingInvite } from "@/lib/invites";

export type Company = Tables<"companies">;
type RestrictedCompanyFields = Pick<Company, "monthly_budget" | "company_email" | "phone" | "address" | "city" | "website" | "tax_id" | "registration_number" | "logo_path">;
export type WorkspaceCompany = Omit<Company, keyof RestrictedCompanyFields> & Partial<RestrictedCompanyFields>;
export type Membership = { role: string; full_name: string | null; branch_scoped: boolean; company: WorkspaceCompany };
export type BranchAssignment = { branch_id: string; company_id: string; role: Tables<"branch_members">["role"]; branch: Pick<Tables<"branches">, "id" | "name" | "status"> };

type Ctx = {
  memberships: Membership[];
  company: WorkspaceCompany | null;
  role: string | null;
  canEdit: boolean;
  userEmail: string | null;
  userName: string | null;
  branchRole: string | null;
  branchAssignments: BranchAssignment[];
  isBranchScoped: boolean;
  switchCompany: (id: string) => void;
  loading: boolean;
};
const WorkspaceCtx = createContext<Ctx | null>(null);
const KEY = "nexusiq.activeCompany";

async function ensurePendingCompany() {
  const { data: { user } } = await supabase.auth.getUser();
  const pending = user?.user_metadata?.["pending_company"] as
    | { name: string; slug: string; business_type: string; country: string; currency: string; budget: number | null; full_name: string }
    | undefined;
  if (!user) return;
  if (typeof user.user_metadata?.["pending_invite"] === "string") {
    await claimPendingInvite(user);
    return;
  }
  if (!pending) return;
  const { count } = await supabase.from("company_members").select("id", { count: "exact", head: true }).eq("user_id", user.id);
  if ((count ?? 0) === 0) {
    await supabase.rpc("create_company", {
      _name: pending.name, _slug: pending.slug, _business_type: pending.business_type,
      _country: pending.country, _currency: pending.currency, _budget: pending.budget as number, _full_name: pending.full_name,
    });
  }
  await supabase.auth.updateUser({ data: { pending_company: null } });
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [activeId, setActiveId] = useState<string | null>(null);
  useEffect(() => { setActiveId(localStorage.getItem(KEY)); }, []);

  const q = useQuery({
    queryKey: ["memberships"],
    queryFn: async () => {
      await ensurePendingCompany();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Sign in to load your workspace.");
      const { data, error } = await supabase
        .from("company_members")
        .select("role, full_name, branch_scoped, company_id, company:companies(*)")
        .eq("user_id", user.id);
      if (error) throw error;
      const enrichedMemberships = await Promise.all((data ?? []).map(async (membership) => {
        if (!membership.branch_scoped) return membership;
        const { data: summaries, error: summaryError } = await supabase.rpc("branch_workspace_summary", { _company: membership.company_id });
        if (summaryError) throw summaryError;
        const summary = summaries?.[0];
        if (!summary) throw new Error("Branch workspace details could not be loaded.");
        const company: WorkspaceCompany = {
          id: summary.company_id, name: summary.name, slug: summary.slug, business_type: summary.business_type,
          country: summary.country, currency: summary.currency, created_by: summary.created_by, created_at: summary.created_at,
          monthly_budget: null, company_email: null, phone: null, address: null, city: null, website: null,
          tax_id: null, registration_number: null, logo_path: null,
        };
        return { ...membership, company };
      }));
      const { data: assignments, error: assignmentError } = await supabase
        .from("branch_members")
        .select("branch_id, company_id, role, branch:branches(id,name,status)")
        .eq("user_id", user.id);
      if (assignmentError) throw assignmentError;
      return {
        email: user?.email ?? null,
        name: (user?.user_metadata?.["full_name"] as string) ?? null,
        memberships: enrichedMemberships as unknown as Membership[],
        branchAssignments: (assignments ?? []) as unknown as BranchAssignment[],
      };
    },
  });

  const memberships = q.data?.memberships ?? [];
  const current = memberships.find((m) => m.company.id === activeId) ?? memberships[0] ?? null;
  const branchAssignments = q.data?.branchAssignments.filter((assignment) => assignment.company_id === current?.company.id) ?? [];
  const branchScoped = current?.branch_scoped === true;
  const value: Ctx = {
    memberships,
    company: current?.company ?? null,
    role: current?.role ?? null,
    canEdit: ["owner", "admin", "manager"].includes(current?.role ?? ""),
    userEmail: q.data?.email ?? null,
    userName: current?.full_name ?? q.data?.name ?? null,
    branchRole: branchAssignments.find((assignment) => assignment.role === "admin")?.role ?? branchAssignments[0]?.role ?? null,
    branchAssignments,
    isBranchScoped: branchScoped,
    loading: q.isLoading,
    switchCompany: (id) => {
      localStorage.setItem(KEY, id);
      setActiveId(id);
      qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== "memberships" });
    },
  };
  return <WorkspaceCtx.Provider value={value}>{children}</WorkspaceCtx.Provider>;
}

export function useWorkspace() {
  const c = useContext(WorkspaceCtx);
  if (!c) throw new Error("useWorkspace outside provider");
  return c;
}
