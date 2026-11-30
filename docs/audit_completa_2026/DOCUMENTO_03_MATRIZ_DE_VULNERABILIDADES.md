# DOCUMENTO 03 — MATRIZ DE VULNERABILIDADES E PROBLEMAS
**Projeto:** Gabinete Digital 360°  
**Data:** 30/11/2026  
**Classificação:** Confidencial / Engenharia  

---

## 1. Tabela de Vulnerabilidades e Oportunidades Identificadas

| ID | Problema / Achado | Localização | Gravidade | Evidência Técnica | Impacto | Correção Recomendada | Prioridade | Validação |
|---|---|---|---|---|---|---|---|---|
| **SEC-002** | Webhook do WhatsApp permitindo execução fail-open sem secret | `apps/client/src/app/api/whatsapp/webhook/route.ts` | **ALTO** | `if (webhookSecret) { ... }` permite chamadas espúrias se a variável de ambiente não estiver preenchida. | Potencial inserção de mensagens não autorizadas caso o segredo falhe no ambiente de produção. | Exigir obrigatoriamente a presença e a verificação do segredo (`if (!webhookSecret) return 500`). | P1 (Imediata) | `node --strip-types tests/security/security-regression.test.ts` |
| **SEC-006** | Rota de geração de legendas de IA sem validação de membership ativa | `apps/client/src/app/api/ia/caption/route.ts` | **MÉDIO** | Apenas checa `user !== null`, sem consultar a tabela `memberships`. | Usuário autenticado sem pertencer a nenhum gabinete ativo consome cota do modelo Gemini. | Adicionar query à tabela `memberships` exigindo vínculo ativo antes de invocar a IA. | P2 (Alta) | Teste de requisição autenticada sem membership retornando status 403. |
| **QA-001** | Script de lint não configurado nas aplicações do monorepo | `apps/client/package.json` e `apps/master/package.json` | **BAIXO** | `turbo run lint` falha ou não executa nada por falta de script individual `"lint"`. | Falta de automação estática de estilo e padrões de código em pipelines de CI. | Adicionar `"lint": "next lint"` aos `package.json` das duas aplicações. | P3 (Média) | Execução com sucesso de `pnpm turbo run lint`. |
| **DEP-001** | Variáveis de modelo Gemini com modelos legados em rotas de IA | `apps/client/src/app/api/ia/caption/route.ts` e `meeting/route.ts` | **INFORMATIVO** | Uso de `gemini-2.5-flash` e `gemini-1.5-flash` hardcoded na lista de candidatos. | Dependência de versões anteriores do Gemini ao invés das variantes mais modernas (`gemini-3.5-flash-lite`, `gemini-3.8-flash`). | Padronizar com `PRIMARY_GEMINI_MODEL` e alternativas 3.5/3.8. | P4 (Baixa) | Validação de resposta com modelo da família 3.x. |

---

## 2. Status das Correções
- **SEC-001 (Bypass de Cookie Master):** Já corrigido e verificado com AAL2 TOTP obrigatório.
- **SEC-003 (Fallback Hardcoded no Intake):** Já corrigido; exige perfil ativo ou organização cadastrada.
- **SEC-004 (Autorização no Signature Request):** Já corrigido; valida membership antes do insert.
- **SEC-005 (Autorização no IA Assist):** Já corrigido; valida membership ativa e tenant boundary.
- **SEC-002 e SEC-006:** Selecionados para correção imediata nesta sessão de auditoria.
