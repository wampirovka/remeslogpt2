import Link from "next/link";
import { redirect } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requirePermission } from "../../../lib/session";
import { createJob } from "../actions";

export const dynamic = "force-dynamic";

export default async function NewJobPage() {
  const context = await requirePermission("jobs.create");
  const customers = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.customer.findMany({
      where: { company_id: context.membership.company_id, archived_at: null },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        type: true,
        customerAddresses: {
          where: { type: "site" },
          orderBy: { city: "asc" },
          select: { id: true, street: true, city: true, zip: true, country: true },
        },
      },
    }),
  );

  if (customers.length === 0) redirect("/customers");

  return (
    <main>
      <p><Link href="/">← Zpět na zakázky</Link></p>
      <h1>Nová zakázka</h1>
      <form action={createJob} style={{ display: "grid", gap: 12, maxWidth: 520 }}>
        <label>
          Název zakázky
          <input name="title" required maxLength={200} autoFocus style={{ display: "block", width: "100%", padding: 10 }} />
        </label>
        <label>
          Zákazník
          <select name="customer_id" required defaultValue="" style={{ display: "block", width: "100%", padding: 10 }}>
            <option value="" disabled>Vyberte zákazníka</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name} · {customer.type === "company" ? "firma" : "osoba"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Realizační adresa (volitelné)
          <select name="site_address_id" defaultValue="" style={{ display: "block", width: "100%", padding: 10 }}>
            <option value="">Bez vybrané adresy</option>
            {customers.flatMap((customer) =>
              customer.customerAddresses.map((address) => (
                <option key={address.id} value={address.id}>
                  {customer.name} · {address.street}, {address.zip} {address.city}, {address.country}
                </option>
              )),
            )}
          </select>
        </label>
        <p>Zakázka bude založena ve stavu „Poptávka“ a dostane automatické číslo.</p>
        <button type="submit" style={{ padding: 12, cursor: "pointer" }}>Založit zakázku</button>
      </form>
    </main>
  );
}
