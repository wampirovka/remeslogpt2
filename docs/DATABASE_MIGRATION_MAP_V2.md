# Řemeslo – mapa přechodu na databázovou architekturu v2

> Stav: pracovní technický podklad. Větev: `architecture/database-v2`.
> Tento dokument pouze mapuje změny. Neprovádí změnu databáze ani migraci dat.

## 1. Shrnutí současného stavu

Současná kostra už obsahuje použitelný základ pro více firem: identity, členství, role, zákazníky, zakázky, pracovní výkazy, deník, nákupní doklady, přílohy, exportní podklady pro fakturaci, synchronizační operace a audit.

Základ není vhodné zahodit. Cílová architektura se má stavět rozšiřováním a postupnými migracemi. Nejdřív se musí ověřit bezpečnostní a transakční chování v běžícím PostgreSQL, protože dosavadní kontrola je statická.

## 2. Mapování existujících modelů

| Současný model | Cílová oblast | Doporučený postup |
|---|---|---|
| `User`, `Session`, `Account`, `Verification` | Identita a přihlášení | Zachovat Better Auth. Oddělit globální identitu od členství ve firmě. |
| `Company` | Firmy/tenant | Zachovat; doplnit nastavení firmy a časové pásmo. |
| `Membership` | Členství | Zachovat; role je vždy vázaná na konkrétní firmu. Doplnit pozvánky a audit změn členství. |
| `Role`, `Permission`, `RolePermission` | Oprávnění | Zachovat princip. Doplnit centrální katalog oprávnění a serverové guardy pro všechny operace. |
| `NumberSequence` | Číselné řady | Zachovat; přidat atomické přidělení čísla v transakci a typ/konfiguraci řady. |
| `Customer`, `CustomerContact`, `CustomerAddress` | Adresář | Zachovat; doplnit zákaznické účty a jednorázové přístupové odkazy. |
| `Job` | Zakázky | Zachovat; rozšířit o obchodní a realizační metadata, termíny, odpovědnost a případně vazby na poptávku. |
| `JobAssignment` | Přiřazení pracovníků | Zachovat; přidat audit změn a jasná pravidla přístupu k přidělené zakázce. |
| `JobStatusHistory` | Historie zakázky | Zachovat jako append-only záznam. |
| `WorkLog` | Pracovní výkazy | Zachovat; doplnit schvalovací metadata, sazby/snapshot sazby a návaznost na nákladové položky bez dvojího započítání. |
| `DiaryEntry`, `DiaryEntryRevision` | Realizační deník | Zachovat; doplnit komentáře a kontrolu úplnosti revizí. |
| `PurchaseDocument`, `PurchaseItem` | Nákupy | Zachovat; doplnit dodavatele jako adresářovou entitu, měnu, daňové souhrny a snapshoty dokladu. |
| `PurchaseItemAllocation` | Alokace nákupů | Zachovat princip; rozšířit o skladovou lokaci a transakční kontrolu součtů. |
| `File`, `FileAttachment` | Soubory | Zachovat metadata; doplnit storage provider a explicitní vazby pro další typy záznamů a zákaznickou viditelnost. |
| `BillingExport`, `BillingExportItem` | Podklady pro fakturaci | Zachovat jako historický/exportní mezikrok. Nenazývat je fakturami a nepoužívat jako účetní doklady. |
| `SyncOperation` | Offline synchronizace | Zachovat pro kompatibilitu, ale cílově zavést zařízení a příchozí idempotentní mutace s payloadem a očekávanou verzí. |
| `AuditLog` | Audit | Zachovat; doplnit actor context, korelační ID a samostatný audit platformních administrátorů. |

## 3. Nové cílové entity

### Obchod a zakázky
- `Inquiry`: poptávka před vznikem zakázky.
- `Estimate`, `EstimateVersion`, `EstimateSection`, `EstimateItem`: nabídka a její neměnné verze.
- `EstimateApproval`: potvrzení konkrétní verze zákazníkem.
- `JobTask`, `JobChecklist`, `JobEvent`: úkoly, kontrolní seznamy a časová osa.
- `ChangeOrder`, `ChangeOrderItem`, `ChangeOrderApproval`: vícepráce a jejich schvalování.
- `JobCostEntry`: nákladová skutečnost oddělená od prodejní ceny a pracovního výkazu.

### Materiál a sklad
- `Supplier`, `Material`, `Warehouse`: dodavatelé, katalog materiálu a skladové lokace.
- `StockMovement`, `StockMovementLine`: neměnný zdroj pravdy o fyzickém pohybu zásob.
- `StockReservation`: rezervace, která sama nemění fyzický stav.
- `InventoryCount`, `InventoryCountLine`: inventury.
- `StockBalance`: obnovitelná projekce, nikoli primární účetní záznam.

### Doklady a finance
- `BillingDocument`, `BillingDocumentItem`, `BillingDocumentRelation`: doklady a jejich vazby.
- `Payment`, `PaymentAllocation`: skutečné peněžní úhrady.
- `InvoiceSettlement`: zápočty mezi doklady, oddělené od peněžních plateb.
- `BillingDocumentRevision` nebo neměnný snapshot při vystavení: auditní historie změn konceptu a uzamčení vystaveného dokladu.

### Zákaznický portál a soubory
- `CustomerPortalUser`, `CustomerAccessLink`: identita zákazníka a bezpečné odkazy.
- `PortalPublication`: explicitní zveřejnění konkrétního obsahu.
- `FileVisibility` a vazební tabulky pro zakázky, nabídky, deník a doklady.
- `StorageProvider` jako konfigurační vrstva nebo pole na metadatech souboru; binární obsah zůstává mimo PostgreSQL.

### Offline, licence a platforma
- `Device`, `SyncMutation`, `SyncConflict`: zařízení, příchozí mutace a konflikty.
- `Plan`, `PlanFeature`, `Subscription`, `SubscriptionEvent`: licence.
- `PlatformAdmin`, `PlatformAdminAuditLog`: oddělená správa platformy.

## 4. Konkrétní nedostatky současného schématu

1. **Fakturace zatím neexistuje.** `BillingExport` pouze sdružuje podklady. Chybí vystavené doklady, jejich neměnné snapshoty, platby, zápočty, zálohy a dobropisy.
2. **Sklad zatím neexistuje.** Alokace nákupu na zakázku není fyzický skladový pohyb. Chybí sklady/lokace, příjem, výdej, spotřeba, vratka, převod, rezervace a inventura.
3. **Nabídky a jejich verze chybí.** Není možné bezpečně doložit, jakou přesnou verzi zákazník schválil.
4. **Zákaznický portál chybí.** Není bezpečný model zákaznických identit, jednorázových odkazů a explicitního publikování obsahu.
5. **Přílohy mají úzké vazby.** Aktuální `FileAttachment` dovoluje pouze deník nebo nákupní doklad. Je potřeba rozšíření bez nebezpečných neověřených polymorfních vazeb.
6. **Offline model je pouze základní.** `SyncOperation` nemá klientský payload, zařízení, očekávanou verzi ani samostatný stav konfliktu. Unikátní `mutation_id` je dobrý začátek.
7. **Alokace nákupní položky nemají agregátní limit.** Databáze sama nekontroluje, že součet množství a částek alokací nepřekročí původní položku. Kontrola musí být transakční a souběhově bezpečná.
8. **Podklady fakturace nekontrolují shodu zakázky zdroje a exportu.** Vazba přes `company_id` brání úniku mezi firmami, ale sama nezaručuje, že pracovní výkaz nebo alokace patří stejné zakázce jako export.
9. **Souborová metadata neidentifikují storage provider.** `storage_key` je globálně unikátní, což lze zachovat, ale při více úložištích musí být jasné, kde se objekt nachází.
10. **Oprávnění nejsou zatím centrálně vynucována.** Aktuální stránka zakázek kontroluje `jobs.view_all`, ale stejný vzor musí být povinný pro všechny server actions, route handlers, exporty i stahování souborů.

## 5. Bezpečnostní poznatky z aktuální implementace

### Co je navrženo správně
- `APP_DATABASE_URL` používá aplikační roli `remeslo_web`, která dědí oprávnění z `remeslo_app`; migrace používají oddělené `DATABASE_URL`.
- `remeslo_app` je `NOLOGIN` a není vlastníkem tabulek.
- Tenant tabulky mají RLS a `FORCE ROW LEVEL SECURITY`.
- `withContext()` nastavuje `app.user_id` a `app.company_id` přes `set_config(..., true)` uvnitř transakce. Třetí argument `true` znamená lokální nastavení pro transakci, což je správný směr pro poolovaná spojení.
- Výběr firmy z cookie se ověřuje proti aktivnímu členství na serveru.
- Členství a role jsou oddělené od globální identity.

### Co musí být ověřeno nebo opraveno před produkcí
- Každá cesta k tenant datům musí používat `withContext()`; přímé použití globálního `db` klienta nad tenant tabulkami nesmí vzniknout.
- Oprávnění se musí kontrolovat centrálním serverovým helperem, nikoli jen v jednotlivých stránkách.
- Better Auth používá stejný Prisma klient. Přístup k `users`, `sessions`, `accounts` a `verifications` je globální a musí zůstat omezený na autentizační operace a serverovou logiku.
- Role `remeslo_app` má široká oprávnění SELECT/INSERT/UPDATE nad tabulkami. Nové účetní a skladové tabulky musí mít explicitní REVOKE/GRANT pravidla; vystavené doklady, revize, pohyby a audit nesmí být běžně přepisovatelné.
- RLS testy musí ověřit i přístup bez tenant kontextu, s cizím tenant ID, s podvrženým user ID a při opakovaném použití spojení z poolu.
- `own_memberships` a `own_companies` musí zůstat funkční před výběrem firmy, ale nesmí umožnit čtení cizích členství nebo dat.
- Demo účty, hesla a vývojové seed skripty nesmí být dostupné v produkčním prostředí.
- Zatím nebyl proveden runtime test, build ani test migrací. Statická kontrola zdrojů není potvrzením provozní bezpečnosti.

## 6. Doporučené pořadí technických změn

### Fáze 0 – ověření základu
1. Spustit čistou PostgreSQL instanci podle vývojového návodu.
2. Provést všechny migrace od nuly.
3. Ověřit připojení aplikační role a migrátorské role.
4. Přidat integrační testy RLS, membership, přepínání firem a opakovaného použití poolovaného spojení.
5. Přidat centrální `requirePermission()` / `withAuthorizedCompany()` a testy pro čtení, zápis, export a přílohy.

### Fáze 1 – obchodní jádro
1. Rozšířit zákazníky a adresy.
2. Rozšířit zakázky, úkoly a historii.
3. Přidat poptávky, nabídky, verze a schvalování.
4. Přidat vícepráce a schvalování změn.

### Fáze 2 – realizace a materiál
1. Doplnit komentáře a plnou historii deníku.
2. Doplnit nákladové položky.
3. Doplnit dodavatele, materiály, sklady a lokace.
4. Přidat skladové pohyby, rezervace a inventury.

### Fáze 3 – finance a portál
1. Implementovat dokladový model včetně snapshotů a uzamčení.
2. Implementovat platby, alokace, zálohy, zápočty a dobropisy.
3. Přidat účetní exporty až nad ověřeným dokladovým modelem.
4. Přidat zákaznické účty, bezpečné odkazy a publikace.
5. Rozšířit soubory a komunikaci.

### Fáze 4 – offline a licence
1. Přidat zařízení, mutace, idempotenci, versioning a konflikty.
2. Rozšířit offline podporu po doménách.
3. Přidat licence a platformní administraci.
4. Provést bezpečnostní a akceptační testy celého systému.

## 7. Databázové invarianty, které musí mít test

- Tenant vazby nikdy nesmí spojit řádky různých firem.
- Součet alokací nákupní položky nesmí překročit množství ani hodnotu položky.
- Součet alokací platby nesmí překročit částku platby.
- Součet zápočtů nesmí překročit povolenou částku zdrojového dokladu ani cílového dokladu.
- Číselná řada nesmí přidělit stejné číslo dvěma dokladům stejného typu/firmy/období.
- Vystavený doklad a jeho položky jsou neměnné; oprava vzniká novým dokladem.
- Skladový pohyb je atomický a nesmí vytvořit nepovolený záporný stav.
- Rezervace nesmí být zaměněna za fyzický výdej.
- Opakovaná offline mutace se stejným ID neprovede změnu podruhé.
- Mutace se zastaralou verzí nesmí tiše přepsat novější stav.
- Zákazník vidí pouze explicitně publikované záznamy a soubory.
- Zaměstnanec bez finančního oprávnění nezíská finance přes API, export, vyhledávání ani souborovou URL.

## 8. Otevřené rozhodovací body

Tyto body jsou jediné, které je vhodné uzavřít před vytvořením konkrétního cílového Prisma schématu:

1. **Doklady:** doporučuji jednu tabulku `billing_documents` s povinným diskriminátorem typu, striktními pravidly pro každý typ a neměnným snapshotem při vystavení. Platby a zápočty zůstanou samostatné. Pokud se ukáže, že české daňové rozdíly vyžadují oddělené tabulky, lze oddělit typové detaily bez změny společného základu.
2. **DPH:** cílový model navrhnout pro plátce i neplátce DPH od začátku. Konkrétní české sazby, režimy a tiskové náležitosti ověřit podle legislativy těsně před implementací fakturace.
3. **Sklad:** navrhnout více skladových lokací včetně vozidel. Detailní skladové workflow lze dodat později, ale pohyby a rezervace musí mít stabilní základ už v modelu.
4. **Offline:** první offline verzi omezit na přidělené zakázky, deník, práci, úkoly a fotografie. Fakturaci a skladové pohyby nechat online do chvíle, než bude vyřešená bezpečná synchronizace souběžných změn.

## 9. Co zatím nebylo provedeno

- Nebyla změněna žádná tabulka ani migrace.
- Nebylo upraveno aplikační chování.
- Nebyl spuštěn build, lint ani runtime test.
- Nebyla provedena migrace dat.
- `main` zůstává nedotčená.

Další krok po schválení mapy: navrhnout konkrétní cílové Prisma modely, složené vazby, indexy, CHECK constraints, RLS policy a rozdělení do navazujících migrací.

## Dopředná migrace 0004 – systémové role

- Přidává `roles.system_key` pro stabilní interní identifikaci OWNER, ADMIN, MANAGER a EMPLOYEE.
- CHECK constraint povoluje pouze známé systémové klíče nebo NULL pro vlastní/legacy role.
- Unikátní index brání duplicitě stejné systémové role v jedné firmě.
- Existující role se automaticky nepovyšují podle zobrazovaného názvu; po migraci zůstávají NULL, dokud neproběhne bezpečné přiřazení.
- Aplikační DB role nesmí měnit ani vkládat `system_key`; může pracovat pouze se zobrazovaným názvem. Systémové role nastavuje důvěryhodný provisioning/seed proces.
- Migrace je dopředná a nemění žádnou předchozí migraci.


## Dopředné migrace 0005–0007

### 0005 – append-only audit
- Odebere aplikační roli UPDATE, DELETE a TRUNCATE nad `audit_logs`.
- Přidá databázové triggery blokující UPDATE, DELETE a TRUNCATE i při nechtěném udělení práv.
- Audit zůstává čitelný a aplikace může pouze přidávat nové události.

### 0006 – ochrana členství a oprávnění
- Aplikační role má nad `memberships` a `role_permissions` pouze SELECT.
- Změny členství a mapování oprávnění musí probíhat přes důvěryhodný provisioning mechanismus.
- Záměrně se nevrací plošná práva webové aplikaci; jinak by chyba v endpointu mohla povýšit uživatele nebo přidat oprávnění.

### 0007 – katalog aplikačních oprávnění
- Vloží stabilní permission codes pro zákazníky a zakázky: `customers.view/create/update/archive`, `jobs.create/update/change_status/view_all`.
- Migrace je idempotentní přes `ON CONFLICT DO NOTHING`.
- Webová DB role může katalog číst, nikoli měnit.
- CI kontroluje přítomnost základních kódů a práva aplikační role.


### 0008 – ochrana kontaktních osob zákazníků
- Odebere aplikační DB roli právo fyzicky mazat záznamy `customer_contacts`.
- Kontaktní osoby zůstávají zachované; případná archivace nebo oprava musí mít explicitní doménové workflow a audit.
- CI kontroluje zákaz DELETE a ověřuje RLS/FORCE RLS také pro `customer_contacts` a `customer_addresses`.
