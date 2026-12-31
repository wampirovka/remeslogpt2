import Link from "next/link";
import { withContext } from "../lib/db";
import { requireMembership } from "../lib/session";
import Logout from "./logout";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  inquiry: "Poptávka",
  planned: "Naplánováno",
  in_progress: "Probíhá",
  done: "Dokončeno",
  ready_to_bill: "K fakturaci",
  closed: "Uzavřeno",
  cancelled: "Zrušeno",
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; job?: string }>;
}) {
  const { user, membership, permissions } = await requireMembership();
  const params = await searchParams;
  const canViewAll = permissions.has("*") || permissions.has("jobs.view_all");
  const jobWhere = {
    company_id: membership.company_id,
    archived_at: null,
    ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: membership.id, valid_to: null } } }),
  };
  const dashboard = await withContext(user.id, membership.company_id, async (tx) => {
    const [totalJobs, activeJobs, readyToBill, recentJobs, statusGroups] = await Promise.all([
      tx.job.count({ where: jobWhere }),
      tx.job.count({ where: { ...jobWhere, status: { in: ["planned", "in_progress"] } } }),
      tx.job.count({ where: { ...jobWhere, status: "ready_to_bill" } }),
      tx.job.findMany({
        where: jobWhere,
        include: { customer: true },
        orderBy: [{ created_at: "desc" }, { job_number: "desc" }],
        take: 8,
      }),
      tx.job.groupBy({ by: ["status"], where: jobWhere, _count: { _all: true } }),
    ]);
    return { totalJobs, activeJobs, readyToBill, recentJobs, statusGroups };
  });
  const statusCounts = new Map(dashboard.statusGroups.map((item) => [item.status, item._count._all]));

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <div className="eyebrow">PRACOVNÍ PŘEHLED</div>
          <h1>Zakázky</h1>
          <p className="muted">{membership.company.name} · {user.name} · {membership.role.name}</p>
        </div>
        <Link className="subtle-link" href="/companies">Změnit firmu</Link>
      </header>

      <nav className="main-nav">
        <Link href="/" aria-current="page">Přehled</Link>
        <Link href="/customers">Zákazníci</Link>
        {(permissions.has("*") || permissions.has("offers.view") || permissions.has("offers.create")) && <Link href="/offers">Nabídky a kalkulace</Link>}
        {(permissions.has("*") || permissions.has("jobs.worklog.create") || permissions.has("jobs.worklog.review") || permissions.has("jobs.view_all")) && <Link href="/worklogs">Pracovní výkazy</Link>}
        {(permissions.has("*") || permissions.has("purchases.view")) && <Link href="/purchases">Nákupy a materiál</Link>}
        {(permissions.has("*") || permissions.has("stock.view")) && <Link href="/stock">Sklad</Link>}
        {(permissions.has("*") || permissions.has("finance.view")) && <Link href="/finance">Finance</Link>}
        {permissions.has("*") && <Link href="/settings/labor-costs">Interní hodinové náklady</Link>}
        {(permissions.has("*") || permissions.has("jobs.create")) && <Link href="/jobs/new">+ Nová zakázka</Link>}
      </nav>

      {params.created === "1" && <p role="status">Zakázka byla založena.</p>}

      <section className="metric-grid" aria-label="Souhrn zakázek">
        <article className="metric-card">
          <span>Všechny zakázky</span>
          <strong>{dashboard.totalJobs}</strong>
          <small>Aktivní evidence firmy</small>
        </article>
        <article className="metric-card">
          <span>Rozpracované</span>
          <strong>{dashboard.activeJobs}</strong>
          <small>Naplánované a probíhající</small>
        </article>
        <article className="metric-card metric-highlight">
          <span>Připravené k fakturaci</span>
          <strong>{dashboard.readyToBill}</strong>
          <small>Čekají na vyúčtování</small>
        </article>
      </section>

      <section className="dashboard-section">
        <div className="section-heading">
          <div>
            <div className="eyebrow">STAV REALIZACE</div>
            <h2>Zakázky podle stavu</h2>
          </div>
        </div>
        <div className="status-grid">
          {Object.entries(STATUS_LABELS).map(([key, label]) => (
            <div className="status-item" key={key}>
              <span>{label}</span>
              <strong>{statusCounts.get(key as (typeof dashboard.statusGroups)[number]["status"]) ?? 0}</strong>
            </div>
          ))}
        </div>
      </section>

      <section className="dashboard-section">
        <div className="section-heading">
          <div>
            <div className="eyebrow">POSLEDNÍ ZMĚNY</div>
            <h2>Poslední zakázky</h2>
          </div>
          {(permissions.has("*") || permissions.has("jobs.create")) &&
            <Link className="primary-link" href="/jobs/new">Nová zakázka <span aria-hidden="true">＋</span></Link>}
        </div>
        {dashboard.recentJobs.length === 0 ? (
          <div className="empty-state">
            <strong>Zatím tu nejsou žádné zakázky.</strong>
            <p>Začněte vytvořením zákazníka a první zakázky. Bez nich se toho moc řídit nedá.</p>
            <Link className="primary-link" href="/customers">Otevřít zákazníky</Link>
          </div>
        ) : (
          <div className="job-list">
            {dashboard.recentJobs.map((job) => (
              <Link className="job-row" href={"/jobs/" + job.id} key={job.id}>
                <div className="job-main">
                  <strong>{job.title}</strong>
                  <span>{job.job_number} · {typeof job.customer_snapshot === "object" && job.customer_snapshot !== null && !Array.isArray(job.customer_snapshot) && "name" in job.customer_snapshot && typeof job.customer_snapshot.name === "string" ? job.customer_snapshot.name : "Zákazník"}</span>
                </div>
                <span className={"status-pill status-" + job.status}>{STATUS_LABELS[job.status] ?? job.status}</span>
                <span className="job-arrow" aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
        )}
      </section>
      <footer className="app-footer"><span>Řemeslo · provozní systém</span><Logout /></footer>
    </main>
  );
}
