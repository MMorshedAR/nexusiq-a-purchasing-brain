import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Copy, Plus, Store } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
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
      const { data, error } = await supabase.from("branch_members").select("id,branch_id,full_name,role").eq("company_id", company.id).order("created_at");
      if (error) throw error;
      return data;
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
      const { error } = await supabase.from("branches").insert({ company_id: company.id, name: name.trim(), branch_code: code.trim().toUpperCase(), address: address.trim() || null, phone: phone.trim() || null, email: email.trim().toLowerCase() || null, status: "active" });
      if (error) throw error;
      toast.success("Branch created.");
      setName(""); setCode(""); setAddress(""); setPhone(""); setEmail("");
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Branch could not be created."); }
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
  const branches = branchesQuery.data ?? [];
  const pending = (invitesQuery.data ?? []).filter((invite) => invite.status === "pending" && new Date(invite.expires_at).getTime() > Date.now());

  return <>
    <PageHeader title="Branch Management" description="Separate locations and branch-level team access." />
    {branchesQuery.isError && <p className="mb-4 text-sm text-destructive">Branches could not be loaded.</p>}
    <section className="border-y py-4"><div className="flex items-center justify-between gap-4"><div className="flex items-center gap-3"><Store className="size-5 text-primary" /><h2 className="font-medium">Company branches</h2></div><Badge variant="outline">{branches.length} locations</Badge></div>
      <div className="divide-y">{branches.map((branch) => <div key={branch.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="font-medium">{branch.name} <span className="ml-2 font-mono text-xs text-muted-foreground">{branch.branch_code}</span></p><p className="mt-1 text-sm text-muted-foreground">{[branch.address, branch.phone, branch.email].filter(Boolean).join(" · ") || "No contact details"}</p></div><div className="flex items-center gap-2"><Badge variant={branch.status === "active" ? "secondary" : "outline"}>{branch.status}</Badge>{owner && <Button variant="outline" size="sm" onClick={() => void toggleStatus(branch)}>{branch.status === "active" ? "Deactivate" : "Activate"}</Button>}</div></div>)}</div>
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
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="branch-address">Address</Label><Textarea id="branch-address" value={address} onChange={(event) => setAddress(event.target.value)} /></div>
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
        <div className="divide-y">{pending.map((invite) => <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{invite.email}</p><p className="text-xs text-muted-foreground">{branches.find((branch) => branch.id === invite.branch_id)?.name ?? "Branch"} · {invite.branch_role ?? "Staff"} · expires {new Date(invite.expires_at).toLocaleDateString()}</p></div><Button variant="outline" size="sm" onClick={() => void copyInvite(invite)}><Copy /> Copy invite</Button></div>)}</div>
      </section>
      <section className="mt-8"><div className="border-y py-4"><h2 className="font-medium">Assigned branch team</h2></div><div className="divide-y">{(membersQuery.data ?? []).map((member) => <div key={member.id} className="flex items-center justify-between gap-3 py-3"><div><p className="font-medium">{member.full_name || "Team member"}</p><p className="text-xs text-muted-foreground">{branches.find((branch) => branch.id === member.branch_id)?.name}</p></div><Badge variant={member.role === "admin" ? "default" : "secondary"}>{member.role}</Badge></div>)}</div></section>
    </> : <p className="mt-6 border-y py-4 text-sm text-muted-foreground">Only the company Owner can create branches or invite branch staff.</p>}
  </>;
}