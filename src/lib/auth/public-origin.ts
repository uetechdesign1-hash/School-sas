function isLocalHostname(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function configuredOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return isLocalHostname(url.hostname) ? null : url.origin;
  } catch {
    return null;
  }
}

export function getPublicOrigin(request: Request) {
  const requestUrl = new URL(request.url);
  if (!isLocalHostname(requestUrl.hostname)) return requestUrl.origin;

  if (process.env.VERCEL_ENV === "production") {
    const productionOrigin = configuredOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
    if (productionOrigin) return productionOrigin;
  }

  const deploymentOrigin = configuredOrigin(process.env.VERCEL_URL);
  if (deploymentOrigin) return deploymentOrigin;

  return requestUrl.origin;
}

export function getPasswordRecoveryOrigin(request: Request) {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    return "https://scbcloud.in";
  }
  return getPublicOrigin(request);
}
