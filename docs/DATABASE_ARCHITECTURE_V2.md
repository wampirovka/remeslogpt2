# Řemeslo – databázová architektura v2

> Stav: pracovní návrh pro kontrolu. Tento dokument popisuje cílovou architekturu; sám o sobě nemění databázové schéma ani existující migrace.
>
> Pracovní větev: `architecture/database-v2`

## 1. Cíl a architektonické zásady

Řemeslo je více-firemní provozní aplikace pro malé a střední řemeslné firmy. Databáze musí podporovat zakázky od poptávky přes nabídku a realizaci až po vyúčtování, nákup materiálu, sklad, zákaznický portál a offline práci.

Zásady:

1. **Modulární monolit.** Domény jsou oddělené v modelu a aplikační vrstvě, ale sdílejí jednu PostgreSQL databázi.
2. **Tenant izolace.** Každý firemní záznam nese `company_id`; vztahy mezi firemními záznamy jsou chráněny složenými klíči.
3. **Serverová autorizace je povinná.** RLS je druhá obranná vrstva, nikoli náhrada kontroly oprávnění v aplikaci.
4. **Historie místo přepisování.** Účetní doklady, skladové pohyby, schválení a auditní události se nemažou ani tiše nepřepisují.
5. **Přesné částky.** Peníze používají PostgreSQL `NUMERIC` / Prisma `Decimal`, nikdy `Float`.
6. **Čas a datum.** Časové okamžiky se ukládají jako `timestamptz` v UTC. Datum bez času jako `date`.
7. **Offline připravenost od začátku.** Změny klienta mají jedinečné ID, verzi záznamu a bezpečný synchronizační postup.
8. **Souborová úložiště jsou vyměnitelná.** Databáze uchovává metadata a storage key, nikoli binární obsah.
9. **Zákaznický portál je samostatná bezpečnostní hranice.** Zákazník dostává jen explicitně zveřejněný obsah.

## 2. Tenant, identita a oprávnění

### Základní entity

- `users`: globální identita uživatele.
- Better Auth tabulky: sessions, accounts a verification.
- `companies`: firma/tenant.
- `memberships`: vztah uživatele k firmě, včetně stavu členství.
- `roles`, `permissions`, `role_permissions`: role a oprávnění v rozsahu firmy.
- `job_assignments`: přiřazení člena k zakázce; samo o sobě nezakládá všechna oprávnění.
- `platform_admins`: oddělená identita/platformní oprávnění provozovatele platformy.
- `company_settings`: nastavení firmy, například měna, časové pásmo, výchozí sazby a číselné řady.

Role se váže na členství ve firmě, ne globálně na uživatele. Jeden uživatel tak může být majitelem jedné firmy a zaměstnancem jiné.

### Bezpečnostní pravidla

- Každá tenant tabulka má `company_id NOT NULL`.
- Pro tenant entity se zavádí `UNIQUE(company_id, id)`, aby na ně mohly bezpečně odkazovat složené cizí klíče.
- Tenant vazby používají `FOREIGN KEY (company_id, related_id) REFERENCES related_table(company_id, id)`.
- Aktivní firma se ověřuje podle membership na serveru při každém požadavku.
- Databázový kontext se nastavuje transakčně pomocí `SET LOCAL`, nikoli trvalým session nastavením v poolovaném spojení.
- Aplikační DB role nesmí mít `BYPASSRLS`; migrační role je oddělená.
- RLS se testuje i při chybějícím nebo podvrženém tenant kontextu.
- Globální tabulka `users` nemá automaticky přístupná všechna osobní data; její čtení a změny řídí serverová vrstva.

Platformní administrátor nesmí získat přístup k firemním datům jen tím, že má platformní roli. Každý administrátorský zásah do tenant dat musí mít explicitní důvod a auditní záznam.

## 3. Zákazníci a adresář

### Entity

- `customers`: osoba nebo firma, obchodní identita zákazníka.
- `customer_contacts`: kontaktní osoby, telefony a e-maily.
- `customer_addresses`: fakturační, realizační a další adresy.
- `customer_portal_users`: vazba přihlášeného uživatele na zákaznickou identitu.
- `customer_access_links`: jednorázové nebo časově omezené přístupové odkazy.

Přístupový token se ukládá pouze jako hash. Záznam obsahuje expiraci, rozsah oprávnění, případně vazbu na konkrétní zakázku, datum odvolání a auditní metadata. Samotný token se po vytvoření uživateli zobrazí jen jednou.

Údaje zákazníka se mohou v čase změnit. Nabídka a vystavený doklad proto ukládají vlastní snapshot údajů, které byly platné v okamžiku vytvoření nebo vystavení.

## 4. Zakázky a obchodní proces

### Entity

- `jobs`: hlavní karta zakázky.
- `job_status_history`: neměnná historie změn stavu.
- `job_assignments`: členové týmu přiřazení k zakázce.
- `job_tags`: štítky pro filtrování.
- `job_tasks` a `job_checklists`: úkoly a kontrolní seznamy.
- `job_events`: časová osa důležitých událostí.

Zakázka obsahuje zákazníka, místo realizace, odpovědnou osobu, termíny, stav a interní poznámky. Při založení zakázky se ukládá snapshot názvu zákazníka a realizační adresy, aby historický záznam zůstal srozumitelný i po změně adresáře.

Stav zakázky se mění přes aplikační službu, která současně zapíše historii. Přímé přepisování historie není povoleno.

## 5. Poptávky, nabídky a kalkulace

### Entity

- `inquiries`: přijatá poptávka.
- `estimates`: obchodní nabídka/kalkulace navázaná na zákazníka a případně zakázku.
- `estimate_versions`: neměnné verze nabídky.
- `estimate_sections`: oddíly nabídky.
- `estimate_items`: položky materiálu, práce, dopravy, režie, slev a dalších nákladů.
- `estimate_approvals`: potvrzení nebo zamítnutí konkrétní verze.

Interní nákladová kalkulace musí být oddělena od zákaznické prodejní ceny. Oprávnění k nákladům a marži jsou samostatná od oprávnění zobrazit nabídku.

Každé odeslání zákazníkovi vytvoří neměnnou verzi včetně položek, cen, textů, podmínek a příloh. Schválení zákazníkem odkazuje na konkrétní verzi a ukládá čas, identitu/kanál a důkaz souhlasu. Úprava nabídky po odeslání vytvoří novou verzi.

## 6. Realizace, práce a deník

### Entity

- `work_logs`: pracovní výkazy s pracovníkem, zakázkou, začátkem, koncem, přestávkou a stavem schválení.
- `diary_entries`: záznamy realizačního deníku.
- `diary_entry_revisions`: neměnné revize textu a metadat záznamu.
- `diary_entry_comments`: komentáře.
- `change_orders`: vícepráce a změny rozsahu.
- `change_order_items`: položky víceprací.
- `change_order_approvals`: schválení změny zákazníkem.
- `job_cost_entries`: interní nákladové položky skutečnosti.

Deník eviduje autora, čas vytvoření, čas události, text, fotografie a historii revizí. Oprava již uloženého záznamu vytvoří revizi, nikoli ztrátu původního obsahu.

Pracovní výkaz a nákladová položka jsou různé věci: pracovní výkaz zachycuje odpracovaný čas; nákladová položka může z něj vzniknout, ale může mít i jiný zdroj. Tím se zabrání dvojímu započítání.

Vícepráce mají vlastní schvalovací proces a po schválení se promítnou do rozsahu zakázky a následné fakturace.

## 7. Materiál, nákupy a sklad

### Entity

- `materials`: katalog materiálu a jednotek.
- `suppliers`: dodavatelé.
- `warehouses`: sklady a lokace; typ lokace může zahrnovat sklad, vozidlo nebo jiné místo.
- `purchase_documents`: přijaté nákupní doklady.
- `purchase_items`: položky nákupního dokladu.
- `purchase_item_allocations`: rozdělení nákupní položky mezi zakázky a/nebo skladové lokace.
- `stock_movements`: hlavička skladového pohybu.
- `stock_movement_lines`: jednotlivé pohybované položky a množství.
- `stock_balances`: odvozená projekce aktuálních zůstatků.
- `stock_reservations`: rezervace materiálu pro zakázky.
- `inventory_counts`, `inventory_count_lines`: inventury a jejich položky.

Nákupní doklad může obsahovat více položek a jedna položka může být rozdělena mezi několik zakázek nebo skladových lokací. Alokace musí být transakčně kontrolována tak, aby součet alokací nepřekročil množství a hodnotu zdrojové položky.

Skladové pohyby jsou jediným zdrojem pravdy o fyzickém stavu zásob. `stock_balances` je pouze obnovitelná projekce pro rychlé čtení. Rezervace nemění fyzický stav skladu. Výdej, spotřeba, vratka, převod a inventurní rozdíl jsou samostatné typy pohybu.

Pohyb se zapisuje atomicky: hlavička, řádky, validace dostupného množství a aktualizace projekce proběhnou v jedné transakci. Oprava se řeší storno/opačným pohybem, nikoli přepisem historie.

## 8. Fakturace a finance

### Doporučený model

- `billing_documents`: společná hlavička dokladu s typem (zálohový/proforma, daňový/fakturační, konečný, dobropis podle zvolené účetní klasifikace).
- `billing_document_items`: položky dokladu.
- `billing_document_relations`: vazby mezi doklady, například záloha započtená do konečné faktury nebo dobropis k původní faktuře.
- `payments`: skutečně přijaté/odeslané platby.
- `payment_allocations`: přiřazení skutečné platby k jednomu či více dokladům.
- `invoice_settlements`: účetní zápočty mezi doklady, které nejsou bankovní platbou.
- `number_sequences`: transakční číselné řady.

Tento návrh používá jednotnou hlavičku dokladu, protože typy sdílejí mnoho společných údajů. Jednotlivé typy ale musí mít explicitní pravidla a databázové kontroly; nesmí vzniknout univerzální tabulka bez validace.

### Neměnnost a výpočty

- Koncept/rozpracovaný doklad lze upravovat.
- Vystavený doklad je neměnný včetně snapshotu dodavatele, odběratele, adres, daňových údajů, položek, sazeb a součtů.
- Oprava vystaveného dokladu se provádí opravným dokladem nebo dobropisem.
- Skutečné platby jsou oddělené od zápočtů.
- Jedna platba může být rozdělena mezi více dokladů; jeden doklad může mít více plateb.
- Záloha se při konečném vyúčtování započítává vazbou mezi doklady, ne falešnou bankovní platbou.
- Výpočty DPH a zaokrouhlení jsou verzované a reprodukovatelné.

### Daňová a měnová pravidla

Datový model musí od začátku podporovat plátce i neplátce DPH, více sazeb a různé režimy plnění. Uživatelské rozhraní může být zpočátku orientované na CZK, ale každý doklad nese vlastní měnu a přesnou měnovou přesnost.

Konkrétní české daňové náležitosti a účetní exporty se ověří proti aktuálním právním požadavkům před implementací fakturačního modulu. Tento dokument není daňové stanovisko.

## 9. Soubory, komunikace a zákaznický portál

### Entity

- `files`: metadata souboru, MIME typ, velikost, hash, storage provider a storage key.
- vazební tabulky pro přílohy zakázek, deníku, nabídek, nákupních a fakturačních dokladů.
- `file_visibility`: interní/veřejná viditelnost a stav publikace.
- `conversations`, `messages`, `message_recipients`: komunikace.
- `notifications`: upozornění.
- `portal_publications`: explicitní zveřejnění obsahu zákazníkovi.

Binární soubory se ukládají přes rozhraní storage provideru, aby bylo možné kombinovat cloudové a vlastní úložiště. Přístup k souboru se ověřuje serverem při každém stažení; veřejné URL nesmí být trvalým obcházením oprávnění.

Zákaznický portál nezobrazuje data jen na základě toho, že zákazník zná ID zakázky. Obsah se publikuje explicitně a zákazník má přístup pouze k vlastním zakázkám a publikovaným položkám.

## 10. Offline synchronizace

### Entity

- `devices`: registrovaná zařízení a jejich stav.
- `sync_mutations`: příchozí změny s jedinečným `mutation_id`.
- verze záznamů: `version` nebo ekvivalentní optimistic concurrency token.
- `sync_conflicts`: konflikty vyžadující rozhodnutí nebo automatické řešení.

Každá mutace obsahuje alespoň:
- `company_id`, `user_id`, `device_id`;
- `mutation_id` (UUID, unikátní v rámci firmy);
- typ operace a cílový záznam;
- očekávanou verzi záznamu;
- payload a čas vytvoření klientem;
- čas přijetí serverem a výsledek zpracování.

Server nejprve ověří identitu, členství, oprávnění, tenant a verzi. Opakované doručení stejného `mutation_id` nesmí vytvořit druhou změnu. Při konfliktu se změna nesmí tiše přepsat; server vrátí strukturovaný konflikt.

### Rozsah první offline verze

Doporučený rozsah: čtení přidělených zakázek, tvorba/úprava deníku, pracovní výkazy, úkoly a pořízení fotografií. Fakturace a skladové transakce zůstanou v první verzi online nebo budou synchronizovány pouze přes přísně řízený proces.

## 11. Licence a platformní správa

### Entity

- `plans`: definice licenčních plánů.
- `plan_features`: limity a dostupné funkce.
- `subscriptions`: licence firmy, stav a období.
- `subscription_events`: historie změn licence.
- `platform_admin_audit_logs`: audit zásahů provozovatele.

Vypnutí nebo vypršení licence nesmí odstranit firemní data. Omezení funkcí se uplatní v serverové autorizační/entitlement vrstvě. Export a ukončení účtu musí mít definovaný proces.

## 12. Společné technické konvence

| Oblast | Konvence |
|---|---|
| Primární klíče | UUID |
| Tenant vazby | `company_id` + složené FK |
| Peníze | `NUMERIC` / Prisma `Decimal` |
| Časové okamžiky | `timestamptz`, UTC |
| Kalendářní datum | `date` |
| Množství | `NUMERIC` s přesností dle jednotky |
| Audit | actor, action, entity, entity_id, timestamp, metadata |
| Mazání | soft-delete pro adresář/provozní data; storno pro účetní a skladové záznamy |
| Číslování | atomické číselné řady v transakci |
| Přílohy | metadata v DB, binární obsah mimo DB |
| Soukromé tokeny | ukládat pouze hash |
| Idempotence | unikátní mutation/request ID |

Každá tabulka má mít jasně určené:
- vlastníka/doménu;
- tenant scope;
- pravidla mazání a archivace;
- oprávnění pro čtení a zápis;
- zda je záznam měnitelný, verzovaný nebo neměnný;
- auditní požadavky.

## 13. Migrační strategie z aktuální kostry

Současné schéma již obsahuje základ firem, uživatelů, membership, zákazníků, zakázek, pracovních výkazů, deníku, nákupů, souborů, synchronizačních operací a auditu.

Doporučený postup:

1. **Nejdřív stabilizovat bezpečnostní základ.** Otestovat tenant kontext, RLS, složené FK, role DB, serverové oprávnění a vícefiremního uživatele.
2. **Rozšířit zákaznický a zakázkový proces.** Doplnit kontakty, adresy, události, úkoly a vazby.
3. **Přidat nabídky.** Verze, položky, schválení a neměnné snapshoty.
4. **Doplnit realizaci.** Revize deníku, komentáře, vícepráce, nákladové položky.
5. **Rozvinout nákupy a sklad.** Dodavatelé, sklady/lokace, skladové pohyby, rezervace a inventury.
6. **Implementovat doklady a finance.** Doklady, snapshoty, platby, alokace, zápočty a dobropisy.
7. **Zabezpečit soubory a zákaznický portál.** Explicitní publikace a přístupové odkazy.
8. **Dokončit offline synchronizaci.** Idempotence, verze, konflikty, zařízení a testy opakovaného doručení.
9. **Přidat licence a platformní administraci.**

Migrace musí být postupné a zpětně kontrolovatelné. Před každou destruktivní změnou se vytvoří záloha a ověří se migrační plán. Existující data se nesmí zahodit jen kvůli čistšímu modelu.

## 14. Rizika a kontroly, které nesmí zůstat pouze v aplikační vrstvě

1. **Tenant vazby:** složené FK musí zabránit propojení záznamů různých firem.
2. **RLS:** testy musí prokázat izolaci při přepínání firmy a při chybějícím kontextu.
3. **Oprávnění:** zaměstnanec bez finančního oprávnění nesmí získat finance přes API, export, vyhledávání ani souborové URL.
4. **Nabídky:** schválení musí odkazovat na neměnnou konkrétní verzi.
5. **Doklady:** vystavené doklady nesmí být upravitelné běžnou aplikační rolí.
6. **Platby:** součet alokací nesmí překročit částku platby ani umožnit neoprávněné přealokování.
7. **Sklad:** součet alokací nákupní položky nesmí překročit její množství/hodnotu; pohyb musí být atomický.
8. **Offline:** opakovaná mutace nesmí vytvořit duplicitní záznam; stará verze nesmí přepsat novější bez řešení konfliktu.
9. **Portál:** odvolaný uživatel nebo odkaz okamžitě ztrácí přístup; zákazník nesmí hádat ID jiných zakázek.
10. **Audit:** privilegované změny a administrátorské zásahy musí být dohledatelné.

## 15. Akceptační testy architektury

- Uživatel je členem dvou firem s různými rolemi a v každé vidí pouze povolené funkce.
- Záznam firmy A nelze načíst, změnit ani propojit se záznamem firmy B.
- Zaměstnanec bez finančních oprávnění nevidí náklady, marži, faktury ani finanční exporty.
- Nabídka po odeslání zůstává neměnná a zákaznické schválení je vázáno na konkrétní verzi.
- Vystavený doklad nelze změnit; oprava vznikne novým opravným dokladem.
- Platba a zápočet se evidují odlišně a správně ovlivňují zůstatek dokladu.
- Skladový pohyb je atomický a nemůže vytvořit nepovolený záporný stav, pokud to firma výslovně nepovolí.
- Alokace nákupní položky nemohou překročit její množství nebo hodnotu.
- Opakované doručení offline mutace je idempotentní.
- Konflikt staré verze je vrácen jako konflikt, nikoli tiše uložen.
- Zákazník vidí pouze explicitně publikované informace svých zakázek.
- Odvolání členství, zařízení nebo přístupového odkazu odebere přístup.
- Platformní administrátorský zásah je auditovaný.

## 16. Rozhodnutí, která lze bezpečně odložit

Následující volby neblokují návrh jádra a mají být uzavřeny před implementací příslušného modulu:

- přesné sazby a režimy české DPH a podoba daňových dokladů;
- konkrétní účetní exporty (Pohoda, Money, ABRA nebo jiné);
- detailní workflow skladových inventur a převodů;
- přesná pravidla zákaznických notifikací;
- cenové plány a limity licencí;
- zda bude nativní Android aplikace a kdy.

Výchozí architektonické předpoklady pro další návrh:
- více skladových lokací včetně vozidel: ano;
- měna uložená na každém dokladu: ano;
- CZK jako výchozí měna české firmy: ano;
- schvalování konkrétní verze nabídky: ano;
- offline rozsah v první verzi: deník, práce, úkoly a fotografie;
- účetní exporty: samostatný modul po stabilizaci dokladového modelu.

## 17. Další technický krok

Po kontrole tohoto návrhu připravit konkrétní cílové Prisma schéma a rozdělení na bezpečné, navazující migrace. Před implementací schématu provést mapování současných modelů na cílové entity a určit, které tabulky se rozšíří, které zůstanou a které budou nahrazeny. Následně doplnit integrační testy tenant izolace, oprávnění a účetních/skladových invariantů.


## 18. Rozšíření o daňovou evidenci a administrátorské opravy

Finanční doména je dále rozpracována v dokumentu [SUKFAK_FINANCE_INTEGRATION_AND_ADMIN_EDITS.md](./SUKFAK_FINANCE_INTEGRATION_AND_ADMIN_EDITS.md). Tento dokument je součástí cílové architektury a rozšiřuje původní část 8.

Cílový rozsah zahrnuje nejen vydané faktury, ale také přijaté doklady, příjmové a výdajové pokladní doklady, bankovní účty a transakce, párování, příjmy/výdaje, kategorie daňové evidence, období, přílohy, nastavení fakturace, zákazníky/dodavatele a účetní exporty. Jednotná tabulka dokladů zůstává doporučeným základem, s přísnou validací podle typu. Platby, jejich alokace, pokladní pohyby a daňové záznamy jsou samostatné, ale propojené entity.

### Oprávnění OWNER a ADMIN

Majitel a firemní administrátor mohou zobrazit a upravit libovolný záznam své firmy bez ohledu na autora nebo přiřazení k zakázce. Toto oprávnění nesmí překročit tenant hranici.

U běžných provozních záznamů se změna uloží s auditní stopou a podle důležitosti s revizí. U schválených, účetních, platebních a skladových záznamů má OWNER/ADMIN právo chybu napravit přes řízenou opravu, storno, novou revizi nebo opravný doklad. Původní stav a historie zůstávají dohledatelné. Žádná privilegovaná oprava nesmí proběhnout beze stopy.

Auditní události jsou append-only a nemohou být přepisovány ani mazány běžnými uživateli nebo firemním administrátorem. Platformní administrace je oddělená od firemních rolí.

## 19. Cílový datový model v2

Podrobný návrh entit, vazeb, mapování současného schématu a SUKFAK 2.0, pravidel editace OWNER/ADMIN a databázových invariantů je v dokumentu [TARGET_DATA_MODEL_V2.md](./TARGET_DATA_MODEL_V2.md). Tento dokument zůstává návrhem; Prisma schéma ani migrace se zatím nemění.
