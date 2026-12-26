"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useConnectionStatus } from "@/components/ConnectionNotice";
import { api } from "@memvella/backend";
import {
  getDeviceFingerprint,
  persistDeviceFingerprint,
} from "@/lib/device-fingerprint";
import {
  clearSeniorSession,
  loadSeniorSession,
  type SeniorExperience,
  type SeniorSessionState,
} from "@/lib/senior-session-client";

export function useSeniorDashboardSession(experience: SeniorExperience) {
  const [deviceFingerprint, setDeviceFingerprint] = useState<string | null>(
    null,
  );
  const [sessionState, setSessionState] = useState<SeniorSessionState | null>(
    null,
  );
  const [isPreparing, setIsPreparing] = useState(true);
  const [preparationError, setPreparationError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const keepSessionAlive = useMutation(api.seniorAccess.keepSessionAlive);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const nextSession = loadSeniorSession(experience);
          if (!active) return;
          setSessionState(nextSession);
          if (!nextSession?.sessionToken) return;
          const fingerprint =
            nextSession.deviceFingerprint ??
            (await getDeviceFingerprint(experience));
          if (!active) return;
          persistDeviceFingerprint(experience, fingerprint);
          setDeviceFingerprint(fingerprint);
        } catch {
          if (active)
            setPreparationError(
              "This tablet couldn’t prepare its connection. Check your connection and allow this browser to store site data, then try again.",
            );
        } finally {
          if (active) setIsPreparing(false);
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [experience, attempt]);

  const clearSession = useCallback(() => {
    clearSeniorSession(experience);
    setSessionState(null);
  }, [experience]);

  const dashboard = useQuery(
    api.seniorAccess.getSeniorDashboard,
    sessionState?.sessionToken && deviceFingerprint
      ? {
          sessionToken: sessionState.sessionToken,
          deviceFingerprint,
        }
      : "skip",
  );

  // A reconnect can briefly replay the old dashboard. Only reveal its
  // memories after a heartbeat succeeds on this specific connection.
  const { isConnected, connectionCount } = useConnectionStatus();
  const sessionToken = sessionState?.sessionToken;
  const connection = useMemo(
    () =>
      isConnected && sessionToken && deviceFingerprint
        ? { connectionCount, sessionToken, deviceFingerprint }
        : null,
    [isConnected, connectionCount, sessionToken, deviceFingerprint],
  );
  const [verified, setVerified] = useState<typeof connection>(null);

  useEffect(() => {
    if (!connection) return;

    let active = true;
    let inFlight = false;
    const refresh = () => {
      if (inFlight) return;
      inFlight = true;
      void keepSessionAlive({
        sessionToken: connection.sessionToken,
        deviceFingerprint: connection.deviceFingerprint,
      })
        .then((result) => {
          if (!active) return;
          if (result.status === "active") setVerified(connection);
          else clearSession();
        })
        .catch(() => {
          // Keep the pairing for retry, but hide stories until confirmed.
          if (active) setVerified(null);
        })
        .finally(() => {
          inFlight = false;
        });
    };
    refresh();
    const intervalId = window.setInterval(refresh, 2 * 60 * 1000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [clearSession, connection, keepSessionAlive]);

  return {
    deviceFingerprint,
    sessionState,
    dashboard,
    gallery:
      connection && verified === connection && dashboard?.status === "active"
        ? dashboard.gallery
        : undefined,
    isPreparing,
    preparationError,
    clearSession,
    reloadSession: () => {
      setPreparationError(null);
      setIsPreparing(true);
      setAttempt((current) => current + 1);
    },
  };
}
