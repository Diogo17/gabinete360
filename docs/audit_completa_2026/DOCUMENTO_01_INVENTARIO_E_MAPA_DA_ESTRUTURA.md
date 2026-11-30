# DOCUMENTO 01 — INVENTÁRIO E MAPA DA ESTRUTURA DO SISTEMA
**Projeto:** Gabinete Digital 360° (SaaS Multi-tenant Platform)  
**Data da Auditoria:** 30/11/2026  
**Ambiente:** Monorepo local (`pnpm` + `Turborepo`) integrado a Next.js 15 e Supabase PostgreSQL  
**Responsável:** Arquiteto de Software Sênior & Orquestrador de Auditoria  

---

## 1. Visão Geral da Arquitetura

O **Gabinete Digital 360°** é uma plataforma SaaS projetada sob o paradigma de **Two-Plane Architecture** (Separação estrita entre Plano de Controle e Plano Operacional), garantindo isolamento total de dados, governança parlamentar e conformidade com a LGPD:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        GABINETE DIGITAL 360°                           │
├───────────────────────────────────┬────────────────────────────────────┤
│           CONTROL PLANE           │         OPERATIONAL PLANE          │
│       apps/master (Porta 3001)    │      apps/client (Porta 3000)      │
│  - Gestão de Gabinetes & Assinaturas│ - CRM Parlamentar 360°             │
│  - Provisionamento Automatizado   │ - Tramitação & Protocolo           │
│  - Auditoria Imutável             │ - Assinatura Digital & Validador   │
│  - Suporte JIT (Dual Approval)    │ - WhatsApp Omnichannel & IA Assist │
│  - MFA/AAL2 Obrigatório           │ - Portal da Transparência & Ouvid. │
└─────────────────┬─────────────────┴──────────────────┬─────────────────┘
                  │                                    │
                  ▼                                    ▼
       ┌──────────────────────┐             ┌──────────────────────┐
       │ Control Plane DB     │             │ Operational Plane DB │
       │ (Esquemas de Gestão) │             │ (RLS por Gabinete)   │
       └──────────────────────┘             └──────────────────────┘
```

---

## 2. Mapa Estrutural de Pastas e Componentes

### 2.1 Raiz do Repositório (`/`)
- `package.json`: Configurações de scripts de alto nível (`turbo build`, `typecheck`, `test:e2e`).
- `pnpm-workspace.yaml`: Declaração dos workspaces (`apps/*`, `packages/*`).
- `turbo.json`: Pipeline otimizada de compilação, lint e typechecking com cache.
- `vercel.json`: Regras de deploy e roteamento para o ecossistema Vercel.
- `.env.example`: Modelo documentado de variáveis públicas e segredos de servidor.
- `PLANO_CONSTRUCAO_PRODUCAO.md` e `PROMPT_MESTRE_MVP_REFINADO.md`: Especificações mestras de produto.

---

### 2.2 Aplicações (`apps/`)

#### `apps/client` (`@gabinete360/client` — Next.js 15 App Router)
Portal operacional de uso diário pelo parlamentar, chefia de gabinete, assessores e portal de atendimento aos cidadãos.
- `src/app/(auth)/login`: Fluxo de autenticação de servidores e parlamentares.
- `src/app/dashboard`: Painel executivo do mandato com KPIs, gráficos de demandas e prazos.
- `src/app/cidadaos`: CRM 360° do Cidadão (histórico, demandas vinculadas, contatos e geolocalização).
- `src/app/demandas`: Ciclo de vida completo de atendimento à população (recebimento, triagem, despacho, resolução).
- `src/app/agenda`: Calendário de compromissos oficiais, audiências públicas e sessões plenárias.
- `src/app/tarefas`: Gestão operacional da equipe de gabinete e delegação de atividades.
- `src/app/equipe`: Gestão de membros do gabinete, perfis e permissões granulares.
- `src/app/legislativo`: Módulo de propostas legislativas (Projetos de Lei, Requerimentos, Indicações, Moções), incluindo especificidades do Regimento de Januária/MG.
- `src/app/fiscalizacao`: Registro e acompanhamento de vistorias, obras públicas e coleta de evidências.
- `src/app/whatsapp`: Caixa de entrada omnichannel integrada à API WhatsApp (Code-Chat Go v3.7.0).
- `src/app/ia`: Assistente com Inteligência Artificial para minutas legislativas, triagem de demandas e legendas.
- `src/app/portal` & `src/app/p/[slug]`: Portal público de transparência, biografia, ouvidoria e protocolo digital.
- `src/app/assinar/[id]` & `src/app/validar-assinatura`: Módulo de assinatura eletrônica (Simples e Avançada com QR Code e Hash SHA-256 imutável).
- `src/app/privacidade`: Declaração de transparência e conformidade LGPD.
- `src/app/api/`: Endpoints de backend para IA, Webhooks, Assinatura, CRM e Inteligência Territorial.

#### `apps/master` (`@gabinete360/master` — Next.js 15 App Router)
Portal executivo e painel administrativo da DM IA Studio para governança de instâncias SaaS.
- `src/app/login` & `src/app/mfa`: Autenticação administrativa com exigência de segundo fator TOTP (AAL2).
- `src/app/dashboard`: Visão executiva de receita, nós ativos, instâncias provisionadas e integridade de microsserviços.
- `src/app/clientes` & `src/app/organizacoes`: Cadastro de Câmaras Municipais e Gabinetes Parlamentares.
- `src/app/planos` & `src/app/planos-modulos`: Catálogo comercial de assinaturas, limites de cotas e ativação de módulos.
- `src/app/administradores`: Controle de acessos internos da DM IA Studio com políticas de privilégio mínimo.
- `src/app/provisionamento`: Pipeline automatizada de criação de tenants, bancos e workspaces.
- `src/app/monitoramento`: Telemetria em tempo real, status de saúde dos nós e alertas de latência.
- `src/app/auditoria`: Trilha de auditoria append-only imutável de todas as ações administrativas.
- `src/app/suporte`: Módulo JIT (Just-In-Time) de acesso emergencial a gabinetes mediante autorização dupla.

---

### 2.3 Pacotes Compartilhados (`packages/`)
- `packages/ui`: Design System unificado (AppShell, StatCard, Table, Modal, SkeletonLoader, ForbiddenState, DemoWatermark) e tokens CSS de design (`tokens.css`).
- `packages/types`: Tipagem TypeScript compartilhada de todos os domínios do sistema (Control Plane, Operational Plane, Enums e DTOs).
- `packages/config`: Configurações centralizadas de TypeScript (`tsconfig.base.json`), Tailwind CSS e ESLint.

---

### 2.4 Camada de Banco de Dados (`supabase/`)
- `supabase/control-plane/`: Esquema de dados do plano de controle (tabelas `tenants`, `organizations`, `plans`, `admin_users`, `admin_audit_logs`, `support_access_grants`).
- `supabase/operational-plane/`: Esquema de dados do plano operacional (tabelas `citizens`, `demands`, `legislative_items`, `inspections`, `agenda_events`, `signature_requests`, `whistleblower_reports`).
- `supabase/migrations/`: Scripts incrementais de migração, incluindo hardening de RLS e suporte omnichannel WhatsApp.

---

### 2.5 Suíte de Testes (`tests/`)
- `tests/e2e/harness/runner.ts`: Executor de 102 testes automatizados divididos em 4 Tiers (Happy Paths, Boundary/Negative, Pairwise e Cenários Reais de Uso).
- `tests/security/security-regression.test.ts`: Testes de regressão específicos para vetores de segurança e autorização de APIs.
