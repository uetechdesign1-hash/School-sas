import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function requireDirectorPortal() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile, error: profileError } = await supabase
    .from("user_profiles")
    .select("full_name,email,platform_role,is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError || profile?.platform_role !== "school_director" || profile.is_active !== true) {
    redirect("/login");
  }

  const { data: group, error: groupError } = await supabase
    .from("director_groups")
    .select("id")
    .eq("director_user_id", user.id)
    .maybeSingle();
  if (groupError || !group) redirect("/login");

  return {
    name: profile.full_name || user.email || "Director",
    email: profile.email || user.email || "",
  };
}
