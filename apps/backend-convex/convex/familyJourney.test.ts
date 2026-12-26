import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

// @ts-expect-error Vitest supplies import.meta.glob outside the Convex tsconfig.
const modules = import.meta.glob("./**/*.ts");

afterEach(() => {
  vi.unstubAllEnvs();
});

it("serves Convex discovery through the configured Better Auth plugin", async () => {
  const site = "https://fixture.convex.site";
  vi.stubEnv("CONVEX_SITE_URL", site);
  vi.stubEnv("BETTER_AUTH_URL", "https://family.example");
  vi.stubEnv("BETTER_AUTH_SECRET", crypto.randomUUID());
  const t = convexTest(schema, modules);
  const response = await t.fetch(
    "/api/auth/convex/.well-known/openid-configuration",
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    issuer: site,
    jwks_uri: site + "/api/auth/convex/jwks",
  });
});

it("lets a Supporter share a story only with their family’s paired tablet until revocation", async () => {
  vi.stubEnv("MEMVELLA_AUTH_PEPPER", crypto.randomUUID());
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ tokenIdentifier: "owner", name: "Jo" });
  const supporter = t.withIdentity({
    tokenIdentifier: "supporter",
    name: "Sam",
  });
  const other = t.withIdentity({ tokenIdentifier: "other", name: "Alex" });
  const profile = { organiserName: "Jo", seniorDisplayName: "Pat" };
  await owner.mutation(api.profile.createOrganiserProfile, profile);
  await other.mutation(api.profile.createOrganiserProfile, {
    ...profile,
    organiserName: "Alex",
  });
  const { inviteCode } = await owner.mutation(
    api.circleInvites.generateMemberInviteCode,
    {},
  );
  expect(
    await supporter.mutation(api.circleInvites.redeemMemberInviteCode, {
      inviteCode,
    }),
  ).toMatchObject({ status: "joined", role: "member" });

  const story = "We picked apples by the river. ".repeat(8).trim();
  const memoryRecordId = await supporter.mutation(api.memories.addMemoryText, {
    title: "The orchard",
    story,
  });
  expect(
    await owner.query(api.memories.getMemoryRecordDetail, { memoryRecordId }),
  ).toMatchObject({ story });
  const foreignId = await other.mutation(api.memories.addMemoryText, {
    title: "Another family",
    story: "Private story",
  });

  const { pinCode } = await owner.mutation(api.kiosk.generateKioskPin, {
    seniorName: "Pat",
  });
  const deviceFingerprint = "fixture-tablet";
  const paired = await t.mutation(api.kiosk.pairTabletSession, {
    pinCode,
    deviceFingerprint,
  });
  if (!paired.success) throw new Error("Pairing failed");
  const tablet = { sessionToken: paired.sessionToken, deviceFingerprint };
  const playback = { ...tablet, memoryRecordId };
  expect(
    await t.query(api.seniorAccess.getSeniorDashboard, tablet),
  ).toMatchObject({
    status: "active",
    gallery: [{ id: memoryRecordId, hasStory: true, mediaUrl: null }],
  });
  expect(
    await t.query(api.seniorAccess.getTabletStory, {
      ...playback,
      deviceFingerprint: "wrong",
    }),
  ).toBeNull();
  expect(
    await t.query(api.seniorAccess.getTabletStory, {
      ...playback,
      memoryRecordId: foreignId,
    }),
  ).toBeNull();
  expect(await t.query(api.seniorAccess.getTabletStory, playback)).toBe(story);

  const [session] = await owner.query(
    api.sessions.listAssistedDeviceSessions,
    {},
  );
  const revoke = { sessionId: session.id };
  await expect(
    supporter.mutation(api.sessions.revokeAssistedDeviceSession, revoke),
  ).rejects.toThrow(/access/);
  await expect(
    other.mutation(api.sessions.revokeAssistedDeviceSession, revoke),
  ).rejects.toThrow(/not available/);
  expect(
    await owner.mutation(api.sessions.revokeAssistedDeviceSession, revoke),
  ).toEqual({ revoked: true });
  expect(await t.query(api.seniorAccess.getTabletStory, playback)).toBeNull();
  const invalid = { status: "invalid", reason: "revoked" };
  expect(await t.query(api.seniorAccess.getSeniorDashboard, tablet)).toEqual(
    invalid,
  );
  expect(await t.mutation(api.seniorAccess.keepSessionAlive, tablet)).toEqual(
    invalid,
  );
});

it("revokes current access and outstanding codes beyond 50 historical pairings", async () => {
  vi.stubEnv("MEMVELLA_AUTH_PEPPER", crypto.randomUUID());
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ tokenIdentifier: "owner" });
  await owner.mutation(api.profile.createOrganiserProfile, {
    organiserName: "Jo",
    seniorDisplayName: "Pat",
  });
  const issue = () =>
    owner.mutation(api.kiosk.generateKioskPin, { seniorName: "Pat" });
  const pair = async (deviceFingerprint: string) => {
    const { pinCode } = await issue();
    const result = await t.mutation(api.kiosk.pairTabletSession, {
      pinCode,
      deviceFingerprint,
    });
    if (!result.success) throw new Error("Pairing failed");
    return { sessionToken: result.sessionToken, deviceFingerprint };
  };
  for (let i = 0; i < 50; i++) await pair("old-tablet-" + i);
  const tablet = await pair("current-tablet");
  expect(
    await owner.query(api.sessions.listAssistedDeviceSessions, {}),
  ).toHaveLength(1);
  await owner.mutation(api.kiosk.deactivateKioskDevice, {});
  expect(await t.query(api.seniorAccess.getSeniorDashboard, tablet)).toEqual({
    status: "invalid",
    reason: "revoked",
  });

  const { pinCode } = await issue();
  await owner.mutation(api.kiosk.deactivateKioskDevice, {});
  expect(
    await t.mutation(api.kiosk.pairTabletSession, {
      pinCode,
      deviceFingerprint: "late-tablet",
    }),
  ).toMatchObject({ success: false });
});
