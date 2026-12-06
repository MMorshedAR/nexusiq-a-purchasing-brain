import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Banknote, CalendarDays, CircleDollarSign, LockKeyhole, Save } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useWorkspace } from "@/lib/workspace";
import { canManagePayroll } from "@/lib/branch-access";
import { calculateNetSalaryCents, formatSalaryCents, salaryPeriodForMonth } from "@/lib/management";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/app/payroll")({
  head: () => ({ meta: [
    { title: "Salary & Payroll — NexusIQ" }, { name: "description", content: "Manage compensation and record payroll payments." },
    { property: "og:title", content: "Salary & Payroll — NexusIQ" }, { property: "og:description", content: "Restricted branch payroll and compensation records." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Payroll,
});

type Branch = Pick<Tables<"branches">, "id" | "name" | "status">;
type Employee = Pick<Tables<"employees">, "id" | "branch_id" | "full_name" | "employee_code" | "employment_status">;
type Compensation = Tables<"employee_compensation">;
type PayrollRecord = Tables<"payroll_records">;

function Payroll() {
  const { company, role, branchRole, branchAssignments } = useWorkspace();
  const authorized = canManagePayroll(role, branchRole);
  const qc = useQueryClient();
  const monthNow = new Date().toISOString().slice(0, 7);
  const [branchId, setBranchId] = useState("");
  const [month, setMonth] = useState(monthNow);
  const [employeeId, setEmployeeId] = useState("");
  const [compensation, setCompensation] = useState({ basic: "", allowances: "0", bonuses: "0", deductions: "0", effective_from: `${monthNow}-01` });
  const [busy, setBusy] = useState(false);
  const [paymentRow, setPaymentRow] = useState<PayrollRecord | null>(null);
  const [payment, setPayment] = useState({ date: new Date().toISOString().slice(0, 10), method: "bank_transfer", reference: "" });
  const branchesQuery = useQuery({
    queryKey: ["payroll-branches", company?.id], enabled: !!company && authorized,
    queryFn: async () => {
      if (!company) return [];
      const { data, error } = await supabase.from("branches").select("id,name,status").eq("company_id", company.id).order("name");
      if (error) throw error;
      return data as Branch[];
    },
  });
  const branches = branchesQuery.data ?? [];
  const availableBranches = role === "owner" ? branches : branches.filter((branch) => branchAssignments.some((assignment) => assignment.branch_id === branch.id && assignment.role === "admin"));
  const activeBranchId = availableBranches.some((branch) => branch.id === branchId) ? branchId : availableBranches[0]?.id ?? "";
  const employeesQuery = useQuery({
    queryKey: ["payroll-employees", company?.id, activeBranchId], enabled: !!company && authorized && !!activeBranchId,
    queryFn: async () => {
      if (!company || !activeBranchId) return [];
      const { data, error } = await supabase.from("employees").select("id,branch_id,full_name,employee_code,employment_status").eq("company_id", company.id).eq("branch_id", activeBranchId).order("full_name");
      if (error) throw error;
      return data as Employee[];
    },
  });
  const compensationQuery = useQuery({
    queryKey: ["employee-compensation", company?.id, activeBranchId], enabled: !!company && authorized && !!activeBranchId,
    queryFn: async () => {
      if (!company || !activeBranchId) return [];
      const { data, error } = await supabase.from("employee_compensation").select("*").eq("company_id", company.id).eq("branch_id", activeBranchId).order("effective_from", { ascending: false });
      if (error) throw error;
      return data as Compensation[];
    },
  });
  const period = useMemo(() => {
    try { return salaryPeriodForMonth(month); } catch { return ""; }
  }, [month]);
  const payrollQuery = useQuery({
    queryKey: ["payroll-records", company?.id, activeBranchId, period], enabled: !!company && authorized && !!activeBranchId && !!period,
    queryFn: async () => {
      if (!company || !activeBranchId || !period) return [];
      const { data, error } = await supabase.from("payroll_records").select("*").eq("company_id", company.id).eq("branch_id", activeBranchId).eq("salary_period", period).order("created_at", { ascending: false });
      if (error) throw error;
      return data as PayrollRecord[];
    },
  });
  const employees = employeesQuery.data ?? [];
  const employeeNames = new Map(employees.map((employee) => [employee.id, `${employee.full_name} · ${employee.employee_code}`]));
  const currentCompensation = compensationQuery.data ?? [];

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["payroll-records", company?.id, activeBranchId, period] }),
      qc.invalidateQueries({ queryKey: ["employee-compensation", company?.id, activeBranchId] }),
      qc.invalidateQueries({ queryKey: ["payroll-employees", company?.id, activeBranchId] }),
    ]);
  }
  async function saveCompensation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!employeeId || !authorized || busy) return;
    setBusy(true);
    try {
      calculateNetSalaryCents(compensation.basic, compensation.allowances, compensation.bonuses, compensation.deductions);
      const { error } = await supabase.rpc("set_employee_compensation", {
        _employee: employeeId, _basic: Number(compensation.basic), _allowances: Number(compensation.allowances),
        _bonuses: Number(compensation.bonuses), _deductions: Number(compensation.deductions), _effective_from: compensation.effective_from,
      });
      if (error) throw error;
      toast.success("Compensation saved.");
      setCompensation((old) => ({ ...old, basic: "", allowances: "0", bonuses: "0", deductions: "0" }));
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Compensation could not be saved."); }
    finally { setBusy(false); }
  }
  async function generatePayroll() {
    if (!activeBranchId || !period || !authorized || busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("generate_branch_payroll", { _branch: activeBranchId, _period: period });
      if (error) throw error;
      toast.success(`${data ?? 0} payroll record${data === 1 ? "" : "s"} generated for ${month}.`);
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Payroll could not be generated."); }
    finally { setBusy(false); }
  }
  async function markPaid(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !paymentRow || !authorized || busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("payroll_records").update({ payment_status: "paid", payment_date: payment.date, payment_method: payment.method, transaction_reference: payment.reference.trim() || null }).eq("id", paymentRow.id).eq("company_id", company.id);
      if (error) throw error;
      toast.success("Payment recorded. No funds were transferred by NexusIQ.");
      setPaymentRow(null);
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Payment details could not be saved."); }
    finally { setBusy(false); }
  }

  if (!authorized) return <><PageHeader title="Salary & Payroll" description="Compensation details are restricted." /><div className="flex items-start gap-3 border-y py-6"><LockKeyhole className="mt-1 size-5 text-muted-foreground" /><p className="max-w-xl text-sm text-muted-foreground">Only the company Owner and assigned branch admins can view or manage salary and payroll details.</p></div></>;

  return <>
    <PageHeader title="Salary & Payroll" description="Manage branch compensation and record payments manually." />
    <div className="flex flex-wrap items-end gap-4 border-y py-4">
      <div className="min-w-52 space-y-2"><Label>Branch</Label><Select value={activeBranchId} onValueChange={setBranchId}><SelectTrigger><SelectValue placeholder="Choose branch" /></SelectTrigger><SelectContent>{availableBranches.map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="w-44 space-y-2"><Label htmlFor="payroll-month">Salary period</Label><Input id="payroll-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></div>
      <Button onClick={() => void generatePayroll()} disabled={busy || !activeBranchId || !period}><CalendarDays />{busy ? "Processing…" : "Generate payroll"}</Button>
    </div>
    <div className="mt-4 flex items-start gap-2 text-sm text-muted-foreground"><LockKeyhole className="mt-0.5 size-4 shrink-0" /><p>Payment entry only records that money was paid. No transfer or external payment integration occurs.</p></div>
    {branchesQuery.isError && <p className="mt-4 text-sm text-destructive">Branch list could not be loaded.</p>}
    <section className="mt-7 max-w-5xl">
      <div className="flex items-center gap-3 border-y py-4"><CircleDollarSign className="size-5 text-primary" /><div><h2 className="font-medium">Set compensation</h2><p className="text-sm text-muted-foreground">A new effective date closes the previous compensation record for this employee.</p></div></div>
      <form onSubmit={saveCompensation} className="grid gap-4 border-b py-5 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-2 sm:col-span-2 lg:col-span-1"><Label>Employee</Label><Select value={employeeId} onValueChange={setEmployeeId}><SelectTrigger><SelectValue placeholder="Choose employee" /></SelectTrigger><SelectContent>{employees.filter((employee) => employee.employment_status === "active").map((employee) => <SelectItem key={employee.id} value={employee.id}>{employee.full_name} · {employee.employee_code}</SelectItem>)}</SelectContent></Select></div>
        <MoneyField label="Basic salary" value={compensation.basic} onChange={(basic) => setCompensation((old) => ({ ...old, basic }))} required />
        <MoneyField label="Allowances" value={compensation.allowances} onChange={(allowances) => setCompensation((old) => ({ ...old, allowances }))} />
        <MoneyField label="Bonuses" value={compensation.bonuses} onChange={(bonuses) => setCompensation((old) => ({ ...old, bonuses }))} />
        <MoneyField label="Deductions" value={compensation.deductions} onChange={(deductions) => setCompensation((old) => ({ ...old, deductions }))} />
        <div className="space-y-2"><Label htmlFor="effective-from">Effective from</Label><Input id="effective-from" type="date" required value={compensation.effective_from} onChange={(event) => setCompensation((old) => ({ ...old, effective_from: event.target.value }))} /></div>
        <div className="flex items-end"><Button disabled={busy || !employeeId || !compensation.basic}><Save />Save compensation</Button></div>
      </form>
      <div className="divide-y">{currentCompensation.slice(0, 8).map((row) => <div key={row.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,1fr))]"><p className="font-medium">{employeeNames.get(row.employee_id) ?? "Employee"}</p><p className="text-sm">Basic {formatSalaryCents(Math.round(row.basic_salary * 100), company?.currency)}</p><p className="text-sm">Allowances {formatSalaryCents(Math.round(row.allowances * 100), company?.currency)}</p><p className="text-xs text-muted-foreground">Effective {row.effective_from}{row.effective_to ? ` – ${row.effective_to}` : " · current"}</p></div>)}</div>
    </section>
    <section className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-3 border-y py-4"><div><h2 className="font-medium">Payroll records</h2><p className="text-sm text-muted-foreground">{month || "Choose a month"} · duplicate employee periods are skipped</p></div><Badge variant="outline">{payrollQuery.data?.length ?? 0} records</Badge></div>
      {payrollQuery.isError && <p className="py-4 text-sm text-destructive">Payroll records could not be loaded.</p>}
      <div className="divide-y">{(payrollQuery.data ?? []).map((row) => <article key={row.id} className="grid gap-3 py-4 md:grid-cols-[minmax(0,1.2fr)_repeat(2,minmax(0,1fr))_auto] md:items-center">
        <div><p className="font-medium">{employeeNames.get(row.employee_id) ?? "Employee"}</p><p className="mt-1 text-xs text-muted-foreground">Basic {formatSalaryCents(Math.round(row.basic_salary * 100), company?.currency)} · allowances {formatSalaryCents(Math.round(row.allowances * 100), company?.currency)} · deductions {formatSalaryCents(Math.round(row.deductions * 100), company?.currency)}</p></div>
        <div><p className="text-xs text-muted-foreground">Net salary</p><p className="mt-1 font-semibold tabular-nums">{formatSalaryCents(Math.round(Number(row.net_salary ?? 0) * 100), company?.currency)}</p></div>
        <div><Badge variant={row.payment_status === "paid" ? "secondary" : "outline"}>{row.payment_status}</Badge><p className="mt-1 text-xs text-muted-foreground">{row.payment_date ? `Paid ${row.payment_date}` : "Not yet recorded as paid"}</p></div>
        {row.payment_status === "paid" ? <p className="text-xs text-muted-foreground">{row.payment_method?.replaceAll("_", " ")}{row.transaction_reference ? ` · ${row.transaction_reference}` : ""}</p> : <Button variant="outline" size="sm" onClick={() => { setPaymentRow(row); setPayment({ date: new Date().toISOString().slice(0, 10), method: "bank_transfer", reference: "" }); }}><Banknote />Record payment</Button>}
      </article>)}</div>
      {payrollQuery.isSuccess && payrollQuery.data.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No payroll records for this branch and period. Generate payroll after setting active employee compensation.</p>}
    </section>
    <Dialog open={!!paymentRow} onOpenChange={(open) => { if (!open) setPaymentRow(null); }}>
      <DialogContent><DialogHeader><DialogTitle>Record a manual payment</DialogTitle><DialogDescription>Save the payment details for {paymentRow ? employeeNames.get(paymentRow.employee_id) ?? "this employee" : "this employee"}. NexusIQ will not send money.</DialogDescription></DialogHeader>
        <form onSubmit={markPaid} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="payment-date">Payment date</Label><Input id="payment-date" type="date" required value={payment.date} onChange={(event) => setPayment((old) => ({ ...old, date: event.target.value }))} /></div>
          <div className="space-y-2"><Label>Payment method</Label><Select value={payment.method} onValueChange={(method) => setPayment((old) => ({ ...old, method }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="bank_transfer">Bank transfer</SelectItem><SelectItem value="cash">Cash</SelectItem><SelectItem value="mobile_financial_service">Mobile financial service</SelectItem><SelectItem value="cheque">Cheque</SelectItem><SelectItem value="other">Other</SelectItem></SelectContent></Select></div>
          <div className="space-y-2"><Label htmlFor="payment-reference">Reference or transaction ID</Label><Input id="payment-reference" value={payment.reference} onChange={(event) => setPayment((old) => ({ ...old, reference: event.target.value }))} maxLength={120} /></div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setPaymentRow(null)}>Cancel</Button><Button disabled={busy}><Save />{busy ? "Saving…" : "Save paid status"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}

function MoneyField({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  const id = `salary-${label.toLowerCase().replaceAll(" ", "-")}`;
  return <div className="space-y-2"><Label htmlFor={id}>{label} (BDT)</Label><Input id={id} type="number" min="0" step="0.01" required={required} value={value} onChange={(event) => onChange(event.target.value)} /></div>;
}