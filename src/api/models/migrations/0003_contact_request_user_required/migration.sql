-- v2 closes anonymous contact creation. NOT VALID preserves historical v1
-- rows while PostgreSQL enforces the invariant for every new/updated row.
ALTER TABLE content.contact_requests
  ADD CONSTRAINT contact_requests_user_id_required
  CHECK (user_id IS NOT NULL) NOT VALID;

-- After the agreed retention/export policy removes historical NULL rows:
-- ALTER TABLE content.contact_requests VALIDATE CONSTRAINT contact_requests_user_id_required;
-- ALTER TABLE content.contact_requests ALTER COLUMN user_id SET NOT NULL;
