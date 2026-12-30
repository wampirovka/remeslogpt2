-- Standardní katalog oprávnění používaný aplikačními moduly.
-- Zápis provádí pouze migrátor; webová DB role má pouze SELECT.
INSERT INTO permissions(code, description) VALUES
  ('customers.view', 'Zobrazovat zákazníky'),
  ('customers.create', 'Vytvářet zákazníky'),
  ('customers.update', 'Upravovat zákazníky'),
  ('customers.archive', 'Archivovat zákazníky'),
  ('jobs.create', 'Vytvářet zakázky'),
  ('jobs.update', 'Upravovat zakázky'),
  ('jobs.change_status', 'Měnit stav zakázek'),
  ('jobs.view_all', 'Zobrazovat všechny zakázky')
ON CONFLICT (code) DO NOTHING;
