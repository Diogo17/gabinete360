export interface TransactionalEmailPayload {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

export type TransactionalEmailResult =
  | { sent: true; provider: "resend"; messageId?: string }
  | {
      sent: false;
      provider: "none" | "resend";
      reason: "provider_not_configured" | "invalid_recipient" | "delivery_failed";
      error?: string;
    };

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Envia e-mail transacional quando RESEND_API_KEY está configurado.
 * Degrada de forma segura (no-op auditável) em ambientes sem provedor de e-mail.
 */
export async function sendTransactionalEmail(
  payload: TransactionalEmailPayload
): Promise<TransactionalEmailResult> {
  const recipient = (payload.to || "").trim();
  if (!BASIC_EMAIL_REGEX.test(recipient)) {
    return { sent: false, provider: "none", reason: "invalid_recipient" };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, provider: "none", reason: "provider_not_configured" };
  }

  const from =
    process.env.EMAIL_FROM?.trim() || "Gabinete Digital 360° <no-reply@gabinete360.com.br>";

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [recipient],
        subject: payload.subject,
        html: payload.html,
        ...(payload.text ? { text: payload.text } : {}),
        ...(payload.replyTo && BASIC_EMAIL_REGEX.test(payload.replyTo)
          ? { reply_to: payload.replyTo }
          : {}),
      }),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => "");
      return {
        sent: false,
        provider: "resend",
        reason: "delivery_failed",
        error: errorText.slice(0, 200) || `HTTP ${res.status}`,
      };
    }

    const data = (await res.json().catch(() => null)) as { id?: string } | null;
    return {
      sent: true,
      provider: "resend",
      ...(data?.id ? { messageId: data.id } : {}),
    };
  } catch (err: unknown) {
    return {
      sent: false,
      provider: "resend",
      reason: "delivery_failed",
      error: err instanceof Error ? err.message : "Erro ao enviar e-mail transacional.",
    };
  }
}

export function buildPortalReceiptEmail(params: {
  citizenName: string;
  protocol: string;
  title: string;
  legislatorName?: string;
  portalUrl?: string;
}) {
  const safeName = params.citizenName.replace(/[<>&]/g, "");
  const safeTitle = params.title.replace(/[<>&]/g, "");
  const safeLegislator = (params.legislatorName || "Gabinete Parlamentar").replace(/[<>&]/g, "");
  const portalHint = params.portalUrl
    ? `<p>Acompanhe pelo Portal Público: <a href="${params.portalUrl}">${params.portalUrl}</a></p>`
    : "";

  return {
    subject: `Protocolo ${params.protocol} registrado — ${safeLegislator}`,
    text: [
      `Olá, ${params.citizenName}!`,
      `Sua solicitação "${params.title}" foi registrada com sucesso no sistema do gabinete (${params.legislatorName || "Gabinete Parlamentar"}).`,
      `Número de protocolo: ${params.protocol}`,
      params.portalUrl ? `Acompanhe pelo portal: ${params.portalUrl}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#172B27">
        <h2 style="color:#176B52;margin-top:0">Solicitação Registrada com Protocolo</h2>
        <p>Olá, <strong>${safeName}</strong>!</p>
        <p>Recebemos sua manifestação destinada ao gabinete de <strong>${safeLegislator}</strong>:</p>
        <div style="background:#F6F8F5;border:1px solid #E8EEEA;border-radius:10px;padding:14px;margin:16px 0">
          <div style="font-size:12px;color:#77847F">Protocolo Formal</div>
          <div style="font-size:20px;font-weight:700;color:#176B52;font-family:monospace">${params.protocol}</div>
          <div style="font-size:13px;margin-top:8px"><strong>Assunto:</strong> ${safeTitle}</div>
        </div>
        ${portalHint}
        <p style="font-size:12px;color:#77847F">Atendimento oficial em conformidade com a LGPD (Lei nº 13.709/2018).</p>
      </div>
    `,
  };
}
