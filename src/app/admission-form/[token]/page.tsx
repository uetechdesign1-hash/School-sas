import PublicAdmissionForm from "@/app/admission-form/public-admission-form";

export default async function AdmissionFormPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PublicAdmissionForm token={token} />;
}
