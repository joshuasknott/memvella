import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { getSeniorProfileByMode, requireFamilySideCapability } from "./circleAuth";
import { revokeSeniorSessionsForProfile } from "./seniorAccessHelpers";
import { TABLET_PROFILE_LABEL } from "./terminology";

export const listAssistedDeviceSessions = query({
  args: {},
  handler: async (ctx) => {
    const { membership } = await requireFamilySideCapability(
      ctx,
      "manage_tablet_access",
    );
    const assistedSenior = await getSeniorProfileByMode(
      ctx,
      membership.circleId,
      "assisted",
    );

    if (!assistedSenior) {
      return [] as Array<{
        id: Id<"seniorAccessSessions">;
        issuedAt: number;
        lastValidatedAt: number;
        expiresAt: number;
        idleExpiresAt: number;
      }>;
    }

    const now = Date.now();
    const candidates = ctx.db
      .query("seniorAccessSessions")
      .withIndex(
        "by_seniorProfileId_and_revokedAt_and_idleExpiresAt",
        (query) =>
          query
            .eq("seniorProfileId", assistedSenior._id)
            .eq("revokedAt", null)
            .gt("idleExpiresAt", now),
      );

    // Pairing normally replaces the previous session. Legacy tablets may
    // overlap, and idle expiry is capped at hard expiry, not ordered by use.
    const sessions = [];
    for await (const session of candidates) {
      if (
        session.sessionType === "assisted_device" &&
        session.circleId === membership.circleId &&
        session.expiresAt > now
      ) {
        sessions.push(session);
      }
    }
    return sessions
      .sort((left, right) => right.lastValidatedAt - left.lastValidatedAt)
      .slice(0, 50)
      .map((session) => ({
        id: session._id,
        issuedAt: session.issuedAt,
        lastValidatedAt: session.lastValidatedAt,
        expiresAt: session.expiresAt,
        idleExpiresAt: session.idleExpiresAt,
      }));
  },
});

export const revokeAssistedDeviceSession = mutation({
  args: {
    sessionId: v.id("seniorAccessSessions"),
  },
  handler: async (ctx, args) => {
    const { circleMembership, circle } = await requireFamilySideCapability(
      ctx,
      "manage_tablet_access",
    );
    const session = await ctx.db.get(args.sessionId);
    const membershipCircleId = circleMembership?.circleId ?? circle?._id ?? null;

    if (
      !session ||
      session.circleId !== membershipCircleId ||
      session.sessionType !== "assisted_device"
    ) {
      throw new Error(`This ${TABLET_PROFILE_LABEL} session is not available.`);
    }

    if (session.revokedAt !== null) {
      return { revoked: false as const };
    }

    await ctx.db.patch(session._id, {
      revokedAt: Date.now(),
      revokedReason: "organiser_revoked_device_session",
    });

    return { revoked: true as const };
  },
});

export const revokeAllAssistedDeviceSessions = mutation({
  args: {},
  handler: async (ctx) => {
    const { membership } = await requireFamilySideCapability(
      ctx,
      "manage_tablet_access",
    );
    const assistedSenior = await getSeniorProfileByMode(
      ctx,
      membership.circleId,
      "assisted",
    );

    if (!assistedSenior) {
      return { revokedCount: 0 };
    }

    const revokedCount = await revokeSeniorSessionsForProfile(ctx, {
      seniorProfileId: assistedSenior._id,
      sessionType: "assisted_device",
      reason: "organiser_revoked_all_device_sessions",
    });

    return { revokedCount };
  },
});
