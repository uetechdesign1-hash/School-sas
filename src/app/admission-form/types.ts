export type AdmissionFormClass = {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
};

export type PublicAdmissionFormData = {
  school: {
    name: string;
    logo_url: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
  };
  academic_year: { id: string; name: string };
  classes: AdmissionFormClass[];
};

export type AdmissionApplication = {
  id: string;
  school_id: string;
  academic_year_id: string;
  application_number: string;
  status: "pending" | "confirmed" | "rejected";
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  date_of_birth: string | null;
  gender: "male" | "female" | "other" | null;
  class_id: string;
  father_name: string | null;
  mother_name: string | null;
  parent_phone: string;
  emergency_contact: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  previous_school: string | null;
  nationality: string | null;
  medical_information: string | null;
  notes: string | null;
  decision_note: string | null;
  student_id: string | null;
  created_at: string;
};

export function fullName(application: Pick<
  AdmissionApplication,
  "first_name" | "middle_name" | "last_name"
>) {
  return [application.first_name, application.middle_name, application.last_name]
    .filter(Boolean)
    .join(" ");
}

export function admissionErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (!error || typeof error !== "object") return fallback;

  const detail = error as {
    message?: unknown;
    details?: unknown;
    hint?: unknown;
    code?: unknown;
  };
  const parts = [
    detail.message,
    detail.details,
    detail.hint,
    detail.code ? `Code: ${String(detail.code)}` : null,
  ].filter((part): part is string => typeof part === "string" && part.length > 0);

  return parts.length > 0 ? parts.join(" — ") : fallback;
}
