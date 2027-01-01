const PUBLIC_PREFIXES = [
  "/login",
  "/forgot-password",
  "/subscription-expired",
  "/super-admin",
  "/admission-form",
];

export function isPublicPath(pathname: string) {
  if (pathname === "/" || pathname === "/auth/update-password") {
    return true;
  }

  return PUBLIC_PREFIXES.some(
    (prefix) =>
      pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
