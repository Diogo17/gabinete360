import { formatCurrencyBrl } from "../billing/pix-brcode";

export type MasterEmailDeliveryResult =
  | { sent: true; provider: "resend"; messageId?: string }
  | {
      sent: false;
      provider: "none" | "resend";
      reason: "provider_not_configured" | "invalid_recipient" | "delivery_failed";
      error?: string;
    };

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendMasterTransactionalEmail(payload: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<MasterEmailDeliveryResult> {
  const recipient = (payload.to || "").trim();
  if (!BASIC_EMAIL_REGEX.test(recipient)) {
    return { sent: false, provider: "none", reason: "invalid_recipient" };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, provider: "none", reason: "provider_not_configured" };
  }

  const from =
    process.env.EMAIL_FROM?.trim() || "Gabinete 360° <no-reply@gabinete360.local>";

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
        text: payload.text,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        sent: false,
        provider: "resend",
        reason: "delivery_failed",
        error: data?.message || `HTTP ${res.status}`,
      };
    }

    return {
      sent: true,
      provider: "resend",
      messageId: data?.id ? String(data.id) : undefined,
    };
  } catch (err) {
    return {
      sent: false,
      provider: "resend",
      reason: "delivery_failed",
      error: err instanceof Error ? err.message : "Erro ao enviar e-mail via Resend.",
    };
  }
}

export function buildCouncilorAccessDeliveryPacket(params: {
  chamberName: string;
  councilorName: string;
  cabinetName?: string | null;
  loginEmail: string;
  temporaryPassword?: string | null;
  loginUrl: string;
}): { subject: string; text: string; html: string } {
  const subject = `Acesso Liberado — ${params.chamberName} (Gabinete Digital 360°)`;
  const lines = [
    `Olá, ${params.councilorName}!`,
    ``,
    `Seu acesso parlamentar foi liberado no sistema Gabinete Digital 360° da ${params.chamberName}.`,
    params.cabinetName ? `Gabinete vinculado: ${params.cabinetName}` : null,
    `Portal de Acesso: ${params.loginUrl}`,
    `E-mail de Login: ${params.loginEmail}`,
    params.temporaryPassword
      ? `Senha Inicial de Acesso: ${params.temporaryPassword} (recomendamos alterar após o primeiro login)`
      : `Autenticação: Utilize sua senha cadastrada ou o link de redefinição em "Esqueci minha senha".`,
    ``,
    `Com este login você confirma presença na Chamada de Quórum, vota no Plenário Digital e gerencia o seu gabinete.`,
  ].filter((x): x is string => x !== null);

  const text = lines.join("\n");
  const html = `
    <div style="font-family: Arial, sans-serif; color: #172B27; max-width: 600px; margin: 0 auto; line-height: 1.5;">
      <h2 style="color: #176B52; margin-bottom: 8px;">${escapeHtml(params.chamberName)}</h2>
      <p>Olá, <strong>${escapeHtml(params.councilorName)}</strong>!</p>
      <p>Seu acesso ao sistema <strong>Gabinete Digital 360°</strong> está configurado e pronto para uso.</p>
      <div style="background: #F4F7F6; border: 1px solid #D1DBD8; border-radius: 8px; padding: 16px; margin: 16px 0;">
        ${params.cabinetName ? `<div><strong>Gabinete:</strong> ${escapeHtml(params.cabinetName)}</div>` : ""}
        <div><strong>Portal de Login:</strong> <a href="${escapeHtml(params.loginUrl)}">${escapeHtml(params.loginUrl)}</a></div>
        <div><strong>E-mail de Acesso:</strong> ${escapeHtml(params.loginEmail)}</div>
        ${
          params.temporaryPassword
            ? `<div><strong>Senha Inicial:</strong> <code>${escapeHtml(params.temporaryPassword)}</code></div>`
            : `<div><strong>Senha:</strong> Utilize sua senha atual ou redefina na tela de login.</div>`
        }
      </div>
      <p style="font-size: 12px; color: #526661;">Após entrar, recomendamos atualizar sua senha nas configurações do perfil.</p>
    </div>
  `;

  return { subject, text, html };
}

export function buildManualChargeDeliveryPacket(params: {
  paymentIdCode: string;
  chamberName: string;
  referenceMonth: string;
  description: string;
  amountCents: number;
  dueDate: string;
  paymentMethod: "pix" | "boleto" | "pix_e_boleto";
  beneficiaryName: string;
  pixKey?: string | null;
  pixPayloadEmv?: string | null;
  boletoDigitableLine?: string | null;
  boletoUrl?: string | null;
  instructions?: string | null;
}): { subject: string; text: string; html: string } {
  const formattedValue = formatCurrencyBrl(params.amountCents);
  const formattedDue = new Date(`${params.dueDate}T12:00:00Z`).toLocaleDateString("pt-BR");
  const subject = `Cobrança ${params.paymentIdCode} — ${params.chamberName} (${params.referenceMonth})`;

  const lines = [
    `Identificador Único do Pagamento (ID): ${params.paymentIdCode}`,
    `Câmara Municipal: ${params.chamberName}`,
    `Referência: ${params.referenceMonth} — ${params.description}`,
    `Valor: ${formattedValue}`,
    `Vencimento: ${formattedDue}`,
    `Favorecido: ${params.beneficiaryName}`,
    params.pixKey ? `Chave PIX: ${params.pixKey}` : null,
    params.pixPayloadEmv ? `\nPIX Copia e Cola (EMV):\n${params.pixPayloadEmv}\n` : null,
    params.boletoDigitableLine ? `Linha Digitável do Boleto: ${params.boletoDigitableLine}` : null,
    params.boletoUrl ? `Link do Boleto: ${params.boletoUrl}` : null,
    params.instructions ? `\nInstruções: ${params.instructions}` : null,
    `\nIMPORTANTE: Ao enviar o comprovante, informe o ID ${params.paymentIdCode} para baixa e liberação imediata no Painel Master.`,
  ].filter((x): x is string => x !== null);

  const text = lines.join("\n");
  const html = `
    <div style="font-family: Arial, sans-serif; color: #172B27; max-width: 620px; margin: 0 auto; line-height: 1.55;">
      <h2 style="color: #176B52; margin-bottom: 4px;">Fatura de Licenciamento — Gabinete Digital 360°</h2>
      <p style="margin-top: 0; color: #526661;">ID do Pagamento: <strong>${escapeHtml(params.paymentIdCode)}</strong></p>
      <div style="background: #F4F7F6; border: 1px solid #D1DBD8; border-radius: 8px; padding: 16px; margin: 14px 0;">
        <div><strong>Cliente:</strong> ${escapeHtml(params.chamberName)}</div>
        <div><strong>Competência:</strong> ${escapeHtml(params.referenceMonth)}</div>
        <div><strong>Descrição:</strong> ${escapeHtml(params.description)}</div>
        <div><strong>Valor:</strong> <span style="font-size: 16px; font-weight: bold; color: #176B52;">${escapeHtml(formattedValue)}</span></div>
        <div><strong>Vencimento:</strong> ${escapeHtml(formattedDue)}</div>
        <div><strong>Beneficiário:</strong> ${escapeHtml(params.beneficiaryName)}</div>
      </div>
      ${
        params.pixPayloadEmv
          ? `<div style="border: 1px dashed #176B52; background: #ECFDF5; border-radius: 8px; padding: 14px; margin: 14px 0;">
              <div style="font-weight: bold; color: #065F46; margin-bottom: 6px;">Pagamento via PIX (Copia e Cola)</div>
              ${params.pixKey ? `<div style="font-size: 12px; margin-bottom: 6px;">Chave PIX: <strong>${escapeHtml(params.pixKey)}</strong></div>` : ""}
              <pre style="white-space: pre-wrap; word-break: break-all; font-size: 11px; background: #FFFFFF; padding: 10px; border-radius: 6px; border: 1px solid #A7F3D0;">${escapeHtml(params.pixPayloadEmv)}</pre>
            </div>`
          : ""
      }
      ${
        params.boletoDigitableLine || params.boletoUrl
          ? `<div style="border: 1px solid #D1DBD8; background: #FFFBEB; border-radius: 8px; padding: 14px; margin: 14px 0;">
              <div style="font-weight: bold; color: #92400E; margin-bottom: 6px;">Pagamento via Boleto Bancário</div>
              ${params.boletoDigitableLine ? `<div><strong>Linha Digitável:</strong> <code>${escapeHtml(params.boletoDigitableLine)}</code></div>` : ""}
              ${params.boletoUrl ? `<div style="margin-top: 6px;"><a href="${escapeHtml(params.boletoUrl)}">Abrir Boleto PDF / Segunda Via</a></div>` : ""}
            </div>`
          : ""
      }
      ${params.instructions ? `<p style="font-size: 12px; color: #526661;">${escapeHtml(params.instructions)}</p>` : ""}
      <p style="font-size: 12px; color: #374151;"><strong>Identificação da Baixa:</strong> Informe o código <strong>${escapeHtml(params.paymentIdCode)}</strong> ao encaminhar o comprovante.</p>
    </div>
  `;

  return { subject, text, html };
}
