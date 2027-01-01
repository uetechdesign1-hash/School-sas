"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type StudentOption = {
  id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  admission_no: string | null;
};

async function token() {
  const { data: { session }, error } = await createClient().auth.getSession();
  if (error || !session?.access_token) throw new Error("Please sign in again.");
  return session.access_token;
}

export function ProvisionParentButton({
  schoolId,
  student,
}: {
  schoolId: string;
  student?: { id: string; name: string };
}) {
  const [availability, setAvailability] = useState<{ schoolId: string; allowed: boolean; error?: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [studentIds, setStudentIds] = useState<string[]>(student ? [student.id] : []);
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ created: boolean; linkedCount: number } | null>(null);

  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const accessToken = await token();
        const response = await fetch(`/api/admin/parents/provision?schoolId=${encodeURIComponent(schoolId)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
        if (response.status === 403) {
          if (active) setAvailability({ schoolId, allowed: false });
          return;
        }
        if (!response.ok) throw new Error("Unable to verify parent provisioning access.");
        if (active) setAvailability({ schoolId, allowed: true });
      } catch (error) {
        if (active) setAvailability({
          schoolId,
          allowed: false,
          error: error instanceof Error ? error.message : "Unable to verify parent provisioning access.",
        });
      }
    }
    void check();
    return () => { active = false; };
  }, [schoolId]);

  async function showDialog() {
    setOpen(true);
    setError("");
    if (student) return;
    setLoading(true);
    try {
      const accessToken = await token();
      const response = await fetch(`/api/admin/parents/provision?schoolId=${encodeURIComponent(schoolId)}&students=1`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load students.");
      setStudents(body.students);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to load students.");
    } finally {
      setLoading(false);
    }
  }

  function closeDialog() {
    setOpen(false);
    setStudents([]);
    setStudentIds(student ? [student.id] : []);
    setMobile("");
    setPassword("");
    setConfirmed(false);
    setError("");
    setResult(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const accessToken = await token();
      const response = await fetch("/api/admin/parents/provision", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ schoolId, studentIds, mobile, tempPassword: password }),
      });
      const body = await response.json();
      if (!response.ok) {
        throw new Error(`${body.error || "Unable to provision parent access."}${body.recoveryUserId ? ` Recovery reference: ${body.recoveryUserId}` : ""}`);
      }
      setResult({ created: body.created, linkedCount: body.linkedCount });
      if (!body.created) setPassword("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to provision parent access.");
    } finally {
      setLoading(false);
    }
  }

  if (availability?.schoolId !== schoolId || !availability.allowed) {
    return availability?.schoolId === schoolId && availability.error
      ? <p role="alert" className="text-sm text-red-700">{availability.error}</p>
      : null;
  }

  return (
    <>
      <button type="button" onClick={() => void showDialog()} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">
        Provision Parent Access
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="provision-parent-title" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <h2 id="provision-parent-title" className="text-xl font-bold text-slate-900">Provision Parent Access</h2>
            {result ? (
              <div className="mt-4 space-y-3 text-sm text-slate-700">
                <p role="status">{result.linkedCount} student link(s) added. {result.created ? "A new parent account was created." : "The existing account and password were unchanged."}</p>
                {result.created && (
                  <p className="rounded-lg bg-amber-50 p-3">Share this temporary password securely with the verified parent: <strong className="break-all">{password}</strong></p>
                )}
                <button type="button" onClick={closeDialog} className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white">Done</button>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-4 space-y-4">
                {student ? <p className="text-sm text-slate-700">Student: {student.name}</p> : (
                  <label className="block text-sm font-medium text-slate-700">
                    Students (select one or more)
                    <select multiple required value={studentIds} disabled={loading}
                      onChange={(event) => setStudentIds(Array.from(event.target.selectedOptions, (option) => option.value))}
                      className="mt-1 block min-h-32 w-full rounded-lg border border-slate-300 p-2">
                      {students.map((item) => (
                        <option key={item.id} value={item.id}>
                          {[item.first_name, item.middle_name, item.last_name].filter(Boolean).join(" ")}{item.admission_no ? ` — ${item.admission_no}` : ""}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block text-xs text-slate-500">Use Ctrl or Command to select siblings.</span>
                  </label>
                )}
                <label className="block text-sm font-medium text-slate-700">
                  Verified parent mobile
                  <input type="tel" inputMode="numeric" maxLength={10} required value={mobile} disabled={loading}
                    onChange={(event) => setMobile(event.target.value.replace(/\D/g, ""))}
                    className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  Temporary password
                  <input type="password" autoComplete="new-password" minLength={8} value={password} disabled={loading}
                    onChange={(event) => setPassword(event.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
                  <span className="mt-1 block text-xs text-slate-500">Required for a new account. Existing passwords are never changed.</span>
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" required checked={confirmed} disabled={loading} onChange={(event) => setConfirmed(event.target.checked)} />
                  I independently verified that this mobile belongs to an authorized parent or guardian of every selected student. If a new account is created, I will share its temporary password securely.
                </label>
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                <div className="flex gap-2">
                  <button type="submit" disabled={loading || mobile.length !== 10 || !studentIds.length || !confirmed}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    {loading ? "Working..." : "Provision access"}
                  </button>
                  <button type="button" disabled={loading} onClick={closeDialog} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700">Cancel</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
