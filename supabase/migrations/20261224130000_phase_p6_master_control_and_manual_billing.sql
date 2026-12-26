-- ============================================================================
-- FASE P6: CENTRAL SIMPLIFICADA DO MASTER & COBRANÇA MANUAL POR ID (PIX / BOLETO)
-- ============================================================================
CREATE TABLE IF NOT EXISTS control_plane.platform_billing_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pix_key text NOT NULL DEFAULT '',
  pix_key_type text NOT NULL DEFAULT 'cnpj'
    CHECK (pix_key_type IN ('cpf', 'cnpj', 'email', 'telefone', 'aleatoria')),
  beneficiary_name text NOT NULL DEFAULT 'GABINETE 360 TECNOLOGIA',
  beneficiary_city text NOT NULL DEFAULT 'JANUARIA',
  beneficiary_document text,
  default_boleto_instructions text NOT NULL DEFAULT 'Pagamento referente à assinatura institucional do sistema Gabinete Digital 360°. Informar o ID do Pagamento no comprovante.',
  support_email text,
  support_whatsapp text,
  updated_by uuid REFERENCES control_plane.platform_admins(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO control_plane.platform_billing_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS control_plane.manual_billing_charge_seq START 1001;

CREATE TABLE IF NOT EXISTS control_plane.manual_billing_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id_code text NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES control_plane.platform_tenants(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  plan_id uuid REFERENCES control_plane.platform_plans(id) ON DELETE SET NULL,
  reference_month text NOT NULL,
  description text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  payment_method text NOT NULL DEFAULT 'pix'
    CHECK (payment_method IN ('pix', 'boleto', 'pix_e_boleto')),
  pix_payload_emv text,
  boleto_digitable_line text,
  boleto_url text,
  due_date date NOT NULL,
  chamber_email text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'paid', 'overdue', 'cancelled')),
  sent_at timestamptz,
  paid_at timestamptz,
  paid_note text,
  auto_activate_on_paid boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES control_plane.platform_admins(id),
  confirmed_by uuid REFERENCES control_plane.platform_admins(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_manual_billing_tenant_status
  ON control_plane.manual_billing_charges (tenant_id, status, due_date DESC);

CREATE INDEX IF NOT EXISTS idx_manual_billing_code
  ON control_plane.manual_billing_charges (payment_id_code);

ALTER TABLE control_plane.platform_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_plane.manual_billing_charges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE control_plane.platform_billing_settings FROM anon, authenticated;
REVOKE ALL ON TABLE control_plane.manual_billing_charges FROM anon, authenticated;
REVOKE ALL ON SEQUENCE control_plane.manual_billing_charge_seq FROM anon, authenticated;
