export type AppUrlEnvironment = {
  APP_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
  VERCEL_URL?: string;
  NODE_ENV?: string;
};

function parseOrigin(rawValue: string, source: string, production: boolean) {
  const withProtocol = /^https?:\/\//i.test(rawValue) ? rawValue : `https://${rawValue}`;
  let url: URL;

  try {
    url = new URL(withProtocol);
  } catch {
    throw new Error(`${source} must be a valid application URL.`);
  }

  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname && url.pathname !== "/")
  ) {
    throw new Error(`${source} must contain only the application origin, without a path or query.`);
  }

  if (production && url.protocol !== "https:") {
    throw new Error(`${source} must use HTTPS in production.`);
  }

  return url.origin;
}

export function resolveAppUrl(environment: AppUrlEnvironment, requestOrigin?: string | null) {
  const production = environment.NODE_ENV === "production";

  if (environment.APP_URL?.trim()) {
    return parseOrigin(environment.APP_URL.trim(), "APP_URL", production);
  }

  const vercelHost =
    environment.VERCEL_PROJECT_PRODUCTION_URL?.trim() || environment.VERCEL_URL?.trim();
  if (vercelHost) return parseOrigin(vercelHost, "Vercel application URL", true);

  if (!production && requestOrigin) {
    const origin = parseOrigin(requestOrigin, "Request origin", false);
    const hostname = new URL(origin).hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1") return origin;
  }

  throw new Error(
    "The application URL is not configured. Set APP_URL in the deployment environment.",
  );
}

export function authRedirectUrl(
  appUrl: string,
  path: "/auth/set-password" | "/auth/reset-password",
) {
  return new URL(path, `${appUrl}/`).toString();
}
