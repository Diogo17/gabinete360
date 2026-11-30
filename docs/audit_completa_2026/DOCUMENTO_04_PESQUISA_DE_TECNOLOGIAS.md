# DOCUMENTO 04 — PESQUISA DE TECNOLOGIAS E FRAMEWORKS
**Projeto:** Gabinete Digital 360°  
**Data:** 30/11/2026  
**Finalidade:** Análise comparativa e embasamento técnico para modernização sustentável  

---

## 1. Tecnologias Analisadas

### 1.1 Modelos de Inteligência Artificial Generativa
- **Situação Atual:** As rotas utilizam prioritariamente chamadas REST diretas à API Google Gemini com referências a `gemini-2.5-flash`, `gemini-1.5-flash` e `gemini-3.5-flash-lite`.
- **Evolução de Mercado:**
  - `gemini-3.8-flash`: Modelo de alto desempenho multimodal com velocidade extrema para triagem e classificação de texto.
  - `gemini-3.5-flash-lite`: Ideal para resumos de alto volume e baixo custo computacional.
- **Recomendação Técnica:** Adotar formalmente a família `gemini-3.x` como padrão em todos os endpoints de IA (`assist`, `caption`, `meeting`, `briefing`), mantendo `gemini-3.5-flash-lite` como fallback padrão de menor latência.

### 1.2 SDK de Inteligência Artificial (Vercel AI SDK vs Chamadas REST)
- **Situação Atual:** Chamadas manuais com `fetch` à URL `generativelanguage.googleapis.com/v1beta/models/...`.
- **Alternativa:** `@google/genai` (SDK oficial do Google) ou `ai` (Vercel AI SDK com provedor Google).
- **Vantagens:** Tipagem nativa, tratamento robusto de streaming, retries automáticos com backoff exponencial e suporte a structured outputs via Zod.
- **Plano de Transição:** Manter as rotas atuais estáveis no curto prazo com a API REST parametrizada, planejando a unificação sob o SDK `@google/genai` na próxima fase de evolução.

### 1.3 Camada de Aplicação Web (Next.js 15)
- **Situação Atual:** Next.js 15.0.3 com App Router e Server Actions.
- **Avaliação:** O projeto já se encontra na versão moderna do ecossistema React/Next.js, com suporte a React Server Components, TypeScript estrito e Turbopack. Não há justificativa técnica para migração ou rewrite de arquitetura.

### 1.4 Banco de Dados e Cache (PostgreSQL + Supabase + Redis/Upstash)
- **Situação Atual:** PostgreSQL com Supabase para dados relacionais e rate limiting em memória (`Map<string, number[]>`).
- **Avaliação de Modernização:** O rate limiting em memória em funções serverless é efêmero por instância. Para produção de alta escala, recomenda-se a integração futura com Upstash Redis (`@upstash/ratelimit`) para persistência distribuída das janelas de requisição entre múltiplos nós da Vercel.

---

## 2. Referências Técnicas Consultadas
1. **Google Gemini API Documentation:** Especificações de modelos Gemini 3.5 e 3.8 Flash (`ai.google.dev`).
2. **Supabase Row Level Security Guide:** Melhores práticas de multitenancy e predicados de segurança PostgreSQL (`supabase.com/docs/guides/database/postgres/row-level-security`).
3. **Next.js 15 Documentation:** Padrões de arquitetura App Router e otimização de Server Actions (`nextjs.org/docs`).
4. **OWASP API Security Top 10 (2023):** Recomendações de controle de acesso (BOLA/IDOR), validação de entrada e autenticação segura de webhooks.
