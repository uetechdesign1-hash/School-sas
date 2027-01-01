import { redirect } from "next/navigation";
import { getParentSessionAccess } from "@/lib/parent/server";
import { parseParentSelection, type ParentSelectionParams } from "@/lib/parent/selections";
import { ChangePasswordForm } from "./password-form";

export default async function ParentChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<ParentSelectionParams>;
}) {
  const access = await getParentSessionAccess();
  if (!access) redirect("/login");
  const selection = parseParentSelection(await searchParams);
  if (!selection ||
      (selection.school && !access.schools.some((item) => item.id === selection.school)) ||
      (selection.child && !access.students.some((student) =>
        student.id === selection.child && (!selection.school || student.school_id === selection.school)
      ))) {
    redirect("/parent/change-password");
  }
  const { school } = selection;
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-2xl font-bold text-slate-900">Change your password</h1>
      <p className="mt-2 text-sm text-slate-600">Choose a new password for your parent account.</p>
      <ChangePasswordForm schoolId={school} />
    </div>
  );
}
