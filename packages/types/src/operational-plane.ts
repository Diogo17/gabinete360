// ============================================================================
// @gabinete360/types - Operational Plane (Cabinet Workspace Portal)
// ============================================================================

import { UUID, ISODateString } from './common';

export type UserRole =
  | 'parliamentarian'
  | 'chief_of_staff'
  | 'staff'
  | 'owner'
  | 'admin'
  | 'advisor'
  | 'assistant'
  | 'attendant'
  | 'intern'
  | 'citizen'
  | 'president'
  | 'mesa_secretary'
  | 'session_operator'
  | 'councilor'
  | 'councilor_advisor'
  | 'legislative_clerk'
  | 'legal_counsel';
export type MembershipStatus = 'invited' | 'active' | 'suspended' | 'revoked';

export interface UserProfile {
  user_id: UUID;
  display_name: string;
  avatar_path?: string | null;
  phone?: string | null;
  locale: string;
  role_title?: string;
  institutional_role?: string | null;
}

export interface Organization {
  id: UUID;
  platform_tenant_id: UUID;
  parent_chamber_org_id?: UUID | null;
  name: string;
  slug: string;
  kind: 'individual' | 'chamber';
  status: 'active' | 'read_only' | 'suspended' | 'closing' | 'archived';
  parliamentarian_name?: string | null;
  municipality?: string | null;
  state?: string | null;
  avatar_url?: string | null;
  description?: string | null;
  agenda_sync_url?: string | null;
  created_at: ISODateString;
}

export interface ParliamentaryProfile {
  id: UUID;
  organization_id: UUID;
  default_workspace_id?: UUID | null;
  portal_slug?: string | null;
  cabinet_name?: string | null;
  jurisdiction: 'municipal' | 'state' | 'federal';
  institution_type: 'city_council' | 'state_assembly' | 'house' | 'senate';
  parliamentary_role: 'vereador' | 'deputado_estadual' | 'deputado_federal' | 'senador';
  legislator_name: string;
  full_name?: string | null;
  party?: string | null;
  state: string;
  municipality?: string | null;
  district?: string | null;
  legislature_number?: string | null;
  term_start?: string | null;
  term_end?: string | null;
  office_address?: string | null;
  official_email?: string | null;
  official_phone?: string | null;
  official_site?: string | null;
  logo_url?: string | null;
  avatar_url?: string | null;
  bio_headline?: string | null;
  biography?: string | null;
  highlights?: string[];
  chamber_name?: string | null;
  chamber_address?: string | null;
  chamber_cep?: string | null;
  portal_enabled?: boolean;
  portal_cta_label?: string | null;
  neighborhood_placeholder?: string | null;
  status: 'active' | 'inactive';
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface Workspace {
  id: UUID;
  organization_id: UUID;
  name: string;
  kind: string;
  status: 'active' | 'inactive';
  created_at: ISODateString;
}

export interface Department {
  id: UUID;
  organization_id: UUID;
  workspace_id?: UUID | null;
  name: string;
  kind: string;
  status: 'active' | 'inactive';
  created_at: ISODateString;
}

export interface Membership {
  id: UUID;
  organization_id: UUID;
  user_id: UUID;
  role: UserRole;
  status: MembershipStatus;
  joined_at?: ISODateString | null;
  created_at: ISODateString;
  profile?: UserProfile;
}

// ----------------------------------------------------------------------------
// CRM CITIZEN
// ----------------------------------------------------------------------------
export type PreferredChannel = 'email' | 'phone' | 'in_person' | 'portal';
export type CitizenStatus = 'active' | 'inactive' | 'blocked';

export interface Citizen {
  id: UUID;
  organization_id: UUID;
  name: string;
  cpf?: string | null;
  email?: string | null;
  phone?: string | null;
  birth_date?: string | null;
  gender?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  state?: string | null;
  address_line?: string | null;
  preferred_channel: PreferredChannel;
  tags: string[];
  notes?: string | null;
  status: CitizenStatus;
  demands_count?: number;
  created_by?: UUID | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

// ----------------------------------------------------------------------------
// DEMANDS
// ----------------------------------------------------------------------------
export type DemandStatus =
  | 'received'
  | 'triage'
  | 'in_progress'
  | 'waiting'
  | 'resolved'
  | 'closed';

export type DemandPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface DemandCategory {
  id: UUID;
  organization_id?: UUID | null;
  name: string;
  category_key: string;
  icon?: string | null;
  color?: string | null;
  is_active: boolean;
  created_at?: ISODateString;
}

export interface Demand {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  citizen_id?: UUID | null;
  category_id?: UUID | null;
  protocol?: string | null;
  title: string;
  description?: string | null;
  status: DemandStatus;
  priority: DemandPriority;
  classification: 'public' | 'internal' | 'confidential';
  location_text?: string | null;
  created_by: UUID;
  created_at: ISODateString;
  updated_at: ISODateString;
  // Relationships
  citizen?: Citizen | null;
  category?: DemandCategory | null;
  assignments?: DemandAssignment[];
  events?: DemandEvent[];
}

export interface DemandAssignment {
  id: UUID;
  organization_id: UUID;
  demand_id: UUID;
  membership_id: UUID;
  assigned_by: UUID;
  assigned_at: ISODateString;
  ended_at?: ISODateString | null;
  notes?: string | null;
  membership?: Membership;
}

export interface DemandEvent {
  id: UUID;
  organization_id: UUID;
  demand_id: UUID;
  event_type:
    | 'created'
    | 'status_changed'
    | 'assigned'
    | 'comment_added'
    | 'forwarded'
    | 'responded'
    | 'closed'
    | 'reopened';
  from_status?: string | null;
  to_status?: string | null;
  note?: string | null;
  metadata: Record<string, unknown>;
  actor_user_id: UUID;
  actor_name?: string;
  created_at: ISODateString;
}

export interface DemandAttachment {
  id: UUID;
  organization_id: UUID;
  demand_id: UUID;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  classification: 'public' | 'internal' | 'confidential';
  uploaded_by: UUID;
  created_at: ISODateString;
}

// ----------------------------------------------------------------------------
// AGENDA
// ----------------------------------------------------------------------------
export type AgendaEventType = 'meeting' | 'session' | 'hearing' | 'visit' | 'event' | 'other';
export type AgendaStatus = 'scheduled' | 'confirmed' | 'cancelled' | 'completed';

export interface AgendaEvent {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  title: string;
  description?: string | null;
  starts_at: ISODateString;
  ends_at: ISODateString;
  location?: string | null;
  event_type: AgendaEventType;
  visibility: 'public' | 'internal' | 'confidential';
  status: AgendaStatus;
  created_by: UUID;
  created_at: ISODateString;
  updated_at: ISODateString;
}

// ----------------------------------------------------------------------------
// LEGISLATIVE ITEMS
// ----------------------------------------------------------------------------
export type DocumentFamily =
  | 'propositura'
  | 'despacho_comissao'
  | 'ato_administrativo'
  | 'expediente_externo';

export type LegislativeType =
  | 'bill_project'
  | 'motion'
  | 'indication'
  | 'requirement'
  | 'amendment'
  | 'decree'
  | 'resolution'
  | 'pelom'
  | 'bill_complementary'
  | 'bill_ordinary'
  | 'amendment_law'
  | 'concession_act'
  | 'chamber_org_act'
  | 'public_utility'
  | 'honorary_citizenship'
  | 'substitute'
  | 'subamendment'
  | 'popular_initiative'
  | 'info_request'
  | 'official_letter'
  | 'dispatch'
  | 'committee_opinion'
  | 'autograph'
  | 'veto_message'
  | 'ordinance'
  | 'service_order'
  | 'contract_agreement'
  | 'certificate'
  | 'minutes';

export type QuorumRule = 'maioria_simples' | 'maioria_absoluta' | 'dois_tercos';

export type LegislativeStatus =
  | 'draft'
  | 'generated'
  | 'needs_review'
  | 'reviewed'
  | 'approved'
  | 'ready_to_sign'
  | 'signed'
  | 'exported'
  | 'protocol_pending'
  | 'protocol_submitted'
  | 'protocol_confirmed'
  | 'in_commission'
  | 'floor_vote'
  | 'rejected'
  | 'sanctioned'
  | 'vetoed'
  | 'promulgated'
  | 'returned'
  | 'archived'
  | 'cancelled';

export interface LegislativeItem {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  type: LegislativeType;
  document_family?: DocumentFamily;
  quorum_rule?: QuorumRule | null;
  turns_required?: 1 | 2;
  author_councilor_id?: UUID | null;
  chamber_organization_id?: UUID | null;
  source_pdf_bucket?: string | null;
  source_pdf_path?: string | null;
  source_pdf_hash?: string | null;
  ai_summary?: string | null;
  ai_extracted_metadata?: Record<string, unknown>;
  number: string;
  year: number;
  title: string;
  summary: string;
  status: LegislativeStatus;
  protocol_date?: string | null;
  protocol_number?: string | null;
  official_source_url?: string | null;
  authorship?: string | null;
  content?: string | null;
  is_public?: boolean;
  is_featured?: boolean;
  created_by: UUID;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface DocumentChecklistItem {
  id: UUID;
  organization_id: UUID;
  legislative_item_id: UUID;
  item_key: string;
  label: string;
  legal_basis?: string | null;
  is_required: boolean;
  is_satisfied: boolean;
  attachment_bucket?: string | null;
  attachment_path?: string | null;
  notes?: string | null;
  verified_by?: UUID | null;
  verified_at?: ISODateString | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

// ----------------------------------------------------------------------------
// CHAMBER GOVERNANCE (Legislatura, Vereadores & Mesa Diretora)
// ----------------------------------------------------------------------------
export type ChamberMandateStatus =
  | 'titular'
  | 'suplente_exercicio'
  | 'licenciado'
  | 'afastado'
  | 'extinto';

export type ChamberMesaRole =
  | 'presidente'
  | 'vice_presidente_1'
  | 'vice_presidente_2'
  | 'secretario_1'
  | 'secretario_2'
  | 'secretario_3'
  | 'tesoureiro'
  | 'procurador_mesa';

export interface ChamberMesaRoleConfig {
  key: ChamberMesaRole;
  label: string;
  active: boolean;
  sort_order: number;
  required?: boolean;
}

export interface ChamberDeadlineRuleConfig {
  id: string;
  title: string;
  days: number;
  basis?: string;
  category?: string;
  description?: string;
}

export interface ChamberGovernanceConfig {
  organization_id: UUID;
  jurisdiction_key: string;
  mesa_roles_config: ChamberMesaRoleConfig[];
  mesa_term_years: 1 | 2;
  allow_mesa_reelection: boolean;
  lom_citation_label: string;
  ri_citation_label: string;
  permanent_commissions: string[];
  districts_regions: string[];
  deadline_rules: ChamberDeadlineRuleConfig[];
  speech_presets?: Record<string, { label?: string; seconds?: number; basis?: string }>;
  fiscal_rcl_by_year?: Record<string, number>;
  updated_by?: UUID | null;
}

export type ChamberMesaTermStatus = 'scheduled' | 'active' | 'ended' | 'interrupted';

export interface ChamberLegislature {
  id: UUID;
  chamber_organization_id: UUID;
  workspace_id?: UUID | null;
  name: string;
  starts_on: string;
  ends_on: string;
  total_seats: number;
  status: 'planned' | 'active' | 'archived';
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface ChamberCouncilorSocialLinks {
  instagram?: string;
  facebook?: string;
  youtube?: string;
  website?: string;
}

export interface ChamberCouncilor {
  id: UUID;
  chamber_organization_id: UUID;
  legislature_id: UUID;
  cabinet_organization_id?: UUID | null;
  chamber_workspace_id?: UUID | null;
  user_id?: UUID | null;
  seat_number?: number | null;
  full_name: string;
  parliamentary_name: string;
  party?: string | null;
  birth_date?: string | null;
  avatar_url?: string | null;
  registration_number?: string | null;
  cpf_masked?: string | null;
  hide_cpf_lgpd?: boolean;
  has_cpf_on_file?: boolean;
  login_email?: string | null;
  phone?: string | null;
  institutional_email?: string | null;
  office_room?: string | null;
  bio?: string | null;
  social_links?: ChamberCouncilorSocialLinks | null;
  replaced_councilor_id?: UUID | null;
  status_reason?: string | null;
  mandate_status: ChamberMandateStatus;
  is_voting_active: boolean;
  joined_on: string;
  ended_on?: string | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface ChamberMesaTerm {
  id: UUID;
  chamber_organization_id: UUID;
  legislature_id: UUID;
  councilor_id: UUID;
  biennium: string;
  mesa_role: ChamberMesaRole;
  starts_on: string;
  ends_on: string;
  status: ChamberMesaTermStatus;
  commands_full_structure: boolean;
  notes?: string | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface ChamberPresidentSnapshot {
  term_id: UUID;
  biennium: string;
  starts_on: string;
  ends_on: string;
  status: ChamberMesaTermStatus;
  commands_full_structure: boolean;
  councilor_id: UUID;
  user_id?: UUID | null;
  parliamentary_name: string;
  full_name: string;
  party?: string | null;
}

export interface ChamberGovernanceContext {
  authorized: boolean;
  has_chamber?: boolean;
  organization_id?: UUID;
  organization_kind?: 'individual' | 'chamber';
  chamber?: {
    id: UUID;
    name: string;
    slug: string;
    municipality?: string | null;
    state?: string | null;
  };
  legislature?: {
    id: UUID;
    name: string;
    starts_on: string;
    ends_on: string;
    total_seats: number;
    registered_councilors: number;
  } | null;
  governance_config?: ChamberGovernanceConfig | null;
  active_president?: ChamberPresidentSnapshot | null;
  scheduled_next_president?: ChamberPresidentSnapshot | null;
  caller_is_active_president?: boolean;
  caller_can_manage_chamber?: boolean;
}

// ----------------------------------------------------------------------------
// DOCUMENT INGESTION (Upload PDF -> Resumo IA -> Estruturação)
// ----------------------------------------------------------------------------
export type DocumentIngestionStatus =
  | 'processing'
  | 'ready_for_review'
  | 'committed'
  | 'failed';

export interface DocumentIngestionSimilarityMatch {
  id: UUID;
  number: string;
  title: string;
  type: string;
  status: string;
  year: number;
  overlapScore: number;
}

export interface DocumentIngestionPayload {
  number?: string;
  year?: number;
  title?: string;
  ementa?: string;
  summary?: string;
  authorship?: string;
  recipient?: string;
  content?: string;
  executive_summary?: string;
  impact_bullets?: string[];
  referenced_laws?: string[];
  recommended_commissions?: string[];
  competency_alerts?: string[];
  missing_attachments?: Array<{
    label: string;
    legal_basis?: string;
    is_required?: boolean;
  }>;
  suggested_dispatch?: string;
  commission_deadline_days?: number;
  quorum_rule?: QuorumRule;
  turns_required?: 1 | 2;
  analysis_mode?: 'gemini_multimodal' | 'fallback_metadata';
}

export interface DocumentIngestionRecord {
  id: UUID;
  organization_id: UUID;
  chamber_organization_id?: UUID | null;
  legislative_item_id?: UUID | null;
  file_name: string;
  file_size_bytes: number;
  mime_type: string;
  storage_bucket: string;
  storage_path: string;
  file_sha256: string;
  ai_model?: string | null;
  status: DocumentIngestionStatus;
  detected_type?: LegislativeType | null;
  detected_family?: DocumentFamily | null;
  ai_summary?: string | null;
  extracted_payload: DocumentIngestionPayload;
  similarity_matches: DocumentIngestionSimilarityMatch[];
  error_message?: string | null;
  created_by: UUID;
  committed_at?: ISODateString | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

// ----------------------------------------------------------------------------
// LIVING CONSOLIDATED NORMS (LOM, Regimento Interno e Leis Locais)
// ----------------------------------------------------------------------------
export type NormCode = 'LOM' | 'RI' | 'LEI' | 'LC' | 'RES' | 'DL' | 'OTHER';
export type NormNodeType =
  | 'titulo'
  | 'capitulo'
  | 'subcapitulo'
  | 'secao'
  | 'subsecao'
  | 'artigo'
  | 'paragrafo'
  | 'inciso'
  | 'alinea';
export type NormNodeStatus = 'vigente' | 'alterado' | 'incluido' | 'revogado' | 'suspenso_adi';
export type NormChangeKind =
  | 'original'
  | 'redacao_dada'
  | 'inclusao'
  | 'revogacao'
  | 'suspensao_adi'
  | 'renumeracao';

export interface NormDocument {
  id: UUID;
  organization_id?: UUID | null;
  jurisdiction_key: string;
  norm_code: NormCode;
  norm_number: string;
  norm_year: number;
  title: string;
  subtitle?: string | null;
  publication_date?: string | null;
  last_consolidated_label?: string | null;
  last_consolidated_at?: string | null;
  source_pdf_bucket?: string | null;
  source_pdf_path?: string | null;
  is_active: boolean;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface NormNodeVersion {
  id: UUID;
  norm_node_id: UUID;
  version_order: number;
  text_content: string;
  change_kind: NormChangeKind;
  amending_norm_title: string;
  amending_article_ref?: string | null;
  effective_date: string;
  change_summary: string;
  source_legislative_item_id?: UUID | null;
  created_by?: UUID | null;
  created_at: ISODateString;
}

export interface NormNode {
  id: UUID;
  norm_document_id: UUID;
  parent_id?: UUID | null;
  node_type: NormNodeType;
  code_label: string;
  heading: string;
  sort_order: number;
  path_breadcrumb: string;
  status: NormNodeStatus;
  consolidated_markup: string;
  clean_text: string;
  topic_tags: string[];
  last_change_date?: string | null;
  last_change_norm?: string | null;
  last_change_summary?: string | null;
  versions?: NormNodeVersion[];
}

// ----------------------------------------------------------------------------
// INSPECTION CASES (Fiscalização)
// ----------------------------------------------------------------------------
export type InspectionStatus =
  | 'draft'
  | 'planned'
  | 'in_progress'
  | 'report_pending'
  | 'referred'
  | 'concluded'
  | 'archived';

export interface InspectionCase {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  case_number: string;
  title: string;
  scope: string;
  target_entity: string;
  location_text?: string | null;
  status: InspectionStatus;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  findings?: string | null;
  action_taken?: string | null;
  opened_at: ISODateString;
  closed_at?: ISODateString | null;
  created_by: UUID;
  created_at: ISODateString;
  updated_at: ISODateString;
}

// ----------------------------------------------------------------------------
// POPULAR PARTICIPATION
// ----------------------------------------------------------------------------
export type ParticipationCategory =
  | 'health'
  | 'education'
  | 'infrastructure'
  | 'security'
  | 'transport'
  | 'culture'
  | 'environment'
  | 'social'
  | 'other';

export type ParticipationStatus =
  | 'submitted'
  | 'in_analysis'
  | 'accepted'
  | 'converted_to_proposal'
  | 'rejected'
  | 'archived';

export interface PopularParticipation {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  citizen_id?: UUID | null;
  title: string;
  description: string;
  category: ParticipationCategory;
  status: ParticipationStatus;
  converted_legislative_id?: UUID | null;
  votes_count: number;
  submitted_at: ISODateString;
  created_at: ISODateString;
  citizen?: Citizen | null;
}

// ----------------------------------------------------------------------------
// REPORTS (Denúncias - Domínio Isolado)
// ----------------------------------------------------------------------------
export type ReportIntakeMode = 'identified' | 'anonymous';
export type ReportStatus = 'received' | 'triage' | 'under_review' | 'referred' | 'closed';

export interface Report {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  protocol_code: string;
  intake_mode: ReportIntakeMode;
  status: ReportStatus;
  restricted_payload: Record<string, unknown>;
  created_at: ISODateString;
}

export interface ReportAccessGrant {
  id: UUID;
  organization_id: UUID;
  report_id: UUID;
  user_id: UUID;
  purpose: string;
  granted_by: UUID;
  granted_at: ISODateString;
  expires_at?: ISODateString | null;
  revoked_at?: ISODateString | null;
}

// ----------------------------------------------------------------------------
// TASKS
// ----------------------------------------------------------------------------
export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Task {
  id: UUID;
  organization_id: UUID;
  workspace_id: UUID;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_at?: ISODateString | null;
  demand_id?: UUID | null;
  created_by: UUID;
  created_at: ISODateString;
  updated_at: ISODateString;
  assignments?: Membership[];
}

// ----------------------------------------------------------------------------
// PLENÁRIO DIGITAL, TELÕES 16:9 & ELEIÇÃO DA MESA DIRETORA (FASE D)
// ----------------------------------------------------------------------------
export type PlenarySessionType =
  | 'ordinaria'
  | 'extraordinaria'
  | 'solene'
  | 'preparatoria_posse'
  | 'eleicao_mesa'
  | 'secreta';

export type PlenarySessionStatus =
  | 'scheduled'
  | 'open'
  | 'in_voting'
  | 'suspended'
  | 'closed'
  | 'cancelled';

export type PlenarySessionPhase =
  | 'pequeno_expediente'
  | 'ordem_do_dia'
  | 'grande_expediente'
  | 'eleicao_mesa'
  | 'encerramento';

export type PlenaryDisplayMode =
  | 'pauta'
  | 'votacao'
  | 'tribuna'
  | 'norma'
  | 'intervalo'
  | 'secreta'
  | 'eleicao_mesa';

export type PlenaryPanelLayout = 'classico' | 'led_almg';

export type PlenaryPresenceColorTheme =
  | 'almg_cyan'
  | 'present_red'
  | 'present_yellow'
  | 'present_green';

export type PlenaryBroadcastSourceType =
  | 'none'
  | 'youtube'
  | 'stream_url'
  | 'local_camera';

export type PlenaryPanelBottomMode = 'pauta' | 'oradores' | 'misto';

export interface PlenaryPanelConfig {
  presence_color_theme?: PlenaryPresenceColorTheme;
  broadcast_source_type?: PlenaryBroadcastSourceType;
  broadcast_url?: string | null;
  ticker_custom_text?: string | null;
  bottom_panel_mode?: PlenaryPanelBottomMode;
  show_party_column?: boolean;
}

export type PlenaryAttendanceStatus = 'presente' | 'ausente' | 'licenciado' | 'impedido';

export type PlenaryAgendaItemKind =
  | 'propositura'
  | 'emenda'
  | 'substitutivo'
  | 'requerimento_incidental'
  | 'veto'
  | 'redacao_final'
  | 'ata'
  | 'eleicao_cargo';

export type PlenaryVotingMode = 'nominal' | 'simbolica' | 'secreta';

export type PlenaryVotingStatus =
  | 'pending'
  | 'in_discussion'
  | 'voting_open'
  | 'awaiting_tiebreak'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'deferred_vista';

export type PlenaryVoteChoice = 'sim' | 'nao' | 'abstencao' | 'impedido';

export type PlenarySpeechKind =
  | 'grande_expediente'
  | 'questao_de_ordem'
  | 'discussao_geral'
  | 'discussao_especial'
  | 'aparte'
  | 'explicacao_pessoal';

export interface PlenaryPrePosseCheck {
  diploma_ok?: boolean;
  diploma_ref?: string;
  assets_declared?: boolean;
  assets_ref?: string;
  party_leader_indicated?: boolean;
  leader_name?: string;
  oath_taken?: boolean;
}

export interface PlenaryElectionConfig {
  target_biennium?: string;
  include_vice_2?: boolean;
  enabled_roles?: ChamberMesaRole[];
  pre_posse_checks?: Record<string, PlenaryPrePosseCheck>;
  roll_call_open?: boolean;
  roll_call_started_at?: ISODateString | null;
}

export interface PlenaryCommissionOpinion {
  commission: string;
  status: 'favoravel' | 'contrario' | 'com_emendas' | 'pendente';
  summary?: string;
  date?: string;
}

export interface PlenarySession {
  id: UUID;
  chamber_organization_id: UUID;
  legislature_id: UUID;
  workspace_id?: UUID | null;
  session_type: PlenarySessionType;
  session_number: number;
  session_year: number;
  title: string;
  status: PlenarySessionStatus;
  current_phase: PlenarySessionPhase;
  is_secret_session: boolean;
  scheduled_for: ISODateString;
  opened_at?: ISODateString | null;
  closed_at?: ISODateString | null;
  convocation_notice_date?: string | null;
  convocation_source?: 'regimental' | 'prefeito' | 'presidente' | 'terco_vereadores' | null;
  convocation_meeting_limit?: number | null;
  attendance_pin: string;
  display_access_token: string;
  display_mode: PlenaryDisplayMode;
  active_agenda_item_id?: UUID | null;
  active_speaker_id?: UUID | null;
  projected_norm_node_id?: UUID | null;
  timer_label: string;
  timer_duration_seconds: number;
  timer_running: boolean;
  timer_started_at?: ISODateString | null;
  timer_elapsed_seconds: number;
  extension_minutes: number;
  presiding_councilor_id?: UUID | null;
  show_councilor_photos?: boolean;
  show_presence_pin_on_display?: boolean;
  require_live_pin_to_vote?: boolean;
  attendance_pin_rotated_at?: ISODateString | null;
  allowed_network_ip?: string | null;
  panel_layout?: PlenaryPanelLayout;
  panel_config?: PlenaryPanelConfig | null;
  election_config: PlenaryElectionConfig;
  notes?: string | null;
  session_summary?: string | null;
  approved_decisions_summary?: string | null;
  final_report_json?: Record<string, unknown> | null;
  created_by?: UUID | null;
  updated_by?: UUID | null;
  deleted_at?: ISODateString | null;
  deleted_by?: UUID | null;
  delete_reason?: string | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface PlenaryAttendance {
  id: UUID;
  session_id: UUID;
  chamber_organization_id: UUID;
  councilor_id: UUID;
  status: PlenaryAttendanceStatus;
  arrival_phase?: 'chamada_inicial' | 'pequeno_expediente' | 'ordem_do_dia' | 'apos_tolerancia' | null;
  checked_in_at?: ISODateString | null;
  checked_in_via?: 'terminal' | 'mesa' | 'pin' | 'portal' | null;
  live_pin_verified_at?: ISODateString | null;
  verified_pin_snapshot?: string | null;
  verified_ip?: string | null;
  verified_device_label?: string | null;
  notes?: string | null;
  updated_at: ISODateString;
}

export interface PlenaryAgendaItem {
  id: UUID;
  session_id: UUID;
  chamber_organization_id: UUID;
  legislative_item_id?: UUID | null;
  parent_agenda_item_id?: UUID | null;
  order_index: number;
  phase: Exclude<PlenarySessionPhase, 'encerramento'>;
  item_kind: PlenaryAgendaItemKind;
  code_label: string;
  title: string;
  summary: string;
  author_name?: string | null;
  author_councilor_id?: UUID | null;
  original_text?: string | null;
  proposed_text?: string | null;
  commission_opinions: PlenaryCommissionOpinion[];
  quorum_rule: QuorumRule;
  voting_mode: PlenaryVotingMode;
  turn_number: 1 | 2;
  symbolic_verification_count: number;
  voting_status: PlenaryVotingStatus;
  votes_yes: number;
  votes_no: number;
  votes_abstain: number;
  votes_blocked: number;
  result_notes?: string | null;
  discussion_summary?: string | null;
  approved_amendments_summary?: string | null;
  deliberation_outcome_text?: string | null;
  voted_content_snapshot?: string | null;
  voted_rollup_json?: Array<{
    councilor_id: UUID;
    parliamentary_name: string;
    party?: string | null;
    seat_number?: number | null;
    choice: PlenaryVoteChoice;
    is_tiebreak_vote?: boolean;
    receipt_hash?: string;
    cast_at?: ISODateString;
  }> | null;
  opened_at?: ISODateString | null;
  closed_at?: ISODateString | null;
  updated_by?: UUID | null;
  deleted_at?: ISODateString | null;
  deleted_by?: UUID | null;
  delete_reason?: string | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface PlenaryVote {
  id: UUID;
  agenda_item_id: UUID;
  session_id: UUID;
  chamber_organization_id: UUID;
  councilor_id: UUID;
  choice: PlenaryVoteChoice;
  is_tiebreak_vote: boolean;
  receipt_hash: string;
  councilor_name_snapshot?: string | null;
  party_snapshot?: string | null;
  seat_number_snapshot?: number | null;
  cast_at: ISODateString;
}

export interface PlenarySecretReceipt {
  id: UUID;
  agenda_item_id: UUID;
  session_id: UUID;
  chamber_organization_id: UUID;
  councilor_id: UUID;
  receipt_hash: string;
  cast_at: ISODateString;
}

export interface PlenarySpeaker {
  id: UUID;
  session_id: UUID;
  chamber_organization_id: UUID;
  councilor_id?: UUID | null;
  speaker_name: string;
  speech_kind: PlenarySpeechKind;
  allocated_seconds: number;
  status: 'queued' | 'speaking' | 'completed' | 'cancelled';
  topic?: string | null;
  speech_summary?: string | null;
  highlights?: string | null;
  order_index: number;
  started_at?: ISODateString | null;
  ended_at?: ISODateString | null;
  updated_by?: UUID | null;
  deleted_at?: ISODateString | null;
  deleted_by?: UUID | null;
  delete_reason?: string | null;
}

export type PlenaryDiscussionNoteType =
  | 'debate_geral'
  | 'questao_ordem'
  | 'encaminhamento'
  | 'emenda_verbal'
  | 'aparte'
  | 'declaracao_voto'
  | 'decisao_mesa'
  | 'resumo_tribuna'
  | 'aprovacao_deliberacao';

export interface PlenaryDiscussionNote {
  id: UUID;
  session_id: UUID;
  chamber_organization_id: UUID;
  agenda_item_id?: UUID | null;
  speaker_id?: UUID | null;
  councilor_id?: UUID | null;
  speaker_name?: string | null;
  note_type: PlenaryDiscussionNoteType;
  title?: string | null;
  content: string;
  is_approved_resolution: boolean;
  recorded_by?: UUID | null;
  updated_by?: UUID | null;
  deleted_at?: ISODateString | null;
  deleted_by?: UUID | null;
  delete_reason?: string | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface PlenaryDisplayPreset {
  id: UUID;
  chamber_organization_id: UUID;
  name: string;
  description?: string | null;
  panel_layout: PlenaryPanelLayout;
  panel_config: PlenaryPanelConfig;
  is_default: boolean;
  created_by?: UUID | null;
  updated_by?: UUID | null;
  deleted_at?: ISODateString | null;
  deleted_by?: UUID | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export type LegislativeHistoryEntityType =
  | 'plenary_session'
  | 'plenary_agenda_item'
  | 'plenary_attendance'
  | 'plenary_vote'
  | 'plenary_speaker'
  | 'plenary_discussion_note'
  | 'plenary_mesa_candidate'
  | 'plenary_display'
  | 'plenary_display_preset'
  | 'legislative_item'
  | 'amendment'
  | 'protocol'
  | 'recipient'
  | 'deadline'
  | 'book_entry'
  | 'norm_consolidation_proposal'
  | 'norm_document'
  | 'norm_node'
  | 'councilor'
  | 'mesa_term'
  | 'legislature'
  | 'governance_config'
  | 'pdf_ingestion';

export type LegislativeHistoryAction =
  | 'created'
  | 'updated'
  | 'soft_deleted'
  | 'restored'
  | 'hard_deleted'
  | 'status_changed'
  | 'discussion_recorded'
  | 'vote_cast'
  | 'vote_reset'
  | 'vote_rectified'
  | 'display_updated'
  | 'norm_projected'
  | 'book_recorded'
  | 'book_rectified'
  | 'signed'
  | 'cancelled'
  | 'reordered'
  | 'consolidated';

export interface LegislativeHistoryEvent {
  id: UUID;
  chamber_organization_id: UUID;
  organization_id: UUID;
  session_id?: UUID | null;
  entity_type: LegislativeHistoryEntityType;
  entity_id: UUID;
  entity_label?: string | null;
  action: LegislativeHistoryAction;
  summary: string;
  reason?: string | null;
  before_snapshot?: Record<string, unknown> | null;
  after_snapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  actor_user_id?: UUID | null;
  actor_name?: string | null;
  actor_role?: string | null;
  actor_ip?: string | null;
  created_at: ISODateString;
}

export interface PlenaryMesaCandidate {
  id: UUID;
  session_id: UUID;
  agenda_item_id?: UUID | null;
  chamber_organization_id: UUID;
  biennium: string;
  mesa_role: ChamberMesaRole;
  round_number: 1 | 2;
  councilor_id: UUID;
  is_eligible: boolean;
  ineligibility_reason?: string | null;
  votes_received: number;
  is_winner: boolean;
  tiebreak_by_age: boolean;
}

// ----------------------------------------------------------------------------
// LIVROS OFICIAIS, AUTÓGRAFOS & CONSOLIDAÇÃO PÓS-PLENÁRIO (FASE E)
// ----------------------------------------------------------------------------
export type ChamberBookCode =
  | 'book_1_atas_plenario'
  | 'book_2_atas_comissoes'
  | 'book_3_leis_decretos_resolucoes'
  | 'book_4_autografos_sancao'
  | 'book_5_leis_promulgadas'
  | 'book_6_atos_mesa_presidencia'
  | 'book_7_termos_posse'
  | 'book_8_contratos'
  | 'book_9_precedentes_regimentais';

export interface ChamberOfficialBook {
  id: UUID;
  chamber_organization_id: UUID;
  book_code: ChamberBookCode;
  book_number: number;
  title: string;
  legal_basis: string;
  description: string;
  opened_on: string;
  is_active: boolean;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface ChamberBookEntry {
  id: UUID;
  chamber_organization_id: UUID;
  book_id: UUID;
  book_code: ChamberBookCode;
  entry_year: number;
  entry_number: number;
  title: string;
  summary: string;
  full_content: string;
  legal_basis?: string | null;
  session_id?: UUID | null;
  agenda_item_id?: UUID | null;
  legislative_item_id?: UUID | null;
  signature_request_id?: UUID | null;
  artifact_bucket?: string | null;
  artifact_path?: string | null;
  artifact_hash?: string | null;
  executive_deadline?: string | null;
  status: 'draft' | 'signed' | 'promulgated' | 'rectified' | 'archived';
  recorded_on: string;
  recorded_by?: UUID | null;
  rectifies_entry_id?: UUID | null;
  rectification_reason?: string | null;
  signed_at?: ISODateString | null;
  signed_by?: UUID | null;
  updated_by?: UUID | null;
  deleted_at?: ISODateString | null;
  deleted_by?: UUID | null;
  delete_reason?: string | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface NormConsolidationProposal {
  id: UUID;
  chamber_organization_id: UUID;
  norm_document_id: UUID;
  norm_node_id?: UUID | null;
  session_id?: UUID | null;
  legislative_item_id?: UUID | null;
  change_kind: NormChangeKind;
  target_code_label: string;
  amending_norm_title: string;
  effective_date: string;
  change_summary: string;
  proposed_text: string;
  status: 'pending_review' | 'published' | 'dismissed';
  published_at?: ISODateString | null;
  created_at: ISODateString;
  updated_at: ISODateString;
}

export interface ChamberCouncilorPresence {
  id: UUID;
  chamber_organization_id: UUID;
  councilor_id: UUID;
  user_id: UUID;
  active_organization_id?: UUID | null;
  active_surface?: string | null;
  device_label?: string | null;
  last_seen_at: ISODateString;
  created_at?: ISODateString;
  updated_at?: ISODateString;
}
