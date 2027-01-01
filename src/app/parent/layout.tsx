import { redirect } from "next/navigation";
import { getParentSessionAccess } from "@/lib/parent/server";

export default async function ParentLayout({ children }: { children: React.ReactNode }) {
  const access = await getParentSessionAccess();
  if (!access) redirect("/login");
  return <main className="min-h-screen bg-slate-50">{children}</main>;
}
