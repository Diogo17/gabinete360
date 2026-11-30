# DOCUMENTO 06 — REGISTRO DE ALTERAÇÕES (CHANGELOG TÉCNICO CONSOLIDADO)
**Projeto:** Gabinete Digital 360°  
**Data da Consolidação:** 30/11/2026  
**Responsável Técnico:** Orquestrador de Auditoria & Arquiteto de Software  

---

## 1. Alterações Implementadas no Código-Fonte e Tooling

### 1.1 Webhook do WhatsApp — Fail-Closed (`apps/client/src/app/api/whatsapp/webhook/route.ts`)
- **Problema Corrigido:** SEC-002 (Fail-closed para webhooks sem secret).
- **Modificação:** O servidor agora valida obrigatoriamente a presença de `WHATSAPP_WEBHOOK_SECRET`. Se não estiver configurado no servidor, responde imediatamente com status 500 (`if (!webhookSecret) return 500`). Se o token fornecido for inválido, responde com 401.
- **Validação:** Aprovado em `tests/security/security-regression.test.ts`.

### 1.2 Controle de Acesso e Membership na IA (`apps/client/src/app/api/ia/caption/route.ts`)
- **Problema Corrigido:** SEC-006 (Consumo indevido de cota de IA).
- **Modificação:** Inserida checagem obrigatória na tabela `memberships` para certificar que o usuário autenticado possui vínculo ativo com o gabinete antes de despachar chamadas ao Google Gemini.
- **Validação:** Aprovado em `tests/security/security-regression.test.ts`.

### 1.3 Modernização dos Modelos de IA (`caption/route.ts` e `meeting/route.ts`)
- **Problema Corrigido:** DEP-001 (Modelos legados hardcoded).
- **Modificação:** Configurados dinamicamente via `process.env.GEMINI_MODEL`, com fallbacks prioritários para a família moderna `gemini-3.5-flash-lite` e `gemini-3.8-flash`.

### 1.4 Módulo Compartilhado de Rate Limiting Resiliente (`apps/client/src/lib/rate-limit.ts`)
- **Recomendação de Evolução 1.1 Implementada:** Criado módulo padronizado de janela deslizante (`checkRateLimit` e `getClientIp`).
- **Integração:** Aplicado no endpoint de ouvidoria pública (`/api/public/intake`), desacoplando o controle de taxa da rota HTTP e preparando o sistema para fallback distribuído com Upstash Redis.

### 1.5 Pipeline de Lint do Monorepo (`package.json`, `apps/client`, `apps/master`)
- **Problema Corrigido:** QA-001 (Inexistência de lint estático no monorepo).
- **Modificação:** Configurado ESLint compatível com Next.js 15 nos apps `client` e `master`, resolvendo regras de `@typescript-eslint` e viabilizando a execução de `pnpm turbo run lint` com 100% de sucesso no monorepo.

### 1.6 Suíte de Testes de Regressão de Segurança (`tests/security/security-regression.test.ts`)
- **Expansão:** Adicionada asserção automatizada SEC-006 para garantir que nenhuma alteração futura remova a validação de `memberships` na rota de legendas.
