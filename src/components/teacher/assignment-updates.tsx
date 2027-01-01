"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function useAssignmentUpdates(schoolId: string, onChange: () => void) {
  const callback = useRef(onChange);
  const [error, setError] = useState("");
  useEffect(() => { callback.current = onChange; }, [onChange]);

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    const channel = supabase.channel(`class-teacher-${schoolId}-${crypto.randomUUID()}`)
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "class_teacher_assignment_events", filter: `school_id=eq.${schoolId}`,
      }, () => callback.current())
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setError("");
          callback.current();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setError("Live assignment updates are unavailable. Reload this page to see changes.");
        }
      });
    return () => { active = false; void supabase.removeChannel(channel); };
  }, [schoolId]);
  return error;
}

export function ParentAssignmentUpdates({ schoolId }: { schoolId: string }) {
  const router = useRouter();
  const error = useAssignmentUpdates(schoolId, () => router.refresh());
  return error ? <p role="alert" className="mt-2 text-sm text-amber-700">{error}</p> : null;
}
