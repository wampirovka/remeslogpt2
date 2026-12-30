import Link from "next/link";
import { withContext } from "../../lib/db";
import { requireMembership } from "../../lib/session";
import { createOffer } from "./actions";

export const dynamic = "force-dynamic";

const STATUS: Record<string,string> = {
  draft: "Rozpracovaná", sent: "Odeslaná", accepted: "Schválená",
  rejected: "Zamítnutá", expired: "Prošlá", withdrawn: "Stažená",
};

export default async function OffersPage() {
  const context = await requireMembership();
  const canView = context.permissions.has("*") || context.permissions.has("offers.view") || context.permissions.has("offers.create");
  if (!canView) return <main className="app-shell"><h1>Nabídky</h1><p>Nemáte oprávnění k zobrazení nabídek.</p></main>;
  const [offers,jobs] = await withContext(context.user.id,context.membership.company_id,async(tx)=>{
    const [o,j] = await Promise.all([
      tx.offer.findMany({
        where:{company_id:context.membership.company_id},
        include:{job:true,versions:{orderBy:{version_number:"desc"},take:1}},
        orderBy:{created_at:"desc"},take:100,
      }),
      (context.permissions.has("*") || context.permissions.has("jobs.view_all"))
        ? tx.job.findMany({where:{company_id:context.membership.company_id,archived_at:null},include:{customer:true},orderBy:{created_at:"desc"},take:100})
        : tx.job.findMany({where:{company_id:context.membership.company_id,archived_at:null,jobAssignments:{some:{membership_id:context.membership.id,valid_to:null}}},include:{customer:true},orderBy:{created_at:"desc"},take:100}),
    ]);
    return [o,j] as const;
  });
  const canCreate = context.permissions.has("*") || context.permissions.has("offers.create");
  return <main className="app-shell">
    <header className="app-header">
      <div><div className="eyebrow">OBCHODNÍ ČÁST</div><h1>Nabídky a kalkulace</h1><p className="muted">{context.membership.company.name}</p></div>
      <Link className="subtle-link" href="/">Zpět na přehled</Link>
    </header>
    <nav className="main-nav"><Link href="/">Přehled</Link><Link href="/customers">Zákazníci</Link><Link href="/offers" aria-current="page">Nabídky</Link><Link href="/worklogs">Pracovní výkazy</Link><Link href="/stock">Sklad</Link></nav>
    <section className="dashboard-section">
      <div className="section-heading"><div><div className="eyebrow">NOVÁ NABÍDKA</div><h2>Vytvořit koncept</h2></div></div>
      {canCreate ? <form action={createOffer} className="form-grid">
        <label>Zakázka / poptávka<select name="job_id" required defaultValue=""><option value="" disabled>Vyberte zakázku</option>{jobs.map(job=><option key={job.id} value={job.id}>{job.job_number} · {job.title} · {job.customer.name}</option>)}</select></label>
        <label>Název nabídky<input name="title" required maxLength={200} defaultValue="Cenová nabídka" /></label>
        <button className="primary-button" type="submit" disabled={jobs.length===0}>Založit nabídku</button>
      </form> : <p className="muted">Nemáte oprávnění vytvářet nabídky.</p>}
      {jobs.length===0 && <p className="muted">Nejdřív založte alespoň jednu zakázku nebo poptávku.</p>}
    </section>
    <section className="dashboard-section">
      <div className="section-heading"><div><div className="eyebrow">EVIDENCE</div><h2>Dosavadní nabídky</h2></div><strong>{offers.length}</strong></div>
      {offers.length===0 ? <div className="empty-state"><strong>Zatím tu nejsou žádné nabídky.</strong><p>Vytvořte první koncept z existující poptávky. Zatím je to základní evidence, editor položek následuje.</p></div> :
      <div className="job-list">{offers.map(offer=><Link className="job-row" href={"/offers/"+offer.id} key={offer.id}>
        <div className="job-main"><strong>{offer.versions[0]?.title ?? offer.offer_number}</strong><span>{offer.offer_number} · {offer.job.job_number} · {offer.job.title}</span></div>
        <span className={"status-pill status-"+offer.status}>{STATUS[offer.status] ?? offer.status}</span><span className="job-arrow" aria-hidden="true">›</span>
      </Link>)}</div>}
    </section>
  </main>;
}
