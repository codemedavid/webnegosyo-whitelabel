-- Lalamove sender (pickup) contact name.
--
-- The Lalamove booking sends a sender contact (name + phone) the driver uses to
-- coordinate pickup at the store. The phone already lives in
-- lalamove_sender_phone; this column lets each merchant set the pickup contact
-- NAME shown to the driver. When NULL, booking falls back to the tenant name.

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS lalamove_sender_name text;

COMMENT ON COLUMN tenants.lalamove_sender_name IS
  'Store pickup contact name the Lalamove driver sees for pickup. Falls back to the tenant name when null.';
