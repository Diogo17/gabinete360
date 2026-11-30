# Identidade Visual, Sitemap & Roadmap Oficial — Gabinete Digital 360°

## 1. Manual de Identidade Visual (Brand Guidelines)

O **Gabinete Digital 360° (by DM IA STUDIO)** é a plataforma de governança, CRM do cidadão e gestão parlamentar integrada para vereadores, deputados e câmaras municipais. A identidade visual foi desenhada para expressar **seriedade institucional, autoridade republicana, modernidade tecnológica e proximidade com o cidadão**.

---

### 1.1. Logomarca e Elementos Gráficos

A logomarca é composta por um símbolo heráldico-moderno e pela assinatura tipográfica:
1. **O Brasão Parlamentar 360°:**
   - **Cúpula Legislativa & Frontão:** O ápice do símbolo evoca o plenário republicano em tom dourado republicano (`#ffd580` a `#e2a144`), transmitindo prestígio e compromisso com as leis.
   - **As 4 Colunas Clássicas:** Representam os quatro pilares do mandato de alta performance:
     1. Produção Legislativa (Projetos de Lei, Requerimentos e Emendas);
     2. Fiscalização do Poder Executivo;
     3. Atendimento e Despacho de Demandas do Cidadão;
     4. Transparência Pública e Participação Popular.
   - **Arco Orbital 360° com Ponto Focal:** Uma órbita esmeralda-turquesa envolve a estrutura, demonstrando a visão completa do mandato (visão 360 graus) e a conexão em tempo real com o munícipe.
   - **Geometria Squircle (Superelipse):** Base arredondada ergonômica nos padrões modernos de apps nativos iOS, Android e PWA.

2. **Arquivos Oficiais Criados no Sistema:**
   - `/apps/client/src/app/icon.svg` & `/apps/client/public/icon.svg`: Ícone/Favicon principal e PWA maskable icon (512x512).
   - `/apps/client/public/favicon.svg`: Favicon vetorial para navegadores desktop e mobile.
   - `/apps/client/public/logo-full.svg`: Logomarca horizontal completa com ícone, nome e assinatura em modo claro.
   - `/apps/client/public/logo-full-dark.svg`: Logomarca horizontal completa adaptada para modo escuro / noturno.

---

### 1.2. Paleta de Cores Institucionais

| Nome da Cor | Hex / Token | Função e Aplicação |
| :--- | :--- | :--- |
| **Verde Gabinete Primário** | `#176B52` (`--green`) | Cor mestra de autoridade, botões primários, ícones ativos e destaques. |
| **Verde Escuro Republicano** | `#0D3A2C` (`--green-dark`) | Fundo do brasão, rodapés e cabeçalhos em modo de alto contraste. |
| **Menta Suave / Papel** | `#E8F3ED` (`--mint`) | Superfícies ativas, badges secundárias e fundos de destaque suave. |
| **Fundo Papel Institucional** | `#F6F8F5` (`--paper`) | Fundo padrão de leitura da aplicação (confortável aos olhos). |
| **Dourado Parlamentar** | `#C78C38` (`--gold`) | Cúpula legislativa, projetos de lei sancionados e estrelas de destaque. |
| **Grafite Tinta (Texto)** | `#172B27` (`--ink`) | Títulos, cabeçalhos e textos de alta legibilidade. |
| **Muted Cinza-Esmeralda** | `#77847F` (`--muted`) | Legendas, protocolos, datas e breadcrumbs secundários. |
| **Modo Noturno (Deep Forest)** | `#0F1916` / `#152420` | Superfícies escuras que eliminam cansaço visual em sessões noturnas. |

---

### 1.3. Tipografia

- **Títulos e Destaques Institucionais:** `Manrope` (pesos 600, 700 e 800) — Tipografia com excelente legibilidade geométrica, números alinhados e impacto executivo.
- **Corpo de Texto e Controles UI:** `DM Sans` (pesos 400, 500 e 700) — Tipografia desenhada para alta legibilidade em telas pequenas, formulários e listagens densas.
- **Protocolos e Números de Lei:** `JetBrains Mono / Font-Mono` — Para visualização inequívoca de protocolos (`#DEM-2026-0042`) e códigos de tramitação.

---

## 2. Mapa do Sistema (Sitemap Completo com Ícones)

Abaixo está o mapeamento de toda a arquitetura de páginas do sistema:

```mermaid
flowchart TD
    subgraph Acesso ["🔐 Autenticação & Entrada"]
        LOGIN["/login · Autenticação & Acesso ao Mandato 🔑"]
    end

    subgraph CoreMandato ["🏛️ Core do Mandato"]
        DASH["/dashboard · Visão Geral & Indicadores 📊"]
        DEMANDAS["/demandas · Central de Atendimentos & Protocolos 📥"]
        CIDADAOS["/cidadaos · CRM do Cidadão & Bairros 👥"]
        AGENDA["/agenda · Agenda Parlamentar Oficial 📅"]
        TAREFAS["/tarefas · Gestão de Tarefas da Equipe ✅"]
    end

    subgraph GestaoGabinete ["⚙️ Gestão & Atuação"]
        EQUIPE["/equipe · Membros do Gabinete & Acessos 👤"]
        LEGIS["/legislativo · Matérias, Projetos de Lei e Ofícios 📄"]
        FISCAL["/fiscalizacao · Painel de Fiscalização de Obras e Serviços 🔍"]
        PARTICIP["/participacao · Consultas Populares e Enquetes 🗳️"]
        DENUNCIA["/denuncias · Canal Sigiloso de Denúncias 🛡️"]
    end

    subgraph Comunicacao ["💬 Comunicação & Inteligência"]
        WPP["/whatsapp · Central WhatsApp Oficial com Anti-ban 📱"]
        IA["/ia · Assistente Parlamentar & IA Generativa ✨"]
    end

    subgraph PublicoTransparencia ["🌐 Transparência Pública & Cidadão"]
        PORTAL["/portal · Portal de Transparência Geral 🌍"]
        PORTAL_SLUG["/portal/[slug] · Página Oficial Personalizada do Vereador 👤"]
        PORTAL_LEGIS["/portal/[slug]/legislativo · Acervo de Leis do Mandato 📜"]
        VALIDAR["/validar-assinatura · Validador ICP/Gov.br de Documentos 🔏"]
        PRIVACIDADE["/privacidade · Termos e Política LGPD ⚖️"]
    end

    LOGIN --> DASH
    DASH --> DEMANDAS
    DASH --> CIDADAOS
    DASH --> AGENDA
    DASH --> LEGIS
    DASH --> WPP
    DASH --> PORTAL_SLUG
```

### Detalhamento dos Módulos e Ícones

| Rota | Nome do Módulo | Ícone | Finalidade Operacional |
| :--- | :--- | :---: | :--- |
| `/login` | Acesso ao Gabinete | 🔑 | Entrada unificada com senha ou Magic Link e proteção RLS por tenant. |
| `/dashboard` | Visão Geral do Mandato | 📊 | Panorama de atendimentos, compromissos do dia e estatísticas por bairro. |
| `/demandas` | Gestão de Atendimentos | 📥 | Registro de demandas, acompanhamento com protocolo e prazo de resposta. |
| `/cidadaos` | CRM de Munícipes | 👥 | Cadastro territorial, histórico de solicitações e segmentação de lideranças. |
| `/agenda` | Agenda Oficial | 📅 | Compromissos públicos e privados, audiências e reuniões com comissões. |
| `/tarefas` | Tarefas da Equipe | ✅ | Quadro de delegação de tarefas com prazos e status. |
| `/legislativo` | Atuação Legislativa | 📄 | Projetos de Lei, Requerimentos, Indicações, Moções e acompanhamento oficial. |
| `/fiscalizacao` | Fiscalização de Obras | 🔍 | Acompanhamento de serviços públicos, UPAs, escolas e denúncias de zeladoria. |
| `/participacao` | Participação Popular | 🗳️ | Enquetes e votações sobre temas de interesse do município. |
| `/denuncias` | Canal de Denúncias | 🛡️ | Canal seguro com opção de sigilo para fiscalização comunitária. |
| `/whatsapp` | Central WhatsApp | 📱 | Atendimento com protocolo formal, resposta rápida e isolamento por instância. |
| `/ia` | IA Assistiva | ✨ | Elaboração de minutas de leis, discursos, resumos e sínteses legislativas. |
| `/configuracoes` | Perfil & Portal | ⚙️ | Customização do portal do vereador, fotos, biografia e canais oficiais. |
| `/portal/[slug]` | Portal do Vereador | 🌍 | Página pública com foto, bio, leis, agenda e formulário de participação com OpenGraph dinâmico para redes sociais. |
| `/validar-assinatura` | Validador Documental | 🔏 | Validação pública de autenticidade de documentos e ofícios assinados digitalmente. |

---

## 3. Social Media Previews (OpenGraph & Twitter Cards)

A página pública do parlamentar (`/portal/[slug]`) conta agora com metadados gerados dinamicamente no servidor:
- **Título:** `{Nome do Vereador} | Portal Oficial do Mandato · {Nome da Câmara}`
- **Descrição:** Headline biográfica do parlamentar + resumo de suas principais bandeiras e canais.
- **Imagem de Compartilhamento (og:image):** Foto oficial do vereador em alta resolução. Caso o vereador ainda não tenha foto cadastrada, é feito fallback automático para o Brasão Oficial do Gabinete 360°.
- **Card no WhatsApp / Telegram / Facebook / X:** Ao enviar o link do portal do vereador para qualquer cidadão, o card é exibido com foto, nome e descrição formal imediatamente.

---

## 4. Roadmap Estruturado de Evolução do Gabinete 360°

```mermaid
timeline
    title Roadmap de Evolução — Gabinete Digital 360°
    section Q1 2026 - Concluído
        Identidade Visual Oficial : Brasão 360, Tipografia Manrope/DM Sans, Logos SVG
        Mobile First & Responsividade : Cards táteis, touch targets 44px, WhatsApp responsivo
        Portal da Transparência : Perfil do Vereador, OG Previews dinâmicos, Leis públicas
    section Q2 2026 - Próxima Etapa
        Disparos de WhatsApp : Atualização automática do status da demanda ao munícipe
        Painel de Geo-Bairros : Mapa interativo de calor com demandas por comunidade
        Assinatura Gov.br : Fluxo nativo integrado para assinatura de ofícios no gabinete
    section Q3 2026 - Expansão
        Agente IA de Triagem : Chatbot para atendimento 24h via WhatsApp do gabinete
        Relatório Trimestral : Geração de informativos em PDF para prestação de contas
        PWA Instalável : Push notifications para assessores e cidadãos
```

---

## 5. Garantia de Conformidade e Próximos Passos
- Toda a identidade visual (ícone, logomarca, tipografia e cores) está unificada em todo o ecossistema.
- O favicon carrega imediatamente o novo brasão parlamentar.
- O manifest web garante instalação como Web App em smartphones e computadores.
