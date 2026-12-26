import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { issueSeniorAccessSession } from "./seniorAccessHelpers";

// @ts-expect-error Vitest supplies import.meta.glob outside the Convex tsconfig.
const modules = import.meta.glob("./**/*.ts");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function fixture() {
  vi.stubEnv("MEMVELLA_AUTH_PEPPER", crypto.randomUUID());
  vi.useFakeTimers({ toFake: ["Date"] });
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ tokenIdentifier: "owner" });
  const membershipId = await owner.mutation(
    api.profile.createOrganiserProfile,
    {
      organiserName: "Jo",
      seniorDisplayName: "Pat",
    },
  );
  const profile = await t.run(async (ctx) => {
    const membership = await ctx.db.get(membershipId);
    if (!membership?.seniorProfileId)
      throw new Error("Missing fixture profile");
    return {
      circleId: membership.circleId,
      seniorProfileId: membership.seniorProfileId,
      sessionType: "assisted_device" as const,
    };
  });
  const now = Date.now();
  const row = {
    ...profile,
    deviceFingerprintHash: "fixture",
    issuedAt: now - 10000,
    lastValidatedAt: now - 1000,
    expiresAt: now + 60000,
    idleExpiresAt: now + 30000,
    revokedAt: null,
    revokedReason: null,
    sourcePinId: null,
    sourceCircleMembershipId: null,
  };
  const list = () => owner.query(api.sessions.listAssistedDeviceSessions, {});
  return { t, owner, profile, row, now, list };
}

it("skips pages of expired rows and excludes both exact expiry boundaries", async () => {
  const { t, row, now, list } = await fixture();
  const live = await t.run(async (ctx) => {
    for (let i = 0; i < 101; i++) {
      await ctx.db.insert("seniorAccessSessions", {
        ...row,
        sessionTokenHash: "old-" + i,
        ...(i % 2 ? { expiresAt: now } : { idleExpiresAt: now }),
      });
    }
    return ctx.db.insert("seniorAccessSessions", {
      ...row,
      sessionTokenHash: "current",
      idleExpiresAt: now + 1,
    });
  });
  const sessions = await list();
  expect(sessions.map((session) => session.id)).toEqual([live]);
  expect(Object.keys(sessions[0]).sort()).toEqual([
    "expiresAt",
    "id",
    "idleExpiresAt",
    "issuedAt",
    "lastValidatedAt",
  ]);
  vi.setSystemTime(now + 1);
  expect(await list()).toEqual([]);
});

it("limits the list after ordering by latest validation, including a near-expiry tablet", async () => {
  const { t, row, now, list } = await fixture();
  await t.run(async (ctx) => {
    for (let i = 0; i < 53; i++) {
      await ctx.db.insert("seniorAccessSessions", {
        ...row,
        sessionTokenHash: "active-" + i,
        lastValidatedAt: now - 52 + i,
        idleExpiresAt: now + 1000 - i,
      });
    }
  });
  expect((await list()).map((session) => session.lastValidatedAt)).toEqual(
    Array.from({ length: 50 }, (_, i) => now - i),
  );
});

it("keeps existing device bindings usable and revokes only the selected tablet", async () => {
  const { t, owner, profile, list } = await fixture();
  const issue = async (deviceFingerprint: string) => {
    const { sessionToken, sessionId } = await t.run((ctx) =>
      issueSeniorAccessSession(ctx, { ...profile, deviceFingerprint }),
    );
    return { sessionId, tablet: { sessionToken, deviceFingerprint } };
  };
  const first = await issue("first");
  const second = await issue("second");
  const other = t.withIdentity({ tokenIdentifier: "other" });
  await other.mutation(api.profile.createOrganiserProfile, {
    organiserName: "Sam",
    seniorDisplayName: "Alex",
  });
  expect(
    await other.query(api.sessions.listAssistedDeviceSessions, {}),
  ).toEqual([]);
  const revoke = { sessionId: second.sessionId };
  await expect(
    other.mutation(api.sessions.revokeAssistedDeviceSession, revoke),
  ).rejects.toThrow(/not available/);
  expect(
    (await t.query(api.seniorAccess.getSeniorDashboard, second.tablet)).status,
  ).toBe("active");
  await owner.mutation(api.sessions.revokeAssistedDeviceSession, revoke);
  expect(
    await t.query(api.seniorAccess.getSeniorDashboard, second.tablet),
  ).toEqual({
    status: "invalid",
    reason: "revoked",
  });
  expect((await list()).map((session) => session.id)).toEqual([
    first.sessionId,
  ]);
  expect(
    (await t.query(api.seniorAccess.getSeniorDashboard, first.tablet)).status,
  ).toBe("active");
});
