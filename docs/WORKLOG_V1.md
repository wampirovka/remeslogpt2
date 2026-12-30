# Pracovní výkazy V1

## Rozsah
- Výkaz je vázán na firmu, zakázku a aktivní členství pracovníka.
- Pracovník zadává začátek, konec, přestávku a stručný popis činnosti.
- Čas se ukládá jako absolutní timestamp; formulář převádí místní čas v prohlížeči podle jeho časového pásma.
- Čistá doba je rozdíl začátku a konce po odečtení přestávky.
- Nový výkaz má stav `submitted`; schvalovatel jej může změnit na `approved` nebo `rejected`.
- Každá změna stavu zvyšuje verzi a zapisuje auditní událost ve stejné transakci.
- Zaměstnanec vidí své výkazy. Vedoucí s oprávněním vidí výkazy zakázek, ke kterým je přiřazen. OWNER/ADMIN s wildcard oprávněním vidí všechny výkazy firmy.
- Schválení je chráněno kontrolou verze a stavu; opakované nebo souběžné rozhodnutí se odmítne.

## Záměrné hranice V1
- Evidence času není mzdová evidence ani automatický výpočet ceny práce.
- Nejsou zde sazby, osobní náklady ani ziskové marže.
- Oprava již odeslaného výkazu, storno a export do podkladů fakturace budou navazující část.
- Přehled zobrazuje nejvýše 200 posledních výkazů v povoleném rozsahu.

## Oprávnění
- `jobs.worklog.create`: odeslání vlastního výkazu.
- `jobs.worklog.review`: schválení nebo zamítnutí výkazu v dostupném rozsahu.
- `jobs.view_all`: přístup ke všem zakázkám a jejich výkazům.
- OWNER/ADMIN mají standardní wildcard oprávnění; role MANAGER získává přehled zakázek, odeslání a schvalování výkazů.
