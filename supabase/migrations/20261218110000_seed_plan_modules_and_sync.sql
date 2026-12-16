-- =============================================================================
-- Migration: Phase S2 - Seed Official Control Plane Plan x Module Matrix
-- Date: 2026-12-18
-- =============================================================================

WITH desired_matrix(plan_key, module_key, default_enabled) AS (
  VALUES
    ('basic', 'crm', true),
    ('basic', 'demands', true),
    ('basic', 'agenda', true),
    ('basic', 'team', true),
    ('basic', 'legislative', false),
    ('basic', 'inspections', false),
    ('basic', 'participation', false),
    ('basic', 'reports_vault', false),
    ('basic', 'assistive_ai', false),

    ('pro', 'crm', true),
    ('pro', 'demands', true),
    ('pro', 'agenda', true),
    ('pro', 'team', true),
    ('pro', 'legislative', true),
    ('pro', 'inspections', true),
    ('pro', 'participation', true),
    ('pro', 'reports_vault', false),
    ('pro', 'assistive_ai', true),

    ('premium', 'crm', true),
    ('premium', 'demands', true),
    ('premium', 'agenda', true),
    ('premium', 'team', true),
    ('premium', 'legislative', true),
    ('premium', 'inspections', true),
    ('premium', 'participation', true),
    ('premium', 'reports_vault', true),
    ('premium', 'assistive_ai', true),

    ('chamber', 'crm', true),
    ('chamber', 'demands', true),
    ('chamber', 'agenda', true),
    ('chamber', 'team', true),
    ('chamber', 'legislative', true),
    ('chamber', 'inspections', true),
    ('chamber', 'participation', true),
    ('chamber', 'reports_vault', true),
    ('chamber', 'assistive_ai', true)
)
INSERT INTO control_plane.platform_plan_modules (plan_id, module_id, default_enabled)
SELECT p.id, m.id, d.default_enabled
FROM desired_matrix d
JOIN control_plane.platform_plans p ON p.plan_key = d.plan_key
JOIN control_plane.platform_modules m ON m.module_key = d.module_key
ON CONFLICT (plan_id, module_id) DO UPDATE
SET default_enabled = EXCLUDED.default_enabled;
