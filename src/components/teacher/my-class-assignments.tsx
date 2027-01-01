"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAssignmentUpdates } from "./assignment-updates";

type Assignment = {
  id: string;
  class_name: string;
  section_name: string | null;
};

export function MyClassAssignments({ schoolId }: { schoolId: string }) {
  const [items, setItems] = useState<Assignment[] | null>(null);
  const [year, setYear] = useState("");
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const load = useCallback(() => {
    const currentRequest = ++requestId.current;
    void fetch(`/api/admin/class-teachers?schoolId=${encodeURIComponent(schoolId)}&mine=1`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Unable to load your assignments.");
        return body;
      })
      .then((body) => {
        if (currentRequest !== requestId.current) return;
        setItems(body.assignments);
        setYear(body.year?.name || "");
        setError("");
      })
      .catch((error: unknown) => {
        if (currentRequest === requestId.current) setError(error instanceof Error ? error.message : "Unable to load your assignments.");
      });
  }, [schoolId]);
  useEffect(() => {
    const version = requestId;
    load();
    return () => { version.current++; };
  }, [load]);
  const liveError = useAssignmentUpdates(schoolId, load);

  return <section className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
    <h2 className="text-lg font-semibold">My class assignments{year ? ` — ${year}` : ""}</h2>
    {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : items === null
      ? <p className="mt-2 text-sm text-slate-600">Loading assignments...</p> : items.length
      ? <ul className="mt-3 space-y-1 text-sm">{items.map((item) => <li key={item.id}>{item.class_name}{item.section_name ? ` — ${item.section_name}` : ""}</li>)}</ul>
      : <p className="mt-2 text-sm text-slate-600">No current class assignments.</p>}
    {liveError && <p role="alert" className="mt-2 text-sm text-amber-700">{liveError}</p>}
  </section>;
}
