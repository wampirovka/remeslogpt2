import Link from "next/link";
import { withContext } from "../../lib/db";
import { requirePermission } from "../../lib/session";
import { createMaterial, createStockAdjustment } from "./actions";

export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  receipt: "Příjem na sklad",
  consumption: "Spotřeba na zakázce",
  return: "Vrácení ze zakázky",
  adjustment_in: "Inventurní příjem",
  adjustment_out: "Inventurní výdej",
};

export default async function StockPage({ searchParams }: { searchParams: Promise<{ created?: string; adjusted?: string }> }) {
  const context = await requirePermission("stock.view");
  const canManage = context.permissions.has("*") || context.permissions.has("stock.manage");
  const canViewCosts = context.permissions.has("*");
  const [location, materials, movements] = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const defaultLocation = await tx.stockLocation.findFirst({
      where: { company_id: context.membership.company_id, is_default: true },
      select: { id: true, name: true },
    });
    const balances = defaultLocation ? await tx.$queryRaw<Array<{ id: string; name: string; unit: string | null; quantity: string; value_czk: string; valuation_complete: boolean }>>`
      SELECT m.id::text, m.name, m.unit,
             COALESCE(SUM(CASE WHEN sml.direction = 'in' THEN sml.quantity ELSE -sml.quantity END), 0)::text AS quantity,
             COALESCE(svb.value_on_hand_czk, 0)::text AS value_czk,
             COALESCE(svb.is_complete, true) AS valuation_complete
      FROM materials m
      LEFT JOIN stock_movement_lines sml
        ON sml.company_id = m.company_id AND sml.material_id = m.id AND sml.location_id = ${defaultLocation.id}::uuid
      LEFT JOIN stock_valuation_balances svb
        ON svb.company_id = m.company_id AND svb.material_id = m.id AND svb.location_id = ${defaultLocation.id}::uuid
      WHERE m.company_id = ${context.membership.company_id}::uuid AND m.is_active = true
      GROUP BY m.id, m.name, m.unit, svb.value_on_hand_czk, svb.is_complete
      ORDER BY m.name
    ` : [];
    const recent = await tx.stockMovement.findMany({
      where: { company_id: context.membership.company_id },
      include: { author: { include: { user: true } }, lines: { include: { material: true, job: true } } },
      orderBy: { created_at: "desc" },
      take: 30,
    });
    return [defaultLocation, balances, recent] as const;
  });
  const query = await searchParams;

  return (
    <main className="app-shell purchase-page">
      <header className="app-header">
        <div><div className="eyebrow">MATERIÁL A SKLAD</div><h1>Sklad</h1><p className="muted">{context.membership.company.name} · {location?.name ?? "Hlavní sklad zatím nebyl založen"}</p></div>
        <Link className="subtle-link" href="/">← Zpět na přehled</Link>
      </header>
      <nav className="main-nav"><Link href="/">Přehled</Link><Link href="/purchases">Nákupy a materiál</Link><Link href="/stock" aria-current="page">Sklad</Link></nav>
      {query.created === "1" && <p role="status">Materiál byl přidán do katalogu.</p>}
      {query.adjusted === "1" && <p role="status">Inventurní korekce byla zapsána do skladové knihy.</p>}
      {(context.permissions.has("*") || context.permissions.has("stock.adjust")) && materials.length > 0 && <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">INVENTURA</div><h2>Korekce skladového stavu</h2></div></div>
        <p className="muted">Korekce vytvoří nový neměnný skladový pohyb. Historické záznamy se neupravují. Výdej nad aktuální stav databáze odmítne.</p>
        <form action={createStockAdjustment} className="purchase-form-grid">
          <label>Materiál<select name="material_id" required defaultValue=""><option value="" disabled>Vyberte materiál</option>{materials.map((material) => <option key={material.id} value={material.id}>{material.name} · {material.quantity} {material.unit || "ks"}</option>)}</select></label>
          <label>Typ korekce<select name="adjustment_type" required defaultValue="adjustment_in"><option value="adjustment_in">Inventurní příjem (navýšit stav)</option><option value="adjustment_out">Inventurní výdej (snížit stav)</option></select></label>
          <label>Množství<input name="quantity" required inputMode="decimal" placeholder="Např. 2,500" /></label>
          <label>Interní ocenění příjmu (CZK, volitelné)<input name="cost_total_czk" inputMode="decimal" placeholder="Pouze při inventurním příjmu" /></label>
          <label className="purchase-form-wide">Důvod korekce<textarea name="reason" required minLength={5} maxLength={900} placeholder="Např. fyzická inventura, nalezené 2 ks materiálu…" /></label>
          <button type="submit">Zapsat inventurní korekci</button>
        </form>
      </section>}
      {canManage && <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">KATALOG</div><h2>Nový materiál</h2></div></div>
        <form action={createMaterial} className="purchase-form-grid">
          <label>Název materiálu<input name="name" required maxLength={200} placeholder="Např. SDK deska 12,5 mm" /></label>
          <label>Jednotka<input name="unit" maxLength={20} placeholder="ks, m, m², kg…" /></label>
          <button type="submit">Přidat materiál</button>
        </form>
      </section>}
      <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">AKTUÁLNÍ STAV</div><h2>Materiál na skladě</h2></div></div>
        {materials.length === 0 ? <p className="empty-state">Katalog materiálu je zatím prázdný. Přidejte materiál a následně ho přijměte z nákupního dokladu.</p> : (
          <div className="purchase-document-list">
            {materials.map((material) => (
              <div className="purchase-document-row" key={material.id}>
                <span><strong>{material.name}</strong><small>{material.unit || "Jednotka neuvedena"}{canViewCosts && <> · Ocenění: {material.valuation_complete ? Number(material.value_czk).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Kč" : "neúplné"}</>}</small></span>
                <span className="purchase-document-total">{Number(material.quantity).toLocaleString("cs-CZ", { maximumFractionDigits: 3 })} {material.unit || "ks"}</span>
                <span className={"status-pill " + (Number(material.quantity) > 0 ? "worklog-approved" : "worklog-rejected")}>{Number(material.quantity) > 0 ? "Na skladě" : "Nulový stav"}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">SKLADOVÁ KNIHA</div><h2>Poslední pohyby</h2></div></div>
        {movements.length === 0 ? <p className="empty-state">Zatím nebyl zaznamenán žádný skladový pohyb.</p> : (
          <div className="purchase-document-list">
            {movements.map((movement) => (
              <div className="purchase-document-row" key={movement.id}>
                <span><strong>{LABELS[movement.movement_type] ?? movement.movement_type}</strong><small>{movement.lines.map((line) => line.material.name + (line.job ? " · " + line.job.job_number : "") + (canViewCosts && line.cost_total_czk !== null ? " · " + Number(line.cost_total_czk).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Kč" : "")).join(", ")} · {movement.author.user.name} · {new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague" }).format(movement.created_at)}</small></span>
                <span className="purchase-document-total">{movement.lines.map((line) => (line.direction === "in" ? "+" : "−") + Number(line.quantity).toLocaleString("cs-CZ", { maximumFractionDigits: 3 }) + " " + (line.unit_snapshot || line.material.unit || "ks")).join(", ")}</span>
                <span className="status-pill">{movement.lines.length} položek</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
