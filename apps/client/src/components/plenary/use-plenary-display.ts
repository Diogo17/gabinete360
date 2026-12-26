"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import { subscribePlenaryLocalSync } from "../../lib/legislative/plenary-broadcast";
import type {
  ChamberCouncilor,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryMesaCandidate,
  PlenarySecretReceipt,
  PlenarySession,
  PlenarySpeaker,
  PlenaryVote,
} from "@gabinete360/types";

export interface ProjectedNormSnapshot {
  id: string;
  norm_document_id: string;
  code_label: string;
  heading?: string | null;
  path_breadcrumb: string;
  status: string;
  consolidated_markup: string;
  clean_text: string;
  last_change_norm?: string | null;
  last_change_date?: string | null;
}

export interface PlenaryDisplayPayload {
  success?: boolean;
  noSessionYet?: boolean;
  requiresToken?: boolean;
  secretSessionLock?: boolean;
  serverNowIso?: string;
  chamber?: { id: string; name: string; slug: string };
  legislature?: { id?: string; name: string; total_seats: number };
  governanceConfig?: {
    lom_citation_label?: string | null;
    ri_citation_label?: string | null;
    mesa_roles_config?: Array<{ key: string; label: string; active: boolean }> | null;
  } | null;
  session?: Omit<PlenarySession, "attendance_pin" | "display_access_token">;
  livePresencePin?: string | null;
  councilors?: ChamberCouncilor[];
  attendance?: PlenaryAttendance[];
  agendaItems?: PlenaryAgendaItem[];
  activeItem?: PlenaryAgendaItem | null;
  openVotes?: PlenaryVote[];
  secretReceipts?: PlenarySecretReceipt[];
  mesaCandidates?: PlenaryMesaCandidate[];
  speakers?: PlenarySpeaker[];
  projectedNormNode?: ProjectedNormSnapshot | null;
  error?: string;
}

function getStorageKey(slug: string, sessionId?: string) {
  return `gabinete360_display_token:${slug}:${sessionId || "auto"}`;
}

export function usePlenaryDisplay(params: {
  slug: string;
  sessionId?: string;
  token?: string;
}) {
  const { slug, sessionId, token: initialToken } = params;
  const [token, setToken] = useState(initialToken || "");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PlenaryDisplayPayload | null>(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);
  const [nowClock, setNowClock] = useState("");

  useEffect(() => {
    if (initialToken) {
      setToken(initialToken);
      return;
    }
    if (typeof window === "undefined" || !slug) return;
    try {
      const saved = window.sessionStorage.getItem(getStorageKey(slug, sessionId));
      if (saved) setToken(saved);
    } catch {
      // Ignora erro de sessionStorage
    }
  }, [initialToken, slug, sessionId]);

  useEffect(() => {
    const updateClock = () => {
      setNowClock(
        new Date(Date.now() + serverClockOffsetMs).toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, [serverClockOffsetMs]);

  const loadDisplay = useCallback(
    async (overrideToken?: string) => {
      if (!slug) return;
      const activeTok = overrideToken !== undefined ? overrideToken : token;
      const qs = new URLSearchParams({ slug });
      if (sessionId) qs.set("sessionId", sessionId);
      if (activeTok) qs.set("token", activeTok);

      try {
        const res = await fetch(`/api/public/plenary-display?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as PlenaryDisplayPayload | null;
        if (json) {
          if (json.serverNowIso) {
            const srvMs = new Date(json.serverNowIso).getTime();
            if (!Number.isNaN(srvMs)) {
              setServerClockOffsetMs(srvMs - Date.now());
            }
          }
          setData(json);
        }
      } finally {
        setLoading(false);
      }
    },
    [slug, sessionId, token]
  );

  useEffect(() => {
    void loadDisplay();
  }, [loadDisplay]);

  const activeSessionId = data?.session?.id ?? sessionId;
  const activeChamberId = data?.chamber?.id;

  // BroadcastChannel local + Supabase Realtime (sessão + câmara) + Polling resiliente mesmo em noSessionYet
  useEffect(() => {
    if (!slug) return;
    const supabase = createClient();

    const sessionChannel = activeSessionId
      ? supabase
          .channel(`plenary:${activeSessionId}`, { config: { broadcast: { self: false } } })
          .on("broadcast", { event: "sync" }, () => {
            void loadDisplay();
          })
          .subscribe()
      : null;

    const chamberChannel = activeChamberId
      ? supabase
          .channel(`plenary-chamber:${activeChamberId}`, { config: { broadcast: { self: false } } })
          .on("broadcast", { event: "sync" }, () => {
            void loadDisplay();
          })
          .subscribe()
      : null;

    const unsubLocal = subscribePlenaryLocalSync(
      { sessionId: activeSessionId, chamberId: activeChamberId },
      () => {
        void loadDisplay();
      }
    );

    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void loadDisplay();
    }, 4000);

    return () => {
      clearInterval(interval);
      unsubLocal();
      if (sessionChannel) void supabase.removeChannel(sessionChannel);
      if (chamberChannel) void supabase.removeChannel(chamberChannel);
    };
  }, [slug, activeSessionId, activeChamberId, loadDisplay]);

  const submitPin = async (pinOrToken: string) => {
    const cleaned = pinOrToken.trim();
    setToken(cleaned);
    if (typeof window !== "undefined" && slug && cleaned) {
      try {
        window.sessionStorage.setItem(getStorageKey(slug, sessionId), cleaned);
      } catch {
        // Ignora
      }
    }
    setLoading(true);
    await loadDisplay(cleaned);
  };

  return {
    loading,
    data,
    nowClock,
    serverClockOffsetMs,
    submitPin,
    reload: loadDisplay,
  };
}
