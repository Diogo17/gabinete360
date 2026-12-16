"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";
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

export function usePlenaryDisplay(params: {
  slug: string;
  sessionId?: string;
  token?: string;
}) {
  const { slug, sessionId, token: initialToken } = params;
  const [token, setToken] = useState(initialToken || "");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PlenaryDisplayPayload | null>(null);
  const [nowClock, setNowClock] = useState("");

  useEffect(() => {
    const updateClock = () => {
      setNowClock(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, []);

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
        if (json) setData(json);
      } finally {
        setLoading(false);
      }
    },
    [slug, sessionId, token]
  );

  useEffect(() => {
    void loadDisplay();
  }, [loadDisplay]);

  const activeSessionId = data?.session?.id;

  // Realtime Broadcast + Fallback de sincronização a cada 4s para TVs do Plenário
  useEffect(() => {
    if (!activeSessionId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`plenary:${activeSessionId}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "sync" }, () => {
        void loadDisplay();
      })
      .subscribe();

    const interval = setInterval(() => {
      void loadDisplay();
    }, 4000);

    return () => {
      clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [activeSessionId, loadDisplay]);

  const submitPin = async (pinOrToken: string) => {
    const cleaned = pinOrToken.trim();
    setToken(cleaned);
    setLoading(true);
    await loadDisplay(cleaned);
  };

  return {
    loading,
    data,
    nowClock,
    submitPin,
    reload: loadDisplay,
  };
}
