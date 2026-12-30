import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../../../lib/db";
import { requireMembership } from "../../../../../lib/session";
import { PrintOfferButton } from "./print-button";

export const dynamic = "force-dynamic";

type Snapshot = Record<string, unknown>;
function value(snapshot: Snapshot, key: string) {
  const item = snapshot[key];
  return typeof item === "string" || typeof item === "number" ? String(item) : "";
}
function money(amount: { toString(): string }, currency: string) {
  return Number(amount.toString()).toLocaleString("cs-CZ", { style: "currency", currency });
}
function date(value: Date | null) {
  return value ? value.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague" }) : "—";
}

export default async function OfferPrintPage({ params }: { params: Promise<{ id: string; versionId: string }> }) {
  const context = await requireMembership();
  const { id, versionId } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(id) || !uuid.test(versionId)) notFound();

  const version = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.offerVersion.findFirst({
      where: { id: versionId, offer_id: id, company_id: context.membership.company_id, status: "published" },
      include: { offer: { include: { job: true } }, items: { orderBy: { sort_order: "asc" } } },
    })
  );
  if (!version) notFound();

  const company = version.company_snapshot as Snapshot;
  const customer = version.customer_snapshot as Snapshot;
  return <main className="offer-print-shell">
    <div className="print-toolbar print-hide">
      <Link href={"/offers/" + id}>← Zpět na nabídku</Link>
      <PrintOfferButton />
    </div>
    <article className="offer-paper">
      <header className="offer-paper-header">
        <div><div className="eyebrow">CENOVÁ NABÍDKA</div><h1>{version.title}</h1><p>{version.offer.offer_number} · verze {version.version_number}</p></div>
        <div className="offer-paper-company"><strong>{value(company, "name")}</strong><span>IČO: {value(company, "ico") || "—"}</span><span>DIČ: {value(company, "dic") || "—"}</span></div>
      </header>
      <section className="offer-paper-parties">
        <div><span>Dodavatel</span><strong>{value(company, "name")}</strong><p>IČO: {value(company, "ico") || "—"}<br/>DIČ: {value(company, "dic") || "—"}</p></div>
        <div><span>Zákazník</span><strong>{value(customer, "name")}</strong><p>IČO: {value(customer, "ico") || "—"}<br/>DIČ: {value(customer, "dic") || "—"}</p></div>
      </section>
      <section className="offer-paper-dates"><span>Vystaveno: <strong>{date(version.issued_on)}</strong></span><span>Platnost do: <strong>{date(version.valid_until)}</strong></span><span>Zakázka: <strong>{version.offer.job.job_number}</strong></span></section>
      {version.scope_description && <section className="offer-paper-description"><h2>Rozsah nabídky</h2><p>{version.scope_description}</p></section>}
      <table className="offer-paper-table">
        <thead><tr><th>Položka</th><th>Množství</th><th>Jedn. cena</th><th>Sleva</th><th>Celkem</th></tr></thead>
        <tbody>{version.items.map(item => <tr key={item.id}><td>{item.description}</td><td>{item.quantity.toString()} {item.unit ?? ""}</td><td>{money(item.unit_price, version.currency)}</td><td>{item.discount_percent.toString()} %</td><td>{money(item.line_total, version.currency)}</td></tr>)}</tbody>
      </table>
      <section className="offer-paper-total"><div><span>Mezisoučet</span><strong>{money(version.subtotal, version.currency)}</strong></div><div><span>Slevy</span><strong>{money(version.discount_total, version.currency)}</strong></div><div className="offer-paper-grand-total"><span>Celkem</span><strong>{money(version.total, version.currency)}</strong></div></section>
      {version.payment_terms && <section className="offer-paper-terms"><h2>Platební podmínky</h2><p>{version.payment_terms}</p></section>}
      {version.delivery_terms && <section className="offer-paper-terms"><h2>Dodací podmínky</h2><p>{version.delivery_terms}</p></section>}
      {version.note && <section className="offer-paper-terms"><h2>Poznámka</h2><p>{version.note}</p></section>}
      <footer className="offer-paper-footer">Dokument nabídky {version.offer.offer_number}, verze {version.version_number}. Vygenerováno z publikované verze.</footer>
    </article>
  </main>;
}
