import type { TerritorialLegalConfig } from '../territorial-config';

export const JANUARIA_MG_LEGAL_PRESET = {
  municipality: 'Januária',
  state: 'MG',
  institutionName: 'Câmara Municipal de Januária',
  address: 'Av. Mal. Deodoro da Fonseca, 202, Januária - MG', // RI Art. 2º
  seats: 15, // LOM Art. 20, § 2º (Emenda nº 17/2011)
  legislativePeriods: ['15/02 a 30/06', '01/08 a 15/12'] as const, // LOM Art. 21
  ordinarySessionsPerMonth: 2, // RI Art. 22, § 1º
  sessionSchedule: '20:30 às 23:30', // RI Art. 22, § 3º
  officialSources: {
    organicLaw: 'Lei Orgânica Municipal nº 1/1990 (vigência Emenda nº 22/2024) · SAPL/Januária',
    internalRules: 'Regimento Interno nº 1/1990 (Resolução nº 6/2022 e Resolução nº 2/2024) · SAPL/Januária',
  },
  mesaDiretoraTermYears: 2, // LOM Art. 28 / RI Art. 78 (vedada recondução ao mesmo cargo)
  grandeExpedienteMinutes: 5, // RI Art. 40 (Resolução nº 5/2022: 5 min prorrogáveis por +3 min)
  popularInitiativePercent: 5, // LOM Art. 47 / RI Art. 172
  mandatoryComplementaryMatters: [
    'Código Tributário Municipal',
    'Código de Obras',
    'Código de Posturas',
    'Plano Diretor do Município',
    'Regime Jurídico Único dos Servidores',
    'Lei Instituidora da Guarda Municipal',
    'Criação de cargos, funções ou empregos públicos',
    'Estatuto dos Servidores Municipais',
    'Normas urbanísticas de uso e ocupação do solo',
    'Todas as codificações',
  ] as const, // LOM Art. 48, § único
  exclusiveExecutiveMatters: [
    'Criação, transformação ou extinção de cargos e aumento de remuneração no Executivo/autarquias',
    'Servidores públicos, regime jurídico, provimento, estabilidade e aposentadoria',
    'Criação, estruturação e atribuições de Secretarias e órgãos da Administração Pública',
    'PPA, LDO, LOA, abertura de créditos, auxílios, prêmios e subvenções',
    'Matéria tributária',
  ] as const, // LOM Art. 49
  deadlines: {
    infoRequestDays: 15, // LOM Art. 67, XIV / RI Art. 247 (prorrogável por +15 dias)
    infoRequestLegacyLomDays: 30, // LOM Art. 35
    executiveUrgencyDays: 45, // LOM Art. 51 / RI Art. 198
    sanctionOrVetoBusinessDays: 15, // LOM Art. 52, § 1º / RI Art. 207, § 1º
    vetoCommunicationHours: 48, // LOM Art. 52, § 1º
    vetoAppreciationDays: 30, // LOM Art. 52, § 4º / RI Art. 207, § 4º
    commissionProjectDays: 10, // RI Art. 130, § 5º, I / Art. 136
    commissionOtherDays: 5, // RI Art. 130, § 5º, II
    secondTurnParecerHours: 24, // RI Art. 175
    lomAmendmentIntersticeDays: 10, // LOM Art. 46, § 1º / RI Art. 189
    livingPersonNamingProhibition: true, // LOM Art. 178 (vedado nomear próprios/vias com pessoa viva)
  },
  permanentCommissions: [
    'Comissão de Serviços Públicos Municipais',
    'Comissão de Assuntos Financeiros e Orçamentários',
    'Comissão de Legislação, Justiça e Redação',
    'Comissão de Acompanhamento e Fiscalização da Execução Orçamentária',
  ] as const, // RI Art. 101
  individualAmendmentRclPercent: 2, // LOM Art. 125-A (Emenda nº 22/2024)
  individualAmendmentHealthSharePercent: 50, // LOM Art. 125-A, § 2º
  votingMethods: [
    'simbolico',
    'nominal',
    'escrutinio_secreto',
    'votacao_eletronica',
  ] as const, // RI Art. 228 (Resolução nº 6/2022)
  territorialConfig: {
    jurisdiction: 'municipal',
    state: 'MG',
    municipality: 'Januária',
    organicLawOrConstitutionConfigured: true,
    internalRulesConfigured: true,
    lastReviewedAt: '2026-12-15',
  } satisfies TerritorialLegalConfig,
};
