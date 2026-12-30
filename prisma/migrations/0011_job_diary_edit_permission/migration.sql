-- Samostatné oprávnění pro přidávání dalších revizí stavebního deníku.
INSERT INTO permissions(code, description)
VALUES ('jobs.diary.edit', 'Vytvářet nové revize zápisů v deníku zakázek')
ON CONFLICT (code) DO NOTHING;
