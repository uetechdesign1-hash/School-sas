export type AssignmentTarget = {
  classId: string;
  sectionId: string | null;
  label: string;
  expectedAssignmentId: string | null;
};

export type AssignmentResult = AssignmentTarget & {
  status: "success" | "conflict" | "error";
  message: string;
  needsReload: boolean;
};

export async function submitAssignments(
  targets: AssignmentTarget[],
  details: { schoolId: string; yearId: string; staffId: string | null; reason: string },
): Promise<AssignmentResult[]> {
  const results: AssignmentResult[] = [];
  for (const target of targets) {
    try {
      const response = await fetch("/api/admin/class-teachers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...details, classId: target.classId, sectionId: target.sectionId, expectedAssignmentId: target.expectedAssignmentId }),
      });
      const body = await response.json();
      results.push({
        ...target,
        status: response.ok ? "success" : response.status === 409 ? "conflict" : "error",
        message: response.ok ? (details.staffId ? "Saved." : "Removed; history retained.") : body.error || "Unable to update assignment.",
        needsReload: response.status === 409 || response.status >= 500,
      });
    } catch {
      results.push({ ...target, status: "error", message: "Request failed; the outcome is unknown. Reload before retrying.", needsReload: true });
    }
  }
  return results;
}
