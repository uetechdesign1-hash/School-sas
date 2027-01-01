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
