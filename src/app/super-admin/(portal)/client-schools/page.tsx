"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Loader2, MapPin, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type ClientSchoolLogo = {
  id: string;
  school_name: string;
  address: string;
  logo_url: string;
  display_order: number;
  is_active: boolean;
};

export default function ClientSchoolsPage() {
  const supabase = useMemo(() => createClient(), []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [schools, setSchools] = useState<ClientSchoolLogo[]>([]);
  const [schoolName, setSchoolName] = useState("");
  const [address, setAddress] = useState("");
  const [displayOrder, setDisplayOrder] = useState("1");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET?.trim();

  const loadSchools = useCallback(async () => {
    setError("");
    const { data, error: loadError } = await supabase.rpc(
      "get_client_school_logos_admin",
    );
    if (loadError) {
      console.error("LOAD CLIENT SCHOOL LOGOS ERROR:", loadError);
      setError(
        loadError.code === "PGRST202"
          ? "Apply the client school logos Supabase migration, then reload this page."
          : loadError.message,
      );
      return;
    }

    const rows = (data || []) as ClientSchoolLogo[];
    setSchools(rows);
    setDisplayOrder(String(
      rows.reduce((maximum, school) => Math.max(maximum, school.display_order), 0) + 1,
    ));
  }, [supabase]);

  useEffect(() => {
    let active = true;
    async function load() {
      await loadSchools();
      if (active) setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [loadSchools]);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    setError("");
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Choose a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("The logo must be 2 MB or smaller.");
      return;
    }
    setSelectedFile(file);
  }

  async function uploadLogo(file: File) {
    if (!cloudName || !uploadPreset) {
      throw new Error(
        "Cloudinary is not configured. Add the Cloud Name and unsigned upload preset to the app environment.",
      );
    }

    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("upload_preset", uploadPreset);
      form.append("folder", "client-school-logos");
      const response = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
        { method: "POST", body: form },
      );
      const result = await response.json();
      if (!response.ok || !result.secure_url) {
        throw new Error(result.error?.message || "Cloudinary could not upload this logo.");
      }
      return result.secure_url as string;
    } finally {
      setUploading(false);
    }
  }

  async function saveSchool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!selectedFile) {
      setError("Choose a school logo to upload.");
      return;
    }
    setSaving(true);
    try {
      const uploadedLogoUrl = await uploadLogo(selectedFile);
      const { error: saveError } = await supabase.rpc("save_client_school_logo", {
        p_id: null,
        p_school_name: schoolName.trim(),
        p_address: address.trim(),
        p_logo_url: uploadedLogoUrl,
        p_display_order: Number(displayOrder),
        p_is_active: true,
      });
      if (saveError) {
        if (saveError.code === "PGRST202") {
          throw new Error(
            "Apply the client school logos Supabase migration, then try again.",
          );
        }
        throw saveError;
      }

      setSchoolName("");
      setAddress("");
      setSelectedFile(null);
      await loadSchools();
      setMessage("School logo added to the dashboard carousel.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save this school logo.");
    } finally {
      setSaving(false);
    }
  }

  async function removeSchool(school: ClientSchoolLogo) {
    if (!window.confirm(`Remove ${school.school_name} from the dashboard carousel?`)) {
      return;
    }
    setError("");
    setMessage("");
    setDeletingId(school.id);
    const { error: deleteError } = await supabase.rpc("delete_client_school_logo", {
      p_id: school.id,
    });
    if (deleteError) {
      setError(deleteError.message);
    } else {
      setSchools((current) => current.filter((item) => item.id !== school.id));
      setMessage(`${school.school_name} was removed from the carousel.`);
    }
    setDeletingId("");
  }

  if (loading) {
    return <p className="py-12 text-center text-sm text-slate-500">Loading client schools...</p>;
  }

  return (
    <div className="space-y-7">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">
          Dashboard branding
        </p>
        <h1 className="mt-1 text-2xl font-black text-slate-900">
          Client School Logos
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
          Add schools using your package. Active entries scroll across the school
          dashboard with their logo, name, and address.
        </p>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <h2 className="text-lg font-bold text-slate-900">Add a school</h2>
        <form onSubmit={saveSchool} className="mt-5 grid gap-5 md:grid-cols-2">
          <label className="block text-sm font-semibold text-slate-700">
            School name
            <input
              required
              value={schoolName}
              onChange={(event) => setSchoolName(event.target.value)}
              maxLength={160}
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Address
            <input
              required
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              maxLength={300}
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Display order
            <input
              required
              type="number"
              min="0"
              step="1"
              value={displayOrder}
              onChange={(event) => setDisplayOrder(event.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <div className="flex items-end gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              <ImagePlus className="text-slate-400" size={22} />
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={chooseFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Upload size={16} />
                {selectedFile ? "Change logo" : "Choose logo"}
              </button>
              <p className="mt-1 text-xs text-slate-500">
                {selectedFile ? selectedFile.name : "PNG, JPG, or WebP; up to 2 MB."}
              </p>
            </div>
          </div>
          <div className="md:col-span-2">
            {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="mb-3 text-sm text-emerald-700">{message}</p>}
            <button
              type="submit"
              disabled={saving || uploading}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60"
            >
              {saving || uploading ? <Loader2 className="animate-spin" size={17} /> : <ImagePlus size={17} />}
              {uploading ? "Uploading to Cloudinary..." : saving ? "Saving..." : "Add school logo"}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="mb-5">
          <h2 className="text-lg font-bold text-slate-900">Carousel schools</h2>
          <p className="mt-1 text-sm text-slate-500">
            Lower display-order numbers appear first.
          </p>
        </div>
        {schools.length ? (
          <div className="divide-y divide-slate-100">
            {schools.map((school) => (
              <article key={school.id} className="flex items-center gap-4 py-4 first:pt-0 last:pb-0">
                <img
                  src={school.logo_url}
                  alt={`${school.school_name} logo`}
                  className="h-14 w-14 shrink-0 rounded-xl border border-slate-100 bg-white object-contain p-1"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-slate-900">{school.school_name}</p>
                  <p className="mt-1 flex items-center gap-1 text-sm text-slate-500">
                    <MapPin size={14} className="shrink-0" />
                    <span className="truncate">{school.address}</span>
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Order {school.display_order}{school.is_active ? "" : " · Hidden"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void removeSchool(school)}
                  disabled={Boolean(deletingId)}
                  aria-label={`Remove ${school.school_name}`}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  {deletingId === school.id ? <Loader2 className="animate-spin" size={16} /> : <Trash2 size={16} />}
                  <span className="hidden sm:inline">Remove</span>
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
            No client schools yet. Add the first school above.
          </p>
        )}
      </section>
    </div>
  );
}
