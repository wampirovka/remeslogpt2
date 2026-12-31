# Zákaznický portál – bezpečnostní a datový návrh V1

## Cíl a hranice

Zákaznický portál je samostatná přístupová oblast pro zákazníky firmy. Zákazník není členem firmy a nikdy nedostává interní Membership ani oprávnění zaměstnance. Portál poskytuje přístup pouze k zákaznickým záznamům, které jsou explicitně publikované.

V1 pokrývá bezpečný základ identity, vazby na zákaznickou kartu a jednorázového přístupového odkazu. Následující obsahové části (nabídky, faktury, komunikace a další dokumenty) se připojí až po zavedení vlastních pravidel publikace.

## Identita a vazby

- Globální User zůstává jedinou přihlašovací identitou. Jeden uživatel může mít více zákaznických vazeb napříč firmami.
- CustomerPortalIdentity propojuje company_id + customer_id + user_id. Vazba má vlastní stav (invited, active, disabled), audit a jedinečnost pro zákazníka a uživatele v rámci firmy.
- Zákaznická identita se nikdy nepřevádí na Membership a nesmí se dostat do firemního výběru.
- Ověřený e-mail účtu musí odpovídat ověřenému kontaktnímu e-mailu nebo musí být vazba schválena pracovníkem firmy. Pouhá shoda neověřeného e-mailu nestačí.
- Jeden Customer může mít více identit (např. více kontaktních osob); jedna User identita může být navázána na více Customer záznamů, pokud to firma výslovně schválí.

## Jednorázové odkazy

Model CustomerPortalAccessToken ukládá pouze hash náhodného tokenu, nikdy token v otevřené podobě.

Povinná pole:
- id, company_id, customer_id
- token_hash (unikátní SHA-256 hash alespoň 32 náhodných bajtů)
- requested_email
- expires_at, used_at, revoked_at, created_at
- created_by (Membership)
- volitelný job_id pro omezený odkaz na jednu zakázku

Pravidla:
- Token je jednorázový, krátkodobý, odvolatelný a omezený na konkrétní firmu a zákazníka; případně i jednu zakázku.
- Spotřeba tokenu probíhá atomicky v transakci s podmínkou used_at IS NULL, revoked_at IS NULL a expires_at > now(). Paralelní použití musí uspět maximálně jednou.
- Po spotřebování se token nepoužívá jako dlouhodobá session. Vytvoří nebo aktivuje CustomerPortalIdentity po ověření e-mailu a přihlášení.
- Odkaz nesmí sám o sobě umožnit změnu e-mailu, převzetí cizí identity ani přístup k libovolnému jobId.
- Odesílání e-mailů bude navázáno na pozdější mail provider. Do té doby se tokeny nesmí vypisovat do běžných logů ani ukládat v otevřené podobě.

## Autorizace požadavků

Portál používá oddělený serverový guard, např. requireCustomerPortalIdentity(). Guard:
1. načte přihlášeného User přes Better Auth,
2. načte aktivní CustomerPortalIdentity,
3. ověří firmu, zákazníka a stav identity,
4. nastaví tenant DB kontext přes withContext,
5. vrací pouze customer-scoped context.

Každý dotaz musí obsahovat company_id a customer_id získané z ověřené identity. Nikdy se nesmí spoléhat na customer_id/job_id z URL nebo formuláře jako na autorizační vstup.

Customer může vidět pouze Job s odpovídajícím company_id + customer_id. Archivované zakázky budou ve výchozím stavu skryté; případná historie bude samostatné vědomé nastavení.

## Publikace obsahu

- Deník: zákazník vidí pouze položky výslovně publikované. Samotné customer_visible na FileAttachment nestačí k publikaci textu deníku.
- Přílohy: zákazník vidí jen přílohy s customer_visible = true a jen pokud patří k publikovanému záznamu. Soubor se nikdy nevydává přímou storage URL; download/preview endpoint znovu provede customer-scoped autorizaci.
- Nabídky, potvrzení a faktury: budou mít explicitní stav publikace a neměnné publikované snapshoty. Nelze automaticky zobrazit vše, co existuje interně.
- Pracovní výkazy, nákupní doklady, interní poznámky, nákladové ceny, marže, auditní logy a interní komunikace jsou zákazníkovi skryté.
- Zákaznické komentáře budou ukládány do samostatné konverzace s vlastní viditelností, nikoliv jako interní deníkové revize.

## Databáze a RLS

- CustomerPortalIdentity a CustomerPortalAccessToken mají company_id a složené FK na Customer / Membership.
- RLS musí být zapnuto a FORCE stejně jako u dalších tenant tabulek.
- Firemní role remeslo_app nesmí dostat práva k vytváření nebo měnění vazeb identity/tokenů bez aplikačního ověření a auditní transakce.
- Portálový DB kontext nesmí být zaměnitelný s kontextem zaměstnance. Doporučené GUC: app.portal_customer_id a app.portal_user_id; policy i helper musí ověřit, že jde o portálový režim.
- Serverové guardy zůstávají povinné. RLS je druhá obranná vrstva, ne náhrada autorizace.
- Všechny změny identity, vydání/odvolání/spotřeba tokenu a publikace obsahu se auditují.

## Ochrana proti zneužití

- Rate limit pro vydání tokenu a pokusy o jeho uplatnění podle IP, e-mailu a zákaznického účtu.
- Odpovědi na žádosti o odkaz nesmí prozrazovat, zda e-mail v systému existuje.
- Tokeny se nesmí logovat, analytika nesmí ukládat query string.
- Ověřit origin/host, používat HTTPS a bezpečné cookie nastavení.
- Při deaktivaci identity okamžitě zaniká portálový přístup; aktivní session musí guard kontrolovat proti DB stavu.
- Auditní události neukládají plaintext token ani citlivý obsah.

## Implementační etapy

1. Datový model identity a tokenů, migrace, RLS a testy izolace.
2. Vydání, odvolání a atomické uplatnění jednorázového odkazu.
3. Oddělené přihlášení/guard portálu a minimální stránka „Moje zakázky“.
4. Publikace deníku a bezpečné zákaznické stahování příloh.
5. Nabídky, schválení, faktury a zákaznická komunikace.

## Akceptační testy

- Uživatel bez CustomerPortalIdentity nevidí žádnou zakázku.
- Zákazník A nedostane data zákazníka B ani při změně ID v URL.
- CustomerPortalIdentity firmy A nedostane data firmy B.
- Deaktivovaná identita ztratí přístup i při existující session.
- Token je neplatný po expiraci, odvolání nebo prvním použití.
- Dva souběžné pokusy o použití tokenu mohou uspět maximálně jednou.
- Nepublikované deníkové položky a přílohy nejsou dostupné přes UI, API ani přímý endpoint.
- Zákazník nemůže otevřít interní purchase documents, work logs, billing exports ani audit.


## Rozhodnutí zákazníka o nabídce – datová vrstva V1

Migrace `0026_offer_customer_decisions` přidává append-only tabulku `offer_decisions`. Každé rozhodnutí:
- odkazuje na konkrétní publikovanou verzi nabídky, nikoliv pouze na hlavičku nabídky;
- je svázáno s aktivní `CustomerPortalIdentity` stejného zákazníka jako zakázka;
- smí se týkat pouze nejnovější publikované verze a neprošlé nabídky;
- je jedinečné pro verzi nabídky; pozdější verze může mít vlastní rozhodnutí;
- nelze upravit ani smazat.

Databázový trigger zamyká nabídku při vložení rozhodnutí, ověřuje identitu, zákazníka, publikaci, aktuálnost verze a expiraci. Tím se serializuje rozhodnutí proti souběžnému vytvoření nové verze.

## Portálové zobrazení a rozhodnutí o nabídce – aplikační vrstva V1

Implementace nyní obsahuje:
- `lib/portal-session.ts`: samostatný guard Better Auth, vyžaduje přihlášení a ověřený e-mail.
- `portal_offer_payload(uuid)`: SECURITY DEFINER read funkce vrací pouze nejnovější publikovanou verzi nabídky pro aktivní identitu stejného zákazníka a firmy.
- `portal_decide_offer(uuid, uuid, OfferDecisionType, varchar)`: explicitní rozhodnutí přes databázovou funkci. Server předává ID verze, kterou zákazník skutečně viděl. Funkce zamkne nabídku, ověří aktivní identitu, ověří, že předaná verze je stále nejnovější publikovaná a neprošlá, a zapíše append-only rozhodnutí.
- Stránka `/portal/offers/[id]` a server action pro přijetí/odmítnutí. Zákaznický POST nepoužívá firemní Membership.

Původní tříargumentová funkce rozhodnutí je aplikační roli odebrána; povolena je pouze varianta svázaná s konkrétním ID publikované verze. Databázové migrace a základní testy nabídek procházejí CI; aplikační TypeScript kontrola je samostatný krok a musí projít před označením této části za ověřenou.

## Pozvánky a přehled zákazníka – aplikační vrstva V1

Implementováno:
- Na kartě zákazníka lze vytvořit jednorázovou pozvánku pro konkrétní e-mail. Token má 32 náhodných bajtů, do databáze se ukládá pouze SHA-256 hash a platnost je 24 hodin.
- Vydání i odvolání pozvánky kontroluje aktivní firemní Membership a oprávnění `customers.portal.manage` (OWNER/ADMIN mají standardní wildcard).
- Na kartě zákazníka lze aktivní identitu deaktivovat a znovu aktivovat. Deaktivace okamžitě odebere portálový přístup a automaticky odvolá nepoužité pozvánky pro daný e-mail.
- Pozvánku lze před použitím odvolat. Vydání, odvolání, uplatnění i změna stavu identity se zapisuje do append-only audit logu.
- GET stránka pozvánky token nespotřebuje. Uplatnění je explicitní POST, který v databázové funkci zamkne token, ověří expiraci, odvolání, jednorázové použití, přihlášení a přesnou shodu ověřeného e-mailu.
- Uplatnění vytvoří/aktivuje CustomerPortalIdentity. Deaktivovanou identitu nelze pozvánkou znovu aktivovat.
- `portal_customer_overview()` vrací pouze zákazníky aktivních identit, jejich nearchivované zakázky a publikované nabídky. Stránka `/portal` zobrazuje přehled „Moje zakázky“.
- Odkaz se zobrazí správci pouze při vytvoření. E-mailový provider zatím není připojen, takže firma musí odkaz zákazníkovi předat bezpečným kanálem.

**Zbývající omezení:** veřejná registrace Better Auth je stále vypnutá a účty zakládá správce. Zákazník tedy musí mít již existující účet s ověřeným e-mailem. Chybí automatické e-mailové doručování, rate limiting, publikace deníku a příloh a detailní zákaznická komunikace. Přístup k portálu není produkčně připraven, dokud nebudou doplněny tyto provozní ochrany a integrační testy souběžného uplatnění tokenu.

GET nikdy nespotřebovává přístupový token; rozhodnutí nabídky je explicitní POST svázaný s přesnou publikovanou verzí.


## Zveřejnění stavebního deníku

- Firemní uživatel s oprávněním `jobs.diary.edit` může u jednotlivého zápisu samostatně zapnout nebo vypnout viditelnost zákazníkovi.
- Nové zápisy jsou ve výchozím stavu neveřejné. Zákazník uvidí pouze aktuální revizi výslovně zveřejněného zápisu.
- Fotografie a soubory mají vlastní příznak `customer_visible`; zákazník uvidí pouze přílohy, které jsou zveřejněné samostatně a patří ke zveřejněnému zápisu.
- Portálové čtení ověřuje aktivní identitu zákazníka pro konkrétního zákazníka a zakázku. Přímé tabulkové čtení není zákazníkovi uděleno.
- Stahování a náhledy souborů používají oddělenou databázovou funkci, která vrací metadata pouze při současném splnění obou příznaků viditelnosti a aktivního přístupu. Soubory zůstávají v privátním úložišti.
- Zveřejnění a skrytí zápisu se zapisuje do auditního logu. Změny viditelnosti příloh se již auditují samostatně.
- Zákazník nevidí interní zápisy ani přílohy, které firma výslovně nezveřejnila.


## Komunikace mezi zákazníkem a firmou

- Konverzace je vedena samostatně pro každou zakázku. Zákazník vidí pouze zakázky navázané na jeho aktivní zákaznickou identitu.
- Zákazník odesílá zprávy přes databázovou funkci, která ověřuje přihlášeného uživatele, aktivní identitu, zákazníka zakázky a stav zakázky.
- Firemní uživatel potřebuje oprávnění `jobs.portal_messages`; navíc musí mít přístup k zakázce podle běžných pravidel přiřazení nebo oprávnění `jobs.view_all`.
- Zprávy jsou append-only: aplikace neposkytuje mazání ani přepis odeslaných zpráv. Každá zpráva obsahuje autora a čas odeslání.
- Zprávy se neodesílají e-mailem ani SMS. Jde o komunikaci uvnitř portálu; notifikace budou samostatná navazující etapa.
- Přímý zákaznický přístup k tabulce je omezen RLS a oprávněními. Zákaznické čtení a zápis probíhá přes úzce vymezené SECURITY DEFINER funkce.
