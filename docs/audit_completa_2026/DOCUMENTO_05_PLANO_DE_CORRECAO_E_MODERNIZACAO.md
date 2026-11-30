# DOCUMENTO 05 — PLANO DE CORREÇÃO E MODERNIZAÇÃO
**Projeto:** Gabinete Digital 360°  
**Data:** 30/11/2026  
**Estratégia:** Execução cirúrgica sem impacto em dados existentes e com testes obrigatórios  

---

## 1. Cronograma e Fases de Execução

### FASE 1 — Correções Críticas e de Alta Prioridade (Segurança Imediata)
- **Tarefa F1-01:** Corrigir fail-closed no webhook do WhatsApp (`apps/client/src/app/api/whatsapp/webhook/route.ts`).
  - *Critério de Aceite:* Se `WHATSAPP_WEBHOOK_SECRET` não estiver presente ou for inválido, rejeitar a requisição com status 401/500 imediatamente.
  - *Validação:* Sucesso total no teste de regressão `tests/security/security-regression.test.ts`.
- **Tarefa F1-02:** Adicionar validação de `membership` ativo na rota de geração de legendas de IA (`apps/client/src/app/api/ia/caption/route.ts`).
  - *Critério de Aceite:* Rejeitar com status 403 requisições de usuários que não pertençam a nenhum gabinete ativo.
  - *Validação:* Typecheck sem erros e conformidade de acesso.

### FASE 2 — Modernização de Parâmetros e Resiliência
- **Tarefa F2-01:** Atualizar modelos padrão de IA para a família Gemini 3.x (`gemini-3.5-flash-lite` e `gemini-3.8-flash`) nos endpoints restantes (`caption` e `meeting`).
  - *Critério de Aceite:* Variáveis e fallbacks alinhados com o estado da arte do Google AI.
  - *Validação:* Compilação limpa e fallback seguro.

### FASE 3 — Validação Final de Testes e Documentação
- **Tarefa F3-01:** Executar `pnpm run typecheck` em todos os 5 pacotes do monorepo.
- **Tarefa F3-02:** Executar suíte completa de contratos e cenários E2E (102 testes).
- **Tarefa F3-03:** Executar suíte de segurança de regressão.
- **Tarefa F3-04:** Gerar relatórios finais de entrega (Documentos 06, 07 e 08).
