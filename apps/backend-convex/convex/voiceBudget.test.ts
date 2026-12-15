import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { issueSeniorAccessSession } from "./seniorAccessHelpers";

// @ts-expect-error Vitest supplies import.meta.glob to the isolated test runtime.
const modules = import.meta.glob("./**/*.ts");
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("reserves after authentication and enforces a shared daily stop across devices", async () => {
  vi.stubEnv("MEMVELLA_AUTH_PEPPER", "fixture-pepper");
  vi.stubEnv("VOICE_DAILY_TOKENS", "3");
  const t = convexTest(schema, modules);
  async function device(deviceFingerprint: string) {
    return t.run(async ctx => {
      const circleId = await ctx.db.insert("circles", {
        displayName: "Fixture", timezone: "Europe/London", locale: "en-GB",
      });
      const seniorProfileId = await ctx.db.insert("seniorProfiles", {
        circleId, displayName: "Fixture", seniorMode: "assisted",
        accessStatus: "active", timezone: null, locale: null, lastSessionAt: undefined,
      });
      const { sessionToken } = await issueSeniorAccessSession(ctx, {
        circleId, seniorProfileId, deviceFingerprint, sessionType: "assisted_device",
        sourcePinId: null, sourceCircleMembershipId: null,
      });
      return { deviceFingerprint, sessionToken };
    });
  }
  const a = await device("a");
  const b = await device("b");
  const reserve = (args: typeof a) => t.mutation(api.liveVoice.reserveVoiceToken, args);
  await expect(reserve({ ...a, deviceFingerprint: "wrong" })).rejects.toThrow();
  expect(await reserve(a)).toBe(true);
  expect(await reserve(a)).toBe(true);
  expect(await reserve(a)).toBe(false);
  expect(await reserve(b)).toBe(true);
  expect(await reserve(b)).toBe(false);
});
