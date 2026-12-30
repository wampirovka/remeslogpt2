-- Přehled a schvalování pracovních výkazů pro vedoucí pracovníky.
INSERT INTO permissions(code, description) VALUES
  ('jobs.worklog.view_all', 'Zobrazovat pracovní výkazy v rozsahu oprávnění'),
  ('jobs.worklog.review', 'Schvalovat a zamítat pracovní výkazy')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, permission_code
FROM roles r
CROSS JOIN (VALUES ('jobs.view_all'), ('jobs.worklog.view_all'), ('jobs.worklog.create'), ('jobs.worklog.review')) p(permission_code)
WHERE r.system_key = 'MANAGER'
ON CONFLICT DO NOTHING;

CREATE INDEX work_logs_company_status_started_idx
  ON work_logs (company_id, status, started_at DESC)
  WHERE voided_at IS NULL;
