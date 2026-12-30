import Link from "next/link";
import { requireOwnerOrAdmin } from "../../../lib/session";
import { withContext } from "../../../lib/db";
import { createLaborCostRate } from "./actions";

export const dynamic = "force-dynamic";

export default async function LaborCostSettingsPage() {
  const context = await requireOwnerOrAdmin();
  const [members, rates] = await withContext(context.user.id, context.membership.company_id, async (tx) => Promise.all([
    tx.membership.findMany({
      where: { company_id: context.membership.company_id, status: "active" },
      include: { user: true },
      orderBy: { user: { name: "asc" } },
    }),
    tx.laborCostRate.findMany({
      where: { company_id: context.membership.company_id },
      include: { membership: { include: { user: true } }, creator: { include: { user: true } } },
      orderBy: [{ effective_from: "desc" }, { created_at: "desc" }],
    }),
  ]));

  return (
    <main className="page-shell">
      <header className="page-header">
        <div><div className="eyebrow">NASTAVENÍ FIRMY</div><h1>Interní hodinové náklady</h1><p>Sazby slouží pouze k internímu vyhodnocení nákladů zakázek. Nejde o prodejní sazby ani mzdovou agendu.</p></div>
        <Link href="/">Zpět na přehled</Link>
      </header>
      <section className="panel">
        <h2>Přidat sazbu</h2>
        <p>Firemní sazba platí pro pracovníky bez vlastní sazby. Individuální sazba má přednost. Nová sazba platí od zvoleného data a nepřepisuje již schválené výkazy.</p>
        <form action={createLaborCostRate} className="worklog-form">
          <label>Rozsah<select name="membership_id" defaultValue=""><option value="">Výchozí sazba firmy</option>{members.map((member) => <option key={member.id} value={member.id}>{member.user.name}</option>)}</select></label>
          <label>Platí od<input type="date" name="effective_from" required /></label>
          <label>Interní sazba (Kč/h)<input type="number" name="hourly_rate_czk" min="0" max="9999999999.99" step="0.01" required /></label>
          <button type="submit">Uložit sazbu</button>
        </form>
      </section>
      <section className="panel">
        <h2>Historie sazeb</h2>
        {rates.length === 0 ? <p>Zatím není nastavena žádná hodinová sazba. Schválené výkazy se proto zatím evidují bez ocenění práce.</p> : <div className="worklog-list">
          {rates.map((rate) => <article className="worklog-row" key={rate.id}>
            <div className="worklog-main"><strong>{rate.membership?.user.name ?? "Výchozí sazba firmy"}</strong><span>Účinnost od {new Intl.DateTimeFormat("cs-CZ", { timeZone: "UTC" }).format(rate.effective_from)} · zadal {rate.creator.user.name}</span></div>
            <strong>{Number(rate.hourly_rate_czk).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč/h</strong>
          </article>)}
        </div>}
      </section>
    </main>
  );
}
