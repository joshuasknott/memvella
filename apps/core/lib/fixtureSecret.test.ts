import { describe, expect, it } from "vitest";
import { checkFixtureSecret } from "./fixtureSecret";

describe("known fixture secrets", () => {
  const key = "memvella-local-test-pepper";
  const local = { NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000", CONVEX_DEPLOYMENT: "anonymous:fixture" };
  it("accepts an isolated loopback fixture", () => {
    expect(checkFixtureSecret(key, local)).toBe(key);
  });
  it("rejects hosted backends and missing environment details", () => {
    for (const env of [{}, { ...local, CONVEX_DEPLOYMENT: "prod:fixture" },
      { ...local, CONVEX_CLOUD_URL: "https://localhost.example.org" },
      { ...local, VERCEL: "1" }, { ...local, NODE_ENV: "production" }]) {
      expect(() => checkFixtureSecret(key, env)).toThrow("fixture credentials");
    }
  });
  it("preserves independently configured secrets", () => {
    expect(checkFixtureSecret("different", { VERCEL: "1" })).toBe("different");
  });
});
