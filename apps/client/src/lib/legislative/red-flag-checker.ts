export type RedFlagSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface RedFlagFinding {
  code: string;
  severity: RedFlagSeverity;
  title: string;
  description: string;
  suggestion: string;
}

export interface RedFlagInput {
  documentType: string;
  content: string;
  hasLocalNormConfigured: boolean;
  hasJustification?: boolean;
  recipientJurisdiction?: 'municipal' | 'state' | 'federal';
  profileJurisdiction?: 'municipal' | 'state' | 'federal';
}

/**
 * Red Flag Checker & Legal Context Engine (Sections 7, 24.1, 24.6).
 * Alerts and explains risks without replacing human/legal review.
 */
export function runRedFlagChecker(input: RedFlagInput): RedFlagFinding[] {
  const findings: RedFlagFinding[] = [];
  const text = input.content || '';

  if (!input.hasLocalNormConfigured) {
    findings.push({
      code: 'LOCAL_NORM_MISSING',
      severity: 'high',
      title: 'Norma local não configurada',
      description:
        'Lei Orgânica, Constituição Estadual ou Regimento Interno não estão configurados para este perfil.',
      suggestion: 'Configure as normas locais ou valide manualmente antes de protocolar.',
    });
  }

  // Placeholders check
  if (/(\[.*?\]|\{\{.*?\}\}|___+|PREENCHER)/i.test(text)) {
    findings.push({
      code: 'UNRESOLVED_PLACEHOLDER',
      severity: 'critical',
      title: 'Placeholders não preenchidos',
      description: 'O texto contém marcadores pendentes (ex: [campo], {{variável}}, ___).',
      suggestion: 'Substitua todos os campos pendentes antes de aprovar ou exportar.',
    });
  }

  // Iniciativa exclusiva do Prefeito (LOM Januária Art. 49 / CF Art. 61 § 1º)
  const reservedInitiativePattern =
    /(cria(?:r|ção)|transforma(?:r|ção)|extin(?:ção|guir))\s+(?:de\s+)?cargos?|empregos?\s+públicos?|funç(?:ão|ões)\s+públicas?|aumento\s+(?:de\s+)?(?:remuneração|salário|vencimentos?|subsídio)|reajuste\s+(?:salarial|de\s+vencimentos?)|cria(?:r|ção)\s+(?:de\s+)?secretaria|atribuiç(?:ão|ões)\s+(?:ao\s+executivo|às?\s+secretarias?)|secretaria\s+municipal\s+deverá|cria\s+despesa|gera\s+despesa|dotação\s+orçamentária|abertura\s+de\s+crédito|isenção\s+(?:tributária|fiscal)|anistia\s+fiscal/i;

  if (reservedInitiativePattern.test(text)) {
    const isAdvisoryInstrument =
      input.documentType === 'indicacao' || input.documentType === 'pedido_informacao';
    findings.push({
      code: 'RESERVED_INITIATIVE_RISK',
      severity: isAdvisoryInstrument ? 'medium' : 'critical',
      title: 'Risco de Vício de Iniciativa (LOM Art. 49 / Art. 125-A)',
      description: isAdvisoryInstrument
        ? 'O texto menciona tema de iniciativa reservada do Executivo; assegure que redação seja estritamente sugestiva.'
        : 'Matérias sobre cargos, salários/remuneração, servidores, criação/atribuições de Secretarias, orçamento ou tributos são de iniciativa exclusiva do Prefeito (LOM Januária Art. 49).',
      suggestion: isAdvisoryInstrument
        ? 'Mantenha redação de sugestão ao Prefeito ("Sugere ao Poder Executivo avaliar...") sem impor obrigação direta.'
        : 'Avalie converter em Indicação ao Prefeito ou restringir o texto a diretrizes gerais sem criação de cargos/despesa (LOM Arts. 3º e 49).',
    });
  }

  // Matéria reservada a Lei Complementar redigida como Lei Ordinária (LOM Art. 48 § único)
  if (
    input.documentType === 'projeto_de_lei' &&
    /(código\s+tributário|código\s+de\s+obras|código\s+de\s+posturas|plano\s+diretor|regime\s+jurídico\s+único|guarda\s+municipal|estatuto\s+dos\s+servidores|zoneamento|uso\s+e\s+ocupação\s+do\s+solo)/i.test(
      text
    )
  ) {
    findings.push({
      code: 'COMPLEMENTARY_LAW_MATTER',
      severity: 'high',
      title: 'Matéria Reservada a Lei Complementar (LOM Art. 48)',
      description:
        'Código Tributário, Obras, Posturas, Plano Diretor, RJU, Guarda Municipal, Estatuto e Zoneamento exigem Lei Complementar.',
      suggestion:
        'Altere a espécie para Projeto de Lei Complementar (quórum de maioria absoluta e prazos em dobro, RI Art. 182).',
    });
  }

  // Proibição de homenagear pessoa viva em bens/vias públicas (LOM Art. 178)
  if (
    /(denominação|denominar|nomear)\s+(?:de\s+|a\s+)?(?:rua|avenida|via|praça|logradouro|escola|creche|ubs|posto|ginásio|prédio\s+público)/i.test(
      text
    ) &&
    !/(falecim|óbito|in\s+memoriam|póstum)/i.test(text)
  ) {
    findings.push({
      code: 'LIVING_PERSON_NAMING_RISK',
      severity: 'high',
      title: 'Regra de Denominação de Bens Públicos (LOM Art. 178)',
      description:
        'O Município não pode atribuir nome de pessoa viva a bens, vias ou serviços públicos (exige-se 1 ano de falecimento, salvo exceção legal).',
      suggestion:
        'Inclua na justificativa a comprovação do falecimento do homenageado (certidão/ano de óbito).',
    });
  }

  // Requisitos documentais para Utilidade Pública (RI Art. 155 § 5º)
  if (
    /utilidade\s+pública/i.test(text) &&
    !/(atestado\s+do\s+juiz|estatuto|personalidade\s+jurídica)/i.test(text)
  ) {
    findings.push({
      code: 'PUBLIC_UTILITY_REQUIREMENTS',
      severity: 'medium',
      title: 'Expediente Obrigatório de Utilidade Pública (RI Art. 155 § 5º)',
      description:
        'Proposições de Declaração de Utilidade Pública exigem atestado do Juiz de Direito, prova de personalidade jurídica e cópia do Estatuto.',
      suggestion: 'Anexe os 3 documentos exigidos pelo Art. 155 § 5º do Regimento Interno antes do protocolo.',
    });
  }

  // Cross-jurisdiction recipient
  if (
    input.recipientJurisdiction &&
    input.profileJurisdiction &&
    input.recipientJurisdiction !== input.profileJurisdiction
  ) {
    findings.push({
      code: 'CROSS_JURISDICTION_RECIPIENT',
      severity: 'medium',
      title: 'Destinatário de outra esfera',
      description: `Perfil (${input.profileJurisdiction}) difere da esfera do destinatário (${input.recipientJurisdiction}).`,
      suggestion: 'Confirme se o instrumento e a competência permitem o encaminhamento.',
    });
  }

  // Excessive personal data (CPF pattern)
  if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(text)) {
    findings.push({
      code: 'PII_CPF_DETECTED',
      severity: 'medium',
      title: 'Dado pessoal (CPF) detectado no corpo',
      description: 'Identificado padrão de CPF no texto do documento.',
      suggestion: 'Avalie minimização de dados (LGPD) se o documento for público.',
    });
  }

  // Missing justification
  if (input.hasJustification === false) {
    findings.push({
      code: 'MISSING_JUSTIFICATION',
      severity: 'medium',
      title: 'Justificativa ausente',
      description: 'O documento não possui justificativa preenchida.',
      suggestion: 'Inclua os fundamentos fáticos e jurídicos do pedido.',
    });
  }

  return findings;
}
