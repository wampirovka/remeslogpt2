# Stavební deník – první funkční řez

Stav: implementováno na větvi `architecture/database-v2`; čeká na ověření kompletním CI.

## Implementovaný rozsah

- Deník je součástí detailu zakázky.
- Zápis obsahuje autora, datum/čas události a text.
- Text se ukládá jako první neměnná revize `DiaryEntryRevision`.
- Aktuální text se načítá z nejvyššího čísla revize.
- Vytvoření zápisu a auditní událost `job.diary_entry_created` probíhají v jedné transakci.
- Editace nikdy nepřepisuje starý text, ale přidává další revizi.
- Historie revizí zobrazuje původní text, autora revize a čas změny.
- Nová revize kontroluje očekávané číslo poslední revize. Při souběžné změně operace skončí konfliktem místo přepsání cizí práce.
- Vytvoření i editace mají auditní události.
- Přístup je omezen na aktivní firmu a zakázku, kterou uživatel smí zobrazit.
- Oprávnění: `jobs.diary.create` a `jobs.diary.edit`.
- Role EMPLOYEE dostává oprávnění vytvářet zápisy. Editace je zatím dostupná OWNER/ADMIN; jemnější role policy doplníme později.
- Text má limit 10 000 znaků; datum události nesmí být v budoucnosti.

## Záměrné hranice

- Fotografie a přílohy zatím nejsou připojené. Stávající `FileAttachment` je nutné rozšířit migrací a navrhnout bezpečný upload do abstraktního storage.
- Komentáře, schvalování, export PDF a offline synchronizace nejsou součástí tohoto řezu.
- Zápisy jsou zatím pouze textové; změna data události po vytvoření není v UI dostupná.

Další krok: přílohy/fotografie a následně bezpečný offline tok přes `SyncOperation` s idempotencí a řešením konfliktů.
