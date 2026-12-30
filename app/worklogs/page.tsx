import Link from "next/link";
import { withContext } from "../../lib/db";
import { requireMembership } from "../../lib/session";
import { reviewWorkLog } from "../jobs/worklog-actions";
import LocalDate from "./local-date";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  submitted: "Ke schválení",
  approved: "Schváleno",
  rejected: "Zamítnuto",
};

function duration(start: Date, end: Date, pause: number) {
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000) - pause);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export default async function WorkLogsPage() {
  const context = await requireMembership();
  const canReview = context.permissions.has("*") || context.permissions.has("jobs.worklog.review");
  const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all") || context.permissions.has("jobs.worklog.view_all");
  const logs = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.workLog.findMany({
      where: {
        company_id: context.membership.company_id,
        voided_at: null,
        ...(!canReview
          ? { membership_id: context.membership.id }
          : canViewAll
            ? {}
            : { job: { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } } }),
      },
      include: {
        job: { select: { id: true, job_number: true, title: true } },
        membership: { include: { user: { select: { name: true } } } },
      },
      orderBy: [{ started_at: "desc" }],
      take: 200,
    }),
  );
  const pending = logs.filter((log) => log.status === "submitted").length;
  const totalMinutes = logs.reduce((sum, log) => sum + Math.max(0, Math.round((log.ended_at.getTime() - log.started_at.getTime()) / 60000) - log.break_minutes), 0);

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <div className="eyebrow">PROVOZNÍ EVIDENCE</div>
          <h1>Pracovní výkazy</h1>
          <p className="muted">{context.membership.company.name} · {context.user.name}</p>
        </div>
        <Link className="subtle-link" href="/">Zpět na přehled</Link>
      </header>
      <nav className="main-nav">
        <Link href="/">Přehled</Link>
        <Link href="/customers">Zákazníci</Link>
        <Link href="/worklogs" aria-current="page">Pracovní výkazy</Link>
      </nav>
      <section className="metric-grid" aria-label="Souhrn pracovních výkazů">
        <article className="metric-card"><span>Výkazy v přehledu</span><strong>{logs.length}</strong><small>Nejvýše 200 posledních záznamů</small></article>
        <article className="metric-card"><span>Čeká na schválení</span><strong>{canReview ? pending : "–"}</strong><small>{canReview ? "Nevyřízené výkazy" : "Schvalování není povoleno"}</small></article>
        <article className="metric-card metric-highlight"><span>Odpracovaný čas</span><strong>{Math.floor(totalMinutes / 60)} h</strong><small>{String(totalMinutes % 60).padStart(2, "0")} minut navíc</small></article>
      </section>
      <section className="dashboard-section">
        <div className="section-heading"><div><div className="eyebrow">EVIDENCE ČASU</div><h2>Poslední výkazy</h2></div></div>
        {logs.length === 0 ? <div className="empty-state"><strong>Zatím žádné pracovní výkazy.</strong><p>Výkaz lze přidat přímo v detailu zakázky.</p></div> : (
          <div className="job-list worklog-overview-list">
            {logs.map((log) => (
              <article className="worklog-overview-row" key={log.id}>
                <div className="worklog-main">
                  <strong>{log.membership.user.name} · {duration(log.started_at, log.ended_at, log.break_minutes)}</strong>
                  <span><LocalDate value={log.started_at.toISOString()} /> · {log.job.job_number} · {log.job.title}</span>
                  {log.description && <p>{log.description}</p>}
                </div>
                <span className={"status-pill worklog-" + log.status}>{STATUS[log.status]}</span>
                <Link className="worklog-job-link" href={"/jobs/" + log.job.id}>Otevřít zakázku</Link>
                {canReview && log.status === "submitted" && (
                  <div className="worklog-actions">
                    <form action={reviewWorkLog}>
                      <input type="hidden" name="job_id" value={log.job.id} />
                      <input type="hidden" name="work_log_id" value={log.id} />
                      <input type="hidden" name="version" value={log.version} />
                      <input type="hidden" name="decision" value="approved" />
                      <button type="submit">Schválit</button>
                    </form>
                    <form action={reviewWorkLog}>
                      <input type="hidden" name="job_id" value={log.job.id} />
                      <input type="hidden" name="work_log_id" value={log.id} />
                      <input type="hidden" name="version" value={log.version} />
                      <input type="hidden" name="decision" value="rejected" />
                      <button type="submit" className="secondary-button">Zamítnout</button>
                    </form>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
