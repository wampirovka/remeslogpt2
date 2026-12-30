# Prisma v2 – implementační plán a migrační pořadí

> Pracovní technický dokument. Neobsahuje produkční migraci a neopravňuje k přepsání existujících migrací.
> Vychází z aktuálního `prisma/schema.prisma` na větvi `architecture/database-v2`.

## 1. Zásada postupu

Neprovádět jeden velký přepis databáze. Rozšiřovat schéma po doménách v malých dopředných migracích. Každý krok musí mít:
1. Prisma modely a SQL constrainty.
2. Serverovou službu, která je jediným povoleným zápisovým bodem pro danou operaci.
3. Tenant a permission testy.
4. Auditní události.
5. Migrační/backfill skript, pokud se převádějí existující data.
6. Kontrolní dotaz, který ověří integritu po migraci.

Existující migrace `0001_init`, `0002_rules`, `0003_auth` se nikdy neupravují. Nové migrace se přidávají za ně.

## 2. Doporučené pořadí implementace

### Fáze A – stabilizace přístupové vrstvy (před novými doménami)

- Centralizovat načtení aktivního uživatele, membership, firmy a oprávnění.
- Zavést serverové helpery `requireCompanyContext()`, `requirePermission(code)` a `requireOwnerOrAdmin()`.
- Každá route handler/server action musí získat tenant kontext přes stejnou vrstvu.
- Zajistit, aby přímý přístup přes ID nikdy neobcházel tenant filtr ani RLS.
- OWNER/ADMIN je privilegovaná firemní role, nikoli výjimka z tenant izolace.
- Platformní administrátor se nesmí mapovat na firemní OWNER/ADMIN; jeho servisní přístup má samostatný důvod, scope, expiraci a audit.

**Výstup:** autorizační matice, centralizované guardy a testy pro čtení/zápis napříč dvěma firmami.

### Fáze B – univerzální audit a revize

Nejdřív posílit audit, protože všechny další moduly na něj spoléhají.

Cílové rozšíření `audit_logs`:
- `actor_user_id`, `actor_membership_id`, `actor_role_snapshot`;
- `action`, `entity_type`, `entity_id`;
- `reason` pro privilegované opravy a citlivé akce;
- `before_data`, `after_data` nebo bezpečný strukturovaný diff;
- `source` (web, mobile, offline, import, system, platform-admin);
- `request_id`, `occurred_at`.

Citlivé hodnoty (hesla, session tokeny, přístupové tokeny, tajemství, plné platební údaje) se do audit diffů nikdy nekopírují.

Auditní zápisy jsou append-only. Aplikační DB role nesmí mít právo auditní řádky měnit nebo mazat. Tam, kde je to vhodné, vynutit zákaz UPDATE/DELETE také triggerem nebo oprávněními DB.

Pro editovatelné provozní záznamy zavést `record_revisions` nebo doménové revize. Nedělat univerzální JSON revizní tabulku jediným zdrojem pravdy pro finanční a skladová data.

### Fáze C – firemní nastavení a adresář

- Přidat `company_settings` a `company_billing_settings`.
- Rozšířit zákaznické kontakty a adresy.
- Dodavatele nejprve modelovat odděleně s možností pozdějšího propojení do společného adresáře; migrace zákazníků na `business_parties` se provede až po ověření dat a UI dopadů.
- Snapshoty zákazníka a dodavatele ukládat na nabídce/dokladu v okamžiku odeslání/vystavení.

Tím se vyhne předčasné a rizikové migraci všech zákazníků do nové abstrakce.

### Fáze D – nabídky a obchodní proces

Přidat:
- `estimates`, `estimate_versions`, `estimate_items`, `estimate_approvals`;
- `change_orders`, `change_order_items`, `change_order_approvals`.

Odeslaná verze nabídky je neměnná. Schválení vždy odkazuje na konkrétní verzi. Změna po schválení vytvoří novou verzi a vyžádá nové schválení podle pravidel firmy.

### Fáze E – nákup a sklad

Nejdřív přidat katalog, lokace a skladové pohyby:
- `materials`, `warehouses`;
- `stock_movements`, `stock_movement_lines`;
- `stock_reservations`, `inventory_counts`, `inventory_count_lines`.

Stav zásob se odvozuje z pohybů. Každý zaúčtovaný pohyb je neměnný. Oprava = protisměrný pohyb + nový správný pohyb, spojené s původním pohybem přes `reverses_movement_id` / `corrects_movement_id`.

Alokace nákupních položek se kontrolují transakčně. Nestačí validace v UI ani obyčejný SELECT následovaný INSERT bez zámku, protože dvě souběžné alokace by mohly překročit limit.

### Fáze F – doklady a finance

Doporučené pořadí:
1. `financial_accounts` (bankovní účty a pokladny).
2. `financial_categories`.
3. `billing_documents` a `billing_document_items` pro vydané doklady.
4. `received_documents` a položky pro přijaté doklady.
5. `financial_transactions`.
6. `payment_allocations`.
7. `cash_documents`.
8. `document_settlements` pro zápočty.
9. pohledávky/závazky a daňová evidence.
10. importy banky a účetní exporty.

Před touto fází musí být uzavřena právní klasifikace českých dokladů, DPH, záloh, DUZP, zaokrouhlení a oprav. Kód nesmí předjímat neověřenou daňovou interpretaci.

### Fáze G – soubory, portál a offline

- Rozšířit attachment model a storage abstraction.
- Přidat explicitní publikaci obsahu do zákaznického portálu.
- Offline nejdřív pro deník, výkazy, úkoly a fotografie.
- Finanční a skladové zápisy offline až po ověření idempotence, konfliktů a transakčních invariantů.

## 3. Autorizační matice – výchozí návrh

Oprávnění jsou granularizovaná. OWNER a ADMIN mají všechny firemní oprávnění. Zákaznický portál je samostatný kontext, nikoli membership firmy.

| Oblast | OWNER | ADMIN | VEDOUCÍ | ZAMĚSTNANEC |
|---|---:|---:|---:|---:|
| Správa firmy a členů | ano | ano | omezeně dle permission | ne |
| Všichni zákazníci | ano | ano | dle permission | dle přiřazení/permission |
| Všechny zakázky | ano | ano | dle permission | ne |
| Přiřazené zakázky | ano | ano | ano | ano |
| Nabídky a prodejní ceny | ano | ano | dle permission | dle permission |
| Náklady a marže | ano | ano | dle permission | ne |
| Pracovní výkazy | ano | ano | ano | vlastní + přiřazené dle workflow |
| Deník | ano | ano | ano | přiřazené zakázky |
| Nákupy a sklad | ano | ano | dle permission | provozní rozsah dle permission |
| Vydané/přijaté doklady | ano | ano | dle permission | ne |
| Banky, pokladny, daňová evidence | ano | ano | dle permission | ne |
| Exporty a reporty | ano | ano | dle permission | ne |
| Audit a historie | ano | ano | omezeně | vlastní akce dle permission |
| Role OWNER/ADMIN | spravuje | spravuje dle ochranných pravidel | ne | ne |

Ochranná pravidla:
- Nesmí existovat cesta, kterou ADMIN odstraní posledního OWNER.
- Změna role OWNER/ADMIN, deaktivace majitele nebo předání vlastnictví vyžaduje zvláštní oprávnění a audit; předání vlastnictví může vyžadovat potvrzení současného majitele.
- OWNER/ADMIN může opravit libovolný záznam své firmy, ale nesmí obejít neměnnost vystavených dokladů, finančních transakcí ani skladových pohybů.
- Každá privilegovaná oprava musí uvést důvod.
- Role zaměstnance nebo vedoucího nesmí být automaticky rozšířena jen proto, že uživatel je přiřazen k zakázce.

## 4. Invarianty, které musí být v databázi nebo transakční službě

### 4.1 Platby a alokace

Pro každou platbu:
- součet alokací nesmí být větší než disponibilní částka platby;
- alokace nesmí převýšit zbývající otevřenou částku dokladu;
- alokace musí být ve stejné firmě a kompatibilní měně;
- částečné úhrady jsou povolené;
- změna alokace je auditovaná a musí zachovat historii.

Souběžné alokace se řeší transakčním zámkem na platbě a cílové pohledávce (např. `SELECT ... FOR UPDATE`) nebo ekvivalentním serializovatelným postupem. Kontrola jen v aplikačním kódu bez souběhové ochrany není dostačující.

### 4.2 Číselné řady

Číslo dokladu se přiděluje až při finálním vystavení v jediné DB transakci. Číselná řada má unikátní klíč alespoň firma + typ řady + období. Aktualizace čítače musí být atomická (`UPDATE ... RETURNING` nebo ekvivalent). Zrušené/vystavené číslo se znovu nepoužije, pokud to právní a interní pravidla nedovolují.

### 4.3 Neměnnost finančních záznamů

Po zaúčtování:
- billing document snapshot a položky nelze přepsat;
- finanční transakci nelze smazat ani změnit její částku/timestamp tak, aby se přepsala historie;
- změna klasifikace/kategorie je samostatná auditovaná operace;
- oprava částky nebo data probíhá reverzací a novým záznamem, s vazbou na původní transakci;
- příloha může být nahrazena pouze novou verzí s auditní stopou.

### 4.4 Sklad

Skladový pohyb a jeho řádky se zaúčtují atomicky. Kontrola záporného skladu musí být pod zámkem lokace/položky nebo přes vhodný transakční mechanismus. Projekce zůstatku se nesmí stát nezávislým zdrojem pravdy.

### 4.5 Audit a revize

Audit se zapisuje ve stejné transakci jako doménová změna. Pokud auditní zápis selže, nesmí se uložit změna, která vyžaduje audit. Revize obsahuje autora, čas, důvod, číslo revize a bezpečný diff. Auditní tabulka se nesmí měnit přes běžné CRUD endpointy.

## 5. Bezpečnostní a integrační testy před každou fází

### Tenant a role
- uživatel A ve firmě A nemůže číst ani měnit ID firmy B;
- stejný uživatel s různými rolemi ve dvou firmách dostane odlišná oprávnění;
- OWNER/ADMIN má přístup ke všem záznamům vlastní firmy i bez job assignment;
- OWNER/ADMIN stále nemůže přistoupit k jiné firmě;
- zaměstnanec bez finance permission nevidí finanční data přes API, export, vyhledávání ani soubory;
- deaktivované membership okamžitě ztrácí přístup;
- ADMIN nemůže odstranit posledního OWNER.

### Audit a opravy
- editace cizího záznamu OWNER/ADMIN uloží actor, reason a before/after;
- auditní řádek nelze změnit ani odstranit aplikační rolí;
- změna a audit se buď uloží společně, nebo se neuloží nic;
- vystavený doklad nelze aktualizovat ani přes přímý API request;
- oprava vystaveného dokladu vytvoří odpovídající opravný záznam;
- zaúčtovaný skladový/finanční pohyb nelze tiše přepsat.

### Souběh a idempotence
- dvě souběžné alokace nemohou překročit částku platby;
- dvě souběžné alokace nemohou přečerpat pohledávku;
- dvě souběžné rezervace/výdeje nemohou obejít pravidla dostupné zásoby;
- opakovaná offline mutace vytvoří efekt pouze jednou;
- starší verze záznamu nezapíše změnu přes novější bez explicitního konfliktového postupu.

## 6. Co je potřeba ověřit před skutečným Prisma schématem

1. Přesná právní taxonomie vydaných a přijatých dokladů a záloh.
2. DPH statusy a režimy, výpočty a zaokrouhlení.
3. Zda uzavření období bude blokovat zápisy, nebo umožní auditované znovuotevření pouze OWNER.
4. Pravidla více měn a kurzů.
5. Účetní exportní formáty a mapování kategorií.
6. Zachování kompatibility současných ID a FK při přidání dodavatelů a financí.

Tato rozhodnutí se předloží uživateli jako konkrétní varianty s dopady. Do té doby se nevytváří migrace, která by tyto předpoklady zakódovala.

## 7. Stav po tomto dokumentu

- Cílový datový model je popsaný v `TARGET_DATA_MODEL_V2.md`.
- Tento dokument stanoví pořadí implementace, výchozí autorizační matici, transakční invarianty a akceptační testy.
- Stávající `schema.prisma` a migrace zůstávají beze změny.
- Další bezpečný krok je připravit návrh autorizační vrstvy nad aktuálním kódem a testovací scénáře; teprve poté začít s prvními dopřednými databázovými migracemi.


## 8. Audit současné autorizace

Statická kontrola aktuálního kódu a migrací je v [CURRENT_AUTHORIZATION_AUDIT.md](./CURRENT_AUTHORIZATION_AUDIT.md). Před rozšiřováním domén se nejprve centralizuje autorizace, systémové role OWNER/ADMIN, append-only audit a integrační testy RLS.
