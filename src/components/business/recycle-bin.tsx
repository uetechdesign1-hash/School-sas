"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, ErrorBanner, LoadingBlock, PageHeader, buttonClass } from "@/components/business/ui";
import { createClient } from "@/lib/supabase/client";
import { formatDate } from "@/lib/business/format";

type RecycleRecord = {
  id: string;
  record_type: "school" | "director";
  record_id: string;
  deleted_at: string;
  expires_at: string;
  expired: boolean;
  school: { name: string; code: string | null; school_code: string | null } | null;
  director: { full_name: string | null; email: string | null } | null;
  group: { name: string } | null;
};

export function RecycleBin() {
  const [records, setRecords] = useState<RecycleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/super-admin/recycle-bin", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to load the Recycle Bin.");
      setRecords(result.records as RecycleRecord[]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load the Recycle Bin.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load asynchronously so the component owns the request lifecycle.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function restore(record: RecycleRecord) {
    try {
      setBusyId(record.id);
      setError("");
      setNotice("");
      const { data: { session }, error: sessionError } = await createClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/super-admin/recycle-bin", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ recycleId: record.id }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to restore the record.");
      setNotice(result.message || "Record restored.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to restore the record.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <>
      <PageHeader title="Recycle Bin" description="Schools and Directors remain recoverable for 30 days. Expired records and their associated data are permanently removed by the daily cleanup." />
      <ErrorBanner message={error} />
      {notice ? <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p> : null}
      {loading ? <LoadingBlock label="Loading Recycle Bin..." /> : records.length === 0 ? (
        <Card><p className="text-sm text-slate-600">The Recycle Bin is empty.</p></Card>
      ) : (
        <div className="space-y-3">
          {records.map((record) => {
            const title = record.record_type === "school"
              ? record.school?.name || "School"
              : record.director?.full_name || record.director?.email || "Director";
            return (
              <Card key={record.id}>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold text-slate-900">{title}</p>
                    <p className="mt-1 text-sm text-slate-600">
                      {record.record_type === "school" ? "School" : `Director · ${record.group?.name || "School group"}`}
                      {record.record_type === "school" && record.school?.code ? ` · ${record.school.code}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Deleted {formatDate(record.deleted_at)} · {record.expired ? "Retention expired" : `Permanent deletion after ${formatDate(record.expires_at)}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={buttonClass("secondary")}
                    disabled={record.expired || busyId === record.id}
                    onClick={() => void restore(record)}
                  >
                    {busyId === record.id ? "Restoring..." : record.expired ? "Expired" : "Restore"}
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
