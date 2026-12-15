// Public fixture values must never sign data for a hosted app.
export function checkFixtureSecret(value: string, env: Record<string, string | undefined>) {
  if (!/^memvella-local-(?:test-secret|test-pepper|dev-pepper|test-token)$/.test(value)) return value;
  const deployment = env.CONVEX_DEPLOYMENT?.trim();
  const urls = [env.CONVEX_CLOUD_URL, env.CONVEX_URL, env.NEXT_PUBLIC_CONVEX_URL,
    env.BETTER_AUTH_URL, env.NEXT_PUBLIC_SITE_URL, env.SITE_URL].filter(Boolean);
  const loopback = urls.every(url => /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(url!.trim()));
  if (env.VERCEL || (deployment && !/^(anonymous|local):/.test(deployment)) ||
      !loopback || (!urls.length && env.NODE_ENV !== "test") ||
      (env.NODE_ENV === "production" && !(env.MEMVELLA_TEST_MODE === "1" && env.CONVEX_CLOUD_URL))) {
    throw new Error("Local fixture credentials cannot be used on a hosted deployment.");
  }
  return value;
}
