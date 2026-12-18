"use client";

import { FormEvent, ReactNode, useEffect, useState } from "react";
import Image from "next/image";
import { createClient } from "@/lib/supabase/client";
import { loadReceiptLogoDataUrl } from "@/lib/fees/generateReceipt";
import { createApplicationPdf } from "./admission-pdf";
import type { AdmissionApplication, PublicAdmissionFormData } from "./types";

type FormFields = {
  first_name: string;
  middle_name: string;
  last_name: string;
  date_of_birth: string;
  gender: string;
  class_id: string;
  father_name: string;
  mother_name: string;
  parent_phone: string;
  emergency_contact: string;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  previous_school: string;
  nationality: string;
  medical_information: string;
  notes: string;
};

const EMPTY_FIELDS: FormFields = {
  first_name: "",
  middle_name: "",
  last_name: "",
  date_of_birth: "",
  gender: "",
  class_id: "",
  father_name: "",
  mother_name: "",
  parent_phone: "",
  emergency_contact: "",
  address: "",
  city: "",
  state: "",
  postal_code: "",
  previous_school: "",
  nationality: "",
  medical_information: "",
  notes: "",
};

const inputClass = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

export default function PublicAdmissionForm({ token }: { token: string }) {
  const [form, setForm] = useState<PublicAdmissionFormData | null>(null);
  const [values, setValues] = useState<FormFields>(EMPTY_FIELDS);
  const [application, setApplication] = useState<AdmissionApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function loadForm() {
      try {
        const { data, error: loadError } = await createClient().rpc(
          "get_public_admission_form",
          { p_token: token },
        );
        if (loadError) throw loadError;
        if (!data) throw new Error("This admission form is not available.");
        if (active) setForm(data as PublicAdmissionFormData);
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load the admission form.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadForm();
    return () => { active = false; };
  }, [token]);

  function update<K extends keyof FormFields>(key: K, value: FormFields[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    setError("");
    try {
      const { data, error: submitError } = await createClient().rpc(
        "submit_public_admission_application",
        {
          p_token: token,
          p_application: {
            ...values,
            gender: values.gender || null,
            date_of_birth: values.date_of_birth || null,
          },
        },
      );
      if (submitError) throw submitError;
      if (!data?.application_id || !data?.application_number) {
        throw new Error("The application was not saved. Please try again.");
      }
      setApplication({
        ...values,
        gender: (values.gender || null) as AdmissionApplication["gender"],
        date_of_birth: values.date_of_birth || null,
        id: data.application_id,
        school_id: "",
        academic_year_id: form.academic_year.id,
        application_number: data.application_number,
        status: "pending",
        decision_note: null,
        student_id: null,
        created_at: data.created_at || new Date().toISOString(),
      });
    } catch (submitError) {
      console.error("PUBLIC ADMISSION SUBMISSION ERROR:", submitError);
      setError(submitError instanceof Error ? submitError.message : "Unable to submit the application.");
    } finally {
      setSaving(false);
    }
  }

  async function downloadApplication() {
    if (!form || !application) return;
    try {
      setError("");
      const logo = await loadReceiptLogoDataUrl(form.school.logo_url);
      if (form.school.logo_url && !logo) {
        throw new Error("The school logo could not be loaded. Please try again.");
      }
      const requestedClass = form.classes.find((item) => item.id === application.class_id)?.name || "";
      createApplicationPdf(application, form.school, form.academic_year.name, requestedClass, logo)
        .save(`Admission-Application-${application.application_number.replace(/[^a-zA-Z0-9-]/g, "-")}.pdf`);
    } catch (pdfError) {
      console.error("ADMISSION APPLICATION PDF ERROR:", pdfError);
      setError(pdfError instanceof Error ? pdfError.message : "Unable to create the application PDF.");
    }
  }

  if (loading) {
    return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-600">Loading admission form...</main>;
  }

  if (!form) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">Admission form unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">{error || "Please contact the school for a current application link."}</p>
        </div>
      </main>
    );
  }

  const schoolAddress = [
    form.school.address,
    form.school.city,
    form.school.state,
    form.school.postal_code,
  ].filter(Boolean).join(", ");

  if (application) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-10">
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <SchoolHeading form={form} schoolAddress={schoolAddress} />
          <div className="mt-8 rounded-xl border border-green-200 bg-green-50 p-5">
            <h1 className="text-xl font-bold text-green-900">Application submitted</h1>
            <p className="mt-2 text-sm text-green-800">Keep this application number and bring the printed form to the school.</p>
            <p className="mt-3 text-lg font-bold text-slate-900">{application.application_number}</p>
            <p className="mt-1 text-sm text-slate-600">Academic year: {form.academic_year.name}</p>
          </div>
          {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
          <button type="button" onClick={() => void downloadApplication()} className="mt-6 rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800">
            Download / print both copies
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 p-6 sm:p-8">
          <SchoolHeading form={form} schoolAddress={schoolAddress} />
          <h1 className="mt-6 text-2xl font-bold text-slate-900">Admission Application</h1>
          <p className="mt-1 text-sm text-slate-600">Academic year: <strong>{form.academic_year.name}</strong>. The school will confirm admission after reviewing this application.</p>
        </div>
        <form onSubmit={submit} className="space-y-7 p-6 sm:p-8">
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <FormSection title="Student information">
            <Field label="First name" required><input required maxLength={100} value={values.first_name} onChange={(e) => update("first_name", e.target.value)} className={inputClass} /></Field>
            <Field label="Middle name"><input maxLength={100} value={values.middle_name} onChange={(e) => update("middle_name", e.target.value)} className={inputClass} /></Field>
            <Field label="Last name"><input maxLength={100} value={values.last_name} onChange={(e) => update("last_name", e.target.value)} className={inputClass} /></Field>
            <Field label="Date of birth"><input type="date" value={values.date_of_birth} onChange={(e) => update("date_of_birth", e.target.value)} className={inputClass} /></Field>
            <Field label="Gender"><select value={values.gender} onChange={(e) => update("gender", e.target.value)} className={inputClass}><option value="">Select</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></Field>
            <Field label="Class applying for" required><select required value={values.class_id} onChange={(e) => update("class_id", e.target.value)} className={inputClass}><option value="">Select class</option>{form.classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            <Field label="Nationality"><input maxLength={100} value={values.nationality} onChange={(e) => update("nationality", e.target.value)} className={inputClass} /></Field>
            <Field label="Previous school"><input maxLength={200} value={values.previous_school} onChange={(e) => update("previous_school", e.target.value)} className={inputClass} /></Field>
          </FormSection>
          <FormSection title="Parent and contact details">
            <Field label="Father's name"><input maxLength={150} value={values.father_name} onChange={(e) => update("father_name", e.target.value)} className={inputClass} /></Field>
            <Field label="Mother's name"><input maxLength={150} value={values.mother_name} onChange={(e) => update("mother_name", e.target.value)} className={inputClass} /></Field>
            <Field label="Parent phone" required><input required type="tel" maxLength={30} value={values.parent_phone} onChange={(e) => update("parent_phone", e.target.value)} className={inputClass} /></Field>
            <Field label="Emergency contact"><input type="tel" maxLength={30} value={values.emergency_contact} onChange={(e) => update("emergency_contact", e.target.value)} className={inputClass} /></Field>
            <Field label="Address"><input maxLength={300} value={values.address} onChange={(e) => update("address", e.target.value)} className={inputClass} /></Field>
            <Field label="City"><input maxLength={100} value={values.city} onChange={(e) => update("city", e.target.value)} className={inputClass} /></Field>
            <Field label="State"><input maxLength={100} value={values.state} onChange={(e) => update("state", e.target.value)} className={inputClass} /></Field>
            <Field label="Postal code"><input maxLength={20} value={values.postal_code} onChange={(e) => update("postal_code", e.target.value)} className={inputClass} /></Field>
          </FormSection>
          <FormSection title="Additional information">
            <Field label="Medical information"><textarea maxLength={2000} rows={3} value={values.medical_information} onChange={(e) => update("medical_information", e.target.value)} className={inputClass} /></Field>
            <Field label="Notes"><textarea maxLength={2000} rows={3} value={values.notes} onChange={(e) => update("notes", e.target.value)} className={inputClass} /></Field>
          </FormSection>
          <p className="text-xs text-slate-500">The application is not an admission confirmation. Please bring the printed copies to the school.</p>
          <button disabled={saving} type="submit" className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">{saving ? "Submitting…" : "Submit application"}</button>
        </form>
      </div>
    </main>
  );
}

function SchoolHeading({ form, schoolAddress }: { form: PublicAdmissionFormData; schoolAddress: string }) {
  return (
    <div className="flex items-center gap-4">
      {form.school.logo_url ? <Image src={form.school.logo_url} alt={`${form.school.name} logo`} width={64} height={64} unoptimized className="h-16 w-16 rounded-xl border border-slate-200 bg-white object-contain p-1" /> : <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-blue-700 text-2xl font-bold text-white">{form.school.name.charAt(0)}</div>}
      <div><h2 className="text-xl font-bold text-slate-900">{form.school.name}</h2>{schoolAddress && <p className="mt-1 text-sm text-slate-600">{schoolAddress}</p>}</div>
    </div>
  );
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="border-b border-slate-200 pb-2 text-base font-bold text-slate-900">{title}</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div></section>;
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return <label className="block text-sm font-medium text-slate-700">{label}{required && <span className="ml-1 text-red-600">*</span>}{children}</label>;
}
