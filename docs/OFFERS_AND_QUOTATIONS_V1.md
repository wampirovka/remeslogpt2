# Nabídky a kalkulace V1

## Účel a hranice

Modul pokrývá cestu od evidované poptávky přes interní kalkulaci a zákaznickou nabídku až po její schválení a převod do realizace. V1 je určená pro menší řemeslné zakázky. Nenahrazuje účetnictví, fakturaci ani sklad.

Nabídka představuje cenu a rozsah slíbený zákazníkovi. Interní kalkulace představuje odhad nákladů firmy. Tyto dva pohledy se nesmějí zaměňovat ani zpětně přepisovat jeden druhým.

## Doménový tok

1. Poptávka je evidována jako zakázka ve stavu `inquiry` (stávající model Job). Zákazník a adresa se přebírají ze stávající evidence zákazníků.
2. Oprávněný člen firmy vytvoří jednu nebo více nabídek k poptávce/zakázce.
3. Nabídka má pracovní koncept a číslované verze. Položky nabídky obsahují zákaznický popis, množství, jednotku, jednotkovou cenu, slevu a daňový snapshot.
4. Při odeslání vznikne neměnná publikovaná verze. Další změna se provádí novou verzí, nikdy editací již odeslané verze.
5. Zákazník může konkrétní verzi přijmout nebo odmítnout. Rozhodnutí je svázáno s přesným ID verze, časem a identitou/ověřeným kanálem. Samotné otevření odkazu není souhlas.
6. Přijatá nabídka může být převedena do realizace. Převod je idempotentní a zachová odkaz na nabídku i schválenou verzi.

## Oddělení interních nákladů a prodejní ceny

- Interní plán nákladů zůstává v `JobCostPlan` a jeho verzích.
- Nabídka má vlastní položky a vlastní součty. Nákladová položka se nikdy automaticky nevystaví zákazníkovi.
- Propojení kalkulace a nabídky je explicitní kopírovací operace, ne sdílený editovatelný seznam.
- Marže a interní náklady jsou citlivé údaje. Zákazník ani běžný zaměstnanec je neuvidí.
- Po schválení nabídky se její cena a rozsah nemění. Vícepráce a změny rozsahu budou řešeny samostatnými změnovými nabídkami/verzemi, ne přepsáním původního souhlasu.

## Navržené entity

### `offers`
Tenant-scoped hlavička nabídky:
- `id`, `company_id`, `job_id`, `offer_number`
- `status`: draft, sent, accepted, rejected, expired, withdrawn
- `current_version_id` (volitelná optimalizace; zdroj pravdy zůstávají verze)
- `created_by`, `created_at`, `updated_at`, `version`
- `accepted_version_id`, `accepted_at`, `accepted_by_identity_id` / ověřený externí aktér
- `converted_job_id` pouze pokud se později dovolí převod do jiné zakázky; pro V1 se nabídka váže na existující Job a převod znamená přechod poptávky do realizace.

Číslování nabídky je per firma a kalendářní rok, atomické přes stávající `NumberSequence`. Číslo je unikátní v rámci firmy.

### `offer_versions`
Neměnný snapshot verze:
- `id`, `company_id`, `offer_id`, `version_number`
- `title`, `scope_description`, `issued_on`, `valid_until`
- `currency` (V1 pouze CZK; pole ponechat explicitní)
- `subtotal`, `discount_total`, `tax_total`, `total` jako Decimal
- `payment_terms`, `delivery_terms`, `note`
- `status` draft/published, `created_by`, `created_at`, `published_at`
- snapshot dodavatele a zákazníka/adresy pro reprodukovatelné PDF

Koncept lze upravovat. Publikovanou verzi nelze aktualizovat ani smazat; vynucuje to databáze, nikoli pouze UI. V jedné nabídce smí existovat nejvýše jeden koncept.

### `offer_items`
Položky patří ke konkrétní verzi:
- `id`, `company_id`, `version_id`, `sort_order`
- `description`, `quantity` Decimal(14,3), `unit`
- `unit_price` Decimal(14,4), `discount_percent` Decimal(5,2)
- `vat_rate` Decimal(5,2) a vypočtené řádkové částky jako snapshot
- volitelný interní `source_cost_plan_item_id` pouze jako původ/stopa kopie, nikdy jako živá vazba měnící nabídku

Položky publikované verze jsou neměnné. Součty se počítají desetinnou aritmetikou v databázi/serveru, nikdy JS floating pointem jako zdrojem pravdy.

### `offer_decisions`
Append-only historie zákaznických rozhodnutí:
- `id`, `company_id`, `offer_id`, `offer_version_id`
- `decision`: accepted/rejected
- `actor_type`: portal_identity / secure_link
- identita aktéra, pokud je ověřena; u bezpečného odkazu evidovat vazbu na token a ověřený e-mail
- `decided_at`, `note`, auditní metadata

Rozhodnutí je platné pouze pro konkrétní publikovanou verzi, která je stále aktuální a nevypršela. Nová verze ruší možnost rozhodnout o starší verzi. Tokeny se ukládají pouze jako hash, mají expiraci a jednorázové použití. GET požadavky nesmějí token spotřebovat, protože odkazy kontrolují e-mailové skenery.

## Stavový model

- draft: lze upravovat koncept.
- sent: existuje publikovaná verze, čeká se na zákazníka.
- accepted: zákazník přijal konkrétní aktuální verzi.
- rejected: zákazník odmítl konkrétní aktuální verzi.
- expired: vypršela platnost bez rozhodnutí.
- withdrawn: firma nabídku stáhla.

Přijetí/odmítnutí je povoleno pouze pro publikovanou aktuální verzi před `valid_until`. Změna stavu musí být transakční a auditovaná. Přijetí stejné verze opakovaným požadavkem nesmí vytvořit druhé rozhodnutí ani druhý převod.

## Oprávnění a izolace

Navržené permission codes:
- `offers.view`
- `offers.create`
- `offers.manage`
- `offers.publish`
- `offers.decide` (interní správa rozhodnutí; zákaznické rozhodnutí má samostatný guard)
- `offers.view_costs` (jen pokud se interní kalkulace zobrazuje v samostatném panelu)

OWNER/ADMIN wildcard přístup respektuje existující model. Ostatní uživatelé potřebují explicitní oprávnění a přístup k zakázce podle stávajících pravidel. Všechny tabulky mají `company_id`, kompozitní tenant FK, RLS ENABLE + FORCE a tenant policy. Zákaznický přístup nikdy nesmí být založen na Membership.

## PDF a zákaznický portál

PDF se generuje výhradně z publikované verze, nikoli z právě editovaného konceptu. Uložený soubor je soukromý a navázaný na konkrétní verzi. Opakované otevření musí zobrazit totožný obsah. V1 může nejprve nabídnout interní PDF export; odesílání e-mailů se nesmí předstírat bez nakonfigurovaného poskytovatele.

Zákaznický portál zobrazí jen nabídky a verze výslovně zpřístupněné zákazníkovi. Přijetí vyžaduje autentizovanou identitu nebo bezpečný jednorázový odkaz s ověřením e-mailu. Uloží se auditovatelný důkaz, jak a kterou verzi zákazník přijal.

## Databázové invarianty a testy

Před implementací musí být pokryto SQL testy:
- tenant FK zabrání propojení nabídky s cizí firmou/zakázkou/verzí;
- číslo nabídky je unikátní a souběžné přidělení nezduplikuje číslo;
- nejvýše jeden koncept na nabídku;
- publikovaná verze a její položky nelze změnit, přesunout ani smazat;
- verze musí patřit stejné nabídce a firmě;
- rozhodnutí směřuje pouze na publikovanou aktuální verzi a lze ho zaznamenat pouze jednou;
- souběžná rozhodnutí/publikace jsou serializována zámkem nabídky;
- přijetí je atomické s přechodem nabídky a auditem;
- převod přijaté nabídky je idempotentní;
- RLS a oprávnění nedovolí čtení ani zápis mezi tenanty.

## Etapy implementace

1. Databázový model, migrace, RLS, triggery a SQL bezpečnostní testy.
2. Server actions a interní UI pro vytvoření a editaci konceptu, položek, publikaci a historii verzí.
3. PDF export publikované verze.
4. Zákaznické zobrazení a bezpečné rozhodnutí (portál/odkaz), audit a idempotence.
5. Převod přijaté nabídky do realizace a napojení na plán nákladů bez sdílení editovatelných dat.

## Vědomě mimo V1

Automatické e-mailové rozesílání bez poskytovatele, ceníky dodavatelů, automatické oceňování materiálu, cizí měny, složitá DPH, elektronické podpisy, změnové listy víceprací a obchodní CRM pipeline. Datový model má umožnit navázání těchto funkcí později.
