import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { createAdmissionPdf } from "../src/lib/students/admission-pdf.ts";

const admissionPdfUrl = new URL("../src/app/admission-form/admission-pdf.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL === admissionPdfUrl &&
      specifier === "../../lib/students/admission-pdf"
    ) {
      return {
        url: new URL("../src/lib/students/admission-pdf.ts", import.meta.url).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { createApplicationPdf } = await import(admissionPdfUrl);

test("admission form uses A4 and includes student, family and payment details", () => {
  const pdf = createAdmissionPdf({
    schoolName: "Example School",
    schoolAddress: "School Road",
    sections: [
      { title: "Student", fields: [{ label: "Name", value: "Sample Student" }] },
      { title: "Family", fields: [{ label: "Father", value: "Sample Parent" }] },
      { title: "Payment", fields: [{ label: "Receipt", value: "REC-123" }] },
    ],
  });
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.1);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 297) < 0.1);
  const contents = pdf.output();
  for (const text of ["Example School", "Sample Student", "Sample Parent", "REC-123"]) {
    assert.ok(contents.includes(text));
  }
});

test("long admission information continues on additional pages without truncation", () => {
  const pdf = createAdmissionPdf({
    schoolName: "Example School",
    sections: [{
      title: "Notes",
      fields: [{ label: "Details", value: `${"Long detail ".repeat(600)} END-OF-NOTES` }],
    }],
  });
  assert.ok(pdf.getNumberOfPages() > 1);
  assert.ok(pdf.output().includes("END-OF-NOTES"));
});

test("the school logo is embedded in the admission form", () => {
  const pdf = createAdmissionPdf({
    schoolName: "Example School",
    schoolLogoDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmNgYGD4DwABBAEA43qFxAAAAABJRU5ErkJggg==",
    sections: [],
  });
  assert.ok(pdf.output().includes("/Subtype /Image"));
});

test("admission application PDF includes its year, number, and both print copies", () => {
  const pdf = createApplicationPdf({
    id: "application-id",
    school_id: "school-id",
    academic_year_id: "year-id",
    application_number: "2026-28/01",
    status: "pending",
    first_name: "Sample",
    middle_name: null,
    last_name: "Student",
    date_of_birth: null,
    gender: null,
    class_id: "class-id",
    father_name: "Sample Parent",
    mother_name: null,
    parent_phone: "5551234567",
    emergency_contact: null,
    address: null,
    city: null,
    state: null,
    postal_code: null,
    previous_school: null,
    nationality: null,
    medical_information: null,
    notes: null,
    decision_note: null,
    student_id: null,
    created_at: "2026-12-18T00:00:00.000Z",
  }, {
    name: "Example School",
    logo_url: null,
    address: "School Road",
    city: null,
    state: null,
    postal_code: null,
  }, "2026-28", "Class 1", null);

  const contents = pdf.output();
  for (const text of ["2026-28/01", "2026-28", "PARENT COPY", "SCHOOL COPY", "Sample Student"]) {
    assert.ok(contents.includes(text));
  }
});
