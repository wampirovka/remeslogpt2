import Link from "next/link";
import { redirect } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requirePermission } from "../../../lib/session";
import JobForm from "./job-form";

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
      <JobForm customers={customers} />
    </main>
  );
}
