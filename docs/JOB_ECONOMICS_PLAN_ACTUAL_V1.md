# Ekonomika zakázky V1 – plán, skutečnost a výnos

## Cíl a hranice
Ekonomika zakázky poskytuje majiteli a oprávněným vedoucím přehled, zda zakázka odpovídá původnímu rozpočtu a jaký je její skutečný interní výsledek. Nejde o účetnictví ani o automatické vystavování faktur.

Zachovávají se tři nezávislé pohledy:
1. **Plán** – schválený interní rozpočet zakázky a jeho verze.
2. **Skutečnost** – skutečně spotřebovaný materiál, schválená práce a později další přímé náklady.
3. **Výnos a peníze** – zákaznické nabídky/vystavené doklady a skutečné úhrady. Vystavená faktura není přijatá platba.

Žádná interní kalkulace nesmí sama vytvořit skladový pohyb, fakturu, finanční pohyb ani daňový výdaj.

## Implementováno v první etapě

- job_cost_plans – jeden interní plán na zakázku.
- job_cost_plan_versions – koncept a publikované verze s autorem, časem a důvodem publikace.
- job_cost_plan_items – kategorie, popis, množství, jednotka a plánovaný jednotkový náklad v CZK.
- Oprávnění jobs.cost_plan.view a jobs.cost_plan.manage; OWNER/ADMIN mají standardní wildcard a MANAGER má explicitní přístup.
- Server actions pro přidání a úpravu položky konceptu, odebrání položky konceptu a publikaci.
- UI rozpočtu na detailu zakázky zobrazuje seskupené verze a součty, umožňuje upravovat položky konceptu a ukazuje kategoriální rozpad publikovaného plánu.
- Kategoriální skutečnost se zobrazuje pro materiál a práci ze skladové knihy a schválených výkazů a pro subdodávky, dopravu a ostatní z ručně evidovaných přímých nákladů.
- Plán vs. skutečnost je vyhodnocen jen při úplném ocenění evidovaných skladových a pracovních záznamů; jinak je výsledek označen jako neúplný.
- Databáze vynucuje nejvýše jeden otevřený koncept na zakázku a chrání publikované verze/položky i proti přesunu položky do jiného konceptu.
- Přímé náklady mají tenant RLS, vazbu na zakázku a autora, auditní událost, neměnné údaje a zneplatnění s důvodem místo mazání.
- Datový model podporuje jedinečný zdrojový odkaz na alokaci nákupní položky; automatické převzetí nákupních alokací do skutečných nákladů zatím není zapnuté.
- Publikovaná verze se nepřepisuje. Nová úprava po publikaci vytvoří další koncept/verzi; historická verze zůstane zachována.

Kategorie plánu: materiál, práce, subdodávka, doprava a ostatní. Interní plán není zákaznická nabídka a nezakládá výnos.

## Doménové rozlišení

### Skutečné náklady

První zdroje skutečnosti zůstávají:
- materiál: oceňované výdeje ze skladové knihy minus přesně propojené vratky;
- práce: schválené pracovní výkazy s uloženým nákladovým snapshotem.

Subdodávky, doprava a ostatní přímé výdaje se evidují jako samostatné neměnné nákladové záznamy s kategorií, datem, částkou, dodavatelem, poznámkou a autorem. Chybný záznam se zneplatní s důvodem, nemaže se. Alokaci nákupní položky služby nebo jiného přímého výdaje v CZK lze převzít do ekonomiky zakázky jako subdodávku, dopravu nebo ostatní náklad. Převzetí používá přesnou částku alokace, datum a dodavatele z dokladu. Jeden zdroj lze převzít jen jednou, a to i po zneplatnění původního nákladového záznamu. Materiál přiřazený ke skladu se nepřebírá, protože jeho skutečný náklad vzniká až při oceněné spotřebě ze skladové knihy. Doklady v cizí měně zatím vyžadují ruční zpracování; bez doloženého kurzu se částka nepřepočítává.

### Výnosy

Výnosy se zobrazují samostatně podle stavu zdroje:
- nabídnutá/schválená cena;
- vystavené fakturační doklady;
- skutečně přijaté platby přiřazené k dokladům.

Dokud není fakturační doména implementována, nesmí se výnos odvozovat z pracovních výkazů, nákupů, skladových pohybů ani ručně zadané „zaplacené“ částky. UI musí výslovně ukázat, která čísla jsou zatím nedostupná.

## Výpočty

Pro zakázku:
- plánovaný náklad = součet plánovaných nákladových řádků aktivní schválené verze;
- skutečný materiálový náklad = oceněná spotřeba minus oceněné propojené vratky;
- skutečný pracovní náklad = součet nákladových snapshotů schválených a nezrušených výkazů;
- skutečný náklad celkem = součet dostupných skutečných kategorií;
- odchylka nákladů = skutečný náklad minus plánovaný náklad.

Pokud existují neoceněné skladové řádky, výkazy bez sazby, nepropojené historické vratky nebo jiné neúplné zdroje, součet musí být označen jako **neúplný**. Nesmí se prezentovat jako přesný zisk nebo marže.

Marže a zisk se vypočítají až tehdy, když existuje důvěryhodný výnosový základ. Do té doby se zobrazuje pouze nákladová odchylka a případně schválená zákaznická cena odděleně.

## Oprávnění a audit

- Čtení interních nákladů a rozpočtů je samostatné oprávnění; zaměstnanci nevidí interní sazby, náklady, marže ani zisk.
- Změna konceptu rozpočtu vyžaduje jobs.cost_plan.manage.
- Publikace verze vyžaduje důvod.
- Každá změna rozpočtu se audituje v téže transakci.
- Přístup se ověřuje serverově, včetně tenant scope a přístupu k zakázce.
- Historické schválené verze ani skutečné nákladové snapshoty se nepřepisují.

## Další implementační kroky

1. Doplnit řízené storno a opravy nákupních dokladů tak, aby se navázané nákladové záznamy bezpečně označily jako neplatné a zůstala zachována auditní stopa.
2. Doplnit historii změn položek konceptu a explicitní vytvoření nové verze s přenosem vybraných položek z předchozí verze.
3. Připojit zákaznické nabídky a fakturaci jako samostatné domény.
4. Přidat další přímé náklady a subdodávky přes deduplikované zdrojové vazby.

## Akceptační scénáře

- Uživatel z jiné firmy nemůže plán číst ani měnit.
- Zaměstnanec bez příslušného oprávnění nevidí částky ani přes přímý endpoint.
- Koncept lze upravit, publikovanou verzi nelze přepsat ani z ní přesunout položku.
- Publikace nové verze zachová původní verzi, autora, čas a důvod.
- Souběžné úpravy položek a publikace jsou serializovány zámkem verze.
- Audit a změna rozpočtu se uloží atomicky.
- Plánované náklady se nikdy nezapočtou do skutečnosti.
- Faktura se nikdy nepovažuje za přijatou platbu.
- Neúplné zdrojové náklady zřetelně označí výsledek jako neúplný.