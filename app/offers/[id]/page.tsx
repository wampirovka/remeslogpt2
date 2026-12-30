import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requireMembership } from "../../../lib/session";
import { addOfferItem, createOfferRevision, deleteOfferItem, publishOffer } from "../actions";

export const dynamic = "force-dynamic";

export default async function OfferDetailPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{item?:string;published?:string;version?:string}>}) {
  const context=await requireMembership();
  const {id}=await params;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const offer=await withContext(context.user.id,context.membership.company_id,tx=>tx.offer.findFirst({
    where:{id,company_id:context.membership.company_id},
    include:{job:{include:{customer:true}},versions:{orderBy:{version_number:"desc"},include:{items:{orderBy:{sort_order:"asc"}}}}},
  }));
  if(!offer) notFound();
  const draft=offer.versions.find(v=>v.status==="draft");
  const latest=offer.versions[0];
  const canManage=context.permissions.has("*")||context.permissions.has("offers.manage");
  const canPublish=context.permissions.has("*")||context.permissions.has("offers.publish");
  const params2=await searchParams;
  const money=(n:{toString():string})=>Number(n.toString()).toLocaleString("cs-CZ",{style:"currency",currency:"CZK"});
  return <main className="app-shell">
    <header className="app-header"><div><div className="eyebrow">NABÍDKA {offer.offer_number}</div><h1>{latest?.title??offer.offer_number}</h1><p className="muted">{offer.job.job_number} · {offer.job.title} · {offer.job.customer.name}</p></div><Link className="subtle-link" href="/offers">← Zpět na nabídky</Link></header>
    {params2.item==="added"&&<p role="status">Položka byla přidána.</p>}{params2.item==="removed"&&<p role="status">Položka byla odebrána a součet přepočítán.</p>}
    {params2.published==="1"&&<p role="status">Verze nabídky byla publikována.</p>}{params2.version==="created"&&<p role="status">Nový koncept byl vytvořen z poslední publikované verze včetně položek.</p>}
    <section className="metric-grid">
      <article className="metric-card"><span>Stav</span><strong>{offer.status==="draft"?"Rozpracovaná":offer.status==="sent"?"Odeslaná":offer.status}</strong><small>Číslo {offer.offer_number}</small></article>
      <article className="metric-card"><span>Aktuální verze</span><strong>{latest?.version_number??0}</strong><small>{latest?.status==="published"?"Publikovaná":"Koncept"}</small></article>
      <article className="metric-card metric-highlight"><span>Cena nabídky</span><strong>{latest?money(latest.total):"0 Kč"}</strong><small>Celkem včetně slev</small></article>
    </section>
    {draft&&canManage&&<section className="dashboard-section">
      <div className="section-heading"><div><div className="eyebrow">POLOŽKY</div><h2>Upravit koncept v{draft.version_number}</h2></div></div>
      <form action={addOfferItem} className="form-grid">
        <input type="hidden" name="offer_id" value={offer.id}/>
        <label>Popis položky<input name="description" required maxLength={500} placeholder="Např. Výroba a montáž kuchyňské linky"/></label>
        <label>Množství<input name="quantity" type="number" min="0.001" step="0.001" defaultValue="1" required/></label>
        <label>Jednotka<input name="unit" maxLength={20} placeholder="ks, m², hod."/></label>
        <label>Cena za jednotku (Kč)<input name="unit_price" type="number" min="0" step="0.0001" required/></label>
        <label>Sleva (%)<input name="discount_percent" type="number" min="0" max="100" step="0.01" defaultValue="0"/></label>
        <button className="primary-button" type="submit">Přidat položku</button>
      </form>
    </section>}
    {!draft&&latest?.status==="published"&&canManage&&<section className="dashboard-section">
      <div className="section-heading"><div><div className="eyebrow">DALŠÍ ÚPRAVA</div><h2>Vytvořit novou verzi</h2></div></div>
      <p className="muted">Vytvoří nový upravitelný koncept z poslední publikované verze. Původní verze zůstane beze změny.</p>
      <form action={createOfferRevision}>
        <input type="hidden" name="offer_id" value={offer.id}/>
        <button className="primary-button" type="submit">Vytvořit další verzi</button>
      </form>
    </section>}
    {latest&&<section className="dashboard-section">
      <div className="section-heading"><div><div className="eyebrow">CENOVÁ NABÍDKA</div><h2>Položky verze {latest.version_number}</h2></div></div>
      {latest.items.length===0?<div className="empty-state"><strong>Koncept zatím nemá položky.</strong><p>Přidejte první položku a nabídka začne dostávat konkrétní podobu.</p></div>:
      <div className="job-list">{latest.items.map(item=><div className="job-row" key={item.id}><div className="job-main"><strong>{item.description}</strong><span>{item.quantity.toString()} {item.unit??""} × {money(item.unit_price)}{Number(item.discount_percent)>0?" · sleva "+item.discount_percent+" %":""}</span></div><strong>{money(item.line_total)}</strong>{draft?.id===latest.id&&canManage&&<form action={deleteOfferItem}><input type="hidden" name="offer_id" value={offer.id}/><input type="hidden" name="item_id" value={item.id}/><button className="subtle-link" type="submit" aria-label={"Odebrat položku "+item.description}>Odebrat</button></form>}</div>)}</div>}
      <div className="section-heading"><strong>Celkem: {money(latest.total)}</strong></div>
      {draft&&canPublish&&<form action={publishOffer}><input type="hidden" name="offer_id" value={offer.id}/><button className="primary-button" type="submit" disabled={draft.items.length===0}>Publikovat tuto verzi</button><p className="muted">Publikací se verze uzamkne. Další změny budou patřit do nové verze.</p></form>}
    </section>}
    <section className="dashboard-section"><div className="section-heading"><div><div className="eyebrow">HISTORIE</div><h2>Verze nabídky</h2></div></div>
      <div className="job-list">{offer.versions.map(v=><div className="job-row" key={v.id}><div className="job-main"><strong>Verze {v.version_number} · {v.title}</strong><span>{v.status==="published"?"Publikováno "+v.published_at?.toLocaleString("cs-CZ"):"Rozpracovaný koncept"}</span></div><strong>{money(v.total)}</strong>{v.status==="published"&&<Link className="subtle-link" href={"/offers/"+offer.id+"/print/"+v.id}>Zobrazit / PDF</Link>}</div>)}</div>
    </section>
  </main>;
}
