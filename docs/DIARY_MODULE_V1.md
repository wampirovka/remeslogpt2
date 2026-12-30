# Stavební deník – první funkční řez

Stav: první textová verze na větvi `architecture/database-v2`.

## Implementovaný rozsah

- Deník je součástí detailu zakázky.
- Zápis obsahuje autora, datum/čas události a text.
- Text se ukládá jako první neměnná revize `DiaryEntryRevision`.
- Aktuální zobrazený text se načítá z nejvyššího čísla revize.
- Vytvoření zápisu a auditní událost `job.diary_entry_created` probíhají v jedné transakci.
- Přístup je omezen na aktivní firmu a zakázku, kterou uživatel smí zobrazit.
- Samostatné oprávnění: `jobs.diary.create`.
- Text má limit 10 000 znaků; datum události nesmí být v budoucnosti.

## Záměrné hranice první verze

- Zápisy se zatím pouze vytvářejí a zobrazují. Editace musí přidávat další revizi, nikdy přepisovat starý text.
- Fotografie a přílohy zatím nejsou připojené. Stávající `FileAttachment` je nutné rozšířit migrací a navrhnout bezpečný upload do abstraktního storage.
- Komentáře, schvalování, export PDF a offline synchronizace nejsou součástí tohoto řezu.
- Zobrazení používá nejnovější revizi, ale zachovává autora původního zápisu a autora poslední revize.

Další krok je historie revizí a auditovaná editace, poté přílohy/fotografie. Offline zápisy se napojí na již existující `SyncOperation` až po definici konfliktů a idempotentního API.
