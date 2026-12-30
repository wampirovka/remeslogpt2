# Řemeslo – cílový datový model v2 (pracovní návrh)

> Stav: návrh pro architektonickou kontrolu. Nejde o Prisma schema ani o databázovou migraci.
> Rozsah: cílové entity, vazby, invarianty a mapování ze současného schématu a SUKFAK 2.0.

## 1. Rozhodnutí, která návrh respektuje

- Hlavní pracovní repozitář je `wampirovka/remeslogpt2`, větev `architecture/database-v2`.
- Stávající databázové schéma se zatím nemění.
- Řemeslo je multi-tenant modulární monolit; všechny firemní entity jsou izolované přes `company_id`.
- Majitel (`OWNER`) a firemní administrátor (`ADMIN`) mohou spravovat libovolný záznam své firmy bez ohledu na autora nebo přiřazení k zakázce.
- Oprávnění OWNER/ADMIN nepřekračuje hranici firmy. Platformní administrátor je samostatná identita a každý jeho přístup do firemních dat musí být zdůvodněný a auditovaný.
- Historie se nemaže. U běžných dat se ukládají revize/audit; u účetních, platebních a skladových záznamů se oprava provádí opravnou operací.
- Doklad, pohledávka/závazek, skutečný peněžní pohyb a jeho daňové zachycení jsou rozdílné pojmy a nesmějí se zaměnit.

## 2. Cílové domény a entity

### 2.1 Identita, firma a přístup

Zachovat a rozšířit:
- `users`, `sessions`, `accounts`, `verifications`
- `companies`, `memberships`, `roles`, `permissions`, `role_permissions`
- `job_assignments`
- `company_settings`, `company_billing_settings`, `company_finance_settings`
- `platform_admins`, `platform_admin_audit_logs`

Nastavení fakturace a financí patří firmě, nikoli uživateli: identifikační údaje prodávajícího, DIČ/IČO, DPH status, výchozí splatnost, měna, bankovní účty, platební texty, logo, číselné řady a šablony. Změna nastavení nesmí zpětně změnit již vystavené doklady.

### 2.2 Adresář obchodních partnerů

Cílově zavést společný koncept `business_parties` nebo zachovat oddělené `customers` a `suppliers` s jasným pravidlem sdílení údajů. Jeden subjekt může být současně zákazník i dodavatel, proto nesmí vzniknout duplicitní záznamy bez možnosti propojení.

Doporučené entity:
- `business_parties`: právní/jmenná identita, IČO, DIČ, typ osoby, aktivita.
- `business_party_roles`: role customer/supplier v rámci firmy.
- `business_party_contacts`, `business_party_addresses`.
- `party_payment_details` podle potřeby.

Převod současného zákazníka na společnou entitu musí zachovat ID nebo zajistit mapovací tabulku. Doklady vždy uchovají vlastní snapshot protistrany a adresy.

### 2.3 Zakázky a realizace

Zachovat a rozšířit:
- `jobs`, `job_status_history`, `job_assignments`
- `work_logs`, `diary_entries`, `diary_entry_revisions`
- doplnit `diary_entry_comments`, `job_tasks`, `job_events`
- `inquiries`, `estimates`, `estimate_versions`, `estimate_items`, `estimate_approvals`
- `change_orders`, `change_order_items`, `change_order_approvals`
- `job_cost_entries`

Nabídka, interní kalkulace a skutečné náklady jsou oddělené vrstvy. Zákaznické schválení odkazuje na konkrétní neměnnou verzi nabídky. OWNER/ADMIN může opravit i cizí záznam, ale schválený obsah se opravuje novou revizí a podle dopadu může vyžadovat nové schválení.

### 2.4 Doklady a pohledávky/závazky

Doporučený model pro vydané doklady:
- `billing_documents`: tenant, typ, stav, číslo, data vystavení/splatnosti/DUZP, měna, protistrana, zakázka, snapshot prodávajícího a odběratele, součty, daňový režim, verze výpočtových pravidel, vazba na originál.
- `billing_document_items`: popis, množství, jednotka, jednotková cena, sleva, sazba/režim DPH, základ, daň a celková částka.
- `billing_document_relations`: záloha, konečné vyúčtování, dobropis, storno, náhrada nebo jiná právně definovaná vazba.
- `receivables_payables` nebo odvozený registr otevřených položek: pohledávka/závazek vznikající z příslušného dokladu, nikoli z bankovní platby.
- `number_sequences`: transakční číslování podle firmy, typu, období a případně provozovny.

Typy dokladů se musí právně a procesně rozlišit. Proforma/výzva k záloze nemusí být daňovým dokladem. Daňový doklad k přijaté záloze, konečná faktura a dobropis mají odlišné významy. Konkrétní české náležitosti a DPH pravidla se ověří před implementací; enum se nesmí uzavřít dříve, než bude hotová právní kontrola.

Koncepty a neodeslané návrhy lze editovat. Vystavený doklad je neměnný. Oprava OWNER/ADMIN se provádí korekčním procesem (opravný doklad/dobropis/storno a nové vystavení podle typu), nikoli přepsáním původního PDF nebo snapshotu.

### 2.5 Přijaté doklady, nákupy a výdaje

Rozlišit:
- `purchase_documents` / `purchase_items`: provozní nákup materiálu a vazby na zakázky/sklad.
- `received_documents` / `received_document_items`: přijaté faktury, účtenky a jiné výdajové doklady v daňové evidenci.
- Vazba nákupního dokladu na přijatý účetní doklad může být 1:1, 1:N nebo N:1 podle skutečného případu; model musí umožnit propojení bez dvojího zaúčtování.

Přijatý doklad eviduje dodavatele a jeho snapshot, číslo, data, měnu, položky, DPH údaje, kategorii/daňovou uznatelnost, přílohy a případné alokace na zakázky. Samotné zaevidování přijaté faktury ještě není automaticky peněžním výdajem v hotovostní daňové evidenci.

### 2.6 Peněžní účty, pohyby a párování

Zavést:
- `financial_accounts`: bankovní účet nebo pokladna, typ, měna, počáteční stav, identifikace účtu, aktivita.
- `financial_transactions`: skutečný příjem/výdaj na účtu, datum, částka, měna, protistrana, kategorie, zdroj/import, popis a stav.
- `payment_allocations`: rozdělení jedné platby mezi více pohledávek/dokladů; podporuje částečné úhrady.
- `transaction_matches`: párování importované bankovní transakce s interním pohybem/dokladem.
- `cash_documents`: příjmový nebo výdajový pokladní doklad s vlastním číslováním, vazbou na pokladnu a pohyb.
- `financial_categories`: kategorie příjmů/výdajů a daňová klasifikace.
- `tax_evidence_entries`: buď odvozený registr, nebo uzamčený klasifikační záznam navázaný na skutečný pohyb.

Základní invariant: faktura není příjem. Faktura vytváří pohledávku; skutečně přijaté peníze vytvářejí finanční transakci; její alokace snižuje zůstatek pohledávky; daňová evidence hotovostního typu vychází z příslušného skutečného pohybu. Jeden pohyb nesmí být do daňové evidence započten dvakrát.

Zápočty mezi doklady jsou nepeněžní operace a mají samostatnou entitu `document_settlements`; nesmí se tvářit jako bankovní platba.

### 2.7 Sklad

Zachovat `purchase_documents`, `purchase_items`, `purchase_item_allocations`, rozšířit:
- `materials`, `units`
- `warehouses` / `stock_locations`
- `stock_movements`, `stock_movement_lines`
- `stock_reservations`
- `inventory_counts`, `inventory_count_lines`
- obnovitelnou projekci `stock_balances`

Fyzický stav zásob vychází z pohybů. Rezervace není výdej. Oprava zaúčtovaného pohybu se provádí protisměrným pohybem. Nákupní položka může být rozdělena mezi zakázky a lokace, přičemž součet alokací se kontroluje transakčně.

### 2.8 Soubory, komunikace a zákaznický portál

Rozšířit `files` a `file_attachments` o typované vazby nebo obecný bezpečný attachment model pro nabídky, zakázky, deník, přijaté/vydané doklady, pokladní doklady a komunikaci. Uchovávat metadata, hash, storage provider a storage key; soubory servírovat pouze po serverové autorizaci.

Doplnit `portal_publications`, `customer_portal_users`, `customer_access_links`, `conversations`, `messages`, `notifications`. Zákazník vidí pouze explicitně publikovaný obsah svých zakázek.

### 2.9 Historie, opravy a synchronizace

Zachovat a rozšířit:
- `audit_logs`: append-only auditní stopa.
- `record_revisions`: revize editovatelných záznamů.
- `record_corrections`: řízené opravy uzamčených záznamů.
- `sync_operations` / `sync_mutations`: idempotentní offline změny.
- `sync_conflicts`, `devices`.
- `period_closures`: uzavření a auditované znovuotevření období.

Audit musí nést firmu, aktéra, jeho roli, akci, typ a ID entity, čas, důvod, předchozí a nové hodnoty nebo odkaz na revizi, zdroj (web/mobil/offline/import/systém), request/correlation ID a dopad na finance/sklad. Tajné tokeny a citlivé údaje se do diffů neukládají.

## 3. Přesná pravidla editace podle typu záznamu

| Kategorie | OWNER/ADMIN | Zachování historie |
|---|---|---|
| Zákazník, kontakt, adresa, nastavení | Přímá úprava všech polí | Audit diff, verze |
| Zakázka, termín, úkol, poznámka | Přímá úprava | Audit diff; významné revize |
| Pracovní výkaz před schválením | Přímá úprava | Audit diff |
| Schválený výkaz / deník / nabídka | Řízená oprava nebo nová revize | Původní verze a schválení zůstávají |
| Koncept dokladu | Přímá úprava | Audit |
| Vystavený doklad | Opravný doklad/storno dle typu | Původní snapshot a číslo zůstávají |
| Bankovní import / zaúčtovaná platba | Oprava párování/alokace nebo reverzace | Původní pohyb zůstává |
| Pokladní doklad | Storno a opravný doklad/pohyb | Číslování a historie zůstávají |
| Skladový pohyb | Opravný/protisměrný pohyb | Původní pohyb zůstává |
| Uzavřené daňové období | Znovuotevření s důvodem, nebo oprava v otevřeném období podle pravidel | Audit uzavření i otevření |

OWNER/ADMIN může zahájit každý povolený opravný postup i u záznamu, který vytvořil jiný uživatel nebo ke kterému není přiřazen. Každá privilegovaná oprava vyžaduje důvod. Záznamy jiné firmy jsou vždy mimo rozsah tohoto oprávnění.

## 4. Mapování současného schématu Řemesla

| Současný model | Cílový postup |
|---|---|
| `Company`, `User`, `Membership`, `Role`, `Permission`, `RolePermission` | Zachovat; doplnit firemní nastavení a oddělenou platformní správu |
| `Customer`, `CustomerContact`, `CustomerAddress` | Rozšířit nebo migrovat na business parties; zachovat vazby a snapshoty |
| `Job`, `JobAssignment`, `JobStatusHistory` | Zachovat; doplnit úkoly, události, nabídky a změnové listy |
| `WorkLog`, `DiaryEntry`, `DiaryEntryRevision` | Zachovat; doplnit komentáře a plný audit revizí |
| `PurchaseDocument`, `PurchaseItem`, `PurchaseItemAllocation` | Zachovat jako provozní nákup; rozšířit o dodavatele, přijaté doklady a skladové pohyby |
| `File`, `FileAttachment` | Rozšířit typy vazeb a publikaci do portálu |
| `BillingExport`, `BillingExportItem` | Zachovat jako podklad pro fakturaci; nenahrazují skutečné vydané doklady |
| `NumberSequence` | Rozšířit na více typů dokladů a bezpečné transakční čerpání |
| `SyncOperation` | Rozšířit na plnohodnotnou idempotentní synchronizaci a konflikty |
| `AuditLog` | Zpevnit jako append-only audit, doplnit důvod, roli, před/po a zdroj |

## 5. Mapování SUKFAK 2.0

Staticky ověřené modely SUKFAK zahrnují `FinancialAccount`, `FinanceCategory`, `Income`, `Expense`, `Invoice`, `InvoiceItem`, `Payment`, `InvoiceAdvanceApplication`, `CashDocument`, `NumberingSeries`, `Customer`, `Company` a `AuditLog`.

| SUKFAK | Cílové Řemeslo | Poznámka |
|---|---|---|
| `Invoice`, `InvoiceItem` | `billing_documents`, `billing_document_items` | Zachovat snapshoty, ale rozlišit právní typy dokladů |
| `InvoiceAdvanceApplication` | `billing_document_relations` / `document_settlements` | Rozlišit započtení zálohy od skutečné platby |
| `Payment` | `financial_transactions`, `payment_allocations` | Nynější vazba jedné platby na jednu fakturu je příliš úzká |
| `CashDocument` | `cash_documents` + finanční pohyb | Příjmový/výdajový doklad, vlastní číslování a návaznost na pokladnu |
| `FinancialAccount` | `financial_accounts` | Sjednotit banku a pokladnu typem účtu |
| `FinanceCategory` | `financial_categories` | Rozšířit o daňové klasifikace a účinnost |
| `Income`, `Expense` | `financial_transactions` | Sjednotit příjem/výdaj směrem pohybu, ne duplikovat tabulky |
| `NumberingSeries` | `number_sequences` | Přenést pravidla řad, nikoli nutně původní ID |
| `Customer` | `business_parties` | Sdílený adresář zákazníků a dodavatelů |
| `AuditLog` | `audit_logs` | Rozšířit strukturu a zajistit append-only |

SUKFAK model `Income` obsahuje současně vazbu na fakturu a volitelnou vazbu na platbu; cílový model tuto logiku normalizuje do skutečného pohybu a samostatných alokací. Model `Expense` má textového dodavatele; cílově se má odkazovat na dodavatele/adresář a uchovat snapshot.

## 6. Kritické databázové invarianty

1. Všechny firemní vztahy jsou chráněny složenými tenant FK (`company_id` + ID).
2. OWNER/ADMIN oprávnění je kontrolováno serverově a vždy v kontextu aktivní firmy.
3. RLS je další obranná vrstva; platformní servisní přístup má samostatný a auditovaný mechanismus.
4. Jedna platba může být alokována na více dokladů; součet alokací nepřekročí částku platby ani otevřenou částku dokladů.
5. Jedna pohledávka může mít více částečných úhrad.
6. Zápočet není peněžní pohyb.
7. Vystavený doklad je reprodukovatelný z uloženého snapshotu a výpočtové verze.
8. Stejná finanční transakce nesmí vytvořit duplicitní daňový příjem/výdaj.
9. Skladový zůstatek je projekce pohybů; pohyb nelze tiše přepsat.
10. Auditní události nelze upravit ani odstranit běžnými aplikačními rolemi.
11. Opakovaná offline mutace se stejným ID nezpůsobí duplicitní efekt.
12. Import, synchronizace a API používají stejnou autorizaci a audit jako běžné UI.

## 7. Neuzavřené body, které skutečně vyžadují další ověření

Tyto body nyní neblokují návrh entity a vazeb:
- přesné právní typy a náležitosti českých dokladů a záloh;
- pravidla DPH, zaokrouhlení a okamžik daňového zachycení podle režimu firmy;
- pravidla uzavírání období a oprav po uzavření;
- účetní exporty a bankovní importy;
- konkrétní rozsah evidence majetku a odpisů.

Nejde o rozhodnutí, která má uživatel dělat naslepo. Připraví se konkrétní varianty s dopady a zdroji, až budou potřeba pro implementaci příslušného modulu.

## 8. Další krok

Po schválení cílového modelu připravit Prisma návrh po doménách a mapu migrací. Před změnou produkčního schématu doplnit testy tenant izolace, OWNER/ADMIN oprav, neměnnosti dokladů, alokací plateb, skladových invariantů a idempotence offline synchronizace. Žádná existující migrace se nepřepisuje; nové změny jsou pouze dopředné migrace.
