# GUIA PASSO A PASSO DE CONFIGURAÇÃO MANUAL
## Subida do Banco de Dados no Supabase e Homologação de Produção
**Projeto Supabase:** `https://supabase.com/dashboard/project/efughosfkbirbjaqwyya`  
**Referência do Projeto:** `efughosfkbirbjaqwyya`

---

### PASSO 1: Criar e Atualizar Tabelas no Supabase (SQL Editor)

1. Acesse o console do seu projeto no Supabase (`https://supabase.com/dashboard/project/efughosfkbirbjaqwyya/sql`).
2. Clique em **"New query"** e execute sequencialmente todas as migrações oficiais de `supabase/operational-plane/migrations/` em ordem numérica:
   - `001_operational_foundation.sql` (fundação multi-tenant, `organizations`, `workspaces`, `memberships`, `demands`, `reports`)
   - `002_operational_modules.sql` (`profiles`, `citizens`, `agenda_events`, `legislative_items`, `inspection_cases`, `popular_participation`, `tasks`)
   - `003_profiles_rls_hardening_and_demands_transaction.sql`
   - `004_organization_profile_and_legislative_links.sql`
   - `005_parliamentary_profiles.sql`
   - `006_documents_workflow_and_versions.sql`
   - `007_assinatura_360_and_innovations.sql` (`signature_*`, `smart_recipients`, `document_protocols`)
   - `008_public_portal_and_profile_sync.sql`
   - `009_security_rls_and_rpc_fixes.sql`
   - `010_memberships_team_and_legislative_grants.sql`
   - `011_rls_initplan_hardening_and_control_plane_sync.sql`
3. Caso utilize o módulo de WhatsApp, execute também na sequência:
   - `supabase/migrations/20261125_whatsapp_integration.sql`
   - `supabase/migrations/20261126_whatsapp_rls.sql`
   - `supabase/migrations/20261126_whatsapp_rls_hardening.sql`
4. **Resultado esperado:** O Supabase exibirá `Success. No rows returned` para cada script, com RLS e constraints alinhados às rotas de produção.

---

### PASSO 2: Carga Inicial Opcional de Desenvolvimento (Seeds)

Somente para ambientes de homologação/piloto:
1. No **SQL Editor**, abra `supabase/seeds-dev-only/SEED_INICIAL_PILOTO.sql` (ou `supabase/SEED_VEREADOR_BILL_JANUARIA.sql` conforme o município).
2. Execute o script desejado (consulte `supabase/seeds-dev-only/README.md`).

---

### PASSO 3: Configurar Autenticação e Desativar Confirmação Obrigatória de E-mail

Para permitir que você e sua equipe façam login imediatamente com e-mails institucionais sem depender de servidor SMTP:

1. No menu lateral esquerdo do Supabase, clique em **"Authentication"** (ícone de cadeado/escudo).
2. Clique na aba **"Providers"** (Provedores) e selecione **"Email"**.
3. Localize a opção:
   - **Confirm email** (Confirmar e-mail) ➡️ **DESATIVE** (toggle para desligado).
   - *(Opcional)* Se desejar permitir login por OTP / Magic link, certifique-se de que o provedor Email está ativo.
4. Clique em **"Save"** no final da página.

---

### PASSO 4: Criar o Primeiro Usuário Institucional Real

Ainda na seção **"Authentication"**:
1. Clique na aba **"Users"** (no topo).
2. Clique no botão **"Add user"** ➡️ **"Create user"**.
3. Preencha:
   - **Email:** `mariana.costa@santos.sp.leg.br`
   - **Password:** Defina uma senha forte (ex: `Gabinete@2026` ou a senha de sua preferência).
   - Marque a opção: **"Auto Confirm User?"** ➡️ **SIM (Marcado)**.
4. Clique em **"Create user"**.
5. Copie o **User UID** gerado (um código no formato `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).

---

### PASSO 5: Vincular o Usuário Criado à Organização no Banco

Para que o RLS reconheça o usuário autenticado como Parlamentar do Gabinete:
1. Volte ao **SQL Editor** (`/sql`).
2. Execute o seguinte comando, substituindo `'SEU_USER_UID_AQUI'` pelo UID copiado no Passo 4:

```sql
-- Vincula o usuário autenticado como Parlamentar Titular do Gabinete Mariana Costa
insert into public.memberships (
  organization_id,
  user_id,
  role,
  status
) values (
  'a0000000-0000-0000-0000-000000000001',
  'SEU_USER_UID_AQUI', -- Cole o UID do usuário criado no Auth aqui
  'parliamentarian',
  'active'
) on conflict do nothing;

-- Cria o perfil do usuário (chave user_id + display_name conforme Migration 002/010)
insert into public.profiles (
  user_id,
  display_name,
  institutional_role
) values (
  'SEU_USER_UID_AQUI', -- Cole o mesmo UID aqui
  'Mariana Costa',
  'Vereadora Titular'
) on conflict (user_id) do nothing;
```
3. Clique em **"Run"**.

---

### PASSO 6: (Opcional) Subir o Control Plane (Painel Master)

Caso deseje que o Painel Master (`/master`) também utilize o schema segregado na mesma instância:
1. Execute `supabase/control-plane/migrations/001_control_plane_foundation.sql`.
2. Execute `supabase/004_monoproject_hardened_schema_segregation.sql` para mover as tabelas de governança para o schema `control_plane`.
3. Em **Project Settings → Data API → Exposed schemas**, adicione `control_plane` à lista (o schema permanece inacessível para `anon` e `authenticated` graças aos `REVOKE ALL` da Migration `004`, sendo acessível apenas via `SUPABASE_SERVICE_ROLE_KEY`).
4. Isso habilitará o catálogo de planos, módulos, monitoramento, auditoria e provisionamento de novos gabinetes no Console Master.
