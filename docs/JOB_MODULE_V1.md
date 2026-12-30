# Zakázky – první funkční řez

Stav: implementováno na větvi `architecture/database-v2`. Kód založení zakázky prošel Prisma validací, TypeScriptem a produkčním buildem v CI běhu `52650140913`. Samostatný SQL regresní test číselné řady a rozšířené permission invarianty jsou již součástí navazujícího CI.

## Co funguje

- Otevření formuláře nové zakázky z přehledu.
- Výběr aktivního zákazníka z aktuální firmy.
- Validace názvu a zákazníka na serveru.
- Automatické číslo ve formátu `YYYY-NNN`.
- Číselná řada je oddělená podle firmy a roku.
- Atomická alokace přes PostgreSQL upsert; existující/importovaná čísla se zohlední před přidělením dalšího.
- Snapshot zákazníka v okamžiku založení zakázky.
- Počáteční stav `inquiry` (Poptávka) a záznam v historii stavů.
- Auditní událost `job.created` ve stejné transakci.
- Server-side oprávnění `jobs.create` a tenant kontext přes ověřené členství.

## Soubory

- `app/jobs/new/page.tsx` – formulář nové zakázky.
- `app/jobs/actions.ts` – serverová akce a transakční vytvoření.
- `app/page.tsx` – odkaz na vytvoření a potvrzení po založení.
- `prisma/migrations/0007_permission_catalog/migration.sql` – katalog oprávnění.
- `prisma/tests/job-numbering.sql` – regresní test číselné řady.

## Pravidla číslování

- Číslo je unikátní v rámci firmy díky databázovému unikátnímu indexu.
- Řada se vede samostatně pro každý kalendářní rok v časové zóně Europe/Prague.
- Při prvním použití roku se vyhledá nejvyšší existující číslo daného roku.
- Při souběžném zakládání se konflikt na klíči číselné řady serializuje; další transakce pokračuje po potvrzení předchozí.
- Pokud audit nebo založení historie stavu selže, transakce zakázku i přidělené číslo vrátí zpět.

## Co zatím chybí

- Detail zakázky a editace údajů.
- Změny stavu přes řízenou akci s historií.
- Přiřazování pracovníků.
- Termíny, úkoly a plánování.
- Výběr realizační adresy a snapshot místa realizace.
- Nabídky, kalkulace a verzování.
- Deník, práce, materiál, dokumenty a vyúčtování.

Tyto funkce navážou na stávající modely; větší změny databázového modelu se budou nejprve samostatně navrhovat a schvalovat.
