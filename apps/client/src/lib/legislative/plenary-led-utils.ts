import type {
  PlenaryBroadcastSourceType,
  PlenaryPanelBottomMode,
  PlenaryPanelConfig,
  PlenaryPresenceColorTheme,
} from "@gabinete360/types";

export interface LedPresenceThemeSpec {
  key: PlenaryPresenceColorTheme;
  label: string;
  description: string;
  presentNameClass: string;
  presentCountClass: string;
  presentDotClass: string;
  absentNameClass: string;
  licensedNameClass: string;
  licensedCountClass: string;
  impededNameClass: string;
}

export const LED_PRESENCE_THEMES: Record<PlenaryPresenceColorTheme, LedPresenceThemeSpec> = {
  almg_cyan: {
    key: "almg_cyan",
    label: "Padrão ALMG (Azul Ciano)",
    description: "Branco = Ausente · Azul Ciano = Presente · Índigo = Licença/Impedido",
    presentNameClass: "text-[#38BDF8]",
    presentCountClass: "text-[#38BDF8]",
    presentDotClass: "bg-[#38BDF8]",
    absentNameClass: "text-slate-100/90",
    licensedNameClass: "text-[#818CF8]",
    licensedCountClass: "text-[#818CF8]",
    impededNameClass: "text-amber-400",
  },
  present_red: {
    key: "present_red",
    label: "Destaque Vermelho",
    description: "Branco = Ausente · Vermelho = Presente · Amarelo = Licença/Impedido",
    presentNameClass: "text-[#F87171]",
    presentCountClass: "text-[#F87171]",
    presentDotClass: "bg-[#EF4444]",
    absentNameClass: "text-slate-100/90",
    licensedNameClass: "text-[#FACC15]",
    licensedCountClass: "text-[#FACC15]",
    impededNameClass: "text-[#818CF8]",
  },
  present_yellow: {
    key: "present_yellow",
    label: "Destaque Amarelo Ouro",
    description: "Branco = Ausente · Amarelo Ouro = Presente · Índigo = Licença/Impedido",
    presentNameClass: "text-[#FACC15]",
    presentCountClass: "text-[#FACC15]",
    presentDotClass: "bg-[#EAB308]",
    absentNameClass: "text-slate-100/90",
    licensedNameClass: "text-[#818CF8]",
    licensedCountClass: "text-[#818CF8]",
    impededNameClass: "text-[#F87171]",
  },
  present_green: {
    key: "present_green",
    label: "Destaque Verde Plenário",
    description: "Branco = Ausente · Verde Esmeralda = Presente · Índigo = Licença/Impedido",
    presentNameClass: "text-[#34D399]",
    presentCountClass: "text-[#34D399]",
    presentDotClass: "bg-[#10B981]",
    absentNameClass: "text-slate-100/90",
    licensedNameClass: "text-[#818CF8]",
    licensedCountClass: "text-[#818CF8]",
    impededNameClass: "text-amber-400",
  },
};

export const VALID_PRESENCE_THEMES = new Set<PlenaryPresenceColorTheme>([
  "almg_cyan",
  "present_red",
  "present_yellow",
  "present_green",
]);

export const VALID_BROADCAST_SOURCES = new Set<PlenaryBroadcastSourceType>([
  "none",
  "youtube",
  "stream_url",
  "local_camera",
]);

export const VALID_BOTTOM_MODES = new Set<PlenaryPanelBottomMode>(["pauta", "oradores", "misto"]);

/**
 * Valida estritamente URLs de transmissão (somente HTTPS público, bloqueando javascript:/data:).
 */
export function sanitizeBroadcastUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Converte links comuns do YouTube (watch, live, youtu.be) ou Vimeo para URL embed segura.
 */
export function resolveBroadcastEmbedUrl(rawUrl: string | null | undefined): {
  kind: "iframe" | "video" | "none";
  src: string | null;
} {
  const safe = sanitizeBroadcastUrl(rawUrl);
  if (!safe) return { kind: "none", src: null };

  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();

    if (host.includes("youtube.com") || host.includes("youtube-nocookie.com") || host === "youtu.be") {
      let videoId = "";
      if (host === "youtu.be") {
        videoId = u.pathname.replace(/^\/+/, "").split("/")[0] || "";
      } else if (u.pathname.startsWith("/watch")) {
        videoId = u.searchParams.get("v") || "";
      } else if (u.pathname.startsWith("/live/")) {
        videoId = u.pathname.replace("/live/", "").split("/")[0] || "";
      } else if (u.pathname.startsWith("/shorts/")) {
        videoId = u.pathname.replace("/shorts/", "").split("/")[0] || "";
      } else if (u.pathname.startsWith("/embed/")) {
        videoId = u.pathname.replace("/embed/", "").split("/")[0] || "";
      }
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return {
          kind: "iframe",
          src: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&rel=0`,
        };
      }
      return { kind: "none", src: null };
    }

    if (host.includes("vimeo.com")) {
      const id = u.pathname.replace(/^\/+(?:video\/)?/, "").split("/")[0] || "";
      if (/^\d{4,16}$/.test(id)) {
        return {
          kind: "iframe",
          src: `https://player.vimeo.com/video/${id}?autoplay=1&muted=1`,
        };
      }
      return { kind: "none", src: null };
    }

    return { kind: "video", src: safe };
  } catch {
    return { kind: "none", src: null };
  }
}

export function normalizePanelConfig(
  raw: PlenaryPanelConfig | null | undefined
): Required<PlenaryPanelConfig> {
  const theme =
    raw?.presence_color_theme && VALID_PRESENCE_THEMES.has(raw.presence_color_theme)
      ? raw.presence_color_theme
      : "almg_cyan";
  const broadcastType =
    raw?.broadcast_source_type && VALID_BROADCAST_SOURCES.has(raw.broadcast_source_type)
      ? raw.broadcast_source_type
      : "none";
  const bottomMode =
    raw?.bottom_panel_mode && VALID_BOTTOM_MODES.has(raw.bottom_panel_mode)
      ? raw.bottom_panel_mode
      : "pauta";

  return {
    presence_color_theme: theme,
    broadcast_source_type: broadcastType,
    broadcast_url: sanitizeBroadcastUrl(raw?.broadcast_url),
    ticker_custom_text: raw?.ticker_custom_text ? String(raw.ticker_custom_text).trim().slice(0, 120) : null,
    bottom_panel_mode: bottomMode,
    show_party_column: raw?.show_party_column !== false,
  };
}
