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
  branches: Branch[];
};

export function DirectorGroups({ basePath }: { basePath: "/sales" | "/super-admin" }) {
  const [groups, setGroups] = useState<DirectorGroup[]>([]);
  const [name, setName] = useState("");
  const [directorName, setDirectorName] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [credentials, setCredentials] = useState<DirectorCredentials | null>(null);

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
        body: JSON.stringify({ name, directorName, email }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to create the Director account.");
      setName("");
      setDirectorName("");
      setEmail("");
      setCredentials(result.credentials as DirectorCredentials);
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

  return (
    <>
      <PageHeader title="School branches" description="Create a Director account, then add school branches with their own Principal accounts and school records." />
      <ErrorBanner message={error} />
      {notice ? <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p> : null}
      <Card title="Create a Director">
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={createGroup}>
          <Field label="School group name" required><input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required /></Field>
          <Field label="Director name" required><input className={inputClass} value={directorName} onChange={(event) => setDirectorName(event.target.value)} required /></Field>
          <Field label="Director email" required hint="Creates an active login immediately; no invitation email is sent."><input className={inputClass} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></Field>
          <div className="flex items-end"><button className={buttonClass()} type="submit" disabled={saving}>{saving ? "Creating..." : <><Plus className="mr-2 inline h-4 w-4" />Create Director account</>}</button></div>
        </form>
      </Card>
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-600">{group.branches.length} linked school branch{group.branches.length === 1 ? "" : "es"}</p>
              <Link className={buttonClass()} href={`${basePath}/schools/new?directorGroup=${group.id}`}>
                <Building2 className="mr-2 inline h-4 w-4" />Create school branch
              </Link>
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
