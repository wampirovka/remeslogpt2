import Link from "next/link";
import { withContext } from "../lib/db";
import { requireMembership } from "../lib/session";
import Logout from "./logout";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; job?: string }>;
}) {
  const { user, membership, permissions } = await requireMembership();
  const params = await searchParams;
  const jobs = await withContext(user.id, membership.company_id, (tx) =>
    tx.job.findMany({
      where: {
        company_id: membership.company_id,
        // bez oprávnění jobs.view_all jen přidělené zakázky
        ...(permissions.has("*") || permissions.has("jobs.view_all") ? {} : { jobAssignments: { some: { membership_id: membership.id, valid_to: null } } }),
      },
      include: { customer: true },
      orderBy: { job_number: "desc" },
    }),
  );
  return (
    <main>
      <p>{membership.company.name} · {user.name} ({membership.role.name}) · <Link href="/companies">změnit firmu</Link></p>
      <nav style={{ display: "flex", gap: 16, margin: "16px 0" }}>
        <Link href="/">Zakázky</Link>
        <Link href="/customers">Zákazníci</Link>
        {(permissions.has("*") || permissions.has("jobs.create")) && <Link href="/jobs/new">Nová zakázka</Link>}
      </nav>
      <h1>Zakázky</h1>
      {params.created === "1" && <p role="status">Zakázka byla založena.</p>}
      {jobs.length === 0 && <p>Nemáte žádné zakázky.</p>}
      {jobs.map((j) => (
        <article key={j.id} style={{ border: "1px solid #999", borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <strong><Link href={"/jobs/" + j.id}>{j.job_number} · {j.title}</Link></strong>
          <div>{j.customer.name} · {j.status}</div>
        </article>
      ))}
      <Logout />
    </main>
  );
}
