-- ============================================================================
-- FASE R4: Controle de Foto dos Vereadores na Votação & Autenticação Presencial
-- Ao Vivo no Plenário (PIN Rotativo no Telão / Trava Wi-Fi / Auditoria de Voto)
-- ============================================================================

ALTER TABLE public.plenary_sessions
  ADD COLUMN IF NOT EXISTS show_councilor_photos boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_presence_pin_on_display boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS require_live_pin_to_vote boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS attendance_pin_rotated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS allowed_network_ip text;

ALTER TABLE public.plenary_attendance
  ADD COLUMN IF NOT EXISTS live_pin_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS verified_pin_snapshot text,
  ADD COLUMN IF NOT EXISTS verified_ip text,
  ADD COLUMN IF NOT EXISTS verified_device_label text;

ALTER TABLE public.plenary_votes
  ADD COLUMN IF NOT EXISTS cast_ip text,
  ADD COLUMN IF NOT EXISTS presence_verification_mode text;

ALTER TABLE public.plenary_secret_receipts
  ADD COLUMN IF NOT EXISTS cast_ip text,
  ADD COLUMN IF NOT EXISTS presence_verification_mode text;
