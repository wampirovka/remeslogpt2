-- Oprávnění pro vytváření zápisů do stavebního deníku zakázky.
INSERT INTO permissions(code, description)
VALUES ('jobs.diary.create', 'Vytvářet zápisy do deníku zakázek')
ON CONFLICT (code) DO NOTHING;
