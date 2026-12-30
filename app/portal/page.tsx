import Link from "next/link";
import { db } from "../../lib/db";
import { requirePortalUser } from "../../lib/portal-session";

export const dynamic = "force-dynamic";

type PortalOffer = {id:string;offer_number:string;status:string;version_id:string;title:string;total:string;currency:string;valid_until:string|null};
type PortalAttachment = {id:string;caption:string|null;mime_type:string;filename:string|null;size_bytes:string};
type PortalDiaryEntry = {id:string;occurred_at:string;text:string;attachments:PortalAttachment[]};
type PortalJob = {id:string;job_number:string;title:string;status:string;offers:PortalOffer[];diary?:PortalDiaryEntry[]};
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
  const groupsWithDiary = await Promise.all(groups.map(async group => ({
    ...group,
    jobs: await Promise.all(group.jobs.map(async job => {
      const diary = await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT set_config('app.user_id', ${user.id}, true), set_config('app.company_id', '', true)`;
        const rows = await tx.$queryRaw<Array<{payload:PortalDiaryEntry[]}>>`SELECT portal_customer_job_diary(${job.id}::uuid) AS payload`;
        return rows[0]?.payload ?? [];
      });
      return {...job, diary};
    })),
  })));
  const params = await searchParams;
  return <main className="app-shell">
    <header className="app-header">
      <div><div className="eyebrow">ZÁKAZNICKÝ PORTÁL</div><h1>Moje zakázky</h1><p className="muted">Přehled zakázek a nabídek, ke kterým máte přístup.</p></div>
    </header>
    {params.joined==="1"&&<p role="status">Pozvánka byla přijata. Přístup je aktivní.</p>}
    {groupsWithDiary.length===0?<section className="dashboard-section"><h2>Zatím nemáte žádný přístup</h2><p>Pokud jste dostali pozvánku, ověřte, že jste přihlášeni správným účtem.</p></section>:groupsWithDiary.map(group=>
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
              {job.diary && job.diary.length>0 && <section className="dashboard-section">
                <h3>Průběh prací</h3>
                {job.diary.map(entry=><article key={entry.id} className="job-row">
                  <div className="job-main">
                    <strong>{new Date(entry.occurred_at).toLocaleString("cs-CZ",{timeZone:"Europe/Prague"})}</strong>
                    <p style={{whiteSpace:"pre-wrap"}}>{entry.text}</p>
                    {entry.attachments.map(file=><div key={file.id}>
                      {file.mime_type.startsWith("image/") && <img src={"/api/files/attachments/"+file.id+"/preview"} alt={file.caption??file.filename??"Fotografie ze zakázky"} loading="lazy" style={{display:"block",maxWidth:260,maxHeight:190,objectFit:"contain",borderRadius:6,margin:"8px 0"}}/>}
                      <Link href={"/api/files/attachments/"+file.id}>{file.caption??file.filename??"Příloha"}</Link>
                    </div>)}
                  </div>
                </article>)}
              </section>}
            </div>
          </article>
        )}
      </section>
    )}
  </main>;
}
