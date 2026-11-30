# Auditoria Completa de Responsividade, Mobile-First e Usabilidade Touch — Gabinete Digital 360°

## 1. Visão Geral da Auditoria

Esta auditoria inspecionou a base de código do **Gabinete 360°** (aplicação web Next.js no monorepo Turbo com pacote compartilhado `@gabinete360/ui` e Tailwind CSS), avaliando:
1. **Filosofia Mobile-First e Breakpoints:** Comportamento em Celular (< 640px e 360–430px), Tablet (640px – 1024px) e Notebook/Desktop (≥ 1024px / 1366px+).
2. **Layout, Espaçamentos e Contenção de Overflow:** Análise se há elementos cortados, transbordando lateralmente (scroll horizontal indesejado) ou escondidos.
3. **Ergonomia e Touch Targets:** Acessibilidade ao toque (alvos mínimos de 44×44px / 48×48px recomendados por Apple HIG e Google Material), espaçamento entre botões, estados clicáveis vs. não-clicáveis e legibilidade.

---

## 2. Diagnóstico Detalhado por Dispositivo (Telas)

### 2.1. Tela Celular (Mobile: 360px a 640px)

#### Pontos Fortes Observados:
- **Gaveta de Navegação (`MobileNav`):** O menu lateral desktop (`Sidebar`) é escondido (`hidden md:flex`) e substituído por uma gaveta deslizante acessada pelo botão hambúrguer no `Topbar`. O backdrop com blur e bloqueio de scroll no body (`document.body.style.overflow = "hidden"`) funciona adequadamente.
- **Modais Adaptáveis (`Modal`):** O componente modal conta com `max-h-[90vh]` e `overflow-y-auto`, garantindo que formulários longos (como o de "Novo Atendimento") rolem verticalmente sem estourar a tela do aparelho.
- **Grid Colapsável:** Vários grids adotam `grid-cols-1 md:grid-cols-2` ou `grid-cols-1 md:grid-cols-3`, alinhando os blocos verticalmente no celular.

#### Problemas e Vulnerabilidades Críticas Encontradas:
1. **Central WhatsApp (`/whatsapp`) com Altura Fixa Inflexível:**
   - No arquivo `apps/client/src/app/whatsapp/page.tsx`, o container principal está com `grid h-[520px] grid-cols-1 md:grid-cols-3`.
   - **Impacto no Celular:** Em telas pequenas, a lista de contatos e a janela de chat dividem ou disputam os 520px na mesma tela ou ocultam mensagens abaixo da dobra. Não há alternância (master-detail com botão de voltar no mobile) entre a lista de contatos e a conversa aberta. No mobile, o ideal é exibir a lista de contatos; ao tocar em um contato, a lista oculta e exibe o chat completo com botão "Voltar".
2. **Tabelas de Dados em Telas Estreitas (`Table` em `/demandas`, `/legislativo` e Dashboard):**
   - As tabelas possuem `overflow-x-auto`, o que evita que a página inteira quebre com scroll horizontal. Contudo, em celulares de 360px–390px, tabelas com 5 ou 6 colunas (Protocolo, Munícipe, Prioridade, Responsável, Status, Ação) forçam o usuário a ficar arrastando horizontalmente com o dedo para conseguir clicar em "Ver Detalhes" ou ver o status.
   - **Correção Recomendada:** Adotar o padrão **Card-List responsivo** (`hidden md:table` para a tabela tradicional e `md:hidden flex flex-col gap-3` para cards simplificados empilhados).
3. **Touch Targets de Botões de Ação Pequenos:**
   - No `Topbar`, os botões de Alternar Tema (Sun/Moon), Notificações e Logout possuem `h-8 w-8 sm:h-9 sm:w-9` (32px).
   - Em telas sensíveis ao toque, alvos com 32px violam a recomendação de usabilidade (mínimo de 44px de área de toque efetiva), aumentando o risco de toques acidentais entre o sino de notificações e o botão de tema.
   - Tags de filtro (`FilterChip`) possuem `py-1` e texto `text-[10px]`, sendo muito pequenos para dedos em movimento.
4. **Alinhamento do Topbar com Breadcrumbs Extensos:**
   - Em smartphones finos (360px), se o título do Gabinete for longo e houver breadcrumbs junto aos ícones de ação, pode haver compressão visual excessiva no topo.

---

### 2.2. Tela Tablet (640px a 1024px — iPads, Galaxy Tabs, Telas Verticais/Horizontais)

#### Diagnóstico:
- **Layout Intermediário:** No breakpoint `sm` (640px) e `md` (768px), o layout transiciona entre menu hambúrguer e sidebar fixa de 240px (`w-60`).
- **Problema de Densidade entre 768px e 1024px:**
  - Quando a barra lateral desktop abre a partir de 768px (`md:flex`), restam apenas ~528px de largura útil para o conteúdo (`main`).
  - As seções que usam `grid-cols-2 lg:grid-cols-4` (como os StatCards do Dashboard) funcionam em 2 colunas, mas o conteúdo dividido em `grid-cols-1 lg:grid-cols-3` (2 colunas para demandas e 1 para agenda) sofre aperto excessivo no tablet se a sidebar estiver expandida.
  - **Correção Recomendada:** Permitir colapso da Sidebar no tablet (modo ícones compactos de 64px com tooltip) entre 768px e 1024px, expandindo a área útil de trabalho.

---

### 2.3. Tela Notebook / Desktop (1024px, 1366px a 1920px)

#### Diagnóstico:
- **Enquadramento e Largura Máxima:** O layout principal utiliza `max-w-[1360px] mx-auto` com padding generoso (`px-4 sm:px-6 md:px-8 md:py-8`).
- **Aparência e Navegação:** Excelente aproveitamento horizontal; a hierarquia entre Sidebar fixa, Topbar com efeito de vidro fosco (`backdrop-blur-xs`), cartões de estatísticas e painéis de dados está harmoniosa e limpa.
- **Nenhum elemento oculto:** Toda a interface se distribui de maneira linear e estruturada sem sobreposições.

---

## 3. Matriz de Auditoria: Elementos Clicáveis vs. Não-Clicáveis & Usabilidade Touch

| Componente | Tipo Atual | Status de Toque / Responsivo | Problema / Risco Identificado | Ação Corretiva |
| :--- | :--- | :--- | :--- | :--- |
| **Menu Hambúrguer (`Topbar`)** | `<button>` | ✅ Clicável (Mobile) | Área de 32px com padding 6px (`p-1.5`). Em telas de alta densidade, alvo pequeno. | Adicionar padding touch invisível (`min-h-[44px] min-w-[44px] flex items-center justify-center`). |
| **Alternador de Tema & Notificações** | `<button>` | ✅ Clicável | `h-8 w-8` no mobile. Botões muito próximos um do outro (risco de misclick). | Aumentar para `h-10 w-10` ou adicionar margem de respiro de toque (`gap-2.5`). |
| **Linhas das Tabelas (`Tr` em Demandas)** | `<tr>` com `onClick` | ⚠️ Clicável parcial | Tabela inteira com `overflow-x-auto`. No toque mobile, o gesto de scroll lateral pode acionar o clique da linha involuntariamente. | Separar ação de clique em botão explícito e exibir como cards no celular. |
| **Filtros rápidos (`FilterChip`)** | `<button>` | ✅ Clicável | `text-[10px] px-3 py-1`. Área de clique estreita para polegar. | Aumentar padding vertical para `py-1.5 px-3.5` e texto para `text-xs`. |
| **Acesso Rápido (Dashboard 2x2)** | `<button>` | ✅ Clicável | Área de toque ampla e confortável (`p-2.5 rounded-lg`). | Status Excelente. |
| **Central WhatsApp (Lista de Contatos vs. Mensagens)** | Layout Duplo | ❌ Bloqueante no Mobile | Ambas as colunas exibidas simultaneamente em container rígido, tornando o chat apertado e ilegível no celular. | Implementar chaveamento de visualização mobile: se `selectedContact` != null, oculta lista e foca no chat com botão "Voltar". |
| **Formulários de Modal (`Input`, `Select`, `Textarea`)** | Form inputs | ✅ Clicável | Altura `h-10` adequada para toque, fontes com tamanho correto evitando auto-zoom no iOS (Safari faz zoom se font < 16px). | Garantir `text-base sm:text-sm` em inputs para prevenir zoom forçado no iOS Safari. |
| **Ações Rápidas no Painel Lateral (`Demandas`)** | `<Button>` | ✅ Clicável | Botões secundários (`Em Andamento`, `Aguardar Órgão`) com tamanho bom. | Perfeito em tablet/desktop; no mobile, painel abre abaixo da tabela. |

---

## 4. Plano Estruturado de Execução e Correção

O plano de ação está dividido em 4 etapas lógicas para garantir paridade total entre celular, tablet e notebook:

```mermaid
flowchart TD
    A[Fase 1: Ajuste dos Touch Targets & Ergonomia Global] --> B[Fase 2: Layout Adaptativo de Tabelas Mobile-First]
    B --> C[Fase 3: Refatoração da Central WhatsApp Mobile]
    C --> D[Fase 4: Otimização de Densidade para Tablets]
```

### Fase 1: Ajuste dos Touch Targets & Ergonomia Global
1. **Topbar e Botões de Ícones:**
   - Elevar o tamanho visual/de toque dos botões do topo para `min-h-[40px] min-w-[40px]` com área efetiva de 44px.
   - Ajustar espaçamento entre o botão de Tema, Sino e Foto de Perfil.
2. **Inputs e Prevenção de Zoom no iOS:**
   - Nos componentes `Input`, `Select` e `Textarea`, ajustar classes para `text-base sm:text-sm` (evita o zoom automático indesejado no Safari mobile).
3. **FilterChips com maior pegada táctil:**
   - Aumentar o padding dos chips de filtro para toque confortável com uma mão.

### Fase 2: Layout Adaptativo de Tabelas (Cards no Celular, Tabela no Desktop)
1. **Criação da visualização híbrida em Demandas e Legislativo:**
   - **Telas `< md` (Mobile):** Exibir os itens como cards contendo título, protocolo, badge de status, prazo e botão de ação touch direto.
   - **Telas `≥ md` (Tablet/Notebook):** Manter a tabela completa e densa com ordenação e múltiplas colunas.
2. **Eliminação de dependência de scroll horizontal no mobile:**
   - O munícipe ou assessor no celular poderá consultar qualquer demanda sem precisar rolar para os lados.

### Fase 3: Refatoração da Central WhatsApp Mobile
1. **Alternância Contatos / Conversa:**
   - No celular (`< md`), ao selecionar um contato, a lista lateral oculta automaticamente e a tela exibe a conversa em tela cheia com barra superior trazendo botão "← Voltar aos contatos".
2. **Fixação do Teclado Virtual Mobile:**
   - Ajustar o campo de digitação de mensagem e botão de envio para ficarem fixados acima do teclado mobile com `sticky bottom-0`.

### Fase 4: Otimização para Tablets (Sidebar Compacta)
1. **Suporte a Sidebar Retrátil / Compacta:**
   - No breakpoint entre 768px e 1024px, permitir que a sidebar exiba apenas ícones (modo slim 64px) ou possa ser ocultada com um toque, maximizando a área de visualização das telas de atendimento e relatórios.

---

## 5. Conclusão da Auditoria

O sistema possui uma excelente fundação arquitetural com Tailwind, design tokens bem definidos e componentes estruturados. As intervenções necessárias estão concentradas na ergonomia táctil (touch targets), transformação das tabelas densas em cards no celular e navegação adaptativa no módulo WhatsApp.
