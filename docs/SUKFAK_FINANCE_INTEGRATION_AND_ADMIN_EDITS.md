# Řemeslo – integrace SUKFAK 2.0 a pravidla správy záznamů

> Stav: návrhový podklad po statickém průzkumu repozitáře SUKFAK 2.0.
> Cílová větev: `architecture/database-v2` v repozitáři `wampirovka/remeslogpt2`.
> Zatím se nepřenáší aplikační kód ani databázová migrace. Jde o návrh cílového modelu a pravidel.

## 1. Rozhodnutí

Řemeslo bude obsahovat plnohodnotný finanční a daňově-evidenční modul. Nebude to samostatný přilepený fakturační formulář. Modul bude sdílet zákazníky, dodavatele, zakázky, nákupy, soubory, oprávnění a audit s ostatními částmi Řemesla.

Základní principy:
- Přebíráme ověřitelné funkční nápady a doménovou logiku ze SUKFAK 2.0.
- Nepřebíráme automaticky jeho databázové schéma ani implementaci. Řemeslo má jiný tenant model, UUID, RLS, složené vazby a offline požadavky.
- Účetní a daňová evidence bude navržena už nyní, implementovaná postupně.
- Všechny firemní záznamy musí být opravitelné majitelem a firemním administrátorem, bez ohledu na autora nebo přiřazení k zakázce.
- Oprava nesmí potichu zničit účetní stopu, schválenou verzi, původní doklad ani skladovou historii.

## 2. Co bylo nalezeno v SUKFAK 2.0

Repozitář: https://github.com/wampirovka/SukFak-2.0
Prohlédnutá větev: `main`.

### Datový model, který má smysl převzít jako funkční inspiraci

- `Company`: IČO/DIČ, sídlo, kontakty, web, logo, bankovní údaje, režim DPH, výchozí splatnost a styl dokladů.
- `Customer`: osoba/firma, identifikační a kontaktní údaje, adresa, poznámka a aktivita.
- `NumberingSeries`: typ dokladu, rok, prefix, další číslo, délka číslování.
- `Invoice` + `InvoiceItem`: faktura, položky, termíny, symboly, měna, snapshot prodávajícího a kupujícího, částky.
- `Payment`: úhrada dokladu, datum, částka, způsob a poznámka.
- `InvoiceAdvanceApplication`: započtení zálohy do konečné faktury.
- `CashDocument`: pokladní doklad navázaný na hotovostní platbu.
- `FinancialAccount`: bankovní účet nebo pokladna, počáteční zůstatek.
- `FinanceCategory`: kategorie příjmů a výdajů, směr a daňová uznatelnost.
- `Income`, `Expense`: skutečné příjmy a výdaje s datem, částkou, účtem, kategorií a vazbou na fakturu/platbu u příjmů.
- `AuditLog`: kdo, kdy a jakou entitu změnil.
- `CompanyMember`: role OWNER, ADMIN, EMPLOYEE, ACCOUNTANT.
- Pomocná logika pro výpočet položek faktur, stav faktury a rezervaci číselné řady.

V projektu jsou také obrazovky/API pro faktury, zálohy, úhrady, pokladnu, zákazníky, nastavení firmy, číselné řady, přehledy a import/export.

### Důležité nedostatky, které nesmíme přenést do Řemesla

1. **Model dokladu je užší než požadovaný cílový rozsah.** Enum `InvoiceType` obsahuje INVOICE, ADVANCE a CORRECTIVE, ale není zde plnohodnotně vyřešena celá klasifikace proforma výzev, daňových dokladů k přijaté záloze, konečných dokladů a dalších pokladních dokladů.
2. **Pokladní doklad je příliš jednoduchý.** `CashDocument` má částku, datum, číslo a vazbu na platbu, ale chybí plnohodnotný typ příjem/výdej, protistrana, účel, účetní kategorie, položky, storno vazby a nezávislé pokladní pohyby.
3. **Platba je svázána s jednou fakturou.** Pro Řemeslo potřebujeme platbu rozdělit mezi více dokladů a doklad uhradit více platbami. Proto použít `payments` + `payment_allocations`, nikoli pouze `payment.invoice_id`.
4. **Zálohy a zápočty potřebují přesnější model.** Zachovat samostatnou vazbu mezi zálohovým a konečným dokladem a ověřovat limity na obou stranách.
5. **Příjmy/výdaje nejsou dostatečně navázány na zdrojové doklady.** Výdaj potřebuje vazbu na přijatý doklad a případně nákupní doklad, dodavatele, přílohy a zakázku. Ručně zadaný výdaj musí být také možný.
6. **Bankovní evidence není bankovní deník.** `FinancialAccount` a příjmy/výdaje jsou základ, ale chybí import bankovních výpisů, jednotlivé bankovní transakce, párování, duplicity a rozpracované/nezaúčtované položky.
7. **Kategorie jsou příliš jednoduché.** Potřebujeme vlastní kategorie, jejich archivaci, směr, daňový režim, případně členění podle daňové evidence a mapování do účetního exportu. Historické záznamy nesmějí změnit význam, když se kategorie později upraví.
8. **Snapshot dokladu není úplný.** Řemeslo musí při vystavení uchovat přesné údaje stran, adresy, položky, množství, ceny, slevy, DPH, součty, měnu, symboly, platební podmínky a použité nastavení výpočtu.
9. **Číslování musí být souběhově bezpečné.** Rezervace čísla musí proběhnout atomicky, nesmí záviset na prostém načtení a následném navýšení bez ochrany proti souběhu.
10. **Audit je pouze základní.** V Řemesle musí uchovávat strukturované změny před/po, aktéra, čas, důvod, zdroj, korelační ID a případně schválení.
11. **Vícefiremní bezpečnost se musí přizpůsobit Řemeslu.** SUKFAK má jednodušší `companyId` vztahy a role. Do Řemesla přebíráme pouze doménové koncepty, ne jeho bezpečnostní implementaci.
12. **Statická kontrola není runtime audit.** Zde uvedené závěry vycházejí ze zdrojového kódu a schématu na GitHubu. Nebyl spuštěn SUKFAK, nebyla testována databáze ani ověřena legislativní správnost výstupů.

## 3. Cílový rozsah finančního modulu Řemesla

### 3.1 Nastavení firmy a fakturace

Samostatné nastavení v rozsahu firmy:
- obchodní a fakturační identita: název, právní forma, IČO, DIČ, sídlo, provozovna, kontakty;
- režim DPH, zdaňovací období a potřebné daňové parametry;
- bankovní účty, IBAN, BIC/SWIFT a výchozí účet;
- výchozí měna, jazyk a časové pásmo;
- výchozí splatnost, způsoby úhrady a texty dokladů;
- číselné řady oddělené podle typu dokladu a období;
- vzhled PDF, logo, podpis, patička, platební QR a variabilní symbol;
- výchozí nastavení zákazníka a dodavatele, individuální splatnost a platební podmínky;
- šablony a předvyplněné texty;
- historie změn nastavení.

Nastavení se verzují nebo snapshotují tam, kde ovlivňují vystavený doklad. Změna firemního DIČ nebo bankovního účtu nesmí zpětně změnit již vystavené faktury.

### 3.2 Adresář zákazníků a dodavatelů

Adresář bude společná doména, nikoli dvě nesouvisející tabulky:
- `parties`: osoba nebo organizace, zákazník, dodavatel nebo obojí;
- `party_identifiers`: IČO, DIČ, případně zahraniční identifikátory;
- `party_contacts`: kontaktní osoby, telefony a e-maily;
- `party_addresses`: fakturační, dodací, provozní a jiné adresy;
- `party_payment_terms`: splatnost, preferovaný způsob úhrady a další obchodní podmínky;
- `party_notes` a štítky;
- archivace místo tvrdého mazání.

Stávající `Customer` v Řemesle lze rozšířit nebo migrovat na společný adresář. Nesmí se ztratit vazby zakázek a historické snapshoty.

### 3.3 Doklady

Jedna společná tabulka hlaviček `billing_documents` s přísným diskriminátorem typu a typově specifickými pravidly. Doporučené typy:
- vydaná faktura;
- zálohová výzva/proforma;
- daňový doklad k přijaté záloze;
- konečná faktura/vyúčtování;
- dobropis/opravný daňový doklad;
- přijatá faktura;
- přijatý dobropis;
- příjmový pokladní doklad;
- výdajový pokladní doklad;
- případně interní doklad pro opravy evidence, pokud bude mít jasně definovaný význam.

Společná položková tabulka může být použita tam, kde typ položky dává smysl; pokladní doklady mohou mít vlastní jednoduché řádky nebo pouze účel a částku podle zvoleného typu. Doklady musí nést směr, stav, datum vystavení, datum plnění/přijetí, splatnost, měnu, protistranu, symboly, daňové souhrny, vazby na zakázky a původní doklady.

### 3.4 Platby, banky a pokladny

- `financial_accounts`: bankovní účty a pokladny.
- `financial_transactions`: skutečné pohyby na účtu/pokladně.
- `payments`: platby a jejich obchodní význam.
- `payment_allocations`: rozdělení platby mezi doklady.
- `cash_movements`: příjmy/výdaje hotovosti, počáteční stav a převody mezi pokladnou a bankou.
- `bank_statement_imports`, `bank_statement_lines`: import a jednotlivé řádky výpisu.
- `payment_matches`: párování bankovního pohybu s platbou/dokladem.
- `invoice_settlements`: nepeněžní zápočty mezi doklady.

Jedna ekonomická událost nesmí být zaevidována dvakrát jako příjem nebo výdaj. Například hotovostní úhrada faktury vytvoří platbu a odpovídající pokladní pohyb propojené jedním zdrojem, nikoli dva nezávislé příjmy.

### 3.5 Daňová evidence

- `tax_evidence_entries`: skutečný daňově relevantní příjem/výdaj s datem, částkou, měnou, směrem, kategorií, protistranou a vazbou na zdroj.
- `tax_categories`: kategorie podle požadované struktury daňové evidence.
- `tax_periods`: období a uzavření období.
- `tax_adjustments`: auditované opravy/úpravy s důvodem.
- `tax_evidence_attachments`: účtenky, faktury a další důkazní dokumenty.
- `tax_reports`: reprodukovatelné přehledy/exportní dávky.

Evidence se řídí skutečným datem přijetí/vydání peněz tam, kde to vyžaduje zvolený daňový režim. Vystavení faktury vytvoří pohledávku/závazek, ale samo o sobě nesmí být automaticky zaměněno za příjem/výdaj v daňové evidenci. Konkrétní daňová pravidla je nutné ověřit před implementací a v nastavení firmy zohlednit její režim.

### 3.6 Přehledy a exporty

- příjmy a výdaje podle období a kategorie;
- hotovostní pokladny a bankovní účty;
- pohledávky, závazky, po splatnosti;
- přehled DPH, pokud se firmy týká;
- přijaté/vydané doklady;
- neuhrazené zálohy a jejich započtení;
- export CSV/XLSX/PDF a účetní exportní formáty jako samostatné adaptéry;
- export musí zaznamenat filtr, období, čas vytvoření a verzi výstupu.

## 4. Napojení na provozní části Řemesla

- Zakázka může být zdrojem nabídky, vícepráce, vydané faktury, nákupu a nákladové položky.
- Jedna nákupní faktura může být rozdělena mezi více zakázek a skladových lokací.
- Jedna platba může být rozdělena mezi více faktur.
- Jedna faktura může být uhrazena více platbami.
- Zákazník a dodavatel sdílejí adresář, ale oprávnění a zákaznický portál zůstávají oddělené.
- Záznamy z deníku a fotografie mohou být připojeny k zakázce a případně zveřejněny zákazníkovi.
- Změna adresáře nesmí změnit snapshot historického dokladu.
- Finance a marže zůstanou skryté zaměstnancům bez příslušného oprávnění.

## 5. Pravidla úprav záznamů – majitel a administrátor

Toto je požadavek první třídy v architektuře, nikoli dodatečná funkce.

### 5.1 Rozsah oprávnění

Role `OWNER` a `ADMIN` v rámci konkrétní firmy mají mít oprávnění:
- zobrazit a upravit libovolný firemní záznam bez ohledu na jeho autora;
- upravit záznam i tehdy, když není přiřazen k dané zakázce;
- opravovat zákazníky, dodavatele, adresy, zakázky, termíny, pracovní výkazy, deník, úkoly, nákupy, skladové záznamy, doklady, platby, kategorie, nastavení a přílohy podle pravidel dané domény;
- obnovit archivovaný provozní záznam, pokud to jeho stav dovoluje;
- provést administrátorskou opravu i u záznamu, který je pro běžné role uzamčený.

Oprávnění platí pouze uvnitř firmy, ve které má uživatel roli OWNER/ADMIN. Firemní administrátor automaticky nezískává přístup do jiné firmy. Platformní administrátor je samostatná role a jeho přístup k obsahu firem musí být zvlášť auditovaný.

### 5.2 Tři režimy změny

**A. Běžně upravitelné záznamy**

Zákazníci, kontakty, adresy, poznámky, úkoly, termíny, neuzavřené pracovní výkazy a další provozní data:
- OWNER/ADMIN může upravit libovolné pole.
- Uloží se auditní záznam s hodnotami před/po.
- U významných záznamů se uchová revize.
- Smazání je standardně soft-delete/archivace, ne fyzické odstranění.

**B. Schválené nebo historicky významné záznamy**

Například schválená nabídka, schválený deník, uzavřený pracovní výkaz nebo schválená vícepráce:
- Běžný uživatel již nemůže měnit schválený obsah.
- OWNER/ADMIN může otevřít řízenou opravu nebo vytvořit novou revizi.
- Původní stav a schválení zůstávají dohledatelné.
- Oprava zaznamená důvod, aktéra, čas a vazbu na původní verzi.
- Pokud změna ovlivňuje zákazníka, nabídku nebo vyúčtování, musí být možné vyžádat nové schválení.

**C. Účetní, platební a skladové záznamy**

Vystavené doklady, přijaté/vydané pokladní doklady, zaúčtované platby, uzavřená daňová období a zaúčtované skladové pohyby:
- OWNER/ADMIN má právo chybu napravit, ale systém nesmí umožnit neviditelné přepsání historie.
- U vystaveného dokladu se provede opravný doklad, storno a nové vystavení nebo jiný legislativně správný opravný postup.
- U platby se použije storno/reverzace nebo auditovaná změna alokace. Původní bankovní/hotovostní pohyb zůstane dohledatelný.
- U pokladny se chyba opraví stornem/opravným pohybem, aby seděl průběžný zůstatek a návaznost na doklad.
- U skladového pohybu se vytvoří opačný/opravný pohyb, nikoli přepis původního pohybu.
- Uzavřené období lze znovu otevřít jen privilegovanou operací s důvodem a auditem; případně se oprava zařadí do aktuálního otevřeného období podle daňových pravidel.
- Původní dokument, číslo, snapshot a auditní stopa se nesmí ztratit.

### 5.3 Povinný audit každé administrátorské opravy

Auditní událost má obsahovat minimálně:
- `company_id`, `actor_user_id`, roli aktéra;
- typ operace: create/update/archive/restore/void/correct/reopen/approve;
- typ a ID cílového záznamu;
- hodnoty před a po změně nebo odkaz na neměnnou revizi;
- povinný důvod u privilegované opravy, storna, obnovení nebo znovuotevření období;
- čas v UTC;
- zdroj změny (web, mobil, offline sync, import, systémová automatika);
- korelační/request ID a případně ID zařízení;
- informaci, zda změna ovlivnila finanční stav, daňovou evidenci nebo sklad.

Auditní záznam nesmí být upravitelný běžným uživatelem ani OWNER/ADMIN. Oprava chybného auditního záznamu se řeší novou auditní událostí.

### 5.4 Uživatelské rozhraní

- U OWNER/ADMIN se zobrazí akce „Upravit“ i u záznamů vytvořených jiným uživatelem.
- U uzamčených záznamů se místo nebezpečného přímého přepisu zobrazí „Opravit“, „Stornovat“ nebo „Vytvořit opravný doklad“ podle typu.
- Detail záznamu bude mít historii změn: kdo, kdy, co změnil a proč.
- Oprávnění se kontroluje na serveru pro každou operaci. Skrytí tlačítka v UI není bezpečnostní opatření.
- API, exporty, offline synchronizace i přímé stahování příloh musí používat stejnou autorizační politiku.
- OWNER/ADMIN může zobrazit i historii a archivované záznamy v rozsahu své firmy.

## 6. Doporučené cílové modely pro audit a opravy

- `audit_logs`: neměnný append-only audit událostí.
- `record_revisions`: verze vybraných upravitelných záznamů, včetně diff/snapshot.
- `record_corrections`: řízené opravy uzamčených záznamů s důvodem a vazbou na originál.
- `document_relations`: vazby storno, opravný doklad, náhrada, záloha a konečné vyúčtování.
- `financial_transactions`: zdrojová evidence skutečných pohybů.
- `stock_movements`: neměnná skladová historie.
- `period_closures`: uzavření a auditované znovuotevření období.

Ne každý řádek musí mít plný JSON snapshot. Pro důležité doménové entity je vhodná explicitní revizní tabulka; pro ostatní lze použít strukturovaný audit diff. Citlivé údaje a tajné tokeny se do auditních diffů nesmí ukládat v otevřené podobě.

## 7. Doporučené pořadí implementace finančního modulu

1. Základ adresáře zákazníků/dodavatelů a nastavení firmy.
2. Číselné řady, šablony a společný dokladový model.
3. Vydané faktury, zálohy, konečné doklady a dobropisy.
4. Platby, alokace plateb, pokladny a pokladní doklady.
5. Přijaté faktury, účtenky, výdaje a přílohy.
6. Bankovní účty, import výpisů a párování.
7. Daňová evidence příjmů/výdajů, kategorie, období a přehledy.
8. Účetní exporty a pokročilé daňové přehledy.
9. Majetek a další evidence podle potvrzeného rozsahu.

První fáze může běžet souběžně s vývojem zakázek. Databázové vazby na zakázky a nákupy se však navrhnou od začátku.

## 8. Akceptační testy pro úpravy

- OWNER může upravit záznam vytvořený jiným zaměstnancem.
- ADMIN může upravit záznam, ke kterému není přiřazen.
- OWNER/ADMIN nikdy neuvidí ani nezmění záznam jiné firmy jen změnou ID.
- Zaměstnanec nemůže obejít omezení přes API, export nebo offline mutaci.
- Každá administrátorská oprava uloží aktéra, důvod a hodnoty před/po.
- Auditní historie nelze přepsat ani smazat.
- Vystavená faktura zůstane reprodukovatelná v původním znění i po změně zákazníka nebo nastavení firmy.
- Oprava faktury vytvoří správnou opravnou vazbu, nikoli tichý přepis.
- Storno hotovostního pohybu zachová původní doklad i návaznost zůstatku.
- Oprava skladového pohybu zachová původní pohyb a vytvoří odpovídající korekci.
- Znovuotevření uzavřeného období vyžaduje oprávnění, důvod a audit.

## 9. Co je potřeba ověřit před implementací

- České daňové a účetní požadavky na jednotlivé typy dokladů, jejich opravy, číslování a uchovávání.
- Zda první verze daňové evidence pokrývá jen evidenci příjmů/výdajů, nebo i další požadované pomocné evidence.
- Konkrétní formáty importu bankovních výpisů a účetních exportů.
- Zda se daňová období budou uzavírat měsíčně, ročně, nebo oběma způsoby.
- Jaké druhy majetku a odpisů mají být v první verzi.

## 10. Co se zatím nezměnilo

- Repozitář SUKFAK 2.0 byl pouze čten a staticky analyzován.
- Do SUKFAK 2.0 nebyla zapsána žádná změna.
- V Řemesle nebylo změněno Prisma schéma ani žádná migrace.
- Nebyl spuštěn build, runtime test ani databázová migrace.
- Dokument je návrhem pro další kontrolu; není potvrzením daňové správnosti.
