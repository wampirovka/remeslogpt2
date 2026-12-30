-- Pracovníci mohou odesílat vlastní výkazy; jejich schvalování je samostatné oprávnění.
INSERT INTO permissions(code, description) VALUES
  ('jobs.worklog.create', 'Odesílat vlastní pracovní výkazy'),
  ('jobs.worklog.review', 'Schvalovat a zamítat pracovní výkazy')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, 'jobs.worklog.create'
FROM roles r
WHERE r.system_key = 'EMPLOYEE'
ON CONFLICT DO NOTHING;
