import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requirePermission } from "../../../lib/session";
import { archiveCustomer, updateCustomer } from "../actions";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const context = await requirePermission("customers.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const customer = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.customer.findFirst({
      where: { id, company_id: context.membership.company_id, archived_at: null },
      include: { _count: { select: { jobs: true } } },
    }),
  );
  if (!customer) notFound();

  const paramsQuery = await searchParams;
  const canUpdate = context.permissions.has("*") || context.permissions.has("customers.update");
  const canArchive = context.permissions.has("*") || context.permissions.has("customers.archive");

  return (
    <main>
      <p><Link href="/customers">← Zpět na zákazníky</Link></p>
      <h1>{customer.name}</h1>
      {paramsQuery.saved === "1" && <p role="status">Změny byly uloženy.</p>}
      <p>{customer._count.jobs} zakázek</p>

      {canUpdate ? (
        <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16 }}>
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

      {canArchive && (
        <section style={{ marginTop: 24 }}>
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
