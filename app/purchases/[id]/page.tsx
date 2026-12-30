import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requirePermission } from "../../../lib/session";
import { allocatePurchaseItemToJob } from "../actions";
import { receivePurchaseItem } from "../../stock/actions";

export const dynamic = "force-dynamic";

function formatDate(value: Date | null) {
  return value ? new Intl.DateTimeFormat("cs-CZ", { timeZone: "UTC" }).format(value) : "Bez data";
}



const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function money(value: unknown, currency: string) {
  return Number(value).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + currency;
}

export default async function PurchaseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string; allocated?: string; received?: string }>;
}) {
  const context = await requirePermission("purchases.view");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const canAllocate = context.permissions.has("*") || context.permissions.has("purchases.allocate");
  const canViewAllJobs = context.permissions.has("*") || context.permissions.has("jobs.view_all");
  const canReceiveStock = context.permissions.has("*") || context.permissions.has("stock.receive");
  const [document, jobs, materials] = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const found = await tx.purchaseDocument.findFirst({
      where: { id, company_id: context.membership.company_id },
      include: {
        purchaseItems: {
          orderBy: { name: "asc" },
          include: {
            purchaseItemAllocations: {
              include: { job: { select: { id: true, job_number: true, title: true } } },
            },
            stockMovementLines: true,
          },
        },
      },
    });
    const availableJobs = canAllocate ? await tx.job.findMany({
      where: {
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAllJobs ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      select: { id: true, job_number: true, title: true },
      orderBy: { job_number: "desc" },
      take: 300,
    }) : [];
    const availableMaterials = canReceiveStock ? await tx.material.findMany({
      where: { company_id: context.membership.company_id, is_active: true },
      select: { id: true, name: true, unit: true }, orderBy: { name: "asc" },
    }) : [];
    return [found, availableJobs, availableMaterials] as const;
  });
  if (!document) notFound();
  const query = await searchParams;

  return (
    <main className="app-shell purchase-page">
      <header className="app-header">
        <div><div className="eyebrow">NÁKUPNÍ DOKLAD</div><h1>{document.supplier_name || "Neznámý dodavatel"}</h1><p className="muted">{document.supplier_document_number || "Bez čísla dokladu"} · {formatDate(document.issued_on)}</p></div>
        <Link className="subtle-link" href="/purchases">← Zpět na nákupy</Link>
      </header>
      <nav className="main-nav"><Link href="/">Přehled</Link><Link href="/purchases" aria-current="page">Nákupy a materiál</Link></nav>
      {query.created === "1" && <p role="status">Nákupní doklad byl uložen.</p>}
      {query.allocated === "1" && <p role="status">Položka byla přiřazena k zakázce.</p>}
      {query.received === "1" && <p role="status">Materiál byl přijat na sklad.</p>}
      <section className="purchase-section">
        <div className="purchase-document-summary">
          <div><span>Dodavatel</span><strong>{document.supplier_name || "Neuvedeno"}</strong></div>
          <div><span>Číslo dokladu</span><strong>{document.supplier_document_number || "Neuvedeno"}</strong></div>
          <div><span>Celkem</span><strong>{money(document.total, document.currency)}</strong></div>
          <div><span>Stav</span><strong>{document.status === "recorded" ? "Zaúčtovaný nákup" : "Stornováno"}</strong></div>
        </div>
        {document.note && <p className="muted">{document.note}</p>}
      </section>
      <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">POLOŽKY DOKLADU</div><h2>Materiál a služby</h2></div></div>
        <div className="purchase-detail-items">
          {document.purchaseItems.map((item) => {
            const allocatedQuantity = item.purchaseItemAllocations.reduce((sum, allocation) => sum + Number(allocation.quantity), 0);
            const allocatedAmount = item.purchaseItemAllocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0);
            const remainingQuantity = Math.max(0, Number(item.quantity) - allocatedQuantity);
            const remainingAmount = Math.max(0, Number(item.total) - allocatedAmount);
            const receivedQuantity = item.stockMovementLines.reduce((sum, line) => sum + Number(line.quantity), 0);
            const remainingToReceive = Math.max(0, Number(item.quantity) - receivedQuantity);
            return (
              <article className="purchase-detail-item" key={item.id}>
                <div className="purchase-item-heading">
                  <div><strong>{item.name}</strong><span>{Number(item.quantity).toLocaleString("cs-CZ")} {item.unit || "ks"} · {money(item.total, document.currency)}</span></div>
                  <span className="customer-count">Přiřazeno: {remainingQuantity.toLocaleString("cs-CZ")} {item.unit || "ks"} / {money(remainingAmount, document.currency)} · Na sklad přijato: {receivedQuantity.toLocaleString("cs-CZ")} {item.unit || "ks"}</span>
                </div>
                {item.purchaseItemAllocations.length > 0 && <div className="purchase-allocations">
                  <strong>Přiřazeno na zakázky</strong>
                  {item.purchaseItemAllocations.map((allocation) => (
                    <div className="purchase-allocation-row" key={allocation.id}>
                      <Link href={"/jobs/" + allocation.job.id}>{allocation.job.job_number} · {allocation.job.title}</Link>
                      <span>{Number(allocation.quantity).toLocaleString("cs-CZ")} {item.unit || "ks"} · {money(allocation.amount, document.currency)}</span>
                    </div>
                  ))}
                </div>}
                {canReceiveStock && document.status === "recorded" && remainingToReceive > 0 && materials.length > 0 && (
                  <form action={receivePurchaseItem} className="purchase-allocation-form">
                    <input type="hidden" name="item_id" value={item.id} />
                    <label>Materiál ve skladu<select name="material_id" required defaultValue={item.material_id ?? ""} disabled={Boolean(item.material_id)}><option value="" disabled>Vyberte materiál</option>{materials.map((material) => <option key={material.id} value={material.id}>{material.name} · {material.unit || "ks"}</option>)}</select>{item.material_id && <input type="hidden" name="material_id" value={item.material_id} />}</label>
                    <label>Množství k příjmu<input name="quantity" type="number" min="0.001" max={remainingToReceive} step="0.001" defaultValue={remainingToReceive.toFixed(3)} required /></label>
                    <label>Interní ocenění tohoto příjmu (CZK, volitelné)<input name="cost_total_czk" type="number" min="0" max="999999999999.99" step="0.01" placeholder="Nechat prázdné = neoceněná zásoba" /></label>
                    <p className="muted">Zadej celkovou interní hodnotu právě přijímaného množství v Kč. Částka se nepřebírá automaticky z dokladu a neurčuje DPH ani daňový výdaj.</p>
                    <button type="submit">Přijmout na sklad</button>
                  </form>
                )}
                {canAllocate && document.status === "recorded" && jobs.length > 0 && remainingQuantity > 0 && (
                  <form action={allocatePurchaseItemToJob} className="purchase-allocation-form">
                    <input type="hidden" name="item_id" value={item.id} />
                    <label>Zakázka<select name="job_id" required defaultValue=""><option value="" disabled>Vyberte zakázku</option>{jobs.map((job) => <option value={job.id} key={job.id}>{job.job_number} · {job.title}</option>)}</select></label>
                    <label>Množství<input name="quantity" type="number" min="0.001" max={remainingQuantity} step="0.001" defaultValue={remainingQuantity.toFixed(3)} required /></label>
                    <label>Částka ({document.currency})<input name="amount" type="number" min="0" max={remainingAmount} step="0.01" defaultValue={remainingAmount.toFixed(2)} required /></label>
                    <button type="submit">Přiřadit k zakázce</button>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
