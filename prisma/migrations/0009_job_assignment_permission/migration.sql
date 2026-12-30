-- Samostatné oprávnění pro správu přiřazení pracovníků k zakázkám.
INSERT INTO permissions(code, description)
VALUES ('jobs.assign_workers', 'Přiřazovat a odebírat pracovníky ze zakázek')
ON CONFLICT (code) DO NOTHING;
