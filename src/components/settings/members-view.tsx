"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { useAccount, type OrgRole } from "@/lib/account-context";
import { validateEmail } from "@/lib/validation";
import { orgApi } from "@/components/settings/org-api";

interface Member { userId: string; name: string; email: string; role: OrgRole; joinedAt: string }
interface Invitation { id: string; email: string; role: OrgRole; status: string; expiresAt: string }

const ROLE_LABEL: Record<OrgRole, string> = { owner: "Owner", admin: "Admin", member: "Member" };

/** Members of the active organization — real data; the server enforces every permission. */
export function MembersView() {
  const account = useAccount();
  const router = useRouter();
  const { toast } = useToast();
  const org = account?.activeOrganization;
  const myRole = org?.role ?? "member";
  const isAdmin = myRole === "owner" || myRole === "admin";

  const [members, setMembers] = React.useState<Member[] | null>(null);
  const [invitations, setInvitations] = React.useState<Invitation[]>([]);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<OrgRole>("member");
  const [error, setError] = React.useState<string>();
  const [sending, setSending] = React.useState(false);
  const [inviteUrl, setInviteUrl] = React.useState<string | null>(null);

  const orgId = org?.organizationId;
  const [version, setVersion] = React.useState(0);
  const load = React.useCallback(() => setVersion((v) => v + 1), []);

  React.useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    (async () => {
      const [m, i] = await Promise.all([
        orgApi<Member[]>(`/api/orgs/${orgId}/members`),
        isAdmin ? orgApi<Invitation[]>(`/api/orgs/${orgId}/invitations`) : Promise.resolve(null),
      ]);
      if (cancelled) return;
      if (!m.ok) {
        setLoadError(m.message);
        return;
      }
      setLoadError(null);
      setMembers(m.data);
      setInvitations(i && i.ok ? i.data.filter((x) => x.status === "pending") : []);
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId, isAdmin, version]);

  async function handleInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!org) return;
    const nextError = validateEmail(email);
    setError(nextError ?? undefined);
    if (nextError) return;
    setSending(true);
    const result = await orgApi<{ inviteUrl: string }>(`/api/orgs/${org.organizationId}/invitations`, {
      method: "POST",
      body: { email, role },
    });
    setSending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setInviteUrl(result.data.inviteUrl);
    setEmail("");
    load();
  }

  async function mutate(path: string, method: string, body?: unknown, success?: string) {
    const result = await orgApi(path, { method, body });
    if (!result.ok) {
      toast({ title: "Not changed", description: result.message, variant: "danger" });
      return false;
    }
    if (success) toast({ title: success, variant: "success" });
    return true;
  }

  if (!org) return null;

  if (org.personal) {
    return (
      <div className="rounded-xl border bg-background shadow-xs">
        <EmptyState
          icon={UserPlus}
          title="Your personal workspace is just for you"
          description="Create an organization in Organization settings to invite teammates and share meetings."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {isAdmin ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => { setInviteUrl(null); setInviteOpen(true); }}>
            <UserPlus aria-hidden="true" />
            Invite member
          </Button>
        </div>
      ) : null}

      <div className="rounded-xl border bg-background shadow-xs">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Member</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loadError ? (
              <TableRow>
                <TableCell colSpan={4} className="text-sm text-danger-700">{loadError}</TableCell>
              </TableRow>
            ) : members === null ? (
              <TableRow>
                <TableCell colSpan={4} className="text-sm text-muted-foreground">Loading members…</TableCell>
              </TableRow>
            ) : (
              <>
                {members.map((m) => {
                  const self = m.userId === account?.id;
                  const canEdit = !self && (myRole === "owner" || (myRole === "admin" && m.role !== "owner"));
                  const canRemove = !self && (myRole === "owner" || (myRole === "admin" && m.role === "member"));
                  return (
                    <TableRow key={m.userId}>
                      <TableCell className="font-medium">{m.name}{self ? " (you)" : ""}</TableCell>
                      <TableCell>{m.email}</TableCell>
                      <TableCell>
                        {canEdit ? (
                          <Select
                            value={m.role}
                            onValueChange={async (value) => {
                              if (await mutate(`/api/orgs/${org.organizationId}/members/${m.userId}`, "PATCH", { role: value }, "Role updated")) load();
                            }}
                          >
                            <SelectTrigger className="h-8 w-28" aria-label={`Role for ${m.name}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {(myRole === "owner" ? (["owner", "admin", "member"] as const) : (["admin", "member"] as const)).map((r) => (
                                <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          ROLE_LABEL[m.role]
                        )}
                      </TableCell>
                      <TableCell>
                        {canRemove ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              if (await mutate(`/api/orgs/${org.organizationId}/members/${m.userId}`, "DELETE", undefined, "Member removed")) load();
                            }}
                          >
                            Remove
                          </Button>
                        ) : self ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              if (await mutate(`/api/orgs/${org.organizationId}/members/${m.userId}`, "DELETE", undefined, "You left the organization")) router.refresh();
                            }}
                          >
                            Leave
                          </Button>
                        ) : (
                          <span className="text-sm text-muted-foreground">Active</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {invitations.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell className="text-muted-foreground">Invited</TableCell>
                    <TableCell>{inv.email}</TableCell>
                    <TableCell>{ROLE_LABEL[inv.role]}</TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          if (await mutate(`/api/orgs/${org.organizationId}/invitations/${inv.id}`, "DELETE", undefined, "Invitation revoked")) load();
                        }}
                      >
                        Revoke
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </>
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Invite a member</DialogTitle>
            <DialogDescription>
              Email delivery isn&apos;t connected yet, so you&apos;ll get a one-time link to send
              yourself. It works only for this email address and expires in 7 days.
            </DialogDescription>
          </DialogHeader>
          {inviteUrl ? (
            <div className="grid gap-4">
              <Field label="Invitation link" htmlFor="invite-link" description="Shown once. Share it with the invitee directly.">
                <Input readOnly value={inviteUrl} onFocus={(e) => e.currentTarget.select()} />
              </Field>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    await navigator.clipboard.writeText(inviteUrl).catch(() => undefined);
                    toast({ title: "Link copied", variant: "success" });
                  }}
                >
                  <Copy aria-hidden="true" />
                  Copy link
                </Button>
                <Button type="button" onClick={() => setInviteOpen(false)}>Done</Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleInvite} className="grid gap-4">
              <Field label="Email address" htmlFor="invite-email" error={error} required>
                <Input
                  type="email"
                  autoComplete="email"
                  placeholder="teammate@company.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </Field>
              <Field label="Role" htmlFor="invite-role">
                <Select value={role} onValueChange={(v) => setRole(v as OrgRole)}>
                  <SelectTrigger id="invite-role"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(myRole === "owner" ? (["member", "admin", "owner"] as const) : (["member", "admin"] as const)).map((r) => (
                      <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setInviteOpen(false)} disabled={sending}>
                  Cancel
                </Button>
                <Button type="submit" loading={sending}>
                  {sending ? "Creating…" : "Create invitation"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
