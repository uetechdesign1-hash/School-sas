"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { Card, ErrorBanner, Field, LoadingBlock, PageHeader, buttonClass, inputClass } from "@/components/business/ui";
import { createClient } from "@/lib/supabase/client";

type DirectorCredentials = { email: string; temporaryPassword: string };

type Branch = {
  school_id: string;
  branch_name: string | null;
  school: { name: string; city: string | null; district: string | null } | null;
};

type DirectorGroup = {
  id: string;
  name: string;
  public_token: string;
  director_user_id: string | null;
  director: { id: string; full_name: string | null; email: string | null; phone: string | null; is_active: boolean } | null;
  branches: Branch[];
};

export function DirectorGroups({ basePath }: { basePath: "/sales" | "/super-admin" }) {
  const isAdmin = basePath === "/super-admin";
  const [groups, setGroups] = useState<DirectorGroup[]>([]);
  const [name, setName] = useState("");
  const [directorName, setDirectorName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [credentials, setCredentials] = useState<DirectorCredentials | null>(null);
  const [editingGroup, setEditingGroup] = useState("");
  const [groupNameDraft, setGroupNameDraft] = useState("");
  const [editingDirector, setEditingDirector] = useState("");
  const [directorNameDraft, setDirectorNameDraft] = useState("");
  const [directorPhoneDraft, setDirectorPhoneDraft] = useState("");

  const loadGroups = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/director-groups", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to load Director groups.");
      setGroups(result.groups as DirectorGroup[]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load Director groups.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load data asynchronously so the loader owns its request lifecycle.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadGroups();
  }, [loadGroups]);

  async function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError("The Director passwords do not match.");
      return;
    }
    try {
      setSaving(true);
      setError("");
      setNotice("");
      setCredentials(null);
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/director-groups", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name, directorName, email, phone, password }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to create the Director account.");
      setName("");
      setDirectorName("");
      setEmail("");
      setPhone("");
      setPassword("");
      setConfirmPassword("");
      setNotice(result.message);
      await loadGroups();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to create the Director account.");
    } finally {
      setSaving(false);
    }
  }

  async function copyCredentials() {
    if (!credentials) return;
    try {
      await navigator.clipboard.writeText(
        `Email: ${credentials.email}\nTemporary password: ${credentials.temporaryPassword}`,
      );
      setNotice("Director login credentials copied. Share them securely.");
    } catch {
      setError("Unable to copy the credentials. Select and copy them manually.");
    }
  }

  async function manageDirector(action: "reset_password" | "delete" | "delete_group", group: DirectorGroup) {
    if (!group.director_user_id) {
      setError("This group has no Director account.");
      return;
    }
    if (action !== "reset_password" && !window.confirm(
      `Move ${group.name}, its Director account, and all active schools in the group to the 30-day Recycle Bin?`,
    )) return;
    try {
      setError("");
      setNotice("");
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/super-admin/directors/manage", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action,
          directorUserId: group.director_user_id,
          groupId: group.id,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to update the Director account.");
      if (action === "reset_password") {
        setCredentials({
          email: group.director?.email ?? "",
          temporaryPassword: result.temporaryPassword,
        });
        setNotice("Director password reset. Share the temporary password securely.");
      } else {
        setNotice(result.message || "Director group moved to the Recycle Bin.");
        await loadGroups();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update the Director account.");
    }
  }

  async function renameGroup(event: FormEvent<HTMLFormElement>, group: DirectorGroup) {
    event.preventDefault();
    try {
      setSaving(true);
      setError("");
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch(`/api/director-groups/${group.id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: groupNameDraft }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to rename the group.");
      setNotice("School group name updated.");
      setEditingGroup("");
      await loadGroups();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to rename the group.");
    } finally {
      setSaving(false);
    }
  }

  async function editDirector(group: DirectorGroup, save: boolean) {
    if (!group.director_user_id) {
      setError("This group has no Director account.");
      return;
    }
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/super-admin/directors/manage", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: save ? "update_profile" : "get_profile",
          directorUserId: group.director_user_id,
          ...(save ? { fullName: directorNameDraft, phone: directorPhoneDraft } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to update the Director profile.");
      if (save) {
        setEditingDirector("");
        setNotice("Director profile updated.");
        await loadGroups();
      } else {
        setDirectorNameDraft(result.director.full_name ?? "");
        setDirectorPhoneDraft(result.director.phone ?? "");
        setEditingDirector(group.id);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update the Director profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="School branches" description="Create a Director account, then add school branches with their own Principal accounts and school records." />
      <ErrorBanner message={error} />
      {notice ? <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p> : null}
      {isAdmin ? <Card title="Create a Director">
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={createGroup}>
          <Field label="School group name" required><input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required /></Field>
          <Field label="Director name" required><input className={inputClass} value={directorName} onChange={(event) => setDirectorName(event.target.value)} required /></Field>
          <Field label="Director email" required hint="Creates an active login immediately; no invitation email is sent."><input className={inputClass} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></Field>
          <Field label="Director mobile number" required><input className={inputClass} type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required /></Field>
          <Field label="Director password" required hint="At least 8 characters. Share it securely with the Director."><input className={inputClass} type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></Field>
          <Field label="Confirm Director password" required><input className={inputClass} type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required /></Field>
          <div className="flex items-end"><button className={buttonClass()} type="submit" disabled={saving}>{saving ? "Creating..." : <><Plus className="mr-2 inline h-4 w-4" />Create Director account</>}</button></div>
        </form>
      </Card> : null}
      {credentials ? (
        <Card className="mt-4" title="Director login — save these credentials">
          <p className="mb-3 text-sm text-amber-800">The temporary password is shown only once here and is not stored in the database. Share it securely with the Director.</p>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-slate-500">Login email</dt><dd className="mt-1 break-all font-semibold text-slate-900">{credentials.email}</dd></div>
            <div><dt className="text-slate-500">Temporary password</dt><dd className="mt-1 break-all font-mono font-semibold text-slate-900">{credentials.temporaryPassword}</dd></div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={buttonClass("secondary")} onClick={copyCredentials}>Copy credentials</button>
            <Link href="/login" className={buttonClass()}>Open Director login</Link>
          </div>
        </Card>
      ) : null}

      <div className="mt-6 space-y-4">
        {loading ? <LoadingBlock label="Loading Director groups..." /> : null}
        {!loading && groups.length === 0 ? <Card><p className="text-sm text-slate-600">No Director groups yet.</p></Card> : null}
        {groups.map((group) => (
          <Card key={group.id} title={group.name}>
            {editingDirector === group.id ? (
              <form className="mb-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void editDirector(group, true); }}>
                <Field label="Director name" required><input className={inputClass} value={directorNameDraft} onChange={(event) => setDirectorNameDraft(event.target.value)} required /></Field>
                <Field label="Director mobile number"><input className={inputClass} type="tel" value={directorPhoneDraft} onChange={(event) => setDirectorPhoneDraft(event.target.value)} /></Field>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <button type="submit" className={buttonClass()} disabled={saving}>{saving ? "Saving..." : "Save Director"}</button>
                  <button type="button" className={buttonClass("secondary")} disabled={saving} onClick={() => setEditingDirector("")}>Cancel</button>
                </div>
              </form>
            ) : null}
            {editingGroup === group.id ? (
              <form className="mb-4 flex flex-wrap gap-2" onSubmit={(event) => void renameGroup(event, group)}>
                <input className={`${inputClass} !w-auto min-w-56`} value={groupNameDraft} onChange={(event) => setGroupNameDraft(event.target.value)} aria-label="School group name" required />
                <button type="submit" className={buttonClass()} disabled={saving}>{saving ? "Saving..." : "Save name"}</button>
                <button type="button" className={buttonClass("secondary")} disabled={saving} onClick={() => setEditingGroup("")}>Cancel</button>
              </form>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm text-slate-600">{group.branches.length} linked school branch{group.branches.length === 1 ? "" : "es"}</p>
                {group.director ? <p className="mt-1 text-xs text-slate-500">Director: {group.director.full_name || group.director.email || "Account"}{group.director.email ? ` · ${group.director.email}` : ""}</p> : null}
                {group.director?.phone ? <p className="mt-1 text-xs text-slate-500">Mobile: {group.director.phone}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Link className={buttonClass()} href={`${basePath}/schools/new?directorGroup=${group.id}`}>
                  <Building2 className="mr-2 inline h-4 w-4" />Create school branch
                </Link>
                <button type="button" className={buttonClass("secondary")} onClick={() => { setEditingGroup(group.id); setGroupNameDraft(group.name); }}>Rename group</button>
                {isAdmin ? (
                  <>
                    <button type="button" className={buttonClass("secondary")} disabled={saving} onClick={() => void editDirector(group, false)}>Edit Director</button>
                    <button type="button" className={buttonClass("secondary")} onClick={() => void manageDirector("reset_password", group)}>Reset Director password</button>
                    <button type="button" className={buttonClass("secondary")} onClick={() => void manageDirector("delete", group)}>Delete Director</button>
                    <button type="button" className={buttonClass("secondary")} onClick={() => void manageDirector("delete_group", group)}>Delete group</button>
                  </>
                ) : null}
              </div>
            </div>
            {group.branches.length ? (
              <ul className="mt-4 divide-y divide-slate-100">
                {group.branches.map((branch) => (
                  <li key={branch.school_id} className="py-3 text-sm">
                    <span className="font-semibold text-slate-900">{branch.branch_name || branch.school?.name || "School branch"}</span>
                    <span className="ml-2 text-slate-500">{[branch.school?.city, branch.school?.district].filter(Boolean).join(", ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-4 text-sm text-slate-500">Create the first branch to add its separate school account and Principal login.</p>}
          </Card>
        ))}
      </div>
    </>
  );
}
