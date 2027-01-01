import { redirect } from "next/navigation";
import { getParentSessionAccess } from "@/lib/parent/server";
import { ChangePasswordForm } from "./password-form";

export default async function ParentChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ school?: string | string[] }>;
}) {
  const access = await getParentSessionAccess();
  if (!access) redirect("/login");
  const { school } = await searchParams;
  if (school !== undefined &&
      (typeof school !== "string" || !access.schools.some((item) => item.id === school))) {
    redirect("/parent/change-password");
  }
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-2xl font-bold text-slate-900">Change your password</h1>
      <p className="mt-2 text-sm text-slate-600">Choose a new password for your parent account.</p>
      <ChangePasswordForm schoolId={school} />
    </div>
  );
}
