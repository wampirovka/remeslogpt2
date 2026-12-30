-- Samostatné oprávnění pro přidávání dalších revizí stavebního deníku.
INSERT INTO permissions(code, description)
VALUES ('jobs.diary.edit', 'Vytvářet nové revize zápisů v deníku zakázek')
ON CONFLICT (code) DO NOTHING;

-- Zaměstnanci mohou vytvářet zápisy. Úpravy (nové revize) zůstávají
-- do zavedení jemnějších pravidel vyhrazené OWNER/ADMIN přes wildcard.
INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, 'jobs.diary.create'
FROM roles r
WHERE r.system_key = 'EMPLOYEE'
ON CONFLICT DO NOTHING;
