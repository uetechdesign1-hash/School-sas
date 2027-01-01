"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function ChangePasswordForm({ schoolId }: { schoolId?: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password !== confirmation) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch("/api/auth/parent-change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to change password.");
      router.replace(`/parent/dashboard${schoolId ? `?school=${encodeURIComponent(schoolId)}` : ""}`);
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to change password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl bg-white p-6 shadow-sm">
      <label className="block text-sm font-medium text-slate-700">
        New password
        <input type="password" autoComplete="new-password" minLength={8} required
          value={password} onChange={(event) => setPassword(event.target.value)}
          disabled={loading} className="mt-1 block w-full rounded-lg border border-slate-300 p-3" />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        Confirm password
        <input type="password" autoComplete="new-password" minLength={8} required
          value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
          disabled={loading} className="mt-1 block w-full rounded-lg border border-slate-300 p-3" />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={loading} className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
        {loading ? "Saving..." : "Update password"}
      </button>
    </form>
  );
}
