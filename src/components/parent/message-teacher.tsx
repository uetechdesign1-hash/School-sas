"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function MessageTeacher({ studentId }: { studentId: string }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/parent/messages", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ studentId, title, body }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to send message.");
      setTitle("");
      setBody("");
      setNotice("Message sent.");
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to send message.");
    } finally { setBusy(false); }
  }
  return <form onSubmit={send} className="mt-4 space-y-2">
    <label className="block text-sm">Subject<input required maxLength={200} disabled={busy} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
    <label className="block text-sm">Message<textarea required maxLength={5000} disabled={busy} value={body} onChange={(event) => setBody(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
    <button disabled={busy} className="rounded bg-indigo-600 px-3 py-2 text-sm text-white disabled:opacity-50">Send to class teacher</button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
  </form>;
}
