"use client";



import { FormEvent, useEffect, useMemo, useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [platformLogo, setPlatformLogo] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;

    async function loadPlatformLogo() {
      try {
        const { data: logoData, error: logoError } =
          await supabase.rpc("get_platform_logo");
        if (logoError) throw logoError;
        if (mounted) {
          setPlatformLogo(
            typeof logoData === "string" ? logoData : null,
          );
        }
      } catch (logoError) {
        console.error("LOAD PLATFORM LOGO ERROR:", logoError);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    void loadPlatformLogo();

    return () => {
      mounted = false;
    };
  }, [supabase]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");

    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail) {
      setError("Please enter your email address.");
      return;
    }

    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setSubmitting(true);

    try {
      const { data, error: signInError } =
        await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });

      if (signInError) {
        throw new Error(signInError.message);
      }

      if (!data.user) {
        throw new Error("Unable to sign in. Please try again.");
      }

      const { data: profile, error: profileError } = await supabase
        .from("user_profiles")
        .select("full_name, platform_role, is_active")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profileError) {
        await supabase.auth.signOut();
        throw new Error(
          profileError.message ||
            "Unable to verify your platform account."
        );
      }

      if (!profile || profile.is_active !== true) {
        await supabase.auth.signOut();
        throw new Error(
          "This account does not have active platform access."
        );
      }

      if (profile.platform_role === "super_admin") {
        router.replace("/super-admin");
        return;
      }

      if (profile.platform_role === "sales_rep") {
        const { data: representative, error: representativeError } = await supabase
          .from("sales_representatives")
          .select("status")
          .eq("user_id", data.user.id)
          .maybeSingle();

        if (representativeError) {
          await supabase.auth.signOut();
          throw new Error("Unable to verify your Sales Team account.");
        }

        if (representative?.status !== "active") {
          await supabase.auth.signOut();
          throw new Error(
            "Your Sales Team account is not active. Contact a Super Admin."
          );
        }

        router.replace("/sales");
        return;
      }

      if (profile.platform_role === "school_director") {
        router.replace("/director");
        return;
      }

      await supabase.auth.signOut();
      throw new Error(
        "This account does not have active Super Admin, Sales Team, or Director access."
      );
    } catch (err: any) {
      setError(
        err?.message ||
          "Unable to sign in. Please check your credentials."
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" />
          Loading sign-in page...
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-xl shadow-slate-200/60">
          <div className="flex justify-center">
            {platformLogo ? (
              <img src={platformLogo} alt="SCB platform logo" className="h-16 w-16 rounded-2xl border border-slate-200 bg-white object-contain p-1 shadow-sm" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-200">
                <ShieldCheck className="h-8 w-8" />
              </div>
            )}
          </div>

          <div className="mt-6 text-center">
            <p className="text-sm font-semibold tracking-wide text-emerald-600">
              SCB
            </p>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">
              Platform Team Login
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              Sign in as a Super Admin or Sales Team member.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            {error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-5 text-red-700">
                {error}
              </div>
            ) : null}

            <div>
              <label
                htmlFor="super-admin-email"
                className="block text-sm font-semibold text-slate-700"
              >
                Email
              </label>
              <input
                id="super-admin-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="admin@example.com"
                disabled={submitting}
                className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="super-admin-password"
                className="block text-sm font-semibold text-slate-700"
              >
                Password
              </label>
              <input
                id="super-admin-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
                disabled={submitting}
                className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-emerald-200 transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Signing in...
                </>
              ) : (
                "Sign in"
              )}
            </button>
          </form>

          <Link
            href="/forgot-password"
            className="mt-5 block text-center text-sm font-semibold text-emerald-700 hover:text-emerald-800"
          >
            Forgot password?
          </Link>

          <p className="mt-7 text-center text-xs leading-5 text-slate-400">
            Authorized SCB Super Admins, Sales Team members, and School Directors only.
          </p>
        </div>
      </div>
    </main>
  );
}

