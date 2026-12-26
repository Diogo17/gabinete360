import { z } from "zod";
import { isValidBrazilianCpf, stripCpfDigits } from "@gabinete360/types";

// ============================================================================
// REGEX PATTERNS (aligned with tests/e2e/tier2-boundaries/01-input-validation.test.ts)
// ============================================================================
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_REGEX = /^\+?[0-9\s().-]{8,20}$/;
export const TENANT_SLUG_REGEX = /^[a-z0-9-]+$/;

// ============================================================================
// 1. CITIZEN SCHEMA
// ============================================================================
export const citizenSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nome deve ter pelo menos 2 caracteres")
    .max(150, "Nome excede o limite de 150 caracteres"),
  display_name: z.string().trim().max(150).optional(),
  email: z
    .string()
    .trim()
    .refine((val) => !val || EMAIL_REGEX.test(val), {
      message: "E-mail inválido",
    })
    .optional()
    .nullable(),
  phone: z
    .string()
    .trim()
    .refine((val) => PHONE_REGEX.test(val), {
      message: "Telefone inválido",
    }),
  preferred_channel: z.enum(["email", "phone", "in_person", "portal"]),
  neighborhood: z
    .string()
    .trim()
    .min(2, "Bairro deve ter pelo menos 2 caracteres"),
  cpf: z.string().trim().optional().nullable(),
  city: z.string().trim().optional().nullable().default(""),
  state: z.string().trim().optional().nullable().default(""),
  tags: z.array(z.string()).optional().default([]),
  notes: z.string().trim().optional().nullable(),
});

export type CitizenFormData = z.infer<typeof citizenSchema>;

// ============================================================================
// 1B. PARLIAMENTARY PORTAL PROFILE SCHEMA
// ============================================================================
export const parliamentaryProfileSchema = z.object({
  organizationId: z.string().uuid("Organização inválida."),
  cabinetName: z.string().trim().min(3, "Nome do gabinete é obrigatório.").max(160),
  portalSlug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Slug do portal deve ter ao menos 3 caracteres.")
    .max(80)
    .regex(TENANT_SLUG_REGEX, "Use apenas letras minúsculas, números e hífen no slug."),
  jurisdiction: z.enum(["municipal", "state", "federal"]),
  institutionType: z.enum(["city_council", "state_assembly", "house", "senate"]),
  parliamentaryRole: z.enum(["vereador", "deputado_estadual", "deputado_federal", "senador"]),
  legislatorName: z.string().trim().min(2, "Nome parlamentar é obrigatório.").max(140),
  fullName: z.string().trim().max(160).optional().nullable(),
  party: z.string().trim().max(80).optional().nullable(),
  state: z.string().trim().min(2, "UF obrigatória.").max(4),
  municipality: z.string().trim().min(2, "Município obrigatório.").max(120),
  district: z.string().trim().max(140).optional().nullable(),
  legislatureNumber: z.string().trim().max(40).optional().nullable(),
  officeAddress: z.string().trim().max(240).optional().nullable(),
  officialEmail: z
    .string()
    .trim()
    .refine((val) => !val || EMAIL_REGEX.test(val), { message: "E-mail oficial inválido." })
    .optional()
    .nullable(),
  officialPhone: z
    .string()
    .trim()
    .refine((val) => !val || PHONE_REGEX.test(val), { message: "Telefone oficial inválido." })
    .optional()
    .nullable(),
  officialSite: z.string().trim().max(240).optional().nullable(),
  avatarUrl: z.string().trim().max(500).optional().nullable(),
  bioHeadline: z.string().trim().max(200).optional().nullable(),
  biography: z.string().trim().max(3000).optional().nullable(),
  highlights: z.array(z.string().trim().min(1).max(120)).max(6).default([]),
  chamberName: z.string().trim().min(2, "Nome da Casa Legislativa é obrigatório.").max(160),
  chamberAddress: z.string().trim().max(240).optional().nullable(),
  chamberCep: z.string().trim().max(20).optional().nullable(),
  agendaSyncUrl: z.string().trim().max(500).optional().nullable(),
  portalEnabled: z.boolean().default(true),
  portalCtaLabel: z.string().trim().max(120).optional().nullable(),
  neighborhoodPlaceholder: z.string().trim().max(120).optional().nullable(),
});

export type ParliamentaryProfileFormData = z.infer<typeof parliamentaryProfileSchema>;

// ============================================================================
// 2. DEMAND SCHEMA
// ============================================================================
export const demandSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Assunto deve ter pelo menos 3 caracteres")
    .max(200, "Assunto excede o limite de 200 caracteres"),
  category: z.enum([
    "iluminacao",
    "saude",
    "educacao",
    "zeladoria",
    "seguranca",
    "saneamento",
    "transporte",
    "infraestrutura",
    "assistencia",
    "rural",
    "outros",
  ]),
  priority: z.enum(["low", "normal", "medium", "high", "urgent"]),
  status: z
    .enum(["received", "triage", "in_progress", "waiting", "resolved", "closed"])
    .default("received"),
  citizen_id: z.string().optional().nullable(),
  citizen_name: z.string().trim().optional().nullable(),
  neighborhood: z.string().trim().optional().nullable(),
  description: z
    .string()
    .trim()
    .min(5, "Descrição deve ter pelo menos 5 caracteres")
    .optional()
    .nullable(),
  assigned_to: z.string().optional().nullable(),
});

export type DemandFormData = z.infer<typeof demandSchema>;

// ============================================================================
// 3. AGENDA EVENT SCHEMA
// ============================================================================
export const agendaEventSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Título deve ter pelo menos 3 caracteres")
      .max(150, "Título excede 150 caracteres"),
    event_type: z.enum([
      "session",
      "hearing",
      "visit",
      "meeting",
      "event",
      "other",
    ]),
    starts_at: z.string().min(1, "Data e horário de início são obrigatórios"),
    ends_at: z.string().min(1, "Data e horário de término são obrigatórios"),
    location: z
      .string()
      .trim()
      .min(2, "Local deve ter pelo menos 2 caracteres"),
    visibility: z
      .enum(["public", "internal", "confidential", "private"])
      .default("internal"),
    description: z.string().trim().optional().nullable(),
  })
  .refine(
    (data) => {
      const start = new Date(data.starts_at).getTime();
      const end = new Date(data.ends_at).getTime();
      if (isNaN(start) || isNaN(end)) return false;
      return end > start;
    },
    {
      message: "Data final deve ser posterior à data inicial",
      path: ["ends_at"],
    }
  );

export type AgendaEventFormData = z.infer<typeof agendaEventSchema>;

// ============================================================================
// 4. TASK SCHEMA
// ============================================================================
export const taskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Título deve ter pelo menos 3 caracteres")
    .max(200, "Título excede 200 caracteres"),
  assigned_to: z.string().min(1, "Selecione um responsável"),
  priority: z.enum(["low", "normal", "medium", "high", "urgent"]),
  status: z
    .enum([
      "pending",
      "in_progress",
      "completed",
      "cancelled",
      "todo",
      "review",
      "done",
    ])
    .default("pending"),
  due_at: z.string().optional().nullable(),
  description: z.string().trim().optional().nullable(),
  demand_id: z.string().optional().nullable(),
});

export type TaskFormData = z.infer<typeof taskSchema>;

// ============================================================================
// 5. TEAM INVITE SCHEMA
// ============================================================================
export const teamInviteSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nome deve ter pelo menos 2 caracteres")
    .max(100, "Nome excede o limite de 100 caracteres"),
  email: z
    .string()
    .trim()
    .refine((val) => EMAIL_REGEX.test(val), {
      message: "E-mail inválido",
    }),
  role: z.enum(["admin", "advisor", "assistant", "attendant", "intern"]),
  role_title: z.string().trim().optional().nullable(),
  phone: z
    .string()
    .trim()
    .refine((val) => !val || PHONE_REGEX.test(val), {
      message: "Telefone inválido",
    })
    .optional()
    .nullable(),
});

export type TeamInviteFormData = z.infer<typeof teamInviteSchema>;

// ============================================================================
// HELPER VALIDATORS
// ============================================================================
export type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; errors: Record<string, string> };

export function validateForm<T>(
  schema: z.ZodType<T>,
  data: unknown
): ValidationResult<T> {
  const result = schema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "_form";
    if (!errors[key]) {
      errors[key] = issue.message;
    }
  }
  return { success: false, errors };
}

// ============================================================================
// 6. CHAMBER COUNCILOR SCHEMA (Cadastro Completo + LGPD)
// ============================================================================
export const councilorRegistrationSchema = z.object({
  legislatureId: z.string().uuid("Legislatura inválida.").optional(),
  fullName: z
    .string()
    .trim()
    .min(3, "Informe o nome completo civil (mín. 3 caracteres).")
    .max(160, "Nome completo muito longo."),
  parliamentaryName: z
    .string()
    .trim()
    .min(2, "Informe o nome parlamentar para o Telão/Portal.")
    .max(120, "Nome parlamentar muito longo."),
  party: z.string().trim().max(40).optional().nullable(),
  seatNumber: z
    .number()
    .int("Nº da cadeira deve ser inteiro.")
    .min(1, "Nº da cadeira mínimo é 1.")
    .max(100, "Nº da cadeira máximo é 100.")
    .optional()
    .nullable(),
  birthDate: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data de nascimento inválida.")
    .optional()
    .nullable(),
  joinedOn: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data de posse inválida.")
    .optional()
    .nullable(),
  mandateStatus: z
    .enum(["titular", "suplente_exercicio", "licenciado", "afastado", "extinto"])
    .default("titular"),
  isVotingActive: z.boolean().default(true),
  replacedCouncilorId: z.string().uuid().optional().nullable(),
  statusReason: z.string().trim().max(400).optional().nullable(),
  avatarUrl: z.string().trim().max(1000).optional().nullable(),
  registrationNumber: z
    .string()
    .trim()
    .max(60, "Matrícula excede 60 caracteres.")
    .optional()
    .nullable(),
  cpf: z
    .string()
    .trim()
    .refine((v) => !v || isValidBrazilianCpf(v), "CPF inválido. Verifique os dígitos.")
    .transform((v) => (v ? stripCpfDigits(v) : ""))
    .optional()
    .nullable(),
  hideCpfLgpd: z.boolean().default(true),
  phone: z
    .string()
    .trim()
    .refine((v) => !v || PHONE_REGEX.test(v), "Telefone institucional inválido.")
    .optional()
    .nullable(),
  institutionalEmail: z
    .string()
    .trim()
    .refine((v) => !v || EMAIL_REGEX.test(v), "E-mail institucional inválido.")
    .optional()
    .nullable(),
  officeRoom: z.string().trim().max(100).optional().nullable(),
  bio: z.string().trim().max(1200).optional().nullable(),
  socialLinks: z
    .object({
      instagram: z.string().trim().max(255).optional(),
      facebook: z.string().trim().max(255).optional(),
      youtube: z.string().trim().max(255).optional(),
      website: z.string().trim().max(255).optional(),
    })
    .optional()
    .nullable(),
  email: z
    .string()
    .trim()
    .refine((v) => !v || EMAIL_REGEX.test(v), "E-mail de login inválido.")
    .optional()
    .nullable(),
  password: z
    .string()
    .trim()
    .refine((v) => !v || v.length >= 8, "Senha inicial deve ter pelo menos 8 caracteres.")
    .optional()
    .nullable(),
  cabinetMode: z.enum(["none", "link_existing", "create_new"]).default("none"),
  cabinetOrganizationId: z.string().uuid().optional().nullable(),
  newCabinetName: z.string().trim().max(160).optional().nullable(),
  newCabinetSlug: z.string().trim().max(80).optional().nullable(),
  newCabinetPlanKey: z.enum(["basic", "pro", "premium"]).default("pro"),
  newCabinetPortalEnabled: z.boolean().default(true),
});

export const councilorUpdateSchema = z.object({
  fullName: z.string().trim().min(3).max(160).optional(),
  parliamentaryName: z.string().trim().min(2).max(120).optional(),
  party: z.string().trim().max(40).optional().nullable(),
  seatNumber: z.number().int().min(1).max(100).optional().nullable(),
  birthDate: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data de nascimento inválida.")
    .optional()
    .nullable(),
  endedOn: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data de encerramento inválida.")
    .optional()
    .nullable(),
  mandateStatus: z
    .enum(["titular", "suplente_exercicio", "licenciado", "afastado", "extinto"])
    .optional(),
  isVotingActive: z.boolean().optional(),
  replacedCouncilorId: z.string().uuid().optional().nullable(),
  statusReason: z.string().trim().max(400).optional().nullable(),
  avatarUrl: z.string().trim().max(1000).optional().nullable(),
  registrationNumber: z.string().trim().max(60).optional().nullable(),
  cpf: z
    .string()
    .trim()
    .refine((v) => !v || isValidBrazilianCpf(v), "CPF inválido. Verifique os dígitos.")
    .transform((v) => (v ? stripCpfDigits(v) : ""))
    .optional()
    .nullable(),
  hideCpfLgpd: z.boolean().optional(),
  phone: z
    .string()
    .trim()
    .refine((v) => !v || PHONE_REGEX.test(v), "Telefone inválido.")
    .optional()
    .nullable(),
  institutionalEmail: z
    .string()
    .trim()
    .refine((v) => !v || EMAIL_REGEX.test(v), "E-mail institucional inválido.")
    .optional()
    .nullable(),
  loginEmail: z
    .string()
    .trim()
    .refine((v) => !v || EMAIL_REGEX.test(v), "E-mail de login inválido.")
    .optional()
    .nullable(),
  cabinetOrganizationId: z.string().uuid().optional().nullable(),
  officeRoom: z.string().trim().max(100).optional().nullable(),
  bio: z.string().trim().max(1200).optional().nullable(),
  socialLinks: z
    .object({
      instagram: z.string().trim().max(255).optional(),
      facebook: z.string().trim().max(255).optional(),
      youtube: z.string().trim().max(255).optional(),
      website: z.string().trim().max(255).optional(),
    })
    .optional()
    .nullable(),
  newPassword: z
    .string()
    .trim()
    .refine((v) => !v || v.length >= 8, "Nova senha deve ter pelo menos 8 caracteres.")
    .optional()
    .nullable(),
});

const UUID_STRING = z.string().trim().uuid();

export const plenarySessionCreateSchema = z.object({
  sessionType: z.enum([
    "ordinaria",
    "extraordinaria",
    "solene",
    "preparatoria_posse",
    "eleicao_mesa",
    "secreta",
  ]),
  sessionNumber: z.coerce.number().int().min(1).max(9999),
  sessionYear: z.coerce.number().int().min(2000).max(2100),
  title: z.string().trim().min(3, "Informe o título da sessão plenária (mín. 3 caracteres).").max(220),
  scheduledFor: z.string().trim().min(10, "Informe a data/hora prevista da sessão.").max(64),
  convocationNoticeDate: z.string().trim().max(64).optional().nullable(),
  convocationSource: z
    .enum(["regimental", "prefeito", "presidente", "terco_vereadores"])
    .optional()
    .nullable(),
  convocationMeetingLimit: z.coerce.number().int().min(1).max(30).optional().nullable(),
  includeVice2: z.boolean().optional(),
  targetBiennium: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(4000).optional().nullable(),
  initialAgendaItemIds: z.array(UUID_STRING).max(40).optional(),
  presetId: UUID_STRING.optional().nullable(),
});

export const plenarySessionEditSchema = z.object({
  sessionType: z
    .enum(["ordinaria", "extraordinaria", "solene", "preparatoria_posse", "eleicao_mesa", "secreta"])
    .optional(),
  sessionNumber: z.coerce.number().int().min(1).max(9999).optional(),
  sessionYear: z.coerce.number().int().min(2000).max(2100).optional(),
  title: z.string().trim().min(3, "Informe o título da sessão (mín. 3 caracteres).").max(220).optional(),
  scheduledFor: z.string().trim().min(10, "Informe a data/hora prevista.").max(64).optional(),
  convocationNoticeDate: z.string().trim().max(64).optional().nullable(),
  convocationSource: z
    .enum(["regimental", "prefeito", "presidente", "terco_vereadores"])
    .optional()
    .nullable(),
  convocationMeetingLimit: z.coerce.number().int().min(1).max(30).optional().nullable(),
  presidingCouncilorId: UUID_STRING.optional().nullable(),
  notes: z.string().trim().max(4000).optional().nullable(),
  sessionSummary: z.string().trim().max(20000).optional().nullable(),
  approvedDecisionsSummary: z.string().trim().max(20000).optional().nullable(),
});

export const plenaryAgendaItemSchema = z.object({
  legislativeItemId: UUID_STRING.optional().nullable(),
  parentAgendaItemId: UUID_STRING.optional().nullable(),
  phase: z
    .enum(["pequeno_expediente", "ordem_do_dia", "grande_expediente", "eleicao_mesa"])
    .optional(),
  itemKind: z.enum([
    "propositura",
    "emenda",
    "substitutivo",
    "requerimento_incidental",
    "veto",
    "redacao_final",
    "ata",
    "eleicao_cargo",
  ]),
  codeLabel: z.string().trim().min(1, "Informe o código/número da matéria.").max(80),
  title: z.string().trim().min(3, "Informe o título da matéria na pauta.").max(260),
  summary: z.string().trim().max(3000).default(""),
  authorName: z.string().trim().max(160).optional().nullable(),
  authorCouncilorId: UUID_STRING.optional().nullable(),
  originalText: z.string().trim().max(40000).optional().nullable(),
  proposedText: z.string().trim().max(40000).optional().nullable(),
  commissionOpinions: z.array(z.any()).max(20).optional(),
  quorumRule: z.enum(["maioria_simples", "maioria_absoluta", "dois_tercos"]),
  votingMode: z.enum(["nominal", "simbolica", "secreta"]),
  turnNumber: z.union([z.literal(1), z.literal(2)]).optional(),
});

export const plenaryAttendanceInputSchema = z.object({
  councilorId: UUID_STRING.optional().nullable(),
  status: z.enum(["presente", "ausente", "licenciado", "impedido"]),
  arrivalPhase: z
    .enum(["chamada_inicial", "pequeno_expediente", "ordem_do_dia", "apos_tolerancia"])
    .optional(),
  via: z.enum(["terminal", "mesa", "pin", "portal"]).optional(),
  pin: z.string().trim().max(12).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const plenaryVoteInputSchema = z.object({
  choice: z.enum(["sim", "nao", "abstencao", "impedido"]).optional(),
  candidateId: z.union([UUID_STRING, z.literal("branco")]).optional().nullable(),
  asTiebreak: z.boolean().optional(),
  councilorIdOverride: UUID_STRING.optional().nullable(),
  pin: z.string().trim().max(12).optional().nullable(),
});

export const plenaryAgendaItemEditSchema = plenaryAgendaItemSchema.partial().extend({
  discussionSummary: z.string().trim().max(15000).optional().nullable(),
  approvedAmendmentsSummary: z.string().trim().max(15000).optional().nullable(),
  deliberationOutcomeText: z.string().trim().max(15000).optional().nullable(),
});

export const plenaryDiscussionNoteSchema = z.object({
  agendaItemId: UUID_STRING.optional().nullable(),
  speakerId: UUID_STRING.optional().nullable(),
  councilorId: UUID_STRING.optional().nullable(),
  speakerName: z.string().trim().max(160).optional().nullable(),
  noteType: z.enum([
    "debate_geral",
    "questao_ordem",
    "encaminhamento",
    "emenda_verbal",
    "aparte",
    "declaracao_voto",
    "decisao_mesa",
    "resumo_tribuna",
    "aprovacao_deliberacao",
  ]),
  title: z.string().trim().max(220).optional().nullable(),
  content: z.string().trim().min(3, "Registre o conteúdo da discussão ou encaminhamento.").max(20000),
  isApprovedResolution: z.boolean().optional(),
});

export const plenaryDisplayPresetSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do preset.").max(100),
  description: z.string().trim().max(400).optional().nullable(),
  panelLayout: z.enum(["classico", "led_almg"]),
  panelConfig: z.record(z.string(), z.unknown()).optional(),
  isDefault: z.boolean().optional(),
});

export const plenarySpeakerInputSchema = z.object({
  speakerId: UUID_STRING.optional().nullable(),
  councilorId: UUID_STRING.optional().nullable(),
  speakerName: z.string().trim().max(160).optional().nullable(),
  speechKind: z
    .enum([
      "grande_expediente",
      "questao_de_ordem",
      "discussao_geral",
      "discussao_especial",
      "aparte",
      "explicacao_pessoal",
    ])
    .optional(),
  allocatedSeconds: z.number().int().min(30).max(3600).optional(),
  topic: z.string().trim().max(500).optional().nullable(),
  speechSummary: z.string().trim().max(15000).optional().nullable(),
  highlights: z.string().trim().max(5000).optional().nullable(),
});

export const officialBookEntrySchema = z.object({
  bookCode: z.enum([
    "book_1_atas_plenario",
    "book_2_atas_comissoes",
    "book_3_leis_decretos_resolucoes",
    "book_4_autografos_sancao",
    "book_5_leis_promulgadas",
    "book_6_atos_mesa_presidencia",
    "book_7_termos_posse",
    "book_8_contratos",
    "book_9_precedentes_regimentais",
  ]),
  title: z.string().trim().min(3, "Preencha o título (mín. 3 caracteres).").max(240),
  summary: z.string().trim().max(1000).default(""),
  fullContent: z.string().trim().min(5, "Preencha o teor integral do registro oficial.").max(100000),
  legalBasis: z.string().trim().max(240).optional().nullable(),
  recordedOn: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data de escrituração inválida.")
    .optional()
    .nullable(),
  status: z.enum(["draft", "signed", "promulgated", "archived"]).optional(),
});

export const normConsolidationSchema = z.object({
  normCode: z.enum(["LOM", "RI"]),
  amendingNormTitle: z.string().trim().min(3, "Informe a norma alteradora.").max(240),
  effectiveDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data de vigência inválida (YYYY-MM-DD)."),
  sourceText: z.string().trim().min(10, "Informe o texto promulgado (mín. 10 caracteres).").max(100000),
  sessionId: UUID_STRING.optional().nullable(),
  legislativeItemId: UUID_STRING.optional().nullable(),
});

export const normAmendmentSchema = z.object({
  normNodeId: UUID_STRING,
  changeKind: z.enum(["redacao_dada", "inclusao", "revogacao", "suspensao_adi", "renumeracao"]),
  amendingNormTitle: z.string().trim().min(3, "Informe a norma alteradora.").max(240),
  effectiveDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data de vigência inválida."),
  changeSummary: z.string().trim().min(3, "Informe o resumo do que foi alterado.").max(1200),
  newText: z.string().trim().max(40000).optional().nullable(),
  sourceLegislativeItemId: UUID_STRING.optional().nullable(),
});

export const normArticleCreateSchema = z.object({
  normDocumentId: UUID_STRING,
  parentId: UUID_STRING.optional().nullable(),
  codeLabel: z.string().trim().min(3, "Preencha o código do artigo.").max(80),
  heading: z.string().trim().max(240).optional().nullable(),
  textContent: z.string().trim().min(5, "Preencha o texto do artigo.").max(40000),
  amendingNormTitle: z.string().trim().min(3, "Informe a norma criadora.").max(240),
  effectiveDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data de vigência inválida."),
  changeSummary: z.string().trim().min(3, "Informe o resumo da inclusão.").max(1200),
});


