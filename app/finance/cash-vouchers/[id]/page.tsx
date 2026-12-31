import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "../../../../lib/session";
import { withContext } from "../../../../lib/db";

export const dynamic = "force-dynamic";

const money = (value: number, currency: string) => new Intl.NumberFormat("cs-CZ", { style: "currency", currency }).format(value);
const date = (value: Date) => new Intl.DateTimeFormat("cs-CZ", { timeZone: "UTC" }).format(value);

export default async function CashVoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await requirePermission("finance.vouchers.view");
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const voucher = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.cashVoucher.findFirst({
      where: { id, company_id: context.membership.company_id },
      include: { company: true, movement: { include: { account: true } }, creator: { include: { user: true } }, reversesVoucher: true },
    }),
  );
  if (!voucher) notFound();
  return <main className="page-shell">
    <nav className="no-print"><Link href="/finance">← Zpět na finance</Link><p>Pro tisk nebo uložení do PDF použijte Ctrl+P a v tiskárně zvolte „Uložit jako PDF“.</p></nav>
    <article className="panel" style={{ maxWidth: 820, margin: "24px auto", padding: 36 }}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: 24, borderBottom: "2px solid #222", paddingBottom: 20 }}>
        <div><p style={{ margin: 0 }}>POKLADNÍ DOKLAD</p><h1>{voucher.voucher_type === "receipt" ? "Příjmový pokladní doklad" : "Výdajový pokladní doklad"}</h1><h2>{voucher.voucher_number}</h2></div>
        <div style={{ textAlign: "right" }}><strong>{voucher.company.name}</strong><p>{date(voucher.issued_on)}</p></div>
      </header>
      <section style={{ padding: "24px 0", display: "grid", gap: 18 }}>
        <div><small>Částka</small><h2 style={{ fontSize: 30 }}>{money(Number(voucher.amount), voucher.currency)}</h2></div>
        <div><strong>{voucher.voucher_type === "receipt" ? "Přijato od" : "Vyplaceno komu"}</strong><p>{voucher.counterparty || "Neuvedeno"}</p></div>
        <div><strong>Účel platby</strong><p>{voucher.purpose || "Neuvedeno"}</p></div>
        <div><strong>Pokladna</strong><p>{voucher.movement.account.name}</p></div>
        {voucher.reversesVoucher && <p><strong>Storno k dokladu:</strong> {voucher.reversesVoucher.voucher_number}</p>}
      </section>
      <footer style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 48, paddingTop: 44 }}>
        <div style={{ borderTop: "1px solid #777", paddingTop: 8 }}>Podpis příjemce / plátce</div>
        <div style={{ borderTop: "1px solid #777", paddingTop: 8 }}>Vystavil: {voucher.creator.user.name}</div>
      </footer>
    </article>
    <style>{`@media print { .no-print { display:none !important; } .page-shell { padding:0 !important; max-width:none !important; } .panel { box-shadow:none !important; border:0 !important; margin:0 !important; } }`}</style>
  </main>;
}
