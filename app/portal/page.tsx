import Link from "next/link";
import { db } from "../../lib/db";
import { requirePortalUser } from "../../lib/portal-session";

export const dynamic = "force-dynamic";

type PortalOffer = {id:string;offer_number:string;status:string;version_id:string;title:string;total:string;currency:string;valid_until:string|null};
type PortalJob = {id:string;job_number:string;title:string;status:string;offers:PortalOffer[]};
type PortalCustomer = {company_id:string;company_name:string;customer_id:string;customer_name:string;jobs:PortalJob[]};

function money(value:string,currency:string) {
  return Number(value).toLocaleString("cs-CZ",{style:"currency",currency});
}

export default async function CustomerPortalHome({searchParams}:{searchParams:Promise<{joined?:string}>}) {
  const user = await requirePortalUser();
  const groups = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${user.id}, true), set_config('app.company_id', '', true)`;
    const rows = await tx.$queryRaw<Array<{payload:PortalCustomer[]}>>`SELECT portal_customer_overview() AS payload`;
    return rows[0]?.payload ?? [];
  });
  const params = await searchParams;
  return <main className="app-shell">
    <header className="app-header">
      <div><div className="eyebrow">ZÁKAZNICKÝ PORTÁL</div><h1>Moje zakázky</h1><p className="muted">Přehled zakázek a nabídek, ke kterým máte přístup.</p></div>
    </header>
    {params.joined==="1"&&<p role="status">Pozvánka byla přijata. Přístup je aktivní.</p>}
    {groups.length===0?<section className="dashboard-section"><h2>Zatím nemáte žádný přístup</h2><p>Pokud jste dostali pozvánku, ověřte, že jste přihlášeni správným účtem.</p></section>:groups.map(group=>
      <section className="dashboard-section" key={group.company_id+group.customer_id}>
        <h2>{group.company_name}</h2><p className="muted">Zákazník: {group.customer_name}</p>
        {group.jobs.length===0?<p>Nemáte zatím žádné zpřístupněné zakázky.</p>:group.jobs.map(job=>
          <article className="job-row" key={job.id}>
            <div className="job-main"><strong>{job.job_number} · {job.title}</strong><span>Stav: {job.status}</span>
              {job.offers.length>0&&<div className="portal-offers">{job.offers.map(offer=>
                <p key={offer.id}>
                  <Link href={"/portal/offers/"+offer.id}>{offer.offer_number} · {offer.title}</Link>
                  {" · "}{money(offer.total,offer.currency)}
                  {" · "}{offer.status==="accepted"?"Přijata":offer.status==="rejected"?"Odmítnuta":offer.status==="sent"?"Čeká na vyjádření":offer.status}
                </p>
              )}</div>}
            </div>
          </article>
        )}
      </section>
    )}
  </main>;
}
