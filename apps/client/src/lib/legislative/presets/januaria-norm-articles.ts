export interface NormArticleEntry {
  jurisdictionKey: string;
  normCode: 'LOM' | 'RI';
  normTitle: string;
  articleRef: string;
  chapterTitle: string;
  topicTags: string[];
  appliesTo: string[];
  summary: string;
  fullText: string;
}

/**
 * Base normativa indexada de Januária-MG para fundamentação da IA Documentadora
 * e consulta rápida no editor legislativo.
 * Fontes oficiais fornecidas pelo usuário:
 * - Lei Orgânica Municipal nº 1/1990 (vigência Emenda nº 22/2024)
 * - Regimento Interno nº 1/1990 (vigência Resolução nº 6/2022 e Resolução nº 2/2024)
 */
export const JANUARIA_NORM_ARTICLES: NormArticleEntry[] = [
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Arts. 1º–9º',
    chapterTitle: 'Disposições Preliminares e Distritos do Município',
    topicTags: ['municipio', 'distritos', 'autonomia', 'plano diretor', 'zona rural', 'territorio'],
    appliesTo: ['indicacao', 'requerimento', 'projeto_de_lei', 'projeto_de_lei_complementar', 'oficio'],
    summary:
      'Autonomia político-administrativa (Art. 1º), separação e harmonia entre Legislativo e Executivo (Art. 3º) e os 9 distritos de Januária: Brejo do Amparo, Bonito, Cônego Marinho, Levinópolis, Pedras de Maria da Cruz, Riacho da Cruz, São Joaquim, São Pedro das Tabocas e Tejuco (Art. 5º § único).',
    fullText:
      'Art. 3º Os Poderes Legislativo e Executivo do Município são independentes e harmônicos entre si. Art. 5º Parágrafo único: São distritos do Município Brejo do Amparo, Bonito, Cônego Marinho, Levinópolis, Pedras de Maria da Cruz, Riacho da Cruz, São Joaquim, São Pedro das Tabocas e Tejuco. Art. 8º O Plano Diretor do Município demarcará as áreas urbanas e rurais.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Art. 14 & Art. 15',
    chapterTitle: 'Objetivos Prioritários e Competência Privativa do Município',
    topicTags: ['competencia municipal', 'interesse local', 'iluminacao', 'estradas', 'transporte', 'agua', 'limpeza', 'zoonoses', 'guarda municipal'],
    appliesTo: ['projeto_de_lei', 'indicacao', 'requerimento', 'oficio'],
    summary:
      'Competência municipal para legislar sobre interesse local (Art. 15, XXII), transporte coletivo e sinalização viária (VI, XIII, XVI), mercados/estradas/iluminação pública (XL), atendimento médico-odontológico rural mensal (XLII), Guarda Municipal (XLI, § 2º) e zoneamento/loteamento urbano e rural (XLVI).',
    fullText:
      'Art. 14 São objetivos prioritários gerir interesses locais e promover desenvolvimento integrado da sede e distritos. Art. 15 Compete ao Município privativamente: VI - transporte coletivo; XIII - transporte e táxi; XVI - sinalizar vias urbanas e estradas municipais; XXII - legislar sobre assuntos de interesse local; XL - mercados, estradas e caminhos municipais, transportes coletivos e iluminação pública; XLII - atendimento médico e odontológico mensal obrigatório às comunidades rurais; XLVI - normas de edificação, loteamento e zoneamento.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Art. 16 & Art. 17',
    chapterTitle: 'Competência Comum e Suplementar',
    topicTags: ['saude', 'educacao', 'meio ambiente', 'patrimonio', 'deficiencia', 'idoso', 'agricultura', 'saneamento'],
    appliesTo: ['projeto_de_lei', 'indicacao', 'requerimento'],
    summary:
      'Competência comum com União e Estado em saúde e proteção a pessoas com deficiência/idosos/crianças (Art. 16, II), meio ambiente e combate à poluição (VI–VII), fomento agropecuário (VIII), saneamento básico e moradia (IX), educação no trânsito (XI), além de suplementar legislação federal e estadual (Art. 17).',
    fullText:
      'Art. 16 É da competência administrativa comum: II - cuidar da saúde e assistência pública e garantia das pessoas portadoras de deficiência, à infância, à juventude, à gestante e ao idoso; VI - proteger o meio ambiente e combater a poluição; VIII - fomentar a produção agropecuária; IX - moradia e saneamento básico; XI - educação para segurança no trânsito. Art. 17 Compete suplementar a legislação federal e estadual no peculiar interesse local.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Art. 18',
    chapterTitle: 'Vedações ao Município e Publicidade Oficial',
    topicTags: ['vedacoes', 'impessoalidade', 'publicidade', 'tributos', 'licenciamento'],
    appliesTo: ['projeto_de_lei', 'requerimento', 'pedido_informacao'],
    summary:
      'Proíbe propaganda político-partidária ou promoção pessoal de autoridades com recursos públicos (Art. 18, IV e V), isenções/anistias sem interesse público justificado e lei específica (VI e § 4º) e instituição/aumento de tributo sem lei prévia (VII e IX).',
    fullText:
      'Art. 18 Ao Município é vedado: IV - subvencionar propaganda político-partidária; V - manter publicidade de atos, programas e obras que contenha nomes, símbolos ou imagens caracterizando promoção pessoal de autoridade ou servidores públicos; VI - outorgar isenções ou remissão de dívidas sem interesse público justificado; VII - exigir ou aumentar tributo sem lei que o estabeleça.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Arts. 20, 21, 30, 33, 35 & 39',
    chapterTitle: 'Câmara Municipal, Comissões e Atribuições Privativas',
    topicTags: ['camara', 'vereadores', 'comissao', 'cpi', 'convocacao', 'pedido informacao', 'cidadania honoraria'],
    appliesTo: ['requerimento', 'pedido_informacao', 'projeto_de_resolucao', 'decreto_legislativo'],
    summary:
      'Câmara de 15 vereadores (Art. 20 § 2º, Emenda 17/2011), períodos de 15/02–30/06 e 01/08–15/12 (Art. 21), CPI mediante 1/3 (Art. 30 § 4º / Art. 39, XVIII), convocação de Secretários/Diretores (Art. 33), pedido escrito de informações (Art. 35 c/c Art. 67, XIV) e concessão de título de cidadão/homenagem por 2/3 (Art. 39, XIX).',
    fullText:
      'Art. 20 § 2º Fica fixado em 15 (quinze) o número de vereadores (Emenda 17/2011). Art. 30 § 4º CPIs mediante requerimento de 1/3 dos membros para fato determinado e prazo certo. Art. 33 Convocação de Secretário Municipal/diretor por maioria dos membros. Art. 39 Compete privativamente: IX - julgar contas em 60 dias; XIX - conceder título de cidadão ou homenagem por 2/3 dos membros.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Arts. 45, 46, 47 & 48',
    chapterTitle: 'Processo Legislativo, Emenda à LOM e Leis Complementares',
    topicTags: ['lei complementar', 'emenda lom', 'iniciativa popular', 'quorum', 'codigo tributario', 'codigo obras', 'posturas'],
    appliesTo: ['proposta_emenda_lom', 'projeto_de_lei_complementar', 'projeto_de_lei'],
    summary:
      'Espécies normativas (Art. 45). Emenda à LOM: proposta por Vereador, Comissão (Emenda 4/1991) ou Prefeito, votada em 2 turnos com interstício mínimo de 10 dias e 2/3 dos votos (Art. 46). Iniciativa popular subscrita por 5% do eleitorado (Art. 47). Leis Complementares exigem maioria absoluta (Art. 48) para códigos, Plano Diretor, RJU, Guarda Municipal, cargos e zoneamento.',
    fullText:
      'Art. 46 A LOM poderá ser emendada por proposta de Vereador, Comissão ou Prefeito, votada em 2 turnos, interstício mínimo de 10 dias, aprovada por 2/3. Art. 47 Iniciativa popular por 5% do eleitorado. Art. 48 As leis complementares somente serão aprovadas por maioria absoluta (Código Tributário, Obras, Posturas, Plano Diretor, RJU, Guarda Municipal, criação de cargos, Estatuto dos Servidores, uso/ocupação do solo e codificações).',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Art. 49 & Art. 50',
    chapterTitle: 'Iniciativa Exclusiva do Prefeito e da Mesa Diretora',
    topicTags: ['iniciativa exclusiva', 'vicio iniciativa', 'despesa', 'cargos', 'secretarias', 'orcamento', 'tributaria', 'indicacao'],
    appliesTo: ['projeto_de_lei', 'projeto_de_lei_complementar', 'indicacao', 'projeto_de_resolucao'],
    summary:
      'REGRA CRÍTICA: São de iniciativa exclusiva do Prefeito leis sobre criação/extinção de cargos ou aumento de remuneração no Executivo, regime jurídico de servidores, criação/atribuições de Secretarias/órgãos públicos, matéria orçamentária/créditos e matéria tributária (Art. 49). Cabe exclusivamente à Mesa da Câmara organizar serviços e cargos internos do Legislativo (Art. 50).',
    fullText:
      'Art. 49 São de iniciativa exclusiva do Prefeito as leis que disponham sobre: I - cargos, funções, empregos públicos ou aumento de remuneração no Executivo/autarquias; II - servidores públicos, regime jurídico, provimento, estabilidade e aposentadoria; III - criação, estruturação e atribuições das Secretarias e órgãos da Administração Pública; IV - matéria orçamentária, abertura de créditos, auxílios, prêmios e subvenções; V - matéria tributária. Parágrafo único: Não será admitido aumento da despesa prevista nos projetos de iniciativa exclusiva do Prefeito.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Arts. 51, 52, 53 & 54',
    chapterTitle: 'Urgência, Sanção/Veto, Resoluções/Decretos e Rejeição',
    topicTags: ['urgencia', 'veto', 'sancao', 'prazo', 'promulgacao', 'decreto legislativo', 'resolucao', 'rejeicao'],
    appliesTo: ['projeto_de_lei', 'projeto_de_resolucao', 'decreto_legislativo'],
    summary:
      'Urgência do Prefeito obriga deliberação em até 45 dias, não correndo no recesso nem em Lei Complementar (Art. 51). Sanção ou veto em 15 dias úteis com comunicação em 48h; apreciação do veto em 30 dias por maioria absoluta (Art. 52). Resolução trata de economia interna e Decreto Legislativo de competência privativa externa sem sanção (Art. 53). Projeto rejeitado só retorna na mesma sessão por proposta da maioria absoluta (Art. 54).',
    fullText:
      'Art. 51 Urgência solicitada pelo Prefeito: manifestação em 45 dias. Art. 52 § 1º Veto em 15 dias úteis, comunicação em 48 horas. § 4º Apreciação do veto em 30 dias em discussão única, rejeitado por maioria absoluta em escrutínio secreto. Art. 53 Resoluções (economia interna) e decretos legislativos (competência privativa). Art. 54 Matéria rejeitada só pode voltar na mesma sessão legislativa mediante proposta da maioria absoluta.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Art. 67, XIV & Art. 95',
    chapterTitle: 'Prazos de Resposta a Informações e Certidões',
    topicTags: ['pedido informacao', 'certidao', 'transparencia', 'fiscalizacao', 'prazo 15 dias', 'oficio'],
    appliesTo: ['pedido_informacao', 'requerimento', 'oficio'],
    summary:
      'O Prefeito deve prestar à Câmara, dentro de 15 dias, as informações solicitadas (salvo prorrogação justificada por igual prazo — Art. 67, XIV). Prefeitura e Câmara também têm prazo máximo de 15 dias para fornecer certidões gratuitas requeridas por qualquer interessado (Art. 95).',
    fullText:
      'Art. 67 Compete ao Prefeito: XIV - prestar à Câmara, dentro de 15 (quinze) dias, as informações pela mesma solicitada, salvo prorrogação, a seu pedido, por igual prazo em face da complexidade da matéria ou dificuldade de obtenção nas fontes. Art. 95 Fornecimento obrigatório e gratuito de certidões em até 15 dias.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Art. 125-A (Emenda 22/2024)',
    chapterTitle: 'Emendas Individuais Impositivas ao Orçamento (LOA)',
    topicTags: ['emenda impositiva', 'orcamento', 'loa', 'rcl', 'saude 50%', 'impedimento tecnico', 'remanejamento'],
    appliesTo: ['projeto_de_lei', 'oficio', 'requerimento'],
    summary:
      'Execução obrigatória equitativa das emendas individuais no limite de 2% da RCL realizada no exercício anterior ao envio da proposta orçamentária, sendo metade (50%) obrigatoriamente destinada a ações e serviços públicos de saúde. Impedimentos técnicos seguem rito com prazos de 30 dias (justificativa Executivo), 30 dias (indicação Legislativo), 30 dias (PL Executivo) e 45 dias (deliberação Câmara).',
    fullText:
      'Art. 125-A (Emenda 22/2024): É obrigatória a execução orçamentária e financeira de emendas individuais em montante correspondente a 2% da RCL do exercício anterior ao do envio da proposta orçamentária. § 2º Metade (50%) destinada obrigatoriamente a ações e serviços públicos de saúde. § 3º Prazos de impedimento técnico: I - até 30 dias após publicação da LOA para justificativa do Executivo; II - até 30 dias para indicação de remanejamento pelo Legislativo; III - até 30 dias para envio de PL; IV - até 45 dias para deliberação pela Câmara. § 6º Identificação: dígito 6 para atividade e dígito 7 para projeto.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Arts. 147–160',
    chapterTitle: 'Saúde (15%), Educação (25%), Cultura e Esporte',
    topicTags: ['saude', 'educacao', 'escola rural', 'biblioteca', 'medicamentos', 'zoonoses', 'esporte', 'cultura', '25%', '15%'],
    appliesTo: ['indicacao', 'requerimento', 'pedido_informacao', 'projeto_de_lei', 'mocao'],
    summary:
      'Aplicação mínima de 15% na saúde (Art. 147 § 2º), atendimento médico-odontológico e medicamentos em comunidades rurais (Art. 147, VII), controle de zoonoses e inspeção sanitária (Art. 147 §§ 3º–4º), mínimo de 25% da receita de impostos na educação (Art. 160), micro-regionalização escolar rural, bibliotecas e água/energia em escolas rurais (Art. 152) e apoio ao esporte comunitário/amador (Arts. 157–165).',
    fullText:
      'Art. 147 Promover atendimento médico-odontológico e distribuição de medicamentos às comunidades rurais, combate a zoonoses e aplicação mínima de 15% na saúde. Art. 152 Garantia de sistema micro-regionalizado de ensino rural, abastecimento de água, energia elétrica e bibliotecas em todas as escolas. Art. 160 Aplicação mínima anual de 25% da receita de impostos na manutenção e desenvolvimento do ensino.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'LOM',
    normTitle: 'Lei Orgânica Municipal nº 1/1990 (Emenda 22/2024)',
    articleRef: 'LOM Arts. 166–174 & Art. 178',
    chapterTitle: 'Política Urbana/Rural, Meio Ambiente e Denominação de Bens',
    topicTags: ['meio ambiente', 'rios', 'areas verdes', 'rural', 'poco tubular', 'mulher', 'denominacao', 'rua', 'praca', 'homenagem', 'pessoa viva'],
    appliesTo: ['projeto_de_lei', 'indicacao', 'requerimento'],
    summary:
      'Plano Diretor e função social da propriedade (Art. 166), política rural e perfuração de poços tubulares em localidades carentes de água (Art. 167 § 2º, IX), proteção ambiental de veredas, nascentes e mínimo de 1 m² de área verde/habitante (Art. 171), assistência integral à mulher (Art. 174), e VEDAÇÃO expressa de atribuir nome de pessoa viva a bens e serviços públicos (exige 1 ano de falecimento, salvo personalidade marcante em altas funções — Art. 178).',
    fullText:
      'Art. 167 § 2º IX - perfuração de poços tubulares em localidades carentes. Art. 171 Proteção de rios, nascentes, veredas e proibição de poluentes/depósitos industriais a menos de 2.500m de áreas habitadas (§ 12). Art. 178 O Município não poderá dar nome de pessoas vivas a bens e serviços públicos de qualquer natureza; Parágrafo único: somente após um ano do falecimento poderá ser homenageada qualquer pessoa, salvo personalidade marcante que tenha desempenhado altas funções públicas.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'RI',
    normTitle: 'Regimento Interno nº 1/1990 (Res. 6/2022 e Res. 2/2024)',
    articleRef: 'RI Arts. 22, 30, 32, 37 & 40',
    chapterTitle: 'Sessões Ordinárias, Expedientes e Tempo de Tribuna',
    topicTags: ['sessao ordinaria', 'pequeno expediente', 'ordem do dia', 'grande expediente', 'tribuna', 'discurso', 'mocao', 'indicacao'],
    appliesTo: ['indicacao', 'mocao', 'requerimento', 'oficio'],
    summary:
      'Duas sessões ordinárias por mês, das 20:30 às 23:30 (Art. 22 §§ 1º e 3º). Rito da sessão (Art. 30): Pequeno Expediente (1h — apresentação sem discussão de requerimentos, indicações, moções e projetos), Ordem do Dia (1h30) e Grande Expediente (1h). Uso da palavra no Grande Expediente por 5 minutos, prorrogáveis por mais 3 minutos (Art. 40, Resolução nº 5/2022). Registro presencial eletrônico (Art. 32, Res. 6/2022).',
    fullText:
      'Art. 22 § 1º Duas sessões ordinárias ao mês; § 3º início às 20:30h e término às 23:30h. Art. 30 I - Pequeno Expediente (1h): leitura de ata, correspondências e apresentação sem discussão de proposições, requerimentos, indicações e moções; II - Ordem do Dia (1h30); III - Grande Expediente (1h). Art. 37 § 1º Apresentação de indicações/moções sem discussão prévia no ato. Art. 40 (Res. 5/2022) Cada Vereador inscrito no Pequeno Expediente falará no Grande Expediente por 5 (cinco) minutos, prorrogáveis por mais 3 (três).',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'RI',
    normTitle: 'Regimento Interno nº 1/1990 (Res. 6/2022 e Res. 2/2024)',
    articleRef: 'RI Arts. 101–107, 130 § 5º & 136',
    chapterTitle: 'Comissões Permanentes e Prazos Regimentais de Parecer',
    topicTags: ['comissao', 'legislacao justica redacao', 'financas orcamento', 'servicos publicos', 'prazo parecer', 'deliberacao conclusiva'],
    appliesTo: ['projeto_de_lei', 'projeto_de_lei_complementar', 'projeto_de_resolucao', 'requerimento', 'mocao'],
    summary:
      'Quatro Comissões Permanentes (Art. 101): I - Serviços Públicos Municipais (Art. 103); II - Assuntos Financeiros e Orçamentários (Art. 104); III - Legislação, Justiça e Redação (Art. 102); IV - Acompanhamento e Fiscalização da Execução Orçamentária (Art. 105). Apreciação conclusiva pelas comissões para utilidade pública, denominação de logradouros, datas comemorativas e requerimentos de aplauso/pesar/providências (Art. 106). Prazos de parecer (Art. 130 § 5º e Art. 136): 10 dias para PL/Resolução; 5 dias para requerimento, substitutivo, emenda e ofício.',
    fullText:
      'Art. 101 Comissões Permanentes: Serviços Públicos; Assuntos Financeiros e Orçamentários; Legislação, Justiça e Redação; Acompanhamento e Fiscalização Orçamentária. Art. 102 Cabe à CLJR manifestar-se sobre constitucionalidade, legalidade, técnica legislativa e linguística de TODAS as proposições (c/c Art. 165 § único). Art. 106 Apreciação conclusiva salvo recurso de 1/5 em 48h (Art. 107). Art. 130 § 5º Prazos: 10 dias para PL/Resolução; 5 dias para requerimentos/emendas/ofícios.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'RI',
    normTitle: 'Regimento Interno nº 1/1990 (Res. 6/2022 e Res. 2/2024)',
    articleRef: 'RI Arts. 154–160, 165 & 174–187',
    chapterTitle: 'Técnica Legislativa, Utilidade Pública e Tramitação em 2 Turnos',
    topicTags: ['tecnica legislativa', 'utilidade publica', 'entidade', 'associacao', 'identidade semelhanca', 'turnos', 'redacao final'],
    appliesTo: ['projeto_de_lei', 'projeto_de_lei_complementar', 'projeto_de_resolucao', 'decreto_legislativo'],
    summary:
      'Proposição deve seguir técnica legislativa e estilo parlamentar sob pena de indeferimento (Art. 155). Convênios exigem transcrição integral (Art. 155 § 2º). Declaração de Utilidade Pública exige 3 documentos no protocolo (Art. 155 § 5º): Atestado do Juiz de Direito, prova de personalidade jurídica e Estatuto autenticado. Vedada proposição idêntica ou semelhante a outra em trâmite (Art. 156). Projetos tramitam em 2 turnos com intervalo de 24h para parecer de 2º turno (Arts. 160, 174–176). Lei Complementar dobra prazos (Art. 182).',
    fullText:
      'Art. 155 Clareza, técnica legislativa e estilo parlamentar. § 5º Declaração de utilidade pública exige: I - Atestado do Juiz de Direito; II - prova de personalidade jurídica; III - cópia autêntica do Estatuto. Art. 156 Vedada proposição idêntica ou semelhante em tramitação (arquiva-se a 2ª). Art. 174–176 Tramitação de PL em dois turnos com avulsos e parecer da CLJR (Art. 165 § único). Art. 182 Lei Complementar: maioria absoluta e prazos regimentais em dobro.',
  },
  {
    jurisdictionKey: 'januaria-mg',
    normCode: 'RI',
    normTitle: 'Regimento Interno nº 1/1990 (Res. 6/2022 e Res. 2/2024)',
    articleRef: 'RI Arts. 201, 209–217 & 228–248',
    chapterTitle: 'Cidadania Honorária, Emendas, Requerimentos e Fiscalização Escrita',
    topicTags: ['cidadania honoraria', 'homenagem', 'emenda', 'substitutivo', 'requerimento', 'votacao', 'pedido informacao', 'plenario'],
    appliesTo: ['decreto_legislativo', 'projeto_de_resolucao', 'requerimento', 'pedido_informacao', 'mocao'],
    summary:
      'Cidadania Honorária exige comissão especial de 3 vereadores, biografia/ampla justificativa, 2 turnos, 2/3 dos votos e entrega em sessão solene (Art. 201). Emendas podem ser aditiva, modificativa, substitutiva ou supressiva (Art. 209). Requerimentos distinguem despacho do Presidente (Art. 216) vs. deliberação do Plenário por maioria absoluta (Art. 217 — ex.: informações ao Executivo inciso XII). Processos de votação incluem simbólico, nominal, secreto e votação eletrônica (Art. 228, Res. 6/2022). Pedidos escritos de informação têm prazo de resposta de 15 dias (Art. 247 § único).',
    fullText:
      'Art. 201 Projetos concedendo título de cidadania honorária: comissão especial de 3 vereadores, parecer em 10 dias, ampla justificativa, 2/3 dos votos em 2 turnos e entrega em sessão solene. Art. 215–217 Requerimentos ao Presidente ou ao Plenário. Art. 228 Processos de votação: simbólico, nominal, escrutínio secreto e votação eletrônica (Res. 6/2022). Art. 247 Pedido escrito de informações com prazo obrigatório de 15 dias pelo Prefeito, Secretários ou diretores.',
  },
];

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'pelo', 'pela', 'com', 'sem', 'dos', 'das', 'nos', 'nas',
  'uma', 'mais', 'municipais', 'municipal', 'januaria', 'camara', 'vereador', 'lei',
]);

/**
 * Seleciona os artigos mais relevantes da LOM e Regimento Interno de Januária
 * para um tópico e espécie documental fornecidos.
 */
export function findRelevantJanuariaArticles(
  topic: string,
  documentType?: string,
  limit = 6
): NormArticleEntry[] {
  const normalizedTopic = (topic || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const words = Array.from(
    new Set(
      normalizedTopic
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    )
  );

  const scored = JANUARIA_NORM_ARTICLES.map((entry) => {
    let score = 0;
    const haystack = [
      entry.articleRef,
      entry.chapterTitle,
      entry.summary,
      entry.fullText,
      ...entry.topicTags,
    ]
      .join(' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (documentType && documentType !== 'auto' && entry.appliesTo.includes(documentType)) {
      score += 4;
    }

    // Sempre dar prioridade base às regras críticas de iniciativa e técnica legislativa
    if (entry.articleRef.includes('Art. 49') || entry.articleRef.includes('Arts. 154')) {
      score += 3;
    }

    for (const w of words) {
      if (haystack.includes(w)) {
        score += 3;
      }
      if (entry.topicTags.some((t) => t.includes(w))) {
        score += 4;
      }
    }

    return { entry, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
}
