-- ============================================================
-- 04_source_email.sql
-- Amplía el CHECK de user_expenses.source con el valor 'email':
-- gastos creados por la automatización de facturas por email
-- (scheduler del servidor Hetzner → POST /api/webhooks/n8n).
--
-- DÓNDE SE EJECUTA: en el SQL Editor de Supabase (navegador),
-- igual que los scripts 01–03. No se ejecuta en local ni en el
-- servidor. Es idempotente: re-ejecutarlo no hace daño.
--
-- Mientras este script no se haya ejecutado, el webhook detecta el
-- rechazo del CHECK y cae a insertar sin source (queda 'manual'),
-- así que no hay prisa ni rotura; solo se pierde la distinción.
-- ============================================================

-- 1) Reemplazar el CHECK por el ampliado (mismo patrón que en 01).
ALTER TABLE user_expenses
  DROP CONSTRAINT IF EXISTS user_expenses_source_check;

ALTER TABLE user_expenses
  ADD CONSTRAINT user_expenses_source_check
  CHECK (source IN ('manual', 'card_import', 'card_import_excluded', 'email'));

-- 2) Verificación: debe devolver una fila con la definición nueva.
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conname = 'user_expenses_source_check';
