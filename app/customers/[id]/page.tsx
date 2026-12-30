import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requirePermission } from "../../../lib/session";
import { addCustomerAddress, addCustomerContact, archiveCustomer, updateCustomer } from "../actions";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; contactAdded?: string; addressAdded?: string }>;
}) {
  const context = await requirePermission("customers.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const customer = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.customer.findFirst({
      where: { id, company_id: context.membership.company_id, archived_at: null },
      include: {
        _count: { select: { jobs: true } },
        customerContacts: { orderBy: { name: "asc" } },
        customerAddresses: { orderBy: [{ type: "asc" }, { city: "asc" }] },
      },
    }),
  );
  if (!customer) notFound();

  const paramsQuery = await searchParams;
  const canUpdate = context.permissions.has("*") || context.permissions.has("customers.update");
  const canArchive = context.permissions.has("*") || context.permissions.has("customers.archive");

  return (
    <main className="customer-detail app-shell">
      <p className="back-link"><Link href="/customers">← Zpět na zákazníky</Link></p>
      <header className="customer-detail-heading"><div><div className="eyebrow">KARTA ZÁKAZNÍKA</div><h1>{customer.name}</h1><p className="muted">{customer.type === "company" ? "Firma" : "Fyzická osoba"}{customer.ico ? " · IČO " + customer.ico : ""}</p></div><span className="customer-count">{customer._count.jobs} zakázek</span></header>
      {paramsQuery.saved === "1" && <p role="status">Změny byly uloženy.</p>}
      {paramsQuery.contactAdded === "1" && <p role="status">Kontaktní osoba byla přidána.</p>}
      {paramsQuery.addressAdded === "1" && <p role="status">Adresa byla přidána.</p>}
      <p>{customer._count.jobs} zakázek</p>

      {canUpdate ? (
        <section className="customer-section" style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16 }}>
          <h2>Údaje zákazníka</h2>
          <form action={updateCustomer} style={{ display: "grid", gap: 10 }}>
            <input type="hidden" name="id" value={customer.id} />
            <input type="hidden" name="version" value={customer.version} />
            <label>
              Typ zákazníka
              <select name="type" defaultValue={customer.type} style={{ display: "block", width: "100%", padding: 10 }}>
                <option value="person">Fyzická osoba</option>
                <option value="company">Firma</option>
              </select>
            </label>
            <label>
              Jméno / název firmy
              <input name="name" required maxLength={200} defaultValue={customer.name} style={{ display: "block", width: "100%", padding: 10 }} />
            </label>
            <label>
              IČO
              <input name="ico" maxLength={20} defaultValue={customer.ico ?? ""} style={{ display: "block", width: "100%", padding: 10 }} />
            </label>
            <label>
              DIČ
              <input name="dic" maxLength={30} defaultValue={customer.dic ?? ""} style={{ display: "block", width: "100%", padding: 10 }} />
            </label>
            <button type="submit" style={{ padding: 12, cursor: "pointer" }}>Uložit změny</button>
          </form>
        </section>
      ) : (
        <p>Nemáte oprávnění upravovat údaje zákazníka.</p>
      )}

      <section className="customer-section" style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginTop: 24 }}>
        <h2>Kontaktní osoby</h2>
        {customer.customerContacts.length === 0 ? <p>Zatím bez kontaktních osob.</p> : (
          <ul>
            {customer.customerContacts.map((contact) => (
              <li key={contact.id}>
                <strong>{contact.name}</strong>
                {contact.phone && <> · {contact.phone}</>}
                {contact.email && <> · <a href={"mailto:" + contact.email}>{contact.email}</a></>}
              </li>
            ))}
          </ul>
        )}
        {canUpdate && <form action={addCustomerContact} style={{ display: "grid", gap: 10, maxWidth: 520, marginTop: 16 }}>
          <h3>Přidat kontaktní osobu</h3>
          <input type="hidden" name="customer_id" value={customer.id} />
          <label>Jméno
            <input name="name" required maxLength={200} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>Telefon
            <input name="phone" maxLength={50} type="tel" style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>E-mail
            <input name="email" maxLength={254} type="email" style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <button type="submit" style={{ padding: 10 }}>Přidat kontakt</button>
        </form>}
      </section>

      <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginTop: 24 }}>
        <h2>Adresy</h2>
        {customer.customerAddresses.length === 0 ? <p>Zatím bez adres.</p> : (
          <ul>
            {customer.customerAddresses.map((address) => (
              <li key={address.id}>
                <strong>{{ billing: "Fakturační", site: "Realizační", contact: "Kontaktní", other: "Jiná" }[address.type] ?? address.type}</strong>
                {" · "}{address.street}, {address.zip} {address.city}, {address.country}
              </li>
            ))}
          </ul>
        )}
        {canUpdate && <form action={addCustomerAddress} style={{ display: "grid", gap: 10, maxWidth: 520, marginTop: 16 }}>
          <h3>Přidat adresu</h3>
          <input type="hidden" name="customer_id" value={customer.id} />
          <label>Typ adresy
            <select name="type" defaultValue="billing" style={{ display: "block", width: "100%", padding: 10 }}>
              <option value="billing">Fakturační</option>
              <option value="site">Realizační</option>
              <option value="contact">Kontaktní</option>
              <option value="other">Jiná</option>
            </select>
          </label>
          <label>Ulice a číslo
            <input name="street" required maxLength={200} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>Město
            <input name="city" required maxLength={100} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>PSČ
            <input name="zip" required maxLength={20} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <label>Země (ISO kód)
            <input name="country" defaultValue="CZ" required minLength={2} maxLength={2} style={{ display: "block", width: "100%", padding: 10 }} />
          </label>
          <button type="submit" style={{ padding: 10 }}>Přidat adresu</button>
        </form>}
      </section>

      {canArchive && (
        <section className="customer-section customer-danger" style={{ marginTop: 24 }}>
          <form action={archiveCustomer}>
            <input type="hidden" name="id" value={customer.id} />
            <input type="hidden" name="version" value={customer.version} />
            <button type="submit" style={{ padding: 10 }}>Archivovat zákazníka</button>
          </form>
        </section>
      )}
    </main>
  );
}
