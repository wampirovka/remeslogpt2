import { notFound } from "next/navigation";
import { db } from "../../../../lib/db";
import { requirePortalUser } from "../../../../lib/portal-session";
import { submitCustomerOfferDecision } from "../actions";

export const dynamic = "force-dynamic";

type OfferPayload = {
  offer_id: string; offer_number: string; offer_status: string; company_name: string;
  job_number: string; job_title: string; version_id: string; version_number: number;
  title: string; scope_description: string | null; issued_on: string; valid_until: string | null;
  currency: string; subtotal: string; discount_total: string; total: string;
  payment_terms: string | null; delivery_terms: string | null; note: string | null;
  items: Array<{description:string;quantity:string;unit:string|null;unit_price:string;discount_percent:string;line_total:string}>;
  decision: {decision:string;comment:string|null;decided_at:string}|null;
};

function money(value: string, currency: string) {
  return Number(value).toLocaleString("cs-CZ", { style: "currency", currency });
}
function date(value: string | null) {
  return value ? new Date(value).toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague" }) : "—";
}

export default async function CustomerOfferPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{decision?:string}>}) {
  const user = await requirePortalUser();
  const {id} = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const payload = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${user.id}, true), set_config('app.company_id', '', true)`;
    const rows = await tx.$queryRaw<Array<{payload: OfferPayload|null}>>`SELECT portal_offer_payload(${id}::uuid) AS payload`;
    return rows[0]?.payload ?? null;
  });
  if (!payload) notFound();
  const params2 = await searchParams;
  const closed = Boolean(payload.decision) || ["withdrawn","expired","accepted","rejected"].includes(payload.offer_status);
  return <main className="app-shell">
    <header className="app-header"><div><div className="eyebrow">ZÁKAZNICKÝ PORTÁL · {payload.offer_number}</div><h1>{payload.title}</h1><p className="muted">{payload.company_name} · zakázka {payload.job_number}: {payload.job_title}</p></div></header>
    {params2.decision==="saved"&&<p role="status">Vaše rozhodnutí bylo zaznamenáno.</p>}
    <section className="metric-grid">
      <article className="metric-card"><span>Verze nabídky</span><strong>{payload.version_number}</strong><small>Vystaveno {date(payload.issued_on)}</small></article>
      <article className="metric-card"><span>Platnost</span><strong>{date(payload.valid_until)}</strong><small>Platnost nabídky</small></article>
      <article className="metric-card metric-highlight"><span>Cena celkem</span><strong>{money(payload.total,payload.currency)}</strong><small>Včetně uvedených slev</small></article>
    </section>
    {payload.scope_description&&<section className="dashboard-section"><h2>Rozsah nabídky</h2><p>{payload.scope_description}</p></section>}
    <section className="dashboard-section"><h2>Položky nabídky</h2><div className="job-list">{payload.items.map((item,index)=><div className="job-row" key={index}><div className="job-main"><strong>{item.description}</strong><span>{item.quantity} {item.unit??""} × {money(item.unit_price,payload.currency)}{Number(item.discount_percent)>0?" · sleva "+item.discount_percent+" %":""}</span></div><strong>{money(item.line_total,payload.currency)}</strong></div>)}</div>
      <div className="section-heading"><span>Mezisoučet: {money(payload.subtotal,payload.currency)}</span><span>Slevy: {money(payload.discount_total,payload.currency)}</span><strong>Celkem: {money(payload.total,payload.currency)}</strong></div>
    </section>
    {payload.payment_terms&&<section className="dashboard-section"><h2>Platební podmínky</h2><p>{payload.payment_terms}</p></section>}
    {payload.delivery_terms&&<section className="dashboard-section"><h2>Dodací podmínky</h2><p>{payload.delivery_terms}</p></section>}
    {payload.note&&<section className="dashboard-section"><h2>Poznámka</h2><p>{payload.note}</p></section>}
    {payload.decision?<section className="dashboard-section"><h2>Vaše rozhodnutí</h2><p><strong>{payload.decision.decision==="accepted"?"Nabídka přijata":"Nabídka odmítnuta"}</strong> · {new Date(payload.decision.decided_at).toLocaleString("cs-CZ")}</p>{payload.decision.comment&&<p>{payload.decision.comment}</p>}</section>:
      !closed?<section className="dashboard-section"><h2>Vyjádření k nabídce</h2><p className="muted">Rozhodnutí se uloží k této konkrétní verzi nabídky a po odeslání jej nelze změnit.</p><form action={submitCustomerOfferDecision} className="form-grid"><input type="hidden" name="offer_id" value={payload.offer_id}/><input type="hidden" name="version_id" value={payload.version_id}/><label>Komentář (nepovinný)<textarea name="comment" maxLength={2000}/></label><div className="form-actions"><button className="primary-button" name="decision" value="accepted" type="submit">Přijmout nabídku</button><button className="secondary-button" name="decision" value="rejected" type="submit">Odmítnout nabídku</button></div></form></section>:null}
  </main>;
}
