import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, Boxes, Building2, Users } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/lib/workspace";
import { formatBDT, formatNumber } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/app/branch-monitoring")({
  head: () => ({ meta: [
    { title: "Branch Monitoring — NexusIQ" }, { name: "description", content: "Monitor branch staffing, stock locations and recorded sales." },
    { property: "og:title", content: "Branch Monitoring — NexusIQ" }, { property: "og:description", content: "Live operational metrics for accessible branches." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: BranchMonitoring,
});

function BranchMonitoring() {
  const { company } = useWorkspace();
  const q = useQuery({
    queryKey: ["branch-monitoring", company?.id], enabled: !!company,
    queryFn: async () => {
      if (!company) return [];
      const [branches, employees, warehouses, orders, sales] = await Promise.all([
        supabase.from("branches").select("id,name,branch_code,status").eq("company_id", company.id).order("name"),
        supabase.from("employees").select("id,branch_id,employment_status").eq("company_id", company.id),
        supabase.from("warehouses").select("id,branch_id").eq("company_id", company.id),
        supabase.from("purchase_orders").select("id,branch_id,status").eq("company_id", company.id),
        supabase.from("sales_transactions").select("id,branch_id,total_amount,transaction_date").eq("company_id", company.id),
      ]);
      const error = branches.error ?? employees.error ?? warehouses.error ?? orders.error ?? sales.error;
      if (error) throw error;
      const warehouseRows = warehouses.data ?? [];
      const warehouseBranch = new Map(warehouseRows.map((warehouse) => [warehouse.id, warehouse.branch_id]));
      const warehouseIds = warehouseRows.map((warehouse) => warehouse.id);
      let inventoryRows: { warehouse_id: string; quantity: number }[] = [];
      if (warehouseIds.length) {
        const inventory = await supabase.from("inventory").select("warehouse_id,quantity").eq("company_id", company.id).in("warehouse_id", warehouseIds);
        if (inventory.error) throw inventory.error;
        inventoryRows = inventory.data ?? [];
      }
      return (branches.data ?? []).map((branch) => {
        const branchEmployees = (employees.data ?? []).filter((row) => row.branch_id === branch.id);
        const branchWarehouses = (warehouses.data ?? []).filter((row) => row.branch_id === branch.id);
        const branchOrders = (orders.data ?? []).filter((row) => row.branch_id === branch.id);
        const branchSales = (sales.data ?? []).filter((row) => row.branch_id === branch.id);
        return {
          ...branch,
          activeEmployees: branchEmployees.filter((employee) => employee.employment_status === "active").length,
          employeeTotal: branchEmployees.length,
          warehouseCount: branchWarehouses.length,
          stockUnits: inventoryRows.filter((row) => warehouseBranch.get(row.warehouse_id) === branch.id).reduce((sum, row) => sum + row.quantity, 0),
          orderCount: branchOrders.length,
          openOrders: branchOrders.filter((order) => order.status === "draft" || order.status === "approved").length,
          salesCount: branchSales.length,
          recordedSales: branchSales.reduce((sum, sale) => sum + Number(sale.total_amount ?? 0), 0),
        };
      });
    },
  });
  const branches = q.data ?? [];
  const active = branches.filter((branch) => branch.status === "active").length;
  const people = branches.reduce((sum, branch) => sum + branch.activeEmployees, 0);
  const openOrders = branches.reduce((sum, branch) => sum + branch.openOrders, 0);
  const sales = branches.reduce((sum, branch) => sum + branch.recordedSales, 0);

  return <>
    <PageHeader title="Branch Monitoring" description="Current branch activity based on recorded company data." />
    {q.isError && <p className="mb-4 text-sm text-destructive">Branch activity could not be loaded. Check your access and try again.</p>}
    <div className="grid gap-5 border-y py-5 sm:grid-cols-2 xl:grid-cols-5">
      <Metric icon={Building2} label="Active branches" value={formatNumber(active)} />
      <Metric icon={Users} label="Active employees" value={formatNumber(people)} />
      <Metric icon={ArrowDownToLine} label="Open purchase orders" value={formatNumber(openOrders)} />
      <Metric icon={Boxes} label="Stock units" value={formatNumber(branches.reduce((sum, branch) => sum + branch.stockUnits, 0))} />
      <Metric icon={Boxes} label="Recorded sales" value={formatBDT(sales, company?.currency)} />
    </div>
    <section className="mt-8">
      <div className="flex items-center justify-between gap-4 border-y py-4"><h2 className="font-medium">Locations</h2><span className="text-sm text-muted-foreground">{branches.length} branches</span></div>
      {q.isLoading ? <p className="py-8 text-sm text-muted-foreground">Loading branch data…</p> : branches.length ? <div className="divide-y">{branches.map((branch) => <article key={branch.id} className="grid gap-3 py-5 md:grid-cols-[minmax(0,1.3fr)_repeat(5,minmax(0,1fr))_auto] md:items-center">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">{branch.name}</h3><span className="font-mono text-xs text-muted-foreground">{branch.branch_code}</span><Badge variant={branch.status === "active" ? "secondary" : "outline"}>{branch.status}</Badge></div><p className="mt-1 text-xs text-muted-foreground">Recorded activity: {branch.salesCount} sales · {branch.orderCount} purchase orders</p></div>
        <MiniMetric label="Employees" value={`${branch.activeEmployees} active / ${branch.employeeTotal}`} />
        <MiniMetric label="Warehouses" value={formatNumber(branch.warehouseCount)} />
        <MiniMetric label="Stock units" value={formatNumber(branch.stockUnits)} />
        <MiniMetric label="Open orders" value={formatNumber(branch.openOrders)} />
        <MiniMetric label="Recorded sales" value={formatBDT(branch.recordedSales, company?.currency)} />
        <Button asChild size="sm" variant="outline"><Link to="/app/branch/$branchId" params={{ branchId: branch.id }}>Open branch</Link></Button>
      </article>)}</div> : <p className="py-10 text-center text-sm text-muted-foreground">No branches are available in this workspace.</p>}
    </section>
  </>;
}

function Metric({ icon: Icon, label, value }: { icon: typeof Building2; label: string; value: string }) {
  return <div className="flex items-start gap-3"><Icon className="mt-0.5 size-4 text-muted-foreground" /><div><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div></div>;
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return <div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-sm font-medium tabular-nums">{value}</p></div>;
}