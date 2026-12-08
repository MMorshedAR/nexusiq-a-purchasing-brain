import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ArrowLeft, Boxes, CircleDollarSign, ClipboardList, Plus, Printer, Store, Users } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useWorkspace } from "@/lib/workspace";
import { formatBDT, formatNumber } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/app/branch/$branchId")({
  head: () => ({ meta: [
    { title: "Branch Dashboard — NexusIQ" }, { name: "description", content: "Branch operations, stock, purchasing and recorded sales." },
    { property: "og:title", content: "Branch Dashboard — NexusIQ" }, { property: "og:description", content: "Operational data for a single authorized NexusIQ branch." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: BranchDashboard,
});

type Branch = Tables<"branches">;
type Employee = Pick<Tables<"employees">, "id" | "full_name" | "employment_status">;
type Warehouse = Pick<Tables<"warehouses">, "id" | "name">;
type Product = Pick<Tables<"products">, "id" | "sku" | "name" | "unit" | "sell_price">;
type StockRow = Pick<Tables<"inventory">, "id" | "product_id" | "warehouse_id" | "quantity">;
type Order = Pick<Tables<"purchase_orders">, "id" | "po_number" | "status" | "order_date" | "expected_date">;
type Sale = Pick<Tables<"sales_transactions">, "id" | "transaction_date" | "total_amount">;
type SaleLine = Pick<Tables<"sales_transaction_items">, "id" | "transaction_id" | "product_id" | "quantity" | "unit_price" | "line_total">;

function BranchDashboard() {
  const { branchId } = Route.useParams();
  const { company, role, canEdit, branchAssignments } = useWorkspace();
  const qc = useQueryClient();
  const monthNow = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(monthNow);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState([{ product_id: "", warehouse_id: "", quantity: 1 }]);
  const [saleDate, setSaleDate] = useState(new Date().toISOString().slice(0, 10));
  const [stockForm, setStockForm] = useState({ product_id: "", warehouse_id: "", quantity: "0" });
  const periodStart = `${month}-01`;
  const periodEnd = useMemo(() => {
    const [yearText, monthText] = month.split("-");
    const year = Number(yearText);
    const monthIndex = Number(monthText);
    if (!Number.isInteger(year) || !Number.isInteger(monthIndex) || monthIndex < 1 || monthIndex > 12) return "";
    return new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
  }, [month]);
  const assignment = branchAssignments.find((item) => item.branch_id === branchId);
  const canEditBranchOps = canEdit || assignment?.role === "admin" || assignment?.role === "manager";
  const dataQuery = useQuery({
    queryKey: ["branch-dashboard", company?.id, branchId, month], enabled: !!company && !!periodEnd,
    queryFn: async () => {
      if (!company) throw new Error("No workspace is selected.");
      const { data: branch, error: branchError } = await supabase.from("branches").select("*").eq("company_id", company.id).eq("id", branchId).maybeSingle();
      if (branchError) throw branchError;
      if (!branch) throw new Error("This branch is unavailable for your account.");
      const [employees, warehouses, products, orders, sales] = await Promise.all([
        supabase.from("employees").select("id,full_name,employment_status").eq("company_id", company.id).eq("branch_id", branchId),
        supabase.from("warehouses").select("id,name").eq("company_id", company.id).eq("branch_id", branchId).order("name"),
        supabase.from("products").select("id,sku,name,unit,sell_price").eq("company_id", company.id).order("name"),
        supabase.from("purchase_orders").select("id,po_number,status,order_date,expected_date").eq("company_id", company.id).eq("branch_id", branchId).order("order_date", { ascending: false }).limit(50),
        supabase.from("sales_transactions").select("id,transaction_date,total_amount").eq("company_id", company.id).eq("branch_id", branchId).gte("transaction_date", periodStart).lt("transaction_date", periodEnd).order("transaction_date", { ascending: false }).limit(100),
      ]);
      const dataError = employees.error ?? warehouses.error ?? products.error ?? orders.error ?? sales.error;
      if (dataError) throw dataError;
      const warehouseIds = (warehouses.data ?? []).map((warehouse) => warehouse.id);
      let stockRows: StockRow[] = [];
      if (warehouseIds.length) {
        const { data, error } = await supabase.from("inventory").select("id,product_id,warehouse_id,quantity").eq("company_id", company.id).in("warehouse_id", warehouseIds);
        if (error) throw error;
        stockRows = data as StockRow[];
      }
      const saleIds = (sales.data ?? []).map((sale) => sale.id);
      let saleLines: SaleLine[] = [];
      if (saleIds.length) {
        const { data, error } = await supabase.from("sales_transaction_items").select("id,transaction_id,product_id,quantity,unit_price,line_total").eq("company_id", company.id).in("transaction_id", saleIds);
        if (error) throw error;
        saleLines = data as SaleLine[];
      }
      return {
        branch: branch as Branch,
        employees: (employees.data ?? []) as Employee[],
        warehouses: (warehouses.data ?? []) as Warehouse[],
        products: (products.data ?? []) as Product[],
        orders: (orders.data ?? []) as Order[],
        sales: (sales.data ?? []) as Sale[],
        stockRows,
        saleLines,
      };
    },
  });
  const snapshot = dataQuery.data;
  const stockUnits = snapshot?.stockRows.reduce((total, row) => total + row.quantity, 0) ?? 0;
  const activeEmployees = snapshot?.employees.filter((employee) => employee.employment_status === "active").length ?? 0;
  const salesTotal = snapshot?.sales.reduce((total, sale) => total + Number(sale.total_amount), 0) ?? 0;
  const productMap = new Map((snapshot?.products ?? []).map((product) => [product.id, product]));
  const warehouseMap = new Map((snapshot?.warehouses ?? []).map((warehouse) => [warehouse.id, warehouse]));

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["branch-dashboard", company?.id, branchId] }),
      qc.invalidateQueries({ queryKey: ["branch-monitoring", company?.id] }),
      qc.invalidateQueries({ queryKey: ["overview", company?.id] }),
    ]);
  }
  async function recordSale(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !canEditBranchOps || busy) return;
    const validLines = lines.filter((line) => line.product_id && line.warehouse_id && Number.isInteger(line.quantity) && line.quantity > 0);
    if (!validLines.length) { toast.error("Add at least one product, warehouse and positive quantity."); return; }
    if (validLines.some((line) => !snapshot.warehouses.some((warehouse) => warehouse.id === line.warehouse_id))) { toast.error("Choose a warehouse assigned to this branch."); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("record_branch_sale", {
        _branch: branchId,
        _items: validLines.map(({ product_id, warehouse_id, quantity }) => ({ product_id, warehouse_id, quantity })),
        _transaction_date: saleDate,
      });
      if (error) throw error;
      toast.success("Sale recorded and branch stock updated.");
      setLines([{ product_id: "", warehouse_id: "", quantity: 1 }]);
      await refresh();
      if (data) toast.message(`Transaction ${data.slice(0, 8).toUpperCase()}`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Sale could not be recorded."); }
    finally { setBusy(false); }
  }
  async function saveStock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !snapshot || !canEditBranchOps || busy) return;
    const quantity = Number(stockForm.quantity);
    if (!Number.isInteger(quantity) || quantity < 0) { toast.error("Stock quantity must be a whole number of zero or more."); return; }
    if (!snapshot.warehouses.some((warehouse) => warehouse.id === stockForm.warehouse_id)) { toast.error("Choose a warehouse assigned to this branch."); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from("inventory").upsert({ company_id: company.id, product_id: stockForm.product_id, warehouse_id: stockForm.warehouse_id, quantity, updated_at: new Date().toISOString() }, { onConflict: "product_id,warehouse_id" });
      if (error) throw error;
      toast.success("Branch stock updated.");
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Stock could not be updated."); }
    finally { setBusy(false); }
  }

  if (dataQuery.isLoading) return <div className="py-10 text-sm text-muted-foreground">Loading branch data…</div>;
  if (dataQuery.isError || !snapshot) return <><PageHeader title="Branch Dashboard" description="Branch data could not be loaded." /><p className="border-y py-5 text-sm text-destructive">{dataQuery.error instanceof Error ? dataQuery.error.message : "This branch is unavailable for your account."}</p><Button asChild variant="outline" className="mt-4"><Link to="/app/branch-monitoring">Back to branches</Link></Button></>;
  const branch = snapshot.branch;

  return <>
    <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2"><Link to="/app/branch-monitoring"><ArrowLeft />All branches</Link></Button>
    <PageHeader title={branch.name} description={`${branch.branch_code} · ${branch.address ?? "No address recorded"}`} actions={<Badge variant={branch.status === "active" ? "secondary" : "outline"}>{branch.status}</Badge>} />
    <div className="flex flex-wrap items-end gap-3 border-y py-4"><div className="w-48 space-y-2"><Label htmlFor="branch-sales-month">Sales period</Label><Input id="branch-sales-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></div><p className="pb-2 text-sm text-muted-foreground">Sales below reflect stored transaction amounts only.</p><Button asChild variant="outline" className="ml-auto"><Link to="/app/inventory"><Boxes />Branch stock</Link></Button><Button asChild variant="outline"><Link to="/app/purchase-orders"><ClipboardList />Purchase orders</Link></Button></div>
    <div className="grid gap-5 border-b py-5 sm:grid-cols-2 xl:grid-cols-4">
      <Metric icon={Users} label="Active employees" value={formatNumber(activeEmployees)} />
      <Metric icon={Boxes} label="Stock units" value={formatNumber(stockUnits)} />
      <Metric icon={ClipboardList} label="Purchase orders" value={formatNumber(snapshot.orders.length)} />
      <Metric icon={CircleDollarSign} label={`Recorded sales · ${month}`} value={formatBDT(salesTotal, company?.currency)} />
    </div>
    <section className="mt-8 grid gap-8 xl:grid-cols-2">
      <div>
        <div className="flex items-center justify-between gap-3 border-y py-4"><div><h2 className="font-medium">Branch stock</h2><p className="text-sm text-muted-foreground">On-hand quantities for this branch’s warehouses.</p></div><Store className="size-5 text-primary" /></div>
        {canEditBranchOps && snapshot.products.length > 0 && snapshot.warehouses.length > 0 && <form onSubmit={saveStock} className="grid gap-3 border-b py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem_auto] sm:items-end">
          <div className="space-y-2"><Label>Product</Label><Select value={stockForm.product_id} onValueChange={(product_id) => setStockForm((old) => ({ ...old, product_id }))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{snapshot.products.map((product) => <SelectItem key={product.id} value={product.id}>{product.name} · {product.sku}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-2"><Label>Warehouse</Label><Select value={stockForm.warehouse_id} onValueChange={(warehouse_id) => setStockForm((old) => ({ ...old, warehouse_id }))}><SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{snapshot.warehouses.map((warehouse) => <SelectItem key={warehouse.id} value={warehouse.id}>{warehouse.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-2"><Label htmlFor="branch-stock-quantity">Quantity</Label><Input id="branch-stock-quantity" type="number" min="0" step="1" required value={stockForm.quantity} onChange={(event) => setStockForm((old) => ({ ...old, quantity: event.target.value }))} /></div>
          <Button disabled={busy || !stockForm.product_id || !stockForm.warehouse_id}><Boxes />Save stock</Button>
        </form>}
        <div className="divide-y">{snapshot.stockRows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{productMap.get(row.product_id)?.name ?? "Product"}</p><p className="text-xs text-muted-foreground">{warehouseMap.get(row.warehouse_id)?.name ?? "Warehouse"} · {productMap.get(row.product_id)?.sku ?? ""}</p></div><p className="tabular text-sm font-medium">{formatNumber(row.quantity)} {productMap.get(row.product_id)?.unit ?? "units"}</p></div>)}
          {snapshot.stockRows.length === 0 && <p className="py-8 text-sm text-muted-foreground">No stock records are assigned to this branch yet.</p>}
        </div>
      </div>
      <div>
        <div className="border-y py-4"><h2 className="font-medium">Record a branch sale</h2><p className="text-sm text-muted-foreground">Sales use the current catalog price and atomically reduce stock.</p></div>
        {canEditBranchOps && branch.status === "active" ? <form onSubmit={recordSale} className="space-y-3 border-b py-4">
          <div className="w-48 space-y-2"><Label htmlFor="branch-sale-date">Sale date</Label><Input id="branch-sale-date" type="date" required value={saleDate} onChange={(event) => setSaleDate(event.target.value)} /></div>
          {lines.map((line, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_6rem_auto]">
            <Select value={line.product_id} onValueChange={(product_id) => setLines((old) => old.map((item, i) => i === index ? { ...item, product_id } : item))}><SelectTrigger aria-label={`Sale product ${index + 1}`}><SelectValue placeholder="Product" /></SelectTrigger><SelectContent>{snapshot.products.map((product) => <SelectItem key={product.id} value={product.id}>{product.name} · {formatBDT(product.sell_price, company?.currency)}</SelectItem>)}</SelectContent></Select>
            <Select value={line.warehouse_id} onValueChange={(warehouse_id) => setLines((old) => old.map((item, i) => i === index ? { ...item, warehouse_id } : item))}><SelectTrigger aria-label={`Sale warehouse ${index + 1}`}><SelectValue placeholder="Warehouse" /></SelectTrigger><SelectContent>{snapshot.warehouses.map((warehouse) => <SelectItem key={warehouse.id} value={warehouse.id}>{warehouse.name}</SelectItem>)}</SelectContent></Select>
            <Input aria-label={`Sale quantity ${index + 1}`} type="number" min="1" step="1" value={line.quantity} onChange={(event) => setLines((old) => old.map((item, i) => i === index ? { ...item, quantity: Number(event.target.value) } : item))} />
            {lines.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label="Remove sale item" onClick={() => setLines((old) => old.filter((_, i) => i !== index))}><Printer className="rotate-180" /></Button>}
          </div>)}
          <div className="flex flex-wrap items-center justify-between gap-3"><Button type="button" variant="outline" size="sm" onClick={() => setLines((old) => [...old, { product_id: "", warehouse_id: "", quantity: 1 }])}><Plus />Add item</Button><Button disabled={busy || !snapshot.products.length || !snapshot.warehouses.length}>{busy ? "Saving…" : "Record sale"}</Button></div>
        </form> : <p className="border-b py-4 text-sm text-muted-foreground">{branch.status === "active" ? "Only company editors and assigned branch admins or managers can record sales." : "This branch is inactive, so new sales cannot be recorded."}</p>}
        <div className="flex items-center justify-between gap-3 border-b py-4"><h3 className="font-medium">Recorded sales this month</h3><span className="text-xs text-muted-foreground">{snapshot.sales.length} transactions</span></div>
        <div className="divide-y">{snapshot.sales.map((sale) => {
          const itemLines = snapshot.saleLines.filter((line) => line.transaction_id === sale.id);
          return <div key={sale.id} className="py-3"><div className="flex items-center justify-between gap-3"><p className="text-sm font-medium">{sale.transaction_date}</p><p className="tabular text-sm font-semibold">{formatBDT(sale.total_amount, company?.currency)}</p></div><p className="mt-1 text-xs text-muted-foreground">{itemLines.map((line) => `${productMap.get(line.product_id)?.name ?? "Product"} × ${line.quantity}`).join(" · ") || "Transaction details unavailable"}</p></div>;
        })}
        {snapshot.sales.length === 0 && <p className="py-8 text-sm text-muted-foreground">No recorded transactions for this month.</p>}</div>
      </div>
    </section>
  </>;
}

function Metric({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return <div className="flex items-start gap-3 py-3"><Icon className="mt-0.5 size-4 text-muted-foreground" /><div><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div></div>;
}