# Autorizace, audit a bezpečnostní testy – implementační kontrakt

Stav: návrh + první infrastrukturní implementace na větvi `architecture/database-v2`.
Tento dokument je závazný podklad pro další endpointy, server actions a aplikační moduly.

## 1. Rozhodovací pravidla

### Tenant hranice
- Každá operace s firemními daty musí nejprve ověřit přihlášeného uživatele a aktivní membership.
- Každý dotaz na tenant data musí běžet uvnitř `withContext(userId, companyId, fn)`.
- `companyId` se nesmí přebírat jako důvěryhodný údaj z request body. Smí pocházet pouze z ověřeného membership / serverové session.
- RLS je druhá obranná vrstva, nikoliv náhrada aplikační autorizace.
- ID záznamu samo o sobě nikdy nedokazuje oprávnění k jeho čtení ani změně.

### Role
| Role | Běžná firemní data | Správa členů a rolí | Kritické operace |
|---|---|---|---|
| OWNER | vše | vše | pouze OWNER |
| ADMIN | vše | vše, kromě změny OWNER a vlastnictví | zakázáno |
| MANAGER | podle přidělených permissions | podle permissions | zakázáno |
| EMPLOYEE | podle přidělených permissions a přiřazení | zakázáno | zakázáno |
| vlastní role | pouze explicitní permissions | pouze explicitní permissions | zakázáno |

Systémová role se identifikuje výhradně přes `Role.system_key`, nikdy podle zobrazovaného názvu.

Kritické permission codes, které nesmí wildcard OWNER/ADMIN obejít:
- `company.transfer_ownership`
- `company.delete`
- `company.close_permanently`
- `company.remove_last_owner`

Pro tyto operace používej `requireOwner()`. Pro běžnou správu rolí/členů používej `requireOwnerOrAdmin()` a navíc explicitně zakaž ADMIN měnit nebo deaktivovat OWNER membership.

## 2. Použití guardů

- `requireMembership()`: přihlášený uživatel + aktivní členství ve vybrané firmě.
- `requirePermission(code)`: konkrétní oprávnění; OWNER/ADMIN mají wildcard, s výjimkou výše uvedených kritických operací.
- `requireAnyPermission(codes)`: alespoň jedno z oprávnění.
- `requireOwnerOrAdmin()`: běžná administrace firmy.
- `requireOwner()`: pouze vlastník, zejména kritické operace.
- `AuthorizationError`: typovaná chyba 403; route handlers ji musí převést na HTTP 403, nikoliv vracet detail interní chyby.

Guard musí být volán na serveru v každé route/server action. Skrytí tlačítka v UI není autorizace.

## 3. Auditní události

Audit je append-only:
- aplikační DB role smí pouze SELECT a INSERT,
- UPDATE, DELETE a TRUNCATE jsou zakázané oprávněními i databázovými triggery,
- událost se zapisuje ve stejné transakci jako doménová změna,
- pokud auditní zápis selže, musí se rollbacknout i doménová změna.

Pomocník: `lib/audit.ts`.

Vzor použití:

```ts
const context = await requirePermission("customers.update");

await withContext(context.user.id, context.membership.company_id, async (tx) => {
  await tx.customer.update({
    where: { company_id_id: {
      company_id: context.membership.company_id,
      id: customerId,
    } },
    data: { name: newName, version: { increment: 1 } },
  });

  await recordAuditEvent(tx, {
    companyId: context.membership.company_id,
    userId: context.user.id,
    action: "customer.updated",
    entity: "customer",
    entityId: customerId,
    data: { changedFields: ["name"] },
  });
});
```

Příklad je vzor transakčního pořadí; konkrétní Prisma where unique selector musí odpovídat skutečnému modelu a generovanému klientovi. Nikdy nezapisuj hesla, tokeny, celé platební údaje ani zbytečné osobní údaje do audit payloadu.

Doporučená pole payloadu:
- změněná pole,
- původní a nová hodnota pouze pokud je to nutné a bezpečné,
- zdroj operace (web, offline sync, platform admin),
- korelační/mutation ID.

## 4. Pravidla pro opravy záznamů

- Běžné provozní údaje: OWNER/ADMIN mohou opravit záznam bez ohledu na autora nebo přiřazení; změna musí být auditována.
- Schválené pracovní výkazy: oprava musí zachovat historii schválení a původní hodnoty.
- Vystavené finanční doklady: neměnit snapshot; oprava přes opravný doklad.
- Peněžní pohyby a skladové pohyby: nepřepisovat historii; oprava přes storno/opravný pohyb.
- Auditní log: nikdy neupravovat ani nemazat.

## 5. Bezpečnostní testovací matice

Před nasazením musí automatické integrační testy ověřit minimálně:

| Test | Očekávaný výsledek |
|---|---|
| Uživatel bez session | redirect/login nebo 401 |
| Neaktivní membership | přístup odmítnut |
| Uživatel firmy A čte ID z firmy B | žádný záznam / 404, nikdy data B |
| Změna company ID v request body | bez vlivu; použije se ověřené membership |
| EMPLOYEE čte nepřiřazenou zakázku bez permission | odmítnuto |
| EMPLOYEE čte přiřazenou zakázku | povoleno podle permission |
| MANAGER bez konkrétní permission | 403 |
| OWNER čte libovolnou zakázku své firmy | povoleno |
| ADMIN čte libovolnou zakázku své firmy | povoleno |
| ADMIN volá převod vlastnictví | 403 |
| ADMIN maže firmu / posledního OWNER | 403 |
| OWNER provádí kritickou operaci | povoleno po splnění doménových podmínek |
| aplikační DB role mění `roles.system_key` | DB permission denied |
| aplikační DB role aktualizuje audit | DB permission denied / trigger |
| aplikační DB role maže audit | DB permission denied / trigger |
| aplikační DB role truncate audit | DB permission denied / trigger |
| auditní insert selže | doménová změna rollback |
| souběžná změna stejné verze záznamu | konflikt, žádné tiché přepsání |

## 6. Aktuální implementační stav

Hotovo v kódu/migracích:
- stabilní `Role.system_key`,
- wildcard OWNER/ADMIN v ověřené firmě,
- centrální permission guardy,
- explicitní OWNER-only guard a ochrana kritických permission codes,
- ochrana `roles.system_key` před aplikačním zápisem,
- append-only ochrana `audit_logs`,
- transakční audit helper.

Zatím nehotovo:
- migrace guardů do všech budoucích route handlers/server actions (aktuálně je aplikace téměř prázdná),
- správa členů/rolí a workflow převodu vlastnictví,
- automatické integrační testy s PostgreSQL rolemi `remeslo_web` a `remeslo_app`,
- převod existujících produkčních rolí na system_key; názvy rolí se nesmí automaticky mapovat,
- runtime build, Prisma generate a aplikace migrací.

## 7. Povinný testovací postup
1. V čisté PostgreSQL databázi spustit všechny migrace od 0001.
2. Vygenerovat Prisma klienta.
3. Spustit vývojový seed a ověřit opakované spuštění seedu.
4. Připojit se aplikačním loginem `remeslo_web`, nikoliv DB ownerem.
5. Ověřit RLS pro dvě firmy a všechny role.
6. Ověřit nemožnost změnit system_key a auditní historii.
7. Spustit TypeScript check a produkční build.
8. Výsledky zaznamenat; bez těchto kroků nepovažovat bezpečnost ani build za ověřené.


## 8. Dodatečná ochrana proti eskalaci oprávnění na úrovni DB

Kontrola odhalila, že původní obecný grant `SELECT, INSERT, UPDATE` by umožnil aplikačnímu DB loginu zapisovat do `memberships` a `role_permissions`. To je nepřijatelné: chyba v endpointu by mohla změnit roli uživatele nebo přidat oprávnění.

Migrace `0006_protect_membership_and_permissions` proto:
- ponechává aplikačnímu loginu pouze SELECT na `memberships`,
- ponechává aplikačnímu loginu pouze SELECT na `role_permissions`,
- veškeré změny členství a mapování oprávnění vyhrazuje důvěryhodnému provisioning procesu.

Seed běží přes `DATABASE_URL` (DB owner), nikoliv přes `APP_DATABASE_URL`. Budoucí administrace členů a rolí musí být navržena jako řízený provisioning/bezpečná DB funkce; nesmí se jednoduše vrátit plošná práva INSERT/UPDATE.

## 9. CI

Přidán workflow `.github/workflows/ci.yml`, který na pracovní větvi a při PR do main ověřuje:
1. čistou instalaci závislostí,
2. všechny databázové migrace na PostgreSQL 16,
3. vývojový seed,
4. Prisma validaci,
5. TypeScript,
6. produkční build.

CI používá pouze dočasnou testovací DB a testovací auth secret. Žádné produkční přístupy nejsou potřeba.
