-- Permite registrar presença validada diretamente pelo portal em modo remoto/chamada aberta ('portal')
ALTER TABLE public.plenary_attendance
  DROP CONSTRAINT IF EXISTS plenary_attendance_checked_in_via_check;

ALTER TABLE public.plenary_attendance
  ADD CONSTRAINT plenary_attendance_checked_in_via_check
  CHECK (
    checked_in_via IS NULL
    OR checked_in_via = ANY (ARRAY['terminal'::text, 'mesa'::text, 'pin'::text, 'portal'::text])
  );
