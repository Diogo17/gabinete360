# DOCUMENTO 08 — RECOMENDAÇÕES DE EVOLUÇÃO E ROADMAP TÉCNICO
**Projeto:** Gabinete Digital 360°  
**Data:** 01/12/2026  
**Público-Alvo:** Gestores de Produto, Arquitetura e Engenharia de Software  

---

## 1. Status do Roadmap de Evolução

### 1.1 Resiliência de Rate Limiting e Cache Distribuído — **IMPLEMENTADO**
- `apps/client/src/lib/rate-limit.ts` integrado com `@upstash/ratelimit` + `@upstash/redis` e fallback automático em memória, aplicado em `/api/public/intake`, `/api/ia/*`, `/api/signature/*` e `/api/lgpd/citizen-rights`.
- **Operacional:** Configurar `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` no ambiente de produção Vercel.

### 1.2 Streaming de IA — **IMPLEMENTADO EM `/api/ia/assist`**
- Suporte a `stream: true` via SSE (`ReadableStream`) no backend e consumo progressivo no resumo diário do Dashboard (`apps/client/src/app/page.tsx`).
- **Evolução futura opcional:** Migração futura para `@google/genai` caso o produto incorpore *tool calling* multi-etapas.

### 1.3 Monitoramento e Observabilidade — **IMPLEMENTADO COM `@vercel/otel`**
- `instrumentation.ts` nas duas aplicações (`client` e `master`) e spans customizados (`withSpan`) nos fluxos críticos.

### 1.4 Otimização de Imagens (Core Web Vitals) — **IMPLEMENTADO**
- Todas as 7 ocorrências de `<img>` convertidas para `next/image`, eliminando 100% dos warnings `@next/next/no-img-element`.

### 1.5 Controles Técnicos LGPD (Art. 18) — **IMPLEMENTADO**
- Endpoint `/api/lgpd/citizen-rights` e controles integrados na UI do módulo de Cidadãos (`apps/client/src/app/cidadaos/page.tsx`).

### 1.6 Testes Integrados com Supabase Local (Docker / pgTAP) — **PENDENTE (INFRAESTRUTURA)**
- Este ambiente local não possui `docker` nem `supabase` CLI instalados; recomenda-se executar `supabase start && supabase test db` em CI ou estação com Docker para validar RLS e triggers diretamente no PostgreSQL.
