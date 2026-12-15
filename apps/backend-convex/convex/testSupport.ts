import { checkFixtureSecret } from "./fixtureSecret";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { issueSeniorAccessSession } from "./seniorAccessHelpers";
import { generateOpaqueToken, normalizeOptionalText } from "./security";
import { buildCircleName, MEMBER_LABEL } from "./terminology";
import { formatTimeLabel } from "./routineHelpers";

const testSupportAuthValidator = {
  authToken: v.string(),
} as const;

const seniorExperienceValidator = v.literal("assisted");

type ResettableTableName =
  | "alerts"
  | "insights"
  | "voiceInteractions"
  | "notificationDeliveries"
  | "pushSubscriptions"
  | "notificationSettings"
  | "memoryAssets"
  | "memoryRecords"
  | "routineCheckIns"
  | "routineOccurrences"
  | "routineSchedules"
  | "people"
  | "seniorAccessSessions"
  | "circleInviteCodes"
  | "assistedDevicePins"
  | "circleMemberships"
  | "seniorProfiles"
  | "rateLimitWindows"
  | "waitlistEntries"
  | "circles";

const RESET_TABLES: ReadonlyArray<ResettableTableName> = [
  "alerts",
  "insights",
  "voiceInteractions",
  "notificationDeliveries",
  "pushSubscriptions",
  "notificationSettings",
  "memoryAssets",
  "memoryRecords",
  "routineCheckIns",
  "routineOccurrences",
  "routineSchedules",
  "people",
  "seniorAccessSessions",
  "circleInviteCodes",
  "assistedDevicePins",
  "circleMemberships",
  "seniorProfiles",
  "rateLimitWindows",
  "waitlistEntries",
  "circles",
];

function isLocalOrTestRuntime() {
  if (process.env.CONVEX_DEPLOYMENT) {
    return false;
  }

  const nodeEnv = process.env.NODE_ENV?.trim().toLowerCase();
  return !nodeEnv || nodeEnv === "development" || nodeEnv === "test";
}

function isProductionRuntime() {
  const nodeEnv = process.env.NODE_ENV?.trim().toLowerCase();
  const deployment = process.env.CONVEX_DEPLOYMENT?.trim().toLowerCase();
  if (deployment?.startsWith("prod:")) {
    return true;
  }

  if (
    process.env.MEMVELLA_TEST_MODE === "1" &&
    process.env.MEMVELLA_TEST_AUTH_TOKEN?.trim()
  ) {
    return false;
  }

  return nodeEnv === "production";
}

function getExpectedTestAuthToken() {
  const configuredToken = process.env.MEMVELLA_TEST_AUTH_TOKEN?.trim();
  if (configuredToken && configuredToken.length > 0) {
    return checkFixtureSecret(configuredToken, process.env);
  }

  if (isLocalOrTestRuntime()) {
    return checkFixtureSecret("memvella-local-test-token", process.env);
  }

  throw new Error(
    "MEMVELLA_TEST_AUTH_TOKEN must be explicitly set when test mode is enabled outside local development.",
  );
}

export function ensureTestSupportAccess(authToken: string) {
  if (isProductionRuntime()) {
    throw new Error("Test support is not available in production.");
  }

  if (process.env.MEMVELLA_TEST_MODE !== "1") {
    throw new Error("Test support is not available outside test mode.");
  }

  if (authToken !== getExpectedTestAuthToken()) {
    throw new Error("Invalid Memvella test auth token.");
  }
}

async function deleteTableDocumentsInBatches(
  ctx: MutationCtx,
  tableName: ResettableTableName,
  batchSize = 128,
) {
  while (true) {
    const documents = await ctx.db.query(tableName).take(batchSize);
    if (documents.length === 0) {
      return;
    }

    for (const document of documents) {
      await ctx.db.delete(document._id);
    }
  }
}

export const healthcheck = query({
  args: {
    ...testSupportAuthValidator,
  },
  handler: async (_ctx, args) => {
    ensureTestSupportAccess(args.authToken);

    return {
      ready: true,
      timestamp: Date.now(),
    };
  },
});

export const resetAppData = mutation({
  args: {
    ...testSupportAuthValidator,
  },
  handler: async (ctx, args) => {
    ensureTestSupportAccess(args.authToken);

    for (const tableName of RESET_TABLES) {
      await deleteTableDocumentsInBatches(ctx, tableName);
    }

    return {
      reset: true,
      timestamp: Date.now(),
    };
  },
});

export const createSeniorSessionFixture = mutation({
  args: {
    ...testSupportAuthValidator,
    experience: seniorExperienceValidator,
    seniorName: v.optional(v.string()),
    circleName: v.optional(v.string()),
    dueRoutineTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ensureTestSupportAccess(args.authToken);

    const seniorName = normalizeOptionalText(args.seniorName) ?? MEMBER_LABEL;
    const experience = args.experience;
    const circleId = await ctx.db.insert("circles", {
      displayName:
        normalizeOptionalText(args.circleName) ?? buildCircleName(seniorName),
      timezone: undefined,
      locale: undefined,
    });

    const seniorProfileId = await ctx.db.insert("seniorProfiles", {
      circleId,
      displayName: seniorName,
      seniorMode: experience,
      accessStatus: "active",
      timezone: null,
      locale: null,
      lastSessionAt: undefined,
    });

    if (args.dueRoutineTitle) {
      const reminderTime = new Date(Date.now() - 15 * 60 * 1000);
      const startTimeMinutes =
        reminderTime.getUTCHours() * 60 + reminderTime.getUTCMinutes();
      const timeLabel = formatTimeLabel(startTimeMinutes);
      const routineScheduleId = await ctx.db.insert("routineSchedules", {
        seniorProfileId,
        title: args.dueRoutineTitle,
        aiInstructions: null,
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startTimeMinutes,
        timeLabel,
        durationMinutes: null,
        timezone: "UTC",
        status: "active",
        createdByCircleMembershipId: null,
        updatedByCircleMembershipId: null,
        lastEditedAt: Date.now(),
      });
      const routineOccurrenceId = await ctx.db.insert("routineOccurrences", {
        seniorProfileId,
        routineScheduleId,
        occurrenceDateKey: reminderTime.toISOString().slice(0, 10),
        startTimeMinutes,
        timeLabel,
        timezone: "UTC",
        status: "scheduled",
      });
      await ctx.runMutation(internal.routines.queueRoutineCheckIn, {
        routineOccurrenceId,
      });
    }

    const deviceFingerprint = `memvella-test-${experience}-${generateOpaqueToken(12)}`;
    const session = await issueSeniorAccessSession(ctx, {
      circleId,
      seniorProfileId,
      sessionType: "assisted_device",
      deviceFingerprint,
      sourcePinId: null,
      sourceCircleMembershipId: null,
    });

    return {
      experience,
      circleId,
      deviceFingerprint,
      seniorName,
      seniorProfileId,
      sessionToken: session.sessionToken,
    };
  },
});
