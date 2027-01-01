import assert from "node:assert/strict";
import test from "node:test";
import { submitAssignments } from "../src/components/teacher/assignment-batch.ts";

test("submits each target with its own expected assignment and reports partial outcomes", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) return Response.json({ ok: true });
    if (requests.length === 2) return Response.json({ error: "Reload and try again." }, { status: 409 });
    throw new Error("network");
  };
  try {
    const targets = [
      { classId: "a", sectionId: null, label: "A", expectedAssignmentId: null },
      { classId: "b", sectionId: "s", label: "B / S", expectedAssignmentId: "old" },
      { classId: "c", sectionId: null, label: "C", expectedAssignmentId: null },
    ];
    const results = await submitAssignments(targets, { schoolId: "school", yearId: "year", staffId: "teacher", reason: "Handover" });
    assert.deepEqual(requests.map(({ classId, sectionId, expectedAssignmentId }) => ({ classId, sectionId, expectedAssignmentId })),
      targets.map(({ classId, sectionId, expectedAssignmentId }) => ({ classId, sectionId, expectedAssignmentId })));
    assert.deepEqual(results.map(({ status, needsReload }) => [status, needsReload]),
      [["success", false], ["conflict", true], ["error", true]]);
    assert.match(results[1].message, /Reload/);
    assert.match(results[2].message, /outcome is unknown/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
