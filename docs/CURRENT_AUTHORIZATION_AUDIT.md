# Aktuální audit autorizace – stav větve architecture/database-v2

> Statická kontrola zdrojového kódu a migrací. Nebyl spuštěn runtime test ani databáze.
> Účel: určit bezpečný první implementační krok před přidáváním dalších modulů.

## 1. Prohlédnuté soubory

- `lib/session.ts`
- `lib/db.ts`
- `lib/auth.ts`
- `app/page.tsx`
- `app/companies/page.tsx`
- `app/api/auth/[...all]/route.ts`
- `prisma/migrations/0002_rules/migration.sql`
- `prisma/migrations/0003_auth/migration.sql`
- `prisma/schema.prisma`

## 2. Co je navrženo správně

1. Aktivní firma z cookie se ověřuje proti existujícímu aktivnímu membership.
2. Firemní dotazy používají `withContext()`, která nastavuje PostgreSQL GUC transakčně s lokálním rozsahem.
3. RLS používá `FORCE ROW LEVEL SECURITY` pro tabulky s `company_id`.
4. Aplikační role nemá `BYPASSRLS` a migrační/DB vlastnictví je oddělené.
5. Role je vázaná na membership, takže uživatel může mít v různých firmách odlišné role.
6. Přístup k zakázkám na hlavní stránce se omezuje podle permission nebo aktivního přiřazení.

## 3. Zjištěné mezery a rizika

### A. Chybí centrální permission guard

`requireMembership()` vrací množinu permission kódů, ale neposkytuje jednotné `requirePermission()` / `requireOwnerOrAdmin()`. Jednotlivé routy a server actions tak mohou snadno zapomenout kontrolu oprávnění. Před přidáním fakturace, skladu a portálu je nutné vytvořit centrální serverovou autorizační vrstvu.

### B. OWNER/ADMIN zatím nejsou vynuceni jako privilegované firemní role

Schéma obsahuje vlastní role a permission mapování, ale kód automaticky nepoznává systémové role OWNER/ADMIN. Cílově mají OWNER/ADMIN implicitně všechna firemní oprávnění, ovšem výhradně v rámci právě ověřeného membership a tenant kontextu. Doporučené řešení: stabilní interní role key/system role code, ne porovnávání přeloženého názvu role.

### C. Seznam firem a RLS je potřeba ověřit runtime testem

`app/companies/page.tsx` načítá firmy při `withContext(user.id, null, ...)`. Migrace definuje zvláštní SELECT policy `own_companies` přes membership. Záměr je správný, ale musí být ověřeno na skutečné DB roli `remeslo_web`, že uživatel vidí pouze vlastní aktivní firmy a že neexistuje cesta k výpisu všech tenantů.

### D. Auditní tabulka potřebuje silnější ochranu

Migrace odnímá aplikační roli UPDATE na `audit_logs`, ale auditní návrh potřebuje explicitní append-only pravidla také pro DELETE a jednotný zápis auditu v transakci s doménovou změnou. Před rozšířením auditu je nutné ověřit reálná DB grants a případně přidat trigger, který zakáže UPDATE/DELETE i při chybě aplikace.

### E. Permission správa má široký databázový grant

Aplikační role má obecně SELECT/INSERT/UPDATE na tabulkách a zvláštní DELETE na `role_permissions`. Serverová autorizace musí zabránit tomu, aby běžný uživatel mohl měnit vlastní oprávnění nebo přiřazovat privilegované role. Změny rolí musí být samostatná chráněná služba s ochranou posledního OWNER.

### F. Autentizace používá stejný Prisma klient jako firemní dotazy

Better Auth používá globální Prisma klient `db`; aplikační firemní dotazy mají používat `withContext()`. Je nutné udržet jasnou hranici mezi globálními autentizačními operacemi a tenant dotazy a nepoužívat globální klient pro firemní tabulky. Zkontrolovat také, zda se auth adapter nepokouší přistupovat k firemním tabulkám.

### G. Oprávnění musí platit i pro přímé API, server actions, exporty a soubory

Omezení zobrazení v UI není bezpečnostní kontrola. Každý read/write endpoint musí znovu ověřit membership, permission, tenant a případně job assignment. Souborové URL a exporty nesmějí být obcházením oprávnění.

## 4. Doporučené pořadí oprav

1. Přidat stabilní systémový identifikátor role (např. `system_key`) a seed rolí OWNER, ADMIN, MANAGER, EMPLOYEE; neodvozovat privilegia z názvu.
2. V `lib/session.ts` vytvořit typovaný `CompanyContext` a centrální helpery:
   - `requireCompanyContext()`
   - `requirePermission(permission)`
   - `requireAnyPermission([...])`
   - `requireOwnerOrAdmin()`
   - `canAccessJob(jobId, action)`
3. Vynutit, aby všechny nové server actions a route handlers používaly tyto helpery.
4. Přidat append-only audit writer a auditní DB ochranu.
5. Přidat ochranu změn rolí, posledního OWNER a předání vlastnictví.
6. Ověřit RLS a oprávnění integračními testy proti skutečné PostgreSQL DB a roli `remeslo_web`.
7. Teprve poté rozšiřovat databázi o nabídky, sklad a finance.

## 5. Nutné testy

- Uživatel ve dvou firmách má v každé jiné oprávnění.
- OWNER/ADMIN získá všechny firemní permission bez ohledu na job assignment.
- OWNER/ADMIN nikdy nepřekročí hranici firmy.
- Zaměstnanec nemůže přes API/Server Action získat finance, pokud nemá permission.
- Uživatel nemůže změnit vlastní roli nebo přidat sám sobě OWNER/ADMIN.
- Nelze odstranit ani deaktivovat posledního OWNER.
- Seznam firem vrací pouze firmy, kde má uživatel aktivní membership.
- Auditní řádky nelze UPDATE/DELETE.
- Doménová změna a její audit jsou atomické.
- Přímý request s cizím UUID neodhalí existenci záznamu jiné firmy.

## 6. Rozhodnutí, které je potřeba před implementací potvrdit

Výchozí návrh je, že **OWNER a ADMIN mají stejná plná oprávnění k běžné správě dat firmy**, ale některé bezpečnostně kritické akce zůstanou vyhrazené OWNER:
- předání vlastnictví firmy;
- odebrání/deaktivace posledního OWNER;
- změna fakturačních údajů licence/platby za platformu, pokud bude oddělena od firemní fakturace;
- případně smazání celé firmy a export/uzavření účtu.

Toto oddělení chrání firmu před situací, kdy administrátor omylem nebo úmyslně odebere majiteli přístup. Před implementací správy členů a rolí je nutné potvrdit, zda toto omezení platí.


## 7. Rozhodnutí uživatele a první implementační krok (schváleno)

Uživatel schválil rozdělení:
- OWNER a ADMIN mají stejná plná oprávnění k běžné správě dat vlastní firmy.
- Pouze OWNER může předat vlastnictví, odebrat/deaktivovat posledního OWNER a provést definitivní smazání/uzavření firmy.
- Privilegia nikdy nepřekračují tenant hranici.

První implementační krok byl proveden na této větvi:
- `Role.system_key` je stabilní interní identifikátor; zobrazovaný název role se nepoužívá pro bezpečnostní rozhodování.
- Nová dopředná migrace `0004_system_roles` přidává sloupec, CHECK constraint a unikátní klíč firmy + systémové role.
- `requireMembership()` rozpoznává OWNER/ADMIN a přidává jim wildcard oprávnění pouze v rámci právě ověřeného aktivního membership.
- Přidány helpery `requirePermission()`, `requireAnyPermission()` a `requireOwnerOrAdmin()`.
- Hlavní přehled zakázek zohledňuje plná oprávnění OWNER/ADMIN.
- Vývojový seed zakládá stabilní role OWNER, ADMIN a EMPLOYEE a umí doplnit klíč existujícím demo rolím.

### Omezení tohoto kroku

- Existující produkční/uživatelské role zůstávají po migraci s `system_key = NULL`; automatické mapování podle českého názvu by bylo nebezpečné. Před nasazením bude nutné bezpečně přiřadit systémové role konkrétním membership.
- Helpery jsou připravené pro další serverové routy a akce; zatím nebyly migrovány všechny existující endpointy.
- Nebyl proveden build, Prisma generate, aplikace migrace ani runtime integrační test. Změny proto zatím nejsou označeny jako provozně ověřené.
- Kritické OWNER-only operace zatím nemají UI ani obslužné endpointy; jejich zákaz pro ADMIN musí být vynucen při implementaci správy firmy/členů.


## 8. Další bezpečnostní zpevnění

Po implementaci guardů byla nalezena ještě důležitější DB mezera: obecný grant z migrace 0002 dovoloval aplikačnímu DB loginu zapisovat do `memberships` a `role_permissions`. To by při chybě v endpointu umožnilo eskalaci oprávnění.

Doplněno:
- migrace `0005_audit_append_only`: zákaz UPDATE/DELETE/TRUNCATE auditních událostí na úrovni DB oprávnění i triggerů,
- migrace `0006_protect_membership_and_permissions`: aplikační login má na memberships a role_permissions pouze SELECT,
- `lib/audit.ts`: pomocník pro zápis auditu ve stejné transakci jako doménová změna,
- `requireOwner()`: explicitní kontrola pouze pro OWNER,
- kritické permission codes jsou vyňaty z wildcard OWNER/ADMIN oprávnění,
- CI workflow pro PostgreSQL migrace, seed, Prisma validaci, TypeScript a produkční build.

Důsledek: budoucí správa členství/rolí musí používat důvěryhodný provisioning mechanismus. Nesmí se obnovit plošná práva INSERT/UPDATE na membership nebo role_permissions.

Stav ověření: workflow byl přidán, ale výsledek běhu zatím není k dispozici. Bez zeleného CI nelze označit migrace ani build za ověřené.
