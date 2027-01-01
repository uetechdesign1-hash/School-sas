import { PortalShell, type NavItem } from "@/components/business/portal-shell";
import { requireDirectorPortal } from "@/lib/auth/director-portal";

const NAV: readonly NavItem[] = [
  { label: "Dashboard", href: "/director", icon: "dashboard", exact: true },
  { label: "Create School", href: "/director/schools/new", icon: "addSchool" },
  { label: "Online Admissions", href: "/director/admissions", icon: "schools" },
];

export default async function DirectorLayout({ children }: { children: React.ReactNode }) {
  const director = await requireDirectorPortal();

  return (
    <PortalShell
      brand="Director"
      tagline="School group"
      nav={NAV}
      userName={director.name}
      userEmail={director.email}
      signOutRedirect="/login"
    >
      {children}
    </PortalShell>
  );
}
