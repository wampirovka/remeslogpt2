# Modul zákazníků – první funkční řez

Stav: implementováno na větvi `architecture/database-v2`; automatické ověření TypeScriptu a produkčního buildu proběhlo úspěšně pro commit `08414f8787af393c4253a3ab11fc204e0a61ff64`. Následující drobné UI úpravy mají vlastní CI běh.

## Co je součástí

- Seznam aktivních zákazníků aktuálně vybrané firmy.
- Založení fyzické osoby nebo firmy.
- Evidence jména/názvu, IČO a DIČ.
- Detail zákazníka a úprava údajů.
- Archivace zákazníka jako měkké smazání; záznam zůstává v databázi kvůli historii a vazbám na zakázky.
- Počet navázaných zakázek v seznamu a detailu.
- Server-side autorizace všech operací přes `requirePermission()`.
- Tenant omezení všech databázových operací přes ověřené členství a `withContext()`.
- Auditní události `customer.created`, `customer.updated` a `customer.archived` ve stejné transakci jako změna dat.
- Optimistické zamykání přes sloupec `version`; souběžná změna nevede k tichému přepsání novějších údajů.

## Oprávnění

- Zobrazení: `customers.view`
- Vytvoření: `customers.create`
- Úprava: `customers.update`
- Archivace: `customers.archive`

OWNER a ADMIN mají podle schválené koncepce plná běžná oprávnění v rámci své firmy. Ostatní role potřebují příslušná explicitní oprávnění. Skrytí formuláře v UI je pouze UX; serverová akce oprávnění kontroluje znovu.

## Soubory

- `app/customers/page.tsx` – seznam a formulář založení.
- `app/customers/actions.ts` – serverové akce create/update/archive.
- `app/customers/[id]/page.tsx` – detail a editace.
- `app/page.tsx` – odkaz do evidence zákazníků.
- `lib/audit.ts` – transakční audit helper.

## Co zatím chybí

- Kontaktní osoby a více telefonů/e-mailů.
- Fakturační, korespondenční a realizační adresy.
- Výběr realizační adresy při zakládání zakázky.
- Vyhledávání, filtrování a stránkování větší evidence.
- Obnovení archivovaného zákazníka a bezpečné sloučení duplicit.
- Napojení zákazníka na nabídky a skutečné fakturační doklady.

Tyto funkce budou navazovat na stávající modely `CustomerContact` a `CustomerAddress`; před rozšířením schématu se nejprve ověří jejich omezení a požadované workflow.
