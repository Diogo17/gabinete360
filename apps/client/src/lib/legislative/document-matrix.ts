import type { DocumentFamily, LegislativeType, QuorumRule } from "@gabinete360/types";

export interface MatrixChecklistTemplate {
  itemKey: string;
  label: string;
  legalBasis: string;
  isRequired: boolean;
}

export interface DocumentMatrixSpec {
  type: LegislativeType;
  label: string;
  shortTag: string;
  family: DocumentFamily;
  familyLabel: string;
  quorum: QuorumRule;
  quorumLabel: string;
  turns: 1 | 2;
  legalBasis: string;
  commissionDeadlineDays: number;
  defaultChecklists: MatrixChecklistTemplate[];
}

export const DOCUMENT_FAMILY_LABELS: Record<DocumentFamily, string> = {
  propositura: "Proposituras & Atos Normativos",
  despacho_comissao: "Despachos, Pareceres & Autógrafos",
  ato_administrativo: "Atos Internos, Portarias & Contratos",
  expediente_externo: "Expediente Externo & Certidões",
};

export const QUORUM_LABELS: Record<QuorumRule, string> = {
  maioria_simples: "Maioria Simples",
  maioria_absoluta: "Maioria Absoluta (8 votos)",
  dois_tercos: "2/3 dos Membros (10 votos)",
};

export const DOCUMENT_MATRIX: DocumentMatrixSpec[] = [
  {
    type: "bill_ordinary",
    label: "Projeto de Lei Ordinária",
    shortTag: "PLO",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "LOM Arts. 45, 47, 49 e 52; RI Arts. 154, 155 e 174–181",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "cljr_opinion",
        label: "Parecer obrigatório da Comissão de Legislação, Justiça e Redação",
        legalBasis: "RI Art. 165, § único",
        isRequired: true,
      },
      {
        itemKey: "exclusive_initiative_check",
        label: "Verificação de ausência de vício de iniciativa privativa do Prefeito",
        legalBasis: "LOM Art. 49",
        isRequired: true,
      },
    ],
  },
  {
    type: "bill_project",
    label: "Projeto de Lei (Geral / Legado)",
    shortTag: "PL",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "LOM Art. 45; RI Arts. 155 e 174",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "cljr_opinion",
        label: "Parecer da Comissão de Legislação, Justiça e Redação",
        legalBasis: "RI Art. 165, § único",
        isRequired: true,
      },
    ],
  },
  {
    type: "bill_complementary",
    label: "Projeto de Lei Complementar",
    shortTag: "PLC",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_absoluta",
    quorumLabel: QUORUM_LABELS.maioria_absoluta,
    turns: 2,
    legalBasis: "LOM Art. 48 e § único; RI Art. 182 (prazos em dobro)",
    commissionDeadlineDays: 20,
    defaultChecklists: [
      {
        itemKey: "no_urgency_guard",
        label: "Confirmar ausência de regime de urgência do Executivo (vedado p/ PLC)",
        legalBasis: "LOM Art. 51, § 3º",
        isRequired: true,
      },
      {
        itemKey: "double_deadline_note",
        label: "Prazo regimental de comissões em dobro (20 dias)",
        legalBasis: "RI Art. 182",
        isRequired: true,
      },
    ],
  },
  {
    type: "pelom",
    label: "Proposta de Emenda à Lei Orgânica",
    shortTag: "PELOM",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "dois_tercos",
    quorumLabel: QUORUM_LABELS.dois_tercos,
    turns: 2,
    legalBasis: "LOM Art. 46 (Emenda 4/91); RI Arts. 188–193",
    commissionDeadlineDays: 20,
    defaultChecklists: [
      {
        itemKey: "interstice_10d",
        label: "Respeitar interstício mínimo de 10 dias entre 1º e 2º turnos",
        legalBasis: "LOM Art. 46, § 1º / RI Art. 189",
        isRequired: true,
      },
      {
        itemKey: "affected_device_ref",
        label: "Indicação expressa do artigo/parágrafo alterado na LOM nº 1/1990",
        legalBasis: "LC 95/1998; RI Art. 188",
        isRequired: true,
      },
    ],
  },
  {
    type: "amendment_law",
    label: "Projeto de Alteração / Revogação de Lei",
    shortTag: "ALT-LEI",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "LC 95/1998; RI Art. 155 § 3º e Art. 174",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "original_law_copy",
        label: "Anexo do texto vigente da lei ou dispositivos alterados/citados",
        legalBasis: "RI Art. 155, § 3º",
        isRequired: true,
      },
      {
        itemKey: "comparative_table",
        label: "Quadro comparativo Redação Atual x Redação Proposta",
        legalBasis: "Boa prática legislativa (LC 95/98)",
        isRequired: false,
      },
    ],
  },
  {
    type: "concession_act",
    label: "Concessão, Permissão, Direito Real de Uso ou Alienação",
    shortTag: "CONC",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_absoluta",
    quorumLabel: QUORUM_LABELS.maioria_absoluta,
    turns: 2,
    legalBasis: "LOM Arts. 99–103; RI Art. 155 § 2º",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "contract_transcript",
        label: "Transcrição integral ou minuta anexa do contrato, convênio ou termo",
        legalBasis: "RI Art. 155, § 2º",
        isRequired: true,
      },
      {
        itemKey: "popular_housing_proofs",
        label: "Se doação de casas populares: anexar as 3 provas legais exigidas",
        legalBasis: "LOM Art. 103, § 4º (família +2 membros, renda <=2 SM, sem outro imóvel)",
        isRequired: false,
      },
    ],
  },
  {
    type: "chamber_org_act",
    label: "Criação de Cargo, Função ou Comissão na Câmara",
    shortTag: "ORG-CAM",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "LOM Arts. 30 § 4º, 36, 39 e 50; RI Arts. 101–112 e 183–187",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "mesa_initiative_or_cpi_signatures",
        label: "Iniciativa da Mesa Diretora (cargos/serviços) ou 1/3 = 5 assinaturas (CPI)",
        legalBasis: "LOM Art. 50 / Art. 30, § 4º",
        isRequired: true,
      },
      {
        itemKey: "budget_impact",
        label: "Estimativa de impacto financeiro e adequação orçamentária da Câmara",
        legalBasis: "LOM Art. 36 / LRF",
        isRequired: true,
      },
    ],
  },
  {
    type: "public_utility",
    label: "Declaração de Utilidade Pública",
    shortTag: "UP",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "RI Art. 155, § 5º",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "entity_statute",
        label: "Estatuto Social da entidade devidamente registrado em Cartório",
        legalBasis: "RI Art. 155, § 5º",
        isRequired: true,
      },
      {
        itemKey: "board_minutes",
        label: "Ata de eleição e posse da atual diretoria",
        legalBasis: "RI Art. 155, § 5º",
        isRequired: true,
      },
      {
        itemKey: "regular_operation_12m",
        label: "Atestado de regular funcionamento nos últimos 12 meses",
        legalBasis: "RI Art. 155, § 5º",
        isRequired: true,
      },
    ],
  },
  {
    type: "honorary_citizenship",
    label: "Título de Cidadão Honorário / Benemérito",
    shortTag: "HONRA",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "dois_tercos",
    quorumLabel: QUORUM_LABELS.dois_tercos,
    turns: 2,
    legalBasis: "LOM Art. 39, XIX; RI Arts. 157 e 201",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "honoree_biography",
        label: "Biografia detalhada e comprovação de serviços relevantes a Januária",
        legalBasis: "RI Art. 201",
        isRequired: true,
      },
      {
        itemKey: "special_committee_3",
        label: "Parecer de Comissão Especial composta por 3 vereadores",
        legalBasis: "RI Art. 201",
        isRequired: true,
      },
    ],
  },
  {
    type: "decree",
    label: "Projeto de Decreto Legislativo",
    shortTag: "PDL",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "dois_tercos",
    quorumLabel: QUORUM_LABELS.dois_tercos,
    turns: 2,
    legalBasis: "LOM Arts. 39 e 53; RI Arts. 157 e 208",
    commissionDeadlineDays: 10,
    defaultChecklists: [],
  },
  {
    type: "resolution",
    label: "Projeto de Resolução",
    shortTag: "PR",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "LOM Art. 53; RI Arts. 158 e 183–187",
    commissionDeadlineDays: 10,
    defaultChecklists: [],
  },
  {
    type: "amendment",
    label: "Emenda (Aditiva / Modificativa / Impositiva)",
    shortTag: "EM",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "LOM Art. 125-A (Emenda 22/2024); RI Arts. 209–214 e 224 § 2º",
    commissionDeadlineDays: 5,
    defaultChecklists: [
      {
        itemKey: "target_proposition",
        label: "Vinculação expressa à proposição principal em tramitação",
        legalBasis: "RI Art. 209 / Art. 224, § 2º",
        isRequired: true,
      },
    ],
  },
  {
    type: "substitute",
    label: "Substitutivo Integral",
    shortTag: "SUB",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "RI Art. 209 e Art. 224",
    commissionDeadlineDays: 10,
    defaultChecklists: [],
  },
  {
    type: "subamendment",
    label: "Subemenda",
    shortTag: "SUBEM",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Art. 210",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "popular_initiative",
    label: "Projeto de Iniciativa Popular",
    shortTag: "INIC-POP",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 2,
    legalBasis: "LOM Art. 47; RI Art. 172",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "electorate_5_percent",
        label: "Abaixo-assinado com mínimo de 5% do eleitorado municipal (título e seção)",
        legalBasis: "LOM Art. 47 / RI Art. 172",
        isRequired: true,
      },
      {
        itemKey: "responsible_entity",
        label: "Identificação da entidade civil responsável pela coleta das assinaturas",
        legalBasis: "RI Art. 172",
        isRequired: true,
      },
    ],
  },
  {
    type: "requirement",
    label: "Requerimento",
    shortTag: "REQ",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Arts. 215–217 e 234",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "info_request",
    label: "Pedido Escrito de Informações ao Executivo",
    shortTag: "PED-INF",
    family: "expediente_externo",
    familyLabel: DOCUMENT_FAMILY_LABELS.expediente_externo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "LOM Art. 67, XIV; RI Art. 247 (prazo 15 dias)",
    commissionDeadlineDays: 5,
    defaultChecklists: [
      {
        itemKey: "deadline_15d",
        label: "Controle de prazo constitucional de 15 dias para resposta do Prefeito",
        legalBasis: "LOM Art. 67, XIV / RI Art. 247",
        isRequired: true,
      },
    ],
  },
  {
    type: "indication",
    label: "Indicação",
    shortTag: "IND",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Art. 30 I 'd' e Art. 37",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "motion",
    label: "Moção (Aplauso, Pesar ou Repúdio)",
    shortTag: "MOÇ",
    family: "propositura",
    familyLabel: DOCUMENT_FAMILY_LABELS.propositura,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Arts. 37 e 106, II",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "dispatch",
    label: "Despacho da Presidência / Mesa Diretora",
    shortTag: "DESP",
    family: "despacho_comissao",
    familyLabel: DOCUMENT_FAMILY_LABELS.despacho_comissao,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Arts. 83, 129 e 215",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "committee_opinion",
    label: "Parecer de Comissão (CLJR / Finanças / Serviços)",
    shortTag: "PARECER",
    family: "despacho_comissao",
    familyLabel: DOCUMENT_FAMILY_LABELS.despacho_comissao,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Arts. 101 e 130–139",
    commissionDeadlineDays: 10,
    defaultChecklists: [],
  },
  {
    type: "autograph",
    label: "Autógrafo de Lei (Envio à Sanção)",
    shortTag: "AUTÓG",
    family: "despacho_comissao",
    familyLabel: DOCUMENT_FAMILY_LABELS.despacho_comissao,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "LOM Art. 52; RI Art. 237 e Art. 260 § 1º",
    commissionDeadlineDays: 5,
    defaultChecklists: [
      {
        itemKey: "final_wording",
        label: "Conferência da Redação Final com todas as emendas aprovadas incorporadas",
        legalBasis: "RI Art. 237",
        isRequired: true,
      },
    ],
  },
  {
    type: "veto_message",
    label: "Veto do Executivo & Razões",
    shortTag: "VETO",
    family: "despacho_comissao",
    familyLabel: DOCUMENT_FAMILY_LABELS.despacho_comissao,
    quorum: "maioria_absoluta",
    quorumLabel: QUORUM_LABELS.maioria_absoluta,
    turns: 1,
    legalBasis: "LOM Art. 52 §§ 1º–5º; RI Art. 207 (30 dias / escrutínio secreto)",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "veto_secret_ballot_30d",
        label: "Pautar em escrutínio secreto em até 30 dias (rejeição exige 8 votos)",
        legalBasis: "LOM Art. 52, § 4º",
        isRequired: true,
      },
    ],
  },
  {
    type: "ordinance",
    label: "Portaria da Presidência / Mesa Diretora",
    shortTag: "PORT",
    family: "ato_administrativo",
    familyLabel: DOCUMENT_FAMILY_LABELS.ato_administrativo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "LOM Art. 91; RI Art. 257 e Art. 260 § 1º",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "service_order",
    label: "Ordem de Serviço Interna",
    shortTag: "OS",
    family: "ato_administrativo",
    familyLabel: DOCUMENT_FAMILY_LABELS.ato_administrativo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Art. 257",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "contract_agreement",
    label: "Contrato, Convênio ou Termo Aditivo",
    shortTag: "CONTR",
    family: "ato_administrativo",
    familyLabel: DOCUMENT_FAMILY_LABELS.ato_administrativo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "LOM Arts. 88–93, 109; RI Art. 155 § 2º e Art. 260 § 1º",
    commissionDeadlineDays: 10,
    defaultChecklists: [
      {
        itemKey: "full_contract_text",
        label: "Transcrição ou anexo integral do instrumento contratual/convênio",
        legalBasis: "RI Art. 155, § 2º",
        isRequired: true,
      },
    ],
  },
  {
    type: "official_letter",
    label: "Ofício Externo / Comunicação Oficial",
    shortTag: "OFÍCIO",
    family: "expediente_externo",
    familyLabel: DOCUMENT_FAMILY_LABELS.expediente_externo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Arts. 36 e 83, XXV",
    commissionDeadlineDays: 5,
    defaultChecklists: [],
  },
  {
    type: "certificate",
    label: "Certidão Oficial da Secretaria",
    shortTag: "CERT",
    family: "expediente_externo",
    familyLabel: DOCUMENT_FAMILY_LABELS.expediente_externo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "LOM Art. 95 (15d) e RI Art. 258 (24h gratuita)",
    commissionDeadlineDays: 1,
    defaultChecklists: [
      {
        itemKey: "cert_24h_sla",
        label: "Atender gratuitamente em até 24h pela Secretaria (teto LOM 15 dias)",
        legalBasis: "RI Art. 258 / LOM Art. 95",
        isRequired: true,
      },
    ],
  },
  {
    type: "minutes",
    label: "Ata de Sessão / Comissão",
    shortTag: "ATA",
    family: "ato_administrativo",
    familyLabel: DOCUMENT_FAMILY_LABELS.ato_administrativo,
    quorum: "maioria_simples",
    quorumLabel: QUORUM_LABELS.maioria_simples,
    turns: 1,
    legalBasis: "RI Arts. 41 e 260 § 1º",
    commissionDeadlineDays: 2,
    defaultChecklists: [
      {
        itemKey: "ata_48h_availability",
        label: "Disponibilizar com 48h de antecedência para conferência dos vereadores",
        legalBasis: "RI Art. 41, § 3º",
        isRequired: true,
      },
    ],
  },
];

const MATRIX_BY_TYPE = new Map<LegislativeType, DocumentMatrixSpec>(
  DOCUMENT_MATRIX.map((spec) => [spec.type, spec])
);

export function getDocumentMatrixSpec(type: string): DocumentMatrixSpec {
  return (
    MATRIX_BY_TYPE.get(type as LegislativeType) ??
    MATRIX_BY_TYPE.get("bill_project")!
  );
}

const CHECKLIST_STOPWORDS = new Set([
  "para", "pela", "pelo", "com", "dos", "das", "nos", "nas", "ultimos",
  "entidade", "municipal", "registro", "registrado", "devidamente", "atual",
]);

function normalizeChecklistTokens(label: string): string[] {
  return label
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !CHECKLIST_STOPWORDS.has(w));
}

export function isSimilarChecklistLabel(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const normB = b.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) {
    return true;
  }
  const tokensA = Array.from(new Set(normalizeChecklistTokens(a)));
  const tokensB = Array.from(new Set(normalizeChecklistTokens(b)));
  if (tokensA.length === 0 || tokensB.length === 0) return false;
  const setB = new Set(tokensB);
  const overlap = tokensA.filter((t) => setB.has(t)).length;
  const minLen = Math.min(tokensA.length, tokensB.length);
  return overlap / minLen >= 0.55;
}
