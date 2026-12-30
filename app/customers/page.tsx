import Link from "next/link";
import { withContext } from "../../lib/db";
import { requirePermission } from "../../lib/session";
import { createCustomer } from "./actions";

export const dynamic = "force-dynamic";

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; archived?: string }>;
}) {
  const context = await requirePermission("customers.view");
  const customers = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.customer.findMany({
      where: { company_id: context.membership.company_id, archived_at: null },
      include: { _count: { select: { jobs: true } } },
      orderBy: { name: "asc" },
    }),
  );
  const params = await searchParams;
  const canCreate = context.permissions.has("*") || context.permissions.has("customers.create");

  return (
    <main className="customer-page app-shell">
      <header className="app-header">
        <div><div className="eyebrow">ADRESÁŘ FIRMY</div><h1>Zákazníci</h1><p className="muted">{context.membership.company.name}</p></div>
        <Link className="subtle-link" href="/">← Zpět na přehled</Link>
      </header>
      <nav className="main-nav"><Link href="/">Přehled</Link><Link href="/customers" aria-current="page">Zákazníci</Link></nav>
      {params.created === "1" && <p role="status">Zákazník byl uložen.</p>}
      {params.archived === "1" && <p role="status">Zákazník byl archivován.</p>}

      {canCreate && <section className="customer-form-card" style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 24 }}>
        <h2>Nový zákazník</h2>
        <form action={createCustomer} style={{ display: "grid", gap: 10 }}>
          <label>
            Typ zákazníka
            <select name="type" required defaultValue="person" style={{ display: "block", width: "100%", padding: 10 }}>
              <option value="person">Fyzická osoba</option>
              <option value="company">Firma</option>
            </select>
          </label>
          <label>
            Jméno / název firmy
            <input name="name" required maxLength={200} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>
            IČO
            <input name="ico" maxLength={20} inputMode="numeric" style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>
            DIČ
            <input name="dic" maxLength={30} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <button type="submit" style={{ padding: 12, cursor: "pointer" }}>Uložit zákazníka</button>
        </form>
      </section>}

      <section className="customer-list-section">
        <div className="section-heading"><div><div className="eyebrow">KONTAKTY A FIRMY</div><h2>Seznam zákazníků ({customers.length})</h2></div></div>
        {customers.length === 0 ? (
          <p>Zatím tu nejsou žádní zákazníci.</p>
        ) : customers.map((customer) => (
          <article className="customer-row" key={customer.id}>
            <strong><Link href={`/customers/${customer.id}`}>{customer.name}</Link></strong>
            <div>{customer.type === "company" ? "Firma" : "Fyzická osoba"}{customer.ico ? ` · IČO ${customer.ico}` : ""}</div>
            <small>{customer._count.jobs} zakázek</small>
          </article>
        ))}
      </section>
    </main>
  );
}
