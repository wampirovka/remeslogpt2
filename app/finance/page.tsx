import Link from "next/link";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { createFinanceAccount, createFinanceCategory, createFinancialMovement, reverseFinancialMovement, correctCashVoucher } from "./actions";

export const dynamic = "force-dynamic";
const money = (value: number, currency: string) => new Intl.NumberFormat("cs-CZ", { style: "currency", currency }).format(value);
const date = (value: Date) => new Intl.DateTimeFormat("cs-CZ", { timeZone: "UTC" }).format(value);

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ account?: string; category?: string; movement?: string; voucher?: string }> }) {
  const context = await requirePermission("finance.view");
  const params = await searchParams;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date());
  const canManageAccounts = context.permissions.has("*") || context.permissions.has("finance.accounts.manage");
  const canManageCategories = context.permissions.has("*") || context.permissions.has("finance.categories.manage");
  const canCreateMovements = context.permissions.has("*") || context.permissions.has("finance.movements.create");
  const canReverseMovements = context.permissions.has("*") || context.permissions.has("finance.movements.reverse");
  const canViewVouchers = context.permissions.has("*") || context.permissions.has("finance.vouchers.view");
  const canManageVouchers = context.permissions.has("*") || context.permissions.has("finance.vouchers.manage");
  const data = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const [accounts, categories, movements, invoicePaymentMovementIds, cashVouchers] = await Promise.all([
      tx.financeAccount.findMany({ where: { company_id: context.membership.company_id }, orderBy: [{ is_active: "desc" }, { account_type: "asc" }, { name: "asc" }] }),
      tx.financeCategory.findMany({ where: { company_id: context.membership.company_id, is_active: true }, orderBy: [{ direction: "asc" }, { name: "asc" }] }),
      tx.financialMovement.findMany({ where: { company_id: context.membership.company_id }, include: { account: true, category: true, creator: { include: { user: true } }, reversalMovements: true, purchasePaymentAllocations: true }, orderBy: [{ occurred_on: "desc" }, { created_at: "desc" }], take: 50 }),
      tx.$queryRaw<Array<{ movement_id: string }>>`SELECT movement_id FROM payment_allocations WHERE company_id = ${context.membership.company_id}::uuid`,
      canViewVouchers ? tx.cashVoucher.findMany({ where: { company_id: context.membership.company_id }, include: { movement: { include: { account: true } }, reversesVoucher: true }, orderBy: [{ issued_on: "desc" }, { created_at: "desc" }], take: 100 }) : Promise.resolve([]),
    ]);
    const balances = await tx.financialMovement.groupBy({ by: ["account_id", "direction"], where: { company_id: context.membership.company_id }, _sum: { amount: true } });
    return { accounts, categories, movements, balances, invoicePaymentMovementIds, cashVouchers };
  });
  const allocatedMovementIds = new Set(data.invoicePaymentMovementIds.map((row) => row.movement_id));
  const accountBalances = new Map<string, number>();
  for (const balance of data.balances) {
    const value = Number(balance._sum.amount ?? 0) * (balance.direction === "income" ? 1 : -1);
    accountBalances.set(balance.account_id, (accountBalances.get(balance.account_id) ?? 0) + value);
  }
  return <main className="page-shell">
    <header className="page-header"><div><div className="eyebrow">FIRMA · FINANCE</div><h1>Finance</h1><p>Bankovní a pokladní pohyby, fakturace a peněžní daňová evidence.</p><nav style={{display:"flex",gap:12,flexWrap:"wrap"}}><Link href="/finance/invoices">Fakturace a zálohy</Link>{(context.permissions.has("*")||context.permissions.has("finance.purchase_payments.view"))&&<Link href="/finance/payables">Úhrady dodavatelů</Link>}<Link href="/">Zpět na přehled</Link></nav></div></header>
    {params.account === "created" && <p role="status">Účet nebo pokladna byla založena.</p>}
    {params.category === "created" && <p role="status">Kategorie byla vytvořena.</p>}
    {params.movement === "created" && <p role="status">Finanční pohyb byl zaevidován.</p>}
    {params.movement === "reversed" && <p role="status">Pohyb byl stornován. Původní záznam zůstal zachovaný.</p>}
    {params.voucher === "corrected" && <p role="status">Pokladní doklad byl opraven a změna zaznamenána.</p>}
    <section className="panel"><h2>Účty a pokladny</h2>
      {data.accounts.length === 0 ? <p>Zatím není založen žádný bankovní účet ani pokladna.</p> : <div className="worklog-list">{data.accounts.map(account => <article className="worklog-row" key={account.id}><div className="worklog-main"><strong>{account.name}</strong><span>{account.account_type === "bank" ? "Bankovní účet" : "Pokladna"} · {account.currency}{account.bank_account_number ? " · " + account.bank_account_number + (account.bank_code ? "/" + account.bank_code : "") : ""}{account.iban ? " · " + account.iban : ""}{!account.is_active ? " · neaktivní" : ""}</span></div><strong>{money(accountBalances.get(account.id) ?? 0, account.currency)}</strong></article>)}</div>}
      {canManageAccounts && <><h3>Přidat účet nebo pokladnu</h3><form action={createFinanceAccount} className="worklog-form">
        <label>Typ<select name="account_type" defaultValue="bank"><option value="bank">Bankovní účet</option><option value="cash">Pokladna</option></select></label>
        <label>Název<input name="name" required maxLength={120} placeholder="Hlavní účet" /></label>
        <label>Měna<input name="currency" defaultValue="CZK" required maxLength={3} /></label>
        <label>Číslo účtu<input name="bank_account_number" maxLength={64} /></label>
        <label>Kód banky<input name="bank_code" maxLength={8} /></label>
        <label>IBAN<input name="iban" maxLength={34} /></label>
        <label>Počáteční zůstatek<input name="opening_amount" type="number" min="0" step="0.01" /></label>
        <label>Směr počátečního zůstatku<select name="opening_direction"><option value="income">Kladný zůstatek</option><option value="expense">Záporný zůstatek</option></select></label>
        <label>Datum počátečního zůstatku<input name="opening_date" type="date" /></label>
        <button type="submit">Založit účet</button>
      </form></>}
    </section>
    {canViewVouchers && <section className="panel"><h2>Pokladní doklady</h2><p>Příjmové a výdajové pokladní doklady se vytvářejí automaticky při zaevidování hotovostního pohybu. Bankovní pohyby ani počáteční zůstatky doklad nevytvářejí.</p>
      {data.cashVouchers.length === 0 ? <p>Zatím nejsou vystavené žádné pokladní doklady.</p> : <div className="worklog-list">{data.cashVouchers.map(voucher => <article className="worklog-row" key={voucher.id}><div className="worklog-main"><strong>{voucher.voucher_number} · {voucher.voucher_type === "receipt" ? "Příjmový pokladní doklad" : "Výdajový pokladní doklad"}</strong><span>{date(voucher.issued_on)} · {voucher.movement.account.name} · {voucher.counterparty || "Bez protistrany"}</span><span>{voucher.purpose || "Bez účelu"}{voucher.reversesVoucher ? " · Storno dokladu " + voucher.reversesVoucher.voucher_number : ""}</span><Link href={"/finance/cash-vouchers/" + voucher.id}>Zobrazit a vytisknout</Link>
        {canManageVouchers && <details><summary>Opravit textové údaje</summary><form action={correctCashVoucher} className="worklog-form"><input type="hidden" name="voucher_id" value={voucher.id}/><label>Protistrana<input name="counterparty" defaultValue={voucher.counterparty ?? ""} maxLength={200}/></label><label>Účel platby<input name="purpose" defaultValue={voucher.purpose ?? ""} maxLength={500}/></label><label>Důvod opravy<input name="reason" required minLength={5} maxLength={1000}/></label><button type="submit">Uložit opravu</button></form></details>}</div><strong>{money(Number(voucher.amount),voucher.currency)}</strong></article>)}</div>}
    </section>}
    <section className="panel"><h2>Kategorie příjmů a výdajů</h2>
      {data.categories.length === 0 ? <p>Zatím nejsou vytvořené žádné kategorie.</p> : <div className="worklog-list">{data.categories.map(category => <article className="worklog-row" key={category.id}><div className="worklog-main"><strong>{category.name}</strong><span>{category.direction === "income" ? "Příjem" : "Výdaj"} · {category.code} · {category.tax_treatment === "deductible" ? "daňově uznatelná" : category.tax_treatment === "non_deductible" ? "daňově neuznatelná" : "daňové zařazení neurčeno"}</span></div></article>)}</div>}
      {canManageCategories && <><h3>Přidat kategorii</h3><form action={createFinanceCategory} className="worklog-form">
        <label>Směr<select name="direction"><option value="income">Příjem</option><option value="expense">Výdaj</option></select></label>
        <label>Název<input name="name" required maxLength={120} /></label>
        <label>Interní kód<input name="code" required maxLength={40} placeholder="material" /></label>
        <label>Daňové zařazení<select name="tax_treatment"><option value="unknown">Zatím neurčeno</option><option value="deductible">Daňově uznatelné</option><option value="non_deductible">Daňově neuznatelné</option></select></label>
        <button type="submit">Přidat kategorii</button>
      </form></>}
    </section>
    {canCreateMovements && <section className="panel"><h2>Nový příjem nebo výdaj</h2>
      {data.accounts.filter(account => account.is_active).length === 0 ? <p>Nejdřív založte bankovní účet nebo pokladnu.</p> : <form action={createFinancialMovement} className="worklog-form">
        <label>Účet<select name="account_id" required>{data.accounts.filter(account => account.is_active).map(account => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</select></label>
        <label>Typ pohybu<select name="direction"><option value="income">Příjem</option><option value="expense">Výdaj</option></select></label>
        <label>Datum<input name="occurred_on" type="date" required /></label>
        <label>Částka<input name="amount" type="number" min="0.01" step="0.01" required /></label>
        <label>Protistrana<input name="counterparty" maxLength={200} /></label>
        <label>Popis<input name="description" maxLength={500} /></label>
        <label>Externí reference<input name="external_reference" maxLength={120} /></label>
        <label>Kategorie<select name="category_id"><option value="">Bez kategorie</option>{data.categories.map(category => <option key={category.id} value={category.id}>{category.direction === "income" ? "Příjem" : "Výdaj"} · {category.name}</option>)}</select></label>
        <button type="submit">Zaevidovat pohyb</button>
      </form>}
    </section>}
    {(context.permissions.has("*") || context.permissions.has("finance.tax_export")) && <section className="panel"><h2>Daňová evidence · export</h2><p>Export zahrnuje skutečné bankovní a pokladní pohyby podle data úhrady. Vystavená faktura bez platby se jako příjem nezapočítá.</p><form action="/finance/tax-export" method="get" className="worklog-form"><label>Od<input type="date" name="from" required defaultValue={today.slice(0,4)+"-01-01"}/></label><label>Do<input type="date" name="to" required defaultValue={today}/></label><button type="submit">Stáhnout CSV pro daňovou evidenci</button></form><form action="/finance/tax-export" method="get" className="worklog-form"><input type="hidden" name="format" value="summary"/><label>Od<input type="date" name="from" required defaultValue={today.slice(0,4)+"-01-01"}/></label><label>Do<input type="date" name="to" required defaultValue={today}/></label><button type="submit">Stáhnout souhrn příjmů a výdajů CSV</button></form></section>}
    <section className="panel"><h2>Poslední pohyby</h2>
      {data.movements.length === 0 ? <p>Žádné finanční pohyby zatím nejsou evidovány.</p> : <div className="worklog-list">{data.movements.map(movement => <article className="worklog-row" key={movement.id}><div className="worklog-main"><strong>{movement.description || (movement.movement_kind === "opening" ? "Počáteční zůstatek" : "Finanční pohyb")}</strong><span>{date(movement.occurred_on)} · {movement.account.name} · {movement.category?.name ?? "Bez kategorie"} · {movement.counterparty ?? movement.creator.user.name}</span>{movement.movement_kind === "reversal" && <span>Storno důvod: {movement.reversal_reason}</span>}{canReverseMovements && movement.movement_kind === "transaction" && (movement.reversalMovements.length ? <span>Stornováno pohybem {movement.reversalMovements[0].id.slice(0,8)}</span> : (allocatedMovementIds.has(movement.id) || movement.purchasePaymentAllocations.length) ? <span>Nejdříve je nutné zrušit přiřazení k dokladům.</span> : <form action={reverseFinancialMovement} className="worklog-form"><input type="hidden" name="movement_id" value={movement.id}/><label>Důvod storna<input name="reason" minLength={5} maxLength={1000} placeholder="Například duplicitně zadaná platba" required/></label><button type="submit">Stornovat pohyb</button></form>)}</div><strong>{movement.direction === "income" ? "+" : "−"}{money(Number(movement.amount), movement.currency)}</strong></article>)}</div>}
    </section>
  </main>;
}
