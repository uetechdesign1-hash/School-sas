"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { LoadingBlock } from "@/components/business/ui";

type PublicBranch = {
  branch_name: string;
  school_name: string;
  city: string | null;
  district: string | null;
  state: string | null;
  admission_token: string;
};

export function DirectorPublicAdmissions({ token }: { token: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [branches, setBranches] = useState<PublicBranch[]>([]);
  const [selectedToken, setSelectedToken] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error: resultError } = await supabase.rpc("get_public_director_branches", {
          p_token: token,
        });
        if (resultError) throw resultError;
        if (!data || data.valid !== true || !Array.isArray(data.branches)) {
          throw new Error("This school-group admission link is invalid.");
        }
        if (active) {
          const loaded = data.branches as PublicBranch[];
          setBranches(loaded);
          setSelectedToken(loaded[0]?.admission_token ?? "");
        }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Unable to load school branches.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [supabase, token]);

  if (loading) return <LoadingBlock label="Loading school branches..." />;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <section className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="text-sm font-semibold uppercase tracking-wide text-blue-700">Online admission</div>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">Choose a school branch</h1>
        <p className="mt-2 text-sm text-slate-600">Select the area and branch you want to apply to. You will continue to that school&apos;s admission form.</p>
        {error ? <p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        {!error && branches.length === 0 ? <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Online admissions are not currently available at any branch.</p> : null}
        {branches.length ? (
          <div className="mt-6 space-y-4">
            <label className="block text-sm font-semibold text-slate-700" htmlFor="branch-select">Area / school branch</label>
            <select id="branch-select" className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm" value={selectedToken} onChange={(event) => setSelectedToken(event.target.value)}>
              {branches.map((branch) => (
                <option key={branch.admission_token} value={branch.admission_token}>
                  {[branch.branch_name, branch.city || branch.district, branch.state].filter(Boolean).join(" — ")}
                </option>
              ))}
            </select>
            {selectedToken ? (
              <a href={`/admission-form/${selectedToken}`} className="block rounded-xl bg-blue-600 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-blue-700">
                Continue to admission form
              </a>
            ) : null}
          </div>
        ) : null}
      </section>
    </main>
  );
}
