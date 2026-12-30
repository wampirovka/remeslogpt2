# Stav implementace – 30. 12. 2026

## Ověřený stav CI

Poslední kompletní běh ověřující zákazníky a zakázky:
https://github.com/wampirovka/remeslogpt2/actions/runs/52650812756

Výsledek: SUCCESS.

V čisté PostgreSQL 16 databázi automaticky prošlo:
1. `npm ci`
2. všech osm migrací od `0001_init` po `0008_customer_contact_protection`,
3. vývojový seed,
4. bezpečnostní SQL invarianty,
5. regresní test číselné řady zakázek,
6. `prisma validate`,
7. `tsc --noEmit`,
8. produkční `next build`.

To je první ověřený běh od databázové migrace až po produkční build. Předchozí neúspěšné běhy byly způsobeny chybným ukončením bloku v testovacím SQL; oprava je součástí aktuálního zeleného běhu.

## Co je nyní implementováno

- Multi-tenant základ s PostgreSQL RLS a transakčním kontextem uživatele a firmy.
- Více firem na jednoho uživatele přes Membership.
- Systémové role identifikované stabilním `system_key`.
- OWNER a ADMIN mají wildcard oprávnění pouze uvnitř ověřeného aktivního členství.
- Kritické operace jsou vyhrazeny OWNER; existuje samostatný `requireOwner()`.
- Aplikační DB login nemůže měnit `roles.system_key`, `memberships` ani `role_permissions`.
- Auditní log je append-only chráněný DB oprávněními a triggery.
- Auditní helper zapisuje událost přes stejnou Prisma transakci jako doménovou změnu.
- CI ověřuje migrace, seed, tenant/RLS a DB privilege invarianty, Prisma, TypeScript a produkční build.

## Aktuální funkční rozsah

- Přihlášení a výběr aktivní firmy.
- Přehled zakázek s omezením podle členství/přiřazení.
- Zákazníci: seznam, založení, detail, editace, archivace, přidávání kontaktních osob a adres s auditem; fyzické mazání kontaktů je zakázáno DB právy.
- Zakázky: založení ze seznamu zákazníků, automatické číslování podle roku, volitelná realizační adresa vybraného zákazníka se snapshotem, detail zakázky, historie stavů a auditovaná změna stavu s kontrolou verze a přiřazení.
- Číselná řada zakázek se atomicky srovnává i s existujícími/importovanými čísly.
- Zákaznické a zakázkové operace používají server-side oprávnění a tenant transakční kontext.

Stále nejde o hotovou provozní aplikaci. Chybí například editace zakázky, úpravy kontaktů a adres, přísnější pravidla přechodů stavů, plánování, deník, pracovní výkazy, nákupy, sklad, nabídky, skutečná fakturace, zákaznický portál, offline synchronizace a platformní administrace.

Zelený build potvrzuje technickou konzistenci ověřeného commitu, nikoliv úplnost produktu nebo bezpečnostní audit celé budoucí aplikace.

## Záměrně otevřená technická otázka

Migrace 0006 odebrala webové DB roli přímý zápis do `memberships` a `role_permissions`. Je to správná ochrana proti eskalaci oprávnění, ale budoucí správa uživatelů, členství a rolí musí být implementována přes úzce vymezený důvěryhodný provisioning mechanismus. Nesmí se vrátit plošná práva INSERT/UPDATE.

## Doporučený další postup

1. Připravit automatické integrační testy autorizace: OWNER, ADMIN, MANAGER, EMPLOYEE, vlastní/legacy role, neaktivní členství a cross-tenant přístup.
2. Dokončit centrální server-side autorizační konvence pro route handlers a server actions; nové endpointy bez guardu nepřidávat.
3. Připravit bezpečný provisioning mechanismus pro členství a změny rolí včetně ochrany posledního OWNER.
4. Doplnit editaci zakázky, řízené přechody stavů a úpravy/archivaci kontaktů a adres.
5. Větší změny cílového databázového modelu (finance, fakturace, zákaznický portál, nabídky a skladové pohyby) provádět až po samostatném schválení návrhu.

Veškerá práce zůstává na větvi `architecture/database-v2`. Větev `main` nebyla změněna.


## Nový funkční modul: zákazníci

Na pracovní větvi přibyl první kompletní vertikální řez aplikace:
- seznam zákazníků,
- vytvoření osoby nebo firmy,
- detail a editace,
- archivace bez fyzického mazání,
- server-side oprávnění,
- tenant kontext a audit ve stejné transakci,
- optimistické zamykání přes verzi záznamu.

Podrobnosti a hranice první verze: [CUSTOMER_MODULE_V1.md](./CUSTOMER_MODULE_V1.md).

CI pro detailní obrazovku a serverové akce již ověřilo Prisma validaci, TypeScript a produkční build. Finální CI běh zahrnující poslední úpravy navigace a zobrazení formuláře je stále ve frontě/běhu; výsledek se zaznamená po dokončení.


## Modul zakázek

- Formulář nové zakázky navázaný na aktivního zákazníka.
- Automatické číslování ve formátu rok-pořadí.
- Atomická alokace čísla v databázové transakci; číselná řada se srovná i s existujícími/importovanými zakázkami.
- Vytvoření snapshotu zákazníka.\n- Volitelný výběr realizační adresy vybraného zákazníka, včetně snapshotu adresy.
- Založení počáteční historie stavu `inquiry`.
- Auditní událost `job.created` ve stejné transakci.
- Permission codes pro zákazníky a zakázky jsou zavedeny migrací `0007_permission_catalog`.

Kód zakládání zakázky a SQL regresní test číselné řady prošly v CI běhu `52650812756`. Nové kontakty, adresy a výběr realizační adresy jsou doplněny na pracovní větvi; CI ověřuje také osmou migraci a rozšířené bezpečnostní invarianty.

Podrobnosti: [JOB_MODULE_V1.md](./JOB_MODULE_V1.md).


## Bezpečnost zákaznických kontaktů

Migrace `0008_customer_contact_protection` odebrala webové DB roli možnost fyzicky mazat kontaktní osoby. CI nyní navíc ověřuje RLS/FORCE RLS pro tabulky zákaznických kontaktů a adres. Případná archivace kontaktů bude řešena jako explicitní auditovaná funkce, nikoli nevratný DELETE.
