# Zakázky – první funkční řez

Stav: implementováno na větvi `architecture/database-v2`. Kód založení zakázky prošel Prisma validací, TypeScriptem a produkčním buildem v CI běhu `52650812756`. Samostatný SQL regresní test číselné řady a rozšířené permission invarianty jsou již součástí navazujícího CI.

## Co funguje

- Otevření formuláře nové zakázky z přehledu.
- Přehled zakázek otevírá detail konkrétní zakázky.
- Detail zobrazuje zákazníka, aktuální stav a historii změn stavů.
- Výběr aktivního zákazníka z aktuální firmy.
- Validace názvu a zákazníka na serveru.
- Automatické číslo ve formátu `YYYY-NNN`.
- Číselná řada je oddělená podle firmy a roku.
- Atomická alokace přes PostgreSQL upsert; existující/importovaná čísla se zohlední před přidělením dalšího.
- Snapshot zákazníka v okamžiku založení zakázky.\n- Volitelný výběr realizační adresy patřící vybranému zákazníkovi.\n- Realizační adresa se ukládá jako samostatná vazba i neměnný snapshot; formulář filtruje adresy podle vybraného zákazníka.
- Počáteční stav `inquiry` (Poptávka) a záznam v historii stavů.
- Auditní událost `job.created` ve stejné transakci.
- Server-side oprávnění `jobs.create` a tenant kontext přes ověřené členství.
- Změna stavu přes `jobs.change_status`, s kontrolou přiřazení, verze a aktivního záznamu.
- Každá změna stavu zapíše `JobStatusHistory` a auditní událost `job.status_changed` v jedné transakci.

## Soubory

- `app/jobs/new/page.tsx` a `app/jobs/new/job-form.tsx` – formulář nové zakázky s filtrováním adres podle zákazníka.
- `app/jobs/[id]/page.tsx` – tenantově omezený detail a historie stavů.
- `app/jobs/actions.ts` – transakční vytvoření a změna stavu.
- `app/page.tsx` – přehled, odkazy na detail a vytvoření.
- `prisma/migrations/0007_permission_catalog/migration.sql` – katalog oprávnění.
- `prisma/tests/job-numbering.sql` – regresní test číselné řady.

## Pravidla číslování

- Číslo je unikátní v rámci firmy díky databázovému unikátnímu indexu.
- Řada se vede samostatně pro každý kalendářní rok v časové zóně Europe/Prague.
- Při prvním použití roku se vyhledá nejvyšší existující číslo daného roku.
- Při souběžném zakládání se konflikt na klíči číselné řady serializuje; další transakce pokračuje po potvrzení předchozí.
- Pokud audit nebo založení historie stavu selže, transakce zakázku i přidělené číslo vrátí zpět.

## Editace zakázky

- Základní editace názvu zakázky a realizační adresy.
- Serverová kontrola `jobs.update`, tenant kontextu, aktivní zakázky, přiřazení a optimistické verze.
- Změna adresy obnoví její snapshot; odebrání adresy odstraní vazbu i snapshot.
- Auditní událost `job.updated` se zapisuje ve stejné transakci.
- Zákazník a jeho snapshot se v této verzi nemění; změna zákazníka vyžaduje samostatné rozhodnutí a postup pro návazné záznamy.

## Přiřazování pracovníků

- Přehled aktuálně přiřazených členů firmy u zakázky.
- Přiřazení pouze aktivního členství ve stejné firmě.
- Odebrání pracovníka ukončí přiřazení nastavením `valid_to`; záznam se nemaže, takže historie zůstává.
- Samostatné oprávnění `jobs.assign_workers`.
- Obě operace kontrolují přístup k zakázce, tenant kontext a zapisují auditní událost ve stejné transakci.
- Databázový částečný unikátní index brání duplicitnímu aktivnímu přiřazení.

## Co zatím chybí

- Změna zákazníka zakázky a řízené opravy jeho snapshotu.
- Striktní pravidla povolených přechodů stavů; první verze zatím umožňuje vybrat libovolný známý stav a vždy zachová historii.
- Plánování a termíny.
- Termíny, úkoly a plánování.
- Úprava realizační adresy a řízená oprava jejího snapshotu.
- Nabídky, kalkulace a verzování.
- Deník, práce, materiál, dokumenty a vyúčtování.

Tyto funkce navážou na stávající modely; větší změny databázového modelu se budou nejprve samostatně navrhovat a schvalovat.
