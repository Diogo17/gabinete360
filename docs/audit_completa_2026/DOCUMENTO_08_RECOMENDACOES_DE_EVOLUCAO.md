# DOCUMENTO 08 — RECOMENDAÇÕES DE EVOLUÇÃO E ROADMAP TÉCNICO
**Projeto:** Gabinete Digital 360°  
**Data:** 30/11/2026  
**Público-Alvo:** Gestores de Produto, Arquitetura e Engenharia de Software  

---

## 1. Recomendações Estratégicas para as Próximas Versões

### 1.1 Resiliência de Rate Limiting e Cache Distribuído
- **Oportunidade:** Atualmente, o rate limiting do intake público e endpoints de IA baseia-se em instâncias em memória (`Map<string, number[]>`), o que é volátil em arquiteturas serverless da Vercel.
- **Solução Recomendada:** Adotar `@upstash/ratelimit` com Upstash Redis no Plano de Controle para gerenciar cotas globais e IP limits compartilhados de forma distribuída entre nós serverless.

### 1.2 Unificação do SDK de IA com Streaming
- **Oportunidade:** Integrar o SDK oficial `@google/genai` ou o Vercel AI SDK para suportar respostas em streaming (`ReadableStream`) nos assistentes de redação e legendas, melhorando drasticamente a percepção de velocidade (Time to First Token) pelo parlamentar e assessores.

### 1.3 Monitoramento e Observabilidade Avançada
- **Oportunidade:** Habilitar Vercel Tracing e OpenTelemetry nos endpoints críticos de integração (WhatsApp e Assinatura Eletrônica) para captura de latências P95 e detecção pró-ativa de instabilidades no microsserviço Code-Chat Go.

### 1.4 Testes Integrados com Supabase Local (Docker)
- **Oportunidade:** Complementar os testes de contrato em memória com um runner de testes de integração rodando migrations reais via Supabase CLI (`supabase test db`), validando diretamente no PostgreSQL as regras de RLS e funções plpgsql.
