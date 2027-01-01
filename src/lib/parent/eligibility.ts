export function normalizeParentMobile(value: string): string {
  return value.replace(/\D/g, "").slice(-10);
}

export function hasParentPortalAccess(
  school: { status: string | null; enabled_modules: unknown; expires_on: string | null },
  subscriptions: readonly { status: string | null; started_on: string | null; expires_on: string | null }[],
  today: string,
): boolean {
  return school.status === "active" &&
    Array.isArray(school.enabled_modules) &&
    school.enabled_modules.includes("parent_portal") &&
    (!school.expires_on || school.expires_on >= today) &&
    subscriptions.some((subscription) =>
      subscription.status === "active" &&
      !!subscription.started_on && subscription.started_on <= today &&
      !!subscription.expires_on && subscription.expires_on >= today
    );
}

export function parentPortalAccessIssue(
  school: { status: string | null; enabled_modules: unknown; expires_on: string | null },
  subscriptions: readonly { status: string | null; started_on: string | null; expires_on: string | null }[],
  today: string,
): string | null {
  if (hasParentPortalAccess(school, subscriptions, today)) return null;
  if (school.status !== "active") return "This school is not active. Ask the super admin to check its status.";
  if (!Array.isArray(school.enabled_modules) || !school.enabled_modules.includes("parent_portal")) {
    return "Parent Portal is not enabled for this school. Ask the super admin to check its modules.";
  }
  if (school.expires_on && school.expires_on < today) return "This school's access has expired. Ask the super admin to renew it.";
  return "No current active school subscription was found. Ask the super admin to check the subscription dates and status.";
}
