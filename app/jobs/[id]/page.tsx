import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requireMembership } from "../../../lib/session";
import { changeJobStatus, updateJob } from "../actions";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  inquiry: "Poptávka",
  planned: "Naplánováno",
  in_progress: "Probíhá",
  done: "Dokončeno",
  ready_to_bill: "Připraveno k fakturaci",
  closed: "Uzavřeno",
  cancelled: "Zrušeno",
};

export default async function JobDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; updated?: string }>;
}) {
  const context = await requireMembership();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();

  const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
  const job = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.job.findFirst({
      where: {
        id,
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      include: {
        customer: {
          include: {
            customerAddresses: {
              where: { type: "site" },
              orderBy: [{ city: "asc" }, { street: "asc" }],
            },
          },
        },
        jobStatusHistories: {
          orderBy: { changed_at: "desc" },
          include: { author: { include: { user: true } } },
        },
      },
    }),
  );
  if (!job) notFound();

  const query = await searchParams;
  const canChangeStatus = context.permissions.has("*") || context.permissions.has("jobs.change_status");
  const canUpdate = context.permissions.has("*") || context.permissions.has("jobs.update");
  const canViewCustomers = context.permissions.has("*") || context.permissions.has("customers.view");
  const siteSnapshot = job.site_address_snapshot;
  const siteAddress = siteSnapshot && typeof siteSnapshot === "object" && !Array.isArray(siteSnapshot)
    ? siteSnapshot as Record<string, unknown>
    : null;
  const siteAddressLabel = siteAddress
    ? [siteAddress.street, [siteAddress.zip, siteAddress.city].filter((part) => typeof part === "string").join(" "), siteAddress.country]
        .filter((part) => typeof part === "string" && part.length > 0)
        .join(", ")
    : null;

  return (
    <main>
      <p><Link href="/">← Zpět na zakázky</Link></p>
      <h1>{job.job_number} · {job.title}</h1>
      {query.status === "updated" && <p role="status">Stav zakázky byl změněn.</p>}
      {query.updated === "1" && <p role="status">Zakázka byla upravena.</p>}
      <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
        <h2>Základní údaje</h2>
        <p>Zákazník: {canViewCustomers ? <Link href={"/customers/" + job.customer_id}>{job.customer.name}</Link> : job.customer.name}</p>
        <p>Realizační adresa: {siteAddressLabel ?? "Není nastavena"}</p>
        <p>Stav: <strong>{STATUS_LABELS[job.status] ?? job.status}</strong></p>
        <p>Verze záznamu: {job.version}</p>
      </section>

      {canUpdate && (
        <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
          <h2>Upravit zakázku</h2>
          <form action={updateJob} style={{ display: "grid", gap: 10, maxWidth: 560 }}>
            <input type="hidden" name="id" value={job.id} />
            <input type="hidden" name="version" value={job.version} />
            <label>
              Název zakázky
              <input name="title" required maxLength={200} defaultValue={job.title} style={{ display: "block", width: "100%", padding: 10 }} />
            </label>
            <label>
              Realizační adresa
              <select name="site_address_id" defaultValue={job.site_address_id ?? ""} style={{ display: "block", width: "100%", padding: 10 }}>
                <option value="">Bez realizační adresy</option>
                {job.customer.customerAddresses.map((address) => (
                  <option key={address.id} value={address.id}>
                    {address.street}, {address.zip} {address.city}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" style={{ padding: 10, cursor: "pointer" }}>Uložit změny</button>
          </form>
        </section>
      )}

      {canChangeStatus && (
        <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
          <h2>Změnit stav</h2>
          <form action={changeJobStatus} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <input type="hidden" name="id" value={job.id} />
            <input type="hidden" name="version" value={job.version} />
            <select name="status" defaultValue={job.status} style={{ padding: 10, flex: 1 }}>
              {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button type="submit" style={{ padding: 10, cursor: "pointer" }}>Uložit stav</button>
          </form>
        </section>
      )}

      <section>
        <h2>Historie stavů</h2>
        {job.jobStatusHistories.length === 0 ? <p>Bez záznamu.</p> : (
          <ol>
            {job.jobStatusHistories.map((entry) => (
              <li key={entry.id}>
                {STATUS_LABELS[entry.to_status] ?? entry.to_status} · {entry.changed_at.toLocaleString("cs-CZ")} · {entry.author.user.name}
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
