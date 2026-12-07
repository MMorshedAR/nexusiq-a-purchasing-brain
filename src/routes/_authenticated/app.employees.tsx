import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Search, UserRound, UserRoundPlus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useWorkspace } from "@/lib/workspace";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/app/employees")({
  head: () => ({ meta: [
    { title: "Employees & Managers — NexusIQ" }, { name: "description", content: "Manage employee records for company branches." },
    { property: "og:title", content: "Employees & Managers — NexusIQ" }, { property: "og:description", content: "Branch employee directory and assignments." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Employees,
});

type Employee = Tables<"employees">;
type Branch = Pick<Tables<"branches">, "id" | "name" | "status">;

function Employees() {
  const { company, role, branchRole, branchAssignments } = useWorkspace();
  const canManage = role === "owner" || branchRole === "admin";
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ branch_id: "", full_name: "", email: "", phone: "", department: "", designation: "", employment_type: "full_time", joining_date: "" });
  const branchesQuery = useQuery({
    queryKey: ["employee-branches", company?.id], enabled: !!company,
    queryFn: async () => {
      if (!company) return [];
      const { data, error } = await supabase.from("branches").select("id,name,status").eq("company_id", company.id).order("name");
      if (error) throw error;
      return data as Branch[];
    },
  });
  const employeesQuery = useQuery({
    queryKey: ["employees", company?.id], enabled: !!company,
    queryFn: async () => {
      if (!company) return [];
      const { data, error } = await supabase.from("employees").select("*").eq("company_id", company.id).order("created_at", { ascending: false });
      if (error) throw error;
      return data as Employee[];
    },
  });
  const branches = branchesQuery.data ?? [];
  const allowedBranches = role === "owner" ? branches : branches.filter((branch) => branchAssignments.some((assignment) => assignment.branch_id === branch.id && assignment.role === "admin"));
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));
  const employees = useMemo(() => (employeesQuery.data ?? []).filter((employee) => {
    const text = `${employee.full_name} ${employee.employee_code} ${employee.email ?? ""} ${employee.department ?? ""} ${employee.designation ?? ""}`.toLowerCase();
    return text.includes(search.trim().toLowerCase());
  }), [employeesQuery.data, search]);

  async function addEmployee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !canManage || busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("employees").insert({
        company_id: company.id, branch_id: form.branch_id, full_name: form.full_name.trim(),
        email: form.email.trim().toLowerCase() || null, phone: form.phone.trim() || null,
        department: form.department.trim() || null, designation: form.designation.trim() || null,
        employment_type: form.employment_type, joining_date: form.joining_date || null, employment_status: "active",
      });
      if (error) throw error;
      toast.success("Employee record added.");
      setForm((old) => ({ ...old, full_name: "", email: "", phone: "", department: "", designation: "", joining_date: "" }));
      await qc.invalidateQueries({ queryKey: ["employees", company.id] });
    } catch (error) { toast.error(error instanceof Error ? error.message : "Employee could not be added."); }
    finally { setBusy(false); }
  }

  async function updateStatus(employee: Employee, employment_status: string) {
    if (!company || !canManage) return;
    const { error } = await supabase.from("employees").update({ employment_status }).eq("id", employee.id).eq("company_id", company.id);
    if (error) toast.error(error.message);
    else { toast.success("Employee status updated."); await qc.invalidateQueries({ queryKey: ["employees", company.id] }); }
  }
  function canManageEmployee(employee: Employee) {
    return role === "owner" || branchAssignments.some((assignment) => assignment.branch_id === employee.branch_id && assignment.role === "admin");
  }

  return <>
    <PageHeader title="Employees & Managers" description="People records stay separate from workspace sign-in accounts." />
    {employeesQuery.isError && <p className="mb-4 text-sm text-destructive">Employee records could not be loaded.</p>}
    <div className="flex flex-wrap items-end justify-between gap-4 border-y py-4">
      <div className="flex items-center gap-3"><UserRound className="size-5 text-primary" /><div><h2 className="font-medium">Employee directory</h2><p className="text-sm text-muted-foreground">{employees.length} records visible to your branch access</p></div></div>
      <div className="relative w-full sm:max-w-xs"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" aria-label="Search employees" placeholder="Name, code or department" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
    </div>
    {canManage && <form onSubmit={addEmployee} className="max-w-4xl border-b py-5">
      <h3 className="mb-4 font-medium">Add an employee</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-2"><Label htmlFor="employee-name">Full name</Label><Input id="employee-name" required value={form.full_name} onChange={(event) => setForm((old) => ({ ...old, full_name: event.target.value }))} /></div>
        <div className="space-y-2"><Label>Branch</Label><Select value={form.branch_id} onValueChange={(branch_id) => setForm((old) => ({ ...old, branch_id }))}><SelectTrigger><SelectValue placeholder="Choose branch" /></SelectTrigger><SelectContent>{allowedBranches.filter((branch) => branch.status === "active").map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="employee-email">Email</Label><Input id="employee-email" type="email" value={form.email} onChange={(event) => setForm((old) => ({ ...old, email: event.target.value }))} /></div>
        <div className="space-y-2"><Label htmlFor="employee-phone">Phone</Label><Input id="employee-phone" value={form.phone} onChange={(event) => setForm((old) => ({ ...old, phone: event.target.value }))} /></div>
        <div className="space-y-2"><Label htmlFor="employee-department">Department</Label><Input id="employee-department" value={form.department} onChange={(event) => setForm((old) => ({ ...old, department: event.target.value }))} /></div>
        <div className="space-y-2"><Label htmlFor="employee-designation">Job title</Label><Input id="employee-designation" value={form.designation} onChange={(event) => setForm((old) => ({ ...old, designation: event.target.value }))} /></div>
        <div className="space-y-2"><Label>Employment type</Label><Select value={form.employment_type} onValueChange={(employment_type) => setForm((old) => ({ ...old, employment_type }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="full_time">Full-time</SelectItem><SelectItem value="part_time">Part-time</SelectItem><SelectItem value="contract">Contract</SelectItem><SelectItem value="temporary">Temporary</SelectItem></SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="employee-joining">Joining date</Label><Input id="employee-joining" type="date" value={form.joining_date} onChange={(event) => setForm((old) => ({ ...old, joining_date: event.target.value }))} /></div>
      </div>
      <Button className="mt-4" disabled={busy || !form.branch_id || !form.full_name.trim()}><UserRoundPlus />{busy ? "Saving…" : "Add employee"}</Button>
    </form>}
    {!canManage && <p className="border-b py-4 text-sm text-muted-foreground">Only the company Owner and assigned branch admins can edit employee records.</p>}
    <div className="divide-y">
      {employees.map((employee) => <article key={employee.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))] sm:items-center">
        <div className="min-w-0"><p className="truncate font-medium">{employee.full_name}</p><p className="mt-1 text-xs text-muted-foreground">{employee.employee_code} · {branchNames.get(employee.branch_id) ?? "Branch"}</p></div>
        <div><p className="text-sm">{employee.designation || "—"}</p><p className="text-xs text-muted-foreground">{employee.department || "No department"}</p></div>
        <div><p className="text-sm">{employee.email || employee.phone || "No contact details"}</p><p className="text-xs text-muted-foreground">{employee.employment_type.replaceAll("_", " ")}</p></div>
        {canManageEmployee(employee) ? <Select value={employee.employment_status} onValueChange={(value) => void updateStatus(employee, value)}><SelectTrigger aria-label={`Status for ${employee.full_name}`} className="w-36"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem><SelectItem value="terminated">Terminated</SelectItem><SelectItem value="on_leave">On leave</SelectItem></SelectContent></Select> : <Badge variant={employee.employment_status === "active" ? "secondary" : "outline"}>{employee.employment_status.replaceAll("_", " ")}</Badge>}
      </article>)}
      {!employeesQuery.isLoading && employees.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No employee records match this view.</p>}
    </div>
  </>;
}