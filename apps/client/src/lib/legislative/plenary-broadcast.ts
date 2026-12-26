"use client";

export interface LocalPlenarySyncMessage {
  sessionId?: string | null;
  chamberId?: string | null;
  reason: string;
  ts: number;
}

const CHANNEL_NAME = "gabinete360-plenary-sync";

/**
 * Emite sinal instantâneo via BroadcastChannel para sincronizar outras abas
 * do mesmo navegador (Mesa <-> Telão Principal <-> Telão Suporte <-> Votar) em < 50ms.
 */
export function emitPlenaryLocalSync(
  sessionId?: string | null,
  reason = "local_sync",
  chamberId?: string | null
) {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    const payload: LocalPlenarySyncMessage = {
      sessionId: sessionId ?? null,
      chamberId: chamberId ?? null,
      reason,
      ts: Date.now(),
    };
    ch.postMessage(payload);
    ch.close();
  } catch {
    // Ignora falha em contextos restritos
  }
}

export function subscribePlenaryLocalSync(
  filter: { sessionId?: string | null; chamberId?: string | null },
  onSync: (msg: LocalPlenarySyncMessage) => void
): () => void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return () => {};
  }
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.onmessage = (ev: MessageEvent<LocalPlenarySyncMessage>) => {
      const msg = ev.data;
      if (!msg) return;
      if (filter.sessionId && msg.sessionId && msg.sessionId !== filter.sessionId) {
        return;
      }
      if (filter.chamberId && msg.chamberId && msg.chamberId !== filter.chamberId) {
        return;
      }
      onSync(msg);
    };
    return () => {
      try {
        ch.close();
      } catch {
        // Ignora
      }
    };
  } catch {
    return () => {};
  }
}
