import {
  createAdmissionPdf,
  type AdmissionPdfData,
} from "../../lib/students/admission-pdf";
import type { AdmissionApplication } from "./types";

type PdfSchool = {
  name: string;
  logo_url: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
};

export function createApplicationPdf(
  application: AdmissionApplication,
  school: PdfSchool,
  academicYearName: string,
  requestedClassName: string,
  schoolLogoDataUrl: string | null,
) {
  const schoolAddress = [
    school.address,
    school.city,
    school.state,
    school.postal_code,
  ].filter(Boolean).join(", ");
  const fields = [
    { label: "Application number", value: application.application_number },
    { label: "Academic year", value: academicYearName },
    { label: "Date received", value: new Date(application.created_at).toLocaleDateString() },
    { label: "Student name", value: [
      application.first_name,
      application.middle_name,
      application.last_name,
    ].filter(Boolean).join(" ") },
    { label: "Date of birth", value: application.date_of_birth || "" },
    { label: "Gender", value: application.gender || "" },
    { label: "Requested class", value: requestedClassName },
    { label: "Father's name", value: application.father_name || "" },
    { label: "Mother's name", value: application.mother_name || "" },
    { label: "Parent phone", value: application.parent_phone },
    { label: "Emergency contact", value: application.emergency_contact || "" },
    { label: "Address", value: [
      application.address,
      application.city,
      application.state,
      application.postal_code,
    ].filter(Boolean).join(", ") },
    { label: "Previous school", value: application.previous_school || "" },
    { label: "Nationality", value: application.nationality || "" },
    { label: "Medical information", value: application.medical_information || "" },
    { label: "Notes", value: application.notes || "" },
  ];
  const copySections: AdmissionPdfData["sections"] = [
    { title: "PARENT COPY", fields },
    { title: "SCHOOL COPY", fields },
  ];

  return createAdmissionPdf({
    schoolName: school.name,
    schoolAddress,
    schoolLogoDataUrl,
    title: "ADMISSION APPLICATION",
    sections: copySections,
  });
}
