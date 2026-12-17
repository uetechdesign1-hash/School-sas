"use client";

import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type ClientSchoolLogo = {
  id: string;
  school_name: string;
  address: string;
  logo_url: string;
};

export function ClientSchoolsCarousel() {
  const [schools, setSchools] = useState<ClientSchoolLogo[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadClientSchools() {
      const { data, error: loadError } = await createClient().rpc(
        "get_client_school_logos",
      );

      if (!active) return;
      if (loadError) {
        console.error("LOAD CLIENT SCHOOL LOGOS ERROR:", loadError);
        setError("Client school logos are temporarily unavailable.");
        return;
      }

      setSchools((data || []) as ClientSchoolLogo[]);
    }

    void loadClientSchools();
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <p role="status" className="mt-8 text-center text-sm text-slate-500">
        {error}
      </p>
    );
  }

  if (!schools.length) return null;

  const loopedSchools = [...schools, ...schools];

  return (
    <section
      aria-label="Schools using our platform"
      className="mt-8 overflow-hidden rounded-3xl border border-slate-200 bg-white px-5 py-6 shadow-sm sm:px-7"
    >
      <div className="mb-5 text-center">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600">
          Trusted by schools
        </p>
        <h2 className="mt-1 text-xl font-black text-slate-900">
          Schools using our platform
        </h2>
      </div>

      <div className="client-schools-marquee">
        <div className="client-schools-marquee-track">
          {loopedSchools.map((school, index) => (
            <article
              key={`${school.id}-${index}`}
              aria-hidden={index >= schools.length}
              className="flex w-56 shrink-0 flex-col items-center rounded-2xl border border-slate-100 bg-slate-50/80 px-5 py-4 text-center"
            >
              <img
                src={school.logo_url}
                alt={`${school.school_name} logo`}
                className="h-20 w-20 rounded-xl bg-white object-contain p-2 shadow-sm"
                loading="lazy"
              />
              <h3 className="mt-3 line-clamp-2 text-sm font-bold text-slate-900">
                {school.school_name}
              </h3>
              <p className="mt-1 flex items-start justify-center gap-1 text-xs leading-5 text-slate-500">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{school.address}</span>
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
