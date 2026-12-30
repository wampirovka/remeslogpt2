import Link from "next/link";
import { withContext } from "../../lib/db";
import { requirePermission } from "../../lib/session";
import { createPurchaseDocument } from "./actions";
import PurchaseForm from "./purchase-form";

export const dynamic = "force-dynamic";

function formatDate(value: Date | null) {
  return value ? new Intl.DateTimeFormat("cs-CZ", { timeZone: "UTC" }).format(value) : "Bez data";
}



export default async function PurchasesPage() {
  const context = await requirePermission("purchases.view");
  const canCreate = context.permissions.has("*") || context.permissions.has("purchases.create");
  const documents = await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.purchaseDocument.findMany({
      where: { company_id: context.membership.company_id },
      include: { _count: { select: { purchaseItems: true } } },
      orderBy: [{ issued_on: "desc" }, { created_at: "desc" }],
      take: 100,
    }),
  );

  return (
    <main className="app-shell purchase-page">
      <header className="app-header">
        <div><div className="eyebrow">MATERIÁL A NÁKUPY</div><h1>Nákupní doklady</h1><p className="muted">{context.membership.company.name}</p></div>
        <Link className="subtle-link" href="/">← Zpět na přehled</Link>
      </header>
      <nav className="main-nav"><Link href="/">Přehled</Link><Link href="/customers">Zákazníci</Link><Link href="/worklogs">Pracovní výkazy</Link><Link href="/purchases" aria-current="page">Nákupy a materiál</Link></nav>
      {canCreate && <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">PŘÍJEM DOKLADU</div><h2>Zaevidovat nákup</h2></div></div>
        <p className="muted">Zadává se skutečný doklad dodavatele. Nákup se zatím automaticky nepovažuje za spotřebu na zakázce.</p>
        <PurchaseForm action={createPurchaseDocument} />
      </section>}
      <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">HISTORIE NÁKUPŮ</div><h2>Doklady ({documents.length})</h2></div></div>
        {documents.length === 0 ? <p className="empty-state">Zatím nejsou zaevidované žádné nákupní doklady.</p> : (
          <div className="purchase-document-list">
            {documents.map((document) => (
              <Link className="purchase-document-row" href={"/purchases/" + document.id} key={document.id}>
                <span><strong>{document.supplier_name || "Neznámý dodavatel"}</strong><small>{document.supplier_document_number || "Bez čísla dokladu"} · {formatDate(document.issued_on)} · {document._count.purchaseItems} položek</small></span>
                <span className="purchase-document-total">{Number(document.total).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {document.currency}</span>
                <span className={"status-pill " + (document.status === "recorded" ? "worklog-approved" : "worklog-rejected")}>{document.status === "recorded" ? "Zaúčtovaný nákup" : "Stornováno"}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
