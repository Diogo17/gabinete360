"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  getMyPendingPlenaryCallAction,
  markPlenaryAttendanceAction,
} from "@/lib/actions/plenary";
import {
  emitPlenaryLocalSync,
  subscribePlenaryLocalSync,
} from "@/lib/legislative/plenary-broadcast";
import { PLENARY_SESSION_TYPE_LABELS } from "@/lib/legislative/plenary-rules";
import type { PlenaryAttendance, PlenarySessionType } from "@gabinete360/types";
import { Badge, Button, Input } from "@gabinete360/ui";
import { CheckCircle2, Gavel, KeyRound, Radio, ShieldCheck, Vote } from "lucide-react";

interface PendingCallState {
  hasActiveSession: boolean;
  chamber?: { id: string; name: string; slug: string };
  session?: {
    id: string;
    title: string;
    session_type: PlenarySessionType;
    session_number: number;
    session_year: number;
    status: string;
    current_phase: string;
    require_live_pin_to_vote: boolean;
    allowed_network_ip?: string | null;
    roll_call_open: boolean;
    roll_call_started_at?: string | null;
  };
  councilor?: {
    id: string;
    parliamentary_name: string;
    party?: string | null;
    seat_number?: number | null;
    is_voting_active: boolean;
  } | null;
  myAttendance?: PlenaryAttendance | null;
  quorum?: {
    presentCount: number;
    totalSeats: number;
    oneThird: number;
    absoluteMajority: number;
    twoThirds: number;
  };
  activeAgendaItem?: {
    id: string;
    code_label: string;
    title: string;
    voting_status: string;
  } | null;
}

export function PlenaryRollCallBanner({
  organizationId,
  chamberId,
}: {
  organizationId?: string | null;
  chamberId?: string | null;
}) {
  const [state, setState] = useState<PendingCallState | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadCall = useCallback(async () => {
    if (!organizationId) {
      setState(null);
      return;
    }
    try {
      const res = await getMyPendingPlenaryCallAction(organizationId);
      if (res.success && res.hasActiveSession) {
        setState(res as PendingCallState);
      } else {
        setState(null);
      }
    } catch {
      // Silencioso para não bloquear navegação
    }
  }, [organizationId]);

  useEffect(() => {
    void loadCall();
  }, [loadCall]);

  const effectiveChamberId = chamberId || state?.chamber?.id || "";
  const activeSessionId = state?.session?.id || "";

  useEffect(() => {
    if (!effectiveChamberId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`plenary-chamber:${effectiveChamberId}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "sync" }, () => void loadCall())
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "plenary_sessions",
          filter: `chamber_organization_id=eq.${effectiveChamberId}`,
        },
        () => void loadCall()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "plenary_attendance",
          filter: `chamber_organization_id=eq.${effectiveChamberId}`,
        },
        () => void loadCall()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "plenary_agenda_items",
          filter: `chamber_organization_id=eq.${effectiveChamberId}`,
        },
        () => void loadCall()
      )
      .subscribe();

    const unsubLocal = subscribePlenaryLocalSync(
      { chamberId: effectiveChamberId, sessionId: activeSessionId || undefined },
      () => void loadCall()
    );

    const pollTimer = setInterval(() => void loadCall(), 30000);

    return () => {
      unsubLocal();
      clearInterval(pollTimer);
      void supabase.removeChannel(channel);
    };
  }, [effectiveChamberId, activeSessionId, loadCall]);

  if (!state?.hasActiveSession || !state.session || !state.councilor?.is_voting_active) {
    return null;
  }

  const session = state.session;
  const councilor = state.councilor;
  const quorum = state.quorum;
  const alreadyPresent = state.myAttendance?.status === "presente";
  const votingOpen = state.activeAgendaItem?.voting_status === "voting_open";

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session.id) return;
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await markPlenaryAttendanceAction(session.id, {
        status: "presente",
        via: session.require_live_pin_to_vote ? "pin" : "portal",
        pin: session.require_live_pin_to_vote ? pin : undefined,
      });
      if (!res.success) {
        setError(res.error || "Não foi possível validar sua presença.");
        return;
      }
      setPin("");
      setSuccessMsg("Presença regimental validada nesta sessão!");
      emitPlenaryLocalSync(session.id, "portal_attendance_confirmed", effectiveChamberId);
      await loadCall();
    } finally {
      setBusy(false);
    }
  };

  if (alreadyPresent) {
    return (
      <div className="mb-4 rounded-xl border border-emerald-500/35 bg-emerald-950/15 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Badge variant="green">
            <CheckCircle2 className="h-3 w-3 mr-1" /> Presença Validada
          </Badge>
          <span className="font-semibold text-ink truncate">
            {session.title}
          </span>
          {quorum && (
            <span className="text-muted">
              · Quórum: <strong className="text-ink">{quorum.presentCount}/{quorum.totalSeats}</strong>
            </span>
          )}
          {votingOpen && state.activeAgendaItem && (
            <Badge variant="amber">
              <Radio className="h-3 w-3 mr-1 animate-pulse" />
              Votação Aberta: {state.activeAgendaItem.code_label}
            </Badge>
          )}
        </div>
        <Link href={`/plenario/votar?sessionId=${session.id}`}>
          <Button variant={votingOpen ? "primary" : "secondary"} size="sm">
            <Vote className="h-3.5 w-3.5 mr-1.5" />
            {votingOpen ? "Votar Agora" : "Terminal de Voto"}
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="mb-4 rounded-xl border-2 border-[#C6A23D]/60 bg-gradient-to-r from-[#C6A23D]/15 via-[#176B52]/10 to-transparent p-4 text-xs shadow-sm">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="amber">
              <Gavel className="h-3 w-3 mr-1" />
              {session.roll_call_open ? "Chamada de Quórum Aberta" : "Sessão Plenária Ativa"}
            </Badge>
            <Badge variant="neutral">
              {PLENARY_SESSION_TYPE_LABELS[session.session_type]} nº {session.session_number}/{session.session_year}
            </Badge>
            {quorum && (
              <span className="text-muted font-medium">
                Quórum atual: <strong className="text-ink">{quorum.presentCount}/{quorum.totalSeats}</strong>{" "}
                (Maioria Abs.: {quorum.absoluteMajority})
              </span>
            )}
          </div>
          <div className="text-sm font-bold text-ink">
            {session.title} — Valide sua presença, {councilor.parliamentary_name}
          </div>
          <p className="text-muted leading-relaxed">
            {session.require_live_pin_to_vote
              ? "Informe o PIN de 6 dígitos exibido agora no Telão do Plenário para confirmar sua presença em sessão e liberar a cédula de votação."
              : "A Mesa Diretora liberou a confirmação remota em 1 clique para esta sessão. Valide sua participação agora para compor o quórum oficial."}
          </p>
          {error && <div className="text-red font-semibold pt-1">{error}</div>}
          {successMsg && <div className="text-emerald-600 font-semibold pt-1">{successMsg}</div>}
        </div>

        <form onSubmit={handleConfirm} className="flex flex-wrap items-end gap-2 shrink-0">
          {session.require_live_pin_to_vote && (
            <div className="w-36">
              <Input
                label="PIN do Telão"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="text-center font-mono tracking-[0.2em]"
                required
              />
            </div>
          )}
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            {session.require_live_pin_to_vote ? (
              <>
                <KeyRound className="h-3.5 w-3.5 mr-1.5" /> Confirmar Presença
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5 mr-1.5" /> Validar Sessão (1 Clique)
              </>
            )}
          </Button>
          <Link href={`/plenario/votar?sessionId=${session.id}`}>
            <Button type="button" variant="secondary" size="sm">
              <Vote className="h-3.5 w-3.5 mr-1" /> Terminal
            </Button>
          </Link>
        </form>
      </div>
    </div>
  );
}
