import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Copy, Pencil, Plus, Store, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useWorkspace } from "@/lib/workspace";
import { supabase } from "@/integrations/supabase/client";
import type { Enums, Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/app/branches")({
  head: () => ({ meta: [
    { title: "Branch Management — NexusIQ" }, { name: "description", content: "Create company branches and invite branch staff." },
    { property: "og:title", content: "Branch Management — NexusIQ" }, { property: "og:description", content: "Manage separate company branches and their team access." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Branches,
});

type Branch = Tables<"branches">;
type Invite = Pick<Tables<"team_invites">, "id" | "email" | "token" | "status" | "expires_at" | "branch_id" | "branch_role">;
type BranchMember = Pick<Tables<"branch_members">, "id" | "branch_id" | "user_id" | "full_name" | "role">;

function Branches() {
  const { company, role, userEmail } = useWorkspace();
  const owner = role === "owner";
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [description, setDescription] = useState("");
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [editForm, setEditForm] = useState({ name: "", branch_code: "", address: "", phone: "", email: "", opening_date: "", description: "" });
  const [inviteBranch, setInviteBranch] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Enums<"branch_access_role">>("manager");
  const branchesQuery = useQuery({
    queryKey: ["branches", company?.id], enabled: !!company,
    queryFn: async () => {
      if (!company) return [];
      const { data, error } = await supabase.from("branches").select("*").eq("company_id", company.id).order("name");
      if (error) throw error;
      return data as Branch[];
    },
  });
  const invitesQuery = useQuery({
    queryKey: ["branch-invites", company?.id], enabled: !!company && owner,
    queryFn: async () => {
      if (!company) return [];
      const { data, error } = await supabase.from("team_invites").select("id,email,token,status,expires_at,branch_id,branch_role").eq("company_id", company.id).not("branch_id", "is", null).order("created_at", { ascending: false });
      if (error) throw error;
      return data as Invite[];
    },
  });
  const membersQuery = useQuery({
    queryKey: ["branch-members", company?.id], enabled: !!company && owner,
    queryFn: async () => {
      if (!company) return [];
      const { data, error } = await supabase.from("branch_members").select("id,branch_id,user_id,full_name,role").eq("company_id", company.id).order("created_at");
      if (error) throw error;
      return data as BranchMember[];
    },
  });
  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["branches", company?.id] }),
      qc.invalidateQueries({ queryKey: ["branch-invites", company?.id] }),
      qc.invalidateQueries({ queryKey: ["branch-members", company?.id] }),
    ]);
  }
  async function createBranch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !owner || busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("branches").insert({ company_id: company.id, name: name.trim(), branch_code: code.trim().toUpperCase(), address: address.trim() || null, phone: phone.trim() || null, email: email.trim().toLowerCase() || null, opening_date: openingDate || null, description: description.trim() || null, status: "active" });
      if (error) throw error;
      toast.success("Branch created.");
      setName(""); setCode(""); setAddress(""); setPhone(""); setEmail(""); setOpeningDate(""); setDescription("");
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Branch could not be created."); }
    finally { setBusy(false); }
  }
  async function saveBranch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !owner || !editingBranch || busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("branches").update({
        name: editForm.name.trim(), branch_code: editForm.branch_code.trim().toUpperCase(),
        address: editForm.address.trim() || null, phone: editForm.phone.trim() || null,
        email: editForm.email.trim().toLowerCase() || null, opening_date: editForm.opening_date || null,
        description: editForm.description.trim() || null,
      }).eq("id", editingBranch.id).eq("company_id", company.id).select("id").single();
      if (error) throw error;
      toast.success("Branch details saved."); setEditingBranch(null); await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Branch details could not be saved."); }
    finally { setBusy(false); }
  }
  async function deleteBranch(branch: Branch) {
    if (!company || !owner || !window.confirm(`Delete ${branch.name}? This is only allowed when it has no assigned records.`)) return;
    setBusy(true);
    try {
      const [employees, compensation, payroll, warehouses, orders, sales, history, members, invites] = await Promise.all([
        supabase.from("employees").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("employee_compensation").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("payroll_records").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("warehouses").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("purchase_orders").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("sales_transactions").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("sales_history").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("branch_members").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
        supabase.from("team_invites").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("branch_id", branch.id),
      ]);
      const failed = [employees, compensation, payroll, warehouses, orders, sales, history, members, invites].find((result) => result.error);
      if (failed?.error) throw failed.error;
      const dependencies = [
        ["employees", employees.count], ["salary history", compensation.count], ["payroll records", payroll.count],
        ["warehouses", warehouses.count], ["purchase orders", orders.count], ["recorded sales", sales.count],
        ["sales history", history.count], ["assigned team members", members.count], ["pending invitations", invites.count],
      ].filter(([, count]) => Number(count ?? 0) > 0).map(([label, count]) => `${count} ${label}`);
      if (dependencies.length) throw new Error(`This branch still has ${dependencies.join(", ")}. Deactivate it instead of deleting its history.`);
      const { error } = await supabase.from("branches").delete().eq("id", branch.id).eq("company_id", company.id);
      if (error) throw error;
      toast.success("Branch deleted."); await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Branch could not be deleted."); }
    finally { setBusy(false); }
  }
  async function inviteStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || !owner || !inviteBranch || !userEmail || busy) return;
    setBusy(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      if (!authData.user) throw new Error("Sign in before inviting branch staff.");
      const { data, error } = await supabase.from("team_invites").insert({ company_id: company.id, email: inviteEmail.trim().toLowerCase(), role: "viewer", branch_id: inviteBranch, branch_role: inviteRole, invited_by: authData.user.id }).select("token").single();
      if (error) throw error;
      const link = `${window.location.origin}/invite/${data.token}`;
      try { await navigator.clipboard.writeText(link); toast.success("Branch invitation created and link copied."); }
      catch { toast.success(`Invitation created. Copy this link: ${link}`); }
      setInviteEmail(""); await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Invitation could not be created."); }
    finally { setBusy(false); }
  }
  async function toggleStatus(branch: Branch) {
    if (!company || !owner) return;
    const status = branch.status === "active" ? "inactive" : "active";
    const { error } = await supabase.from("branches").update({ status }).eq("id", branch.id).eq("company_id", company.id);
    if (error) toast.error(error.message); else { toast.success(`Branch ${status === "active" ? "activated" : "deactivated"}.`); await refresh(); }
  }
  async function copyInvite(invite: Invite) {
    const link = `${window.location.origin}/invite/${invite.token}`;
    try { await navigator.clipboard.writeText(link); toast.success("Invitation link copied."); }
    catch { toast.error(`Copy this invitation link: ${link}`); }
  }
  async function setMemberRole(member: BranchMember, nextRole: Enums<"branch_access_role">) {
    if (!owner || !company) return;
    try {
      const { error } = await supabase.rpc("manage_branch_member", { _branch: member.branch_id, _user: member.user_id, _role: nextRole });
      if (error) throw error;
      toast.success("Branch access updated."); await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Branch access could not be updated."); }
  }
  async function removeMember(member: BranchMember) {
    if (!owner || !window.confirm(`Remove branch access for ${member.full_name || "this member"}?`)) return;
    try {
      const { error } = await supabase.rpc("remove_branch_member", { _assignment: member.id });
      if (error) throw error;
      toast.success("Branch access removed."); await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Branch access could not be removed."); }
  }
  async function cancelInvite(invite: Invite) {
    if (!company || !owner || !window.confirm(`Cancel the invitation for ${invite.email}?`)) return;
    const { error } = await supabase.from("team_invites").update({ status: "revoked" }).eq("id", invite.id).eq("company_id", company.id);
    if (error) toast.error(error.message); else { toast.success("Branch invitation cancelled."); await refresh(); }
  }
  const branches = branchesQuery.data ?? [];
  const pending = (invitesQuery.data ?? []).filter((invite) => invite.status === "pending" && new Date(invite.expires_at).getTime() > Date.now());

  return <>
    <PageHeader title="Branch Management" description="Separate locations and branch-level team access." />
    {branchesQuery.isError && <p className="mb-4 text-sm text-destructive">Branches could not be loaded.</p>}
    <section className="border-y py-4"><div className="flex items-center justify-between gap-4"><div className="flex items-center gap-3"><Store className="size-5 text-primary" /><h2 className="font-medium">Company branches</h2></div><Badge variant="outline">{branches.length} locations</Badge></div>
      <div className="divide-y">{branches.map((branch) => <div key={branch.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="font-medium">{branch.name} <span className="ml-2 font-mono text-xs text-muted-foreground">{branch.branch_code}</span></p><p className="mt-1 text-sm text-muted-foreground">{[branch.address, branch.phone, branch.email].filter(Boolean).join(" · ") || "No contact details"}</p></div><div className="flex items-center gap-2"><Badge variant={branch.status === "active" ? "secondary" : "outline"}>{branch.status}</Badge>{owner && <><Button variant="outline" size="sm" aria-label={`Edit ${branch.name}`} onClick={() => { setEditingBranch(branch); setEditForm({ name: branch.name, branch_code: branch.branch_code, address: branch.address ?? "", phone: branch.phone ?? "", email: branch.email ?? "", opening_date: branch.opening_date ?? "", description: branch.description ?? "" }); }}><Pencil />Edit</Button><Button variant="outline" size="sm" onClick={() => void toggleStatus(branch)}>{branch.status === "active" ? "Deactivate" : "Activate"}</Button><Button variant="ghost" size="icon" aria-label={`Delete ${branch.name}`} onClick={() => void deleteBranch(branch)}><X /></Button></>}</div></div>)}</div>
      {branchesQuery.isSuccess && !branches.length && <p className="py-8 text-center text-sm text-muted-foreground">No branches created yet.</p>}
    </section>
    {owner ? <>
      <form onSubmit={createBranch} className="mt-8 max-w-3xl">
        <div className="flex items-center gap-3 border-y py-4"><Plus className="size-5 text-primary" /><h2 className="font-medium">Add a branch</h2></div>
        <div className="grid gap-4 border-b py-5 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="branch-name">Branch name</Label><Input id="branch-name" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} placeholder="Dhaka North" /></div>
          <div className="space-y-2"><Label htmlFor="branch-code">Branch code</Label><Input id="branch-code" required maxLength={24} value={code} onChange={(event) => setCode(event.target.value)} placeholder="DHK-N" /></div>
          <div className="space-y-2"><Label htmlFor="branch-phone">Phone</Label><Input id="branch-phone" value={phone} onChange={(event) => setPhone(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="branch-email">Branch email</Label><Input id="branch-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="branch-opening-date">Opening date</Label><Input id="branch-opening-date" type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="branch-address">Address</Label><Textarea id="branch-address" value={address} onChange={(event) => setAddress(event.target.value)} /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="branch-description">Description</Label><Textarea id="branch-description" value={description} onChange={(event) => setDescription(event.target.value)} /></div>
        </div>
        <Button className="mt-4" disabled={busy || !name.trim() || !code.trim()}><Plus />{busy ? "Saving…" : "Create branch"}</Button>
      </form>
      <section className="mt-9 max-w-3xl">
        <div className="border-y py-4"><h2 className="font-medium">Invite branch staff</h2><p className="mt-1 text-sm text-muted-foreground">Each invitation grants access to one branch only.</p></div>
        <form onSubmit={inviteStaff} className="grid gap-3 border-b py-4 sm:grid-cols-[minmax(0,1fr)_12rem_11rem_auto] sm:items-end">
          <div className="space-y-2"><Label htmlFor="branch-invite-email">Email address</Label><Input id="branch-invite-email" type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} /></div>
          <div className="space-y-2"><Label>Branch</Label><Select value={inviteBranch} onValueChange={setInviteBranch}><SelectTrigger><SelectValue placeholder="Choose branch" /></SelectTrigger><SelectContent>{branches.filter((branch) => branch.status === "active").map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-2"><Label>Access role</Label><Select value={inviteRole} onValueChange={(value) => setInviteRole(value as Enums<"branch_access_role">)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="admin">Branch admin</SelectItem><SelectItem value="manager">Manager</SelectItem><SelectItem value="employee">Employee</SelectItem></SelectContent></Select></div>
          <Button disabled={busy || !inviteBranch || !inviteEmail.trim()}>Invite</Button>
        </form>
        <div className="divide-y">{pending.map((invite) => <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{invite.email}</p><p className="text-xs text-muted-foreground">{branches.find((branch) => branch.id === invite.branch_id)?.name ?? "Branch"} · {invite.branch_role ?? "Staff"} · expires {new Date(invite.expires_at).toLocaleDateString()}</p></div><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => void copyInvite(invite)}><Copy /> Copy invite</Button><Button variant="ghost" size="icon" aria-label={`Cancel invitation for ${invite.email}`} onClick={() => void cancelInvite(invite)}><X /></Button></div></div>)}</div>
      </section>
      <section className="mt-8"><div className="border-y py-4"><h2 className="font-medium">Assigned branch team</h2></div><div className="divide-y">{(membersQuery.data ?? []).map((member) => <div key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{member.full_name || "Team member"}</p><p className="text-xs text-muted-foreground">{branches.find((branch) => branch.id === member.branch_id)?.name}</p></div><div className="flex items-center gap-2"><Select value={member.role} onValueChange={(value) => void setMemberRole(member, value as Enums<"branch_access_role">)}><SelectTrigger className="w-36" aria-label={`Branch role for ${member.full_name ?? "member"}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="admin">Branch admin</SelectItem><SelectItem value="manager">Manager</SelectItem><SelectItem value="employee">Employee</SelectItem></SelectContent></Select><Button variant="ghost" size="icon" aria-label={`Remove ${member.full_name ?? "member"} from branch`} onClick={() => void removeMember(member)}><X /></Button></div></div>)}</div></section>
    </> : <p className="mt-6 border-y py-4 text-sm text-muted-foreground">Only the company Owner can create branches or invite branch staff.</p>}
    <Dialog open={!!editingBranch} onOpenChange={(open) => { if (!open) setEditingBranch(null); }}>
      <DialogContent><DialogHeader><DialogTitle>Edit branch details</DialogTitle><DialogDescription>Changes are saved to this branch record.</DialogDescription></DialogHeader>
        <form onSubmit={saveBranch} className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="edit-branch-name">Branch name</Label><Input id="edit-branch-name" required value={editForm.name} onChange={(event) => setEditForm((old) => ({ ...old, name: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="edit-branch-code">Branch code</Label><Input id="edit-branch-code" required value={editForm.branch_code} onChange={(event) => setEditForm((old) => ({ ...old, branch_code: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="edit-branch-phone">Phone</Label><Input id="edit-branch-phone" value={editForm.phone} onChange={(event) => setEditForm((old) => ({ ...old, phone: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="edit-branch-email">Email</Label><Input id="edit-branch-email" type="email" value={editForm.email} onChange={(event) => setEditForm((old) => ({ ...old, email: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="edit-branch-opening">Opening date</Label><Input id="edit-branch-opening" type="date" value={editForm.opening_date} onChange={(event) => setEditForm((old) => ({ ...old, opening_date: event.target.value }))} /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="edit-branch-address">Address</Label><Textarea id="edit-branch-address" value={editForm.address} onChange={(event) => setEditForm((old) => ({ ...old, address: event.target.value }))} /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="edit-branch-description">Description</Label><Textarea id="edit-branch-description" value={editForm.description} onChange={(event) => setEditForm((old) => ({ ...old, description: event.target.value }))} /></div>
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={() => setEditingBranch(null)}>Cancel</Button><Button disabled={busy}>{busy ? "Saving…" : "Save branch"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}