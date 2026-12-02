# DOCUMENTO 06 — REGISTRO DE ALTERAÇÕES (CHANGELOG TÉCNICO CONSOLIDADO)
**Projeto:** Gabinete Digital 360°  
**Data da Consolidação:** 01/12/2026  
**Responsável Técnico:** Orquestrador de Auditoria & Arquiteto de Software  

---

## 1. Rodada Inicial de Auditoria (30/11/2026)
- `apps/client/src/app/api/whatsapp/webhook/route.ts`: Corrigido modo fail-open; exige `WHATSAPP_WEBHOOK_SECRET` (SEC-002).
- `apps/client/src/app/api/ia/caption/route.ts`: Adicionada validação de `memberships` ativa (SEC-006).
- `apps/client/src/app/api/ia/caption/route.ts` e `meeting/route.ts`: Atualização inicial de modelos Gemini 3.x (DEP-001).

---

## 2. Fase 1 — Endurecimento de Produção (01/12/2026)
- `apps/client/next.config.ts` e `apps/master/next.config.ts`: Adicionados cabeçalhos HTTP de segurança (`Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`).
- `apps/client/src/app/api/ia/*`, `signature/*` e `public/intake/route.ts`: Aplicado rate limiting padronizado por tenant/usuário ou IP.
- `apps/client/src/app/api/ia/briefing/route.ts`: Atualizado para usar `GEMINI_MODEL` e fallback Gemini 3.x.

---

## 3. Fase 2 — Evoluções do Documento 08 & LGPD (01/12/2026)
- `apps/client/src/lib/rate-limit.ts` e `.env.example`: Integração com `@upstash/ratelimit` (`Ratelimit.slidingWindow`) e `@upstash/redis` com fallback automático em memória.
- `apps/client/src/app/api/ia/assist/route.ts` e `apps/client/src/app/page.tsx`: Streaming SSE (`ReadableStream`) opcional para `daily_summary` e `draft_legislative`.
- `apps/client/src/instrumentation.ts`, `apps/master/src/instrumentation.ts`, `apps/client/src/lib/telemetry.ts`: OpenTelemetry (`@vercel/otel` + `@opentelemetry/api`) e spans customizados nos endpoints críticos.
- `apps/client/src/app/api/lgpd/citizen-rights/route.ts` e `apps/client/src/app/cidadaos/page.tsx`: Exportação de dados e anonimização segura do titular (Art. 18 da LGPD) integradas ao CRM de Cidadãos.

---

## 4. Fase 3 — Otimização de Imagens, Lint Zero-Warnings e Regressão (01/12/2026)
- Substituição das 7 ocorrências de `<img>` por `next/image` (`<Image />`) em:
  - `apps/master/src/app/mfa/page.tsx`
  - `apps/client/src/app/login/page.tsx`
  - `apps/client/src/components/client-shell.tsx`
  - `apps/client/src/components/public-portal-view.tsx`
  - `apps/client/src/app/configuracoes/page.tsx`
  - `apps/client/src/app/whatsapp/page.tsx`
- `tests/security/security-regression.test.ts`: Expandido para `SEC-001`..`SEC-010`.
