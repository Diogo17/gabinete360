# DOCUMENTO 04 — PESQUISA DE TECNOLOGIAS E FRAMEWORKS
**Projeto:** Gabinete Digital 360°  
**Data da Consulta:** 01/12/2026  
**Finalidade:** Análise comparativa e embasamento técnico com fontes oficiais  

---

## 1. Tecnologias Avaliadas e Adotadas

### 1.1 Framework Web — Next.js 15 (`^15.1.0`, instalado `15.5.29`) + React 19
- **Avaliação:** O projeto já opera na série estável Next.js 15.5 com suporte nativo a React 19, `next.config.ts`, `instrumentation.ts` estável e runtime Node.js em middleware. Não há ganho técnico em migrar de framework.
- **Fonte Oficial:** Next.js 15 Upgrade & Release Notes — https://nextjs.org/docs/app/building-your-application/upgrading/version-15 (consultado em 01/12/2026).

### 1.2 Modelos e SDK de IA Generativa — Google Gemini (`@google/genai` vs REST + SSE)
- **Situação Atual:** Endpoints REST parametrizados com `GEMINI_MODEL` e suporte a `streamGenerateContent?alt=sse` (`ReadableStream`) em `/api/ia/assist`, usando modelos da família 3.x (`gemini-3.5-flash-lite`, `gemini-3.8-flash`).
- **Evolução Oficial:** O pacote legado `@google/generative-ai` foi descontinuado em favor do SDK oficial `@google/genai` (repositório `googleapis/js-genai`).
- **Recomendação:** Manter as rotas REST atuais em produção por simplicidade e adotar `@google/genai` quando houver necessidade de *function calling* complexo ou *context caching*.
- **Fontes Oficiais:**
  - Google GenAI JS SDK: https://github.com/googleapis/js-genai e https://www.npmjs.com/package/@google/genai (consultado em 01/12/2026).
  - Gemini API Docs: https://ai.google.dev/ (consultado em 01/12/2026).

### 1.3 Rate Limiting Distribuído — `@upstash/ratelimit` (`^2.2.4`) + `@upstash/redis` (`^1.41.1`)
- **Problema Resolvido:** Rate limiters baseados apenas em `Map` em memória perdem estado entre cold starts e múltiplas instâncias serverless na Vercel.
- **Solução Adotada:** `@upstash/ratelimit` com algoritmo `Ratelimit.slidingWindow` sobre HTTP/REST (compatível com serverless e Edge) e fallback transparente para memória local quando variáveis Redis não estiverem configuradas.
- **Fontes Oficiais:**
  - Upstash Ratelimit Docs: https://upstash.com/docs/redis/sdks/ratelimit-ts/gettingstarted (consultado em 01/12/2026).
  - Pacote npm: https://www.npmjs.com/package/@upstash/ratelimit (consultado em 01/12/2026).

### 1.4 Observabilidade — `@vercel/otel` (`^2.3.0`) + `@opentelemetry/api` (`^1.10.0`)
- **Solução Adotada:** Instrumentação automática de rotas Next.js, `fetch` e SSR via `registerOTel` em `src/instrumentation.ts`, combinada com spans customizados (`withSpan`) nos fluxos críticos (IA, WhatsApp, Assinatura e LGPD).
- **Fontes Oficiais:**
  - Vercel Tracing / OpenTelemetry: https://vercel.com/docs/tracing (consultado em 01/12/2026).
  - Next.js Instrumentation Hook: https://nextjs.org/docs/app/guides/open-telemetry (consultado em 01/12/2026).
