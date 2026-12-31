import Link from "next/link";
import { notFound } from "next/navigation";
import { withContext } from "../../../lib/db";
import { requireMembership } from "../../../lib/session";
import { assignWorker, changeJobStatus, endWorkerAssignment, updateJob } from "../actions";
import DiaryPanel from "./diary-panel";
import WorkLogPanel from "./worklog-panel";
import { recordJobStockMovement } from "../../stock/actions";
import { saveJobCostPlanItem, deleteJobCostPlanItem, publishJobCostPlan } from "../cost-plan-actions";
import { createJobDirectCost, voidJobDirectCost, importPurchaseAllocationAsDirectCost } from "../direct-cost-actions";
import { sendCompanyPortalMessage } from "../../portal/message-actions";

export const dynamic = "force-dynamic";

const STOCK_MOVEMENT_LABELS: Record<string, string> = { consumption: "Spotřeba", return: "Vratka" };

const STATUS_LABELS: Record<string, string> = {
  inquiry: "Poptávka",
  planned: "Naplánováno",
  in_progress: "Probíhá",
  done: "Dokončeno",
  ready_to_bill: "Připraveno k fakturaci",
  closed: "Uzavřeno",
  cancelled: "Zrušeno",
};

export default async function JobDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; updated?: string; workers?: string; diary?: string; stock?: string; costplan?: string; directcost?: string }>;
}) {
  const context = await requireMembership();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();

  const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
  const canAssignWorkers = context.permissions.has("*") || context.permissions.has("jobs.assign_workers");
  const canCreateDiary = context.permissions.has("*") || context.permissions.has("jobs.diary.create");
  const canEditDiary = context.permissions.has("*") || context.permissions.has("jobs.diary.edit");
  const canCreateWorkLog = context.permissions.has("*") || context.permissions.has("jobs.worklog.create");
  const canReviewWorkLogs = context.permissions.has("*") || context.permissions.has("jobs.worklog.review");
  const canViewPurchaseCosts = context.permissions.has("*") || context.permissions.has("purchases.view");
  const canAllocatePurchases = context.permissions.has("*") || context.permissions.has("purchases.allocate");
  const canViewStock = context.permissions.has("*") || context.permissions.has("stock.view");
  const canViewInternalCosts = context.permissions.has("*");
  const canViewCostPlan = context.permissions.has("*") || context.permissions.has("jobs.cost_plan.view") || context.permissions.has("jobs.cost_plan.manage");
  const canManageCostPlan = context.permissions.has("*") || context.permissions.has("jobs.cost_plan.manage");
  const canConsumeStock = context.permissions.has("*") || context.permissions.has("stock.consume");
  const canReturnStock = context.permissions.has("*") || context.permissions.has("stock.return");
  const canViewPortalMessages = context.permissions.has("*") || context.permissions.has("jobs.portal_messages");
  const [job, activeMembers, materialAllocations, stockLocation, stockMaterials, stockEntries, returnableLines, jobCostSummary] = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const foundJob = await tx.job.findFirst({
      where: {
        id,
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      include: {
        customer: {
          include: {
            customerAddresses: {
              where: { type: "site" },
              orderBy: [{ city: "asc" }, { street: "asc" }],
            },
          },
        },
        jobStatusHistories: {
          orderBy: { changed_at: "desc" },
          include: { author: { include: { user: true } } },
        },
        jobAssignments: {
          where: { valid_to: null },
          orderBy: { valid_from: "asc" },
          include: { membership: { include: { user: true, role: true } } },
        },
        workLogs: {
          where: { voided_at: null, ...(context.permissions.has("*") || context.permissions.has("jobs.view_all") ? {} : { membership_id: context.membership.id }) },
          orderBy: { started_at: "desc" },
          take: 100,
          include: { membership: { include: { user: true } } },
        },
      },
    });
    const members = canAssignWorkers
      ? await tx.membership.findMany({
          where: { company_id: context.membership.company_id, status: "active" },
          orderBy: { user: { name: "asc" } },
          include: { user: true, role: true },
        })
      : [];
    const allocations = foundJob && canViewPurchaseCosts ? await tx.purchaseItemAllocation.findMany({
      where: { company_id: context.membership.company_id, job_id: id },
      include: { item: { include: { document: true } } },
      orderBy: { id: "desc" },
    }) : [];
    const location = foundJob && canViewStock ? await tx.stockLocation.findFirst({
      where: { company_id: context.membership.company_id, is_default: true },
      select: { id: true, name: true },
    }) : null;
    const materials = location && canViewStock ? await tx.$queryRaw<Array<{ id: string; name: string; unit: string | null; quantity: string }>>`
      SELECT m.id::text, m.name, m.unit,
             COALESCE(SUM(CASE WHEN sml.direction = 'in' THEN sml.quantity ELSE -sml.quantity END), 0)::text AS quantity
      FROM materials m
      LEFT JOIN stock_movement_lines sml
        ON sml.company_id = m.company_id AND sml.material_id = m.id AND sml.location_id = ${location.id}::uuid
      WHERE m.company_id = ${context.membership.company_id}::uuid AND m.is_active = true
      GROUP BY m.id, m.name, m.unit
      HAVING COALESCE(SUM(CASE WHEN sml.direction = 'in' THEN sml.quantity ELSE -sml.quantity END), 0) > 0
      ORDER BY m.name
    ` : [];
    const entries = foundJob && canViewStock ? await tx.stockMovementLine.findMany({
      where: { company_id: context.membership.company_id, job_id: id },
      include: { material: true, movement: { include: { author: { include: { user: true } } } } },
      orderBy: { movement: { created_at: "desc" } },
      take: 100,
    }) : [];
    const returnable = foundJob && canReturnStock ? await tx.$queryRaw<Array<{
      id: string; material_name: string; quantity_remaining: string; unit: string | null;
    }>>`
      SELECT origin.id::text, m.name AS material_name,
        (origin.quantity - COALESCE(SUM(ret.quantity), 0))::text AS quantity_remaining,
        origin.unit_snapshot AS unit
      FROM stock_movement_lines origin
      JOIN stock_movements origin_movement
        ON origin_movement.company_id = origin.company_id AND origin_movement.id = origin.movement_id
      JOIN materials m ON m.company_id = origin.company_id AND m.id = origin.material_id
      LEFT JOIN stock_movement_lines ret
        ON ret.company_id = origin.company_id AND ret.reverses_line_id = origin.id
      WHERE origin.company_id = ${context.membership.company_id}::uuid
        AND origin.job_id = ${id}::uuid AND origin_movement.movement_type = 'consumption'
        AND origin.direction = 'out'
        AND NOT EXISTS (
          SELECT 1
          FROM stock_movement_lines legacy_return
          JOIN stock_movements legacy_movement
            ON legacy_movement.company_id = legacy_return.company_id AND legacy_movement.id = legacy_return.movement_id
          WHERE legacy_return.company_id = origin.company_id
            AND legacy_return.job_id = origin.job_id
            AND legacy_return.material_id = origin.material_id
            AND legacy_movement.movement_type = 'return'
            AND legacy_return.reverses_line_id IS NULL
        )
      GROUP BY origin.id, origin.quantity, origin.unit_snapshot, m.name
      HAVING origin.quantity - COALESCE(SUM(ret.quantity), 0) > 0
      ORDER BY m.name, origin.id
    ` : [];
    const costs = foundJob && canViewInternalCosts ? await tx.$queryRaw<Array<{
      material_cost_czk: string;
      unvalued_material_lines: bigint;
      unlinked_returns: bigint;
      labor_cost_czk: string;
      unvalued_work_logs: bigint;
      approved_minutes: bigint;
      direct_cost_czk: string;
    }>>`
      SELECT
        COALESCE((SELECT SUM(CASE WHEN sm.movement_type = 'return' THEN -sml.cost_total_czk ELSE sml.cost_total_czk END)
          FROM stock_movement_lines sml
          JOIN stock_movements sm ON sm.company_id = sml.company_id AND sm.id = sml.movement_id
          WHERE sml.company_id = ${context.membership.company_id}::uuid AND sml.job_id = ${id}::uuid
            AND sm.movement_type IN ('consumption', 'return') AND sml.cost_total_czk IS NOT NULL), 0)::text AS material_cost_czk,
        (SELECT COUNT(*) FROM stock_movement_lines sml
          JOIN stock_movements sm ON sm.company_id = sml.company_id AND sm.id = sml.movement_id
          WHERE sml.company_id = ${context.membership.company_id}::uuid AND sml.job_id = ${id}::uuid
            AND sm.movement_type IN ('consumption', 'return') AND sml.cost_total_czk IS NULL) AS unvalued_material_lines,
        (SELECT COUNT(*) FROM stock_movement_lines sml
          JOIN stock_movements sm ON sm.company_id = sml.company_id AND sm.id = sml.movement_id
          WHERE sml.company_id = ${context.membership.company_id}::uuid AND sml.job_id = ${id}::uuid
            AND sm.movement_type = 'return' AND sml.reverses_line_id IS NULL) AS unlinked_returns,
        COALESCE((SELECT SUM(wl.labor_cost_snapshot_czk) FROM work_logs wl
          WHERE wl.company_id = ${context.membership.company_id}::uuid AND wl.job_id = ${id}::uuid
            AND wl.status = 'approved' AND wl.voided_at IS NULL), 0)::text AS labor_cost_czk,
        (SELECT COUNT(*) FROM work_logs wl
          WHERE wl.company_id = ${context.membership.company_id}::uuid AND wl.job_id = ${id}::uuid
            AND wl.status = 'approved' AND wl.voided_at IS NULL AND wl.labor_cost_snapshot_czk IS NULL) AS unvalued_work_logs,
        COALESCE((SELECT SUM(wl.net_minutes_snapshot) FROM work_logs wl
          WHERE wl.company_id = ${context.membership.company_id}::uuid AND wl.job_id = ${id}::uuid
            AND wl.status = 'approved' AND wl.voided_at IS NULL), 0) AS approved_minutes,
        COALESCE((SELECT SUM(dc.amount_czk) FROM job_direct_costs dc
          WHERE dc.company_id = ${context.membership.company_id}::uuid AND dc.job_id = ${id}::uuid AND dc.voided_at IS NULL), 0)::text AS direct_cost_czk
    ` : [];
    return [foundJob, members, allocations, location, materials, entries, returnable, costs[0] ?? null] as const;
  });
  if (!job) notFound();
  const portalMessages = canViewPortalMessages ? await withContext(context.user.id, context.membership.company_id, (tx) =>
    tx.portalJobMessage.findMany({
      where: { company_id: context.membership.company_id, job_id: job.id },
      orderBy: [{ created_at: "asc" }, { id: "asc" }],
      include: { sender: { select: { name: true, email: true } } },
    }),
  ) : [];


  const costPlan = canViewCostPlan ? await withContext(context.user.id, context.membership.company_id, async (tx) => {
    return tx.$queryRaw<Array<{
      version_id: string; version_number: number; status: string; title: string;
      item_id: string | null; category: string | null; description: string | null;
      quantity: string | null; unit: string | null; unit_cost_czk: string | null;
      total_czk: string | null; version_total_czk: string | null; published_at: Date | null; reason: string | null;
    }>>`
      SELECT v.id::text AS version_id, v.version_number, v.status::text, v.title,
        i.id::text AS item_id, i.category, i.description, i.quantity::text, i.unit,
        i.unit_cost_czk::text, (i.quantity * i.unit_cost_czk)::numeric(14,2)::text AS total_czk,
        SUM(i.quantity * i.unit_cost_czk) OVER (PARTITION BY v.id)::numeric(14,2)::text AS version_total_czk,
        v.published_at, v.reason
      FROM job_cost_plans p
      JOIN job_cost_plan_versions v ON v.company_id=p.company_id AND v.plan_id=p.id
      LEFT JOIN job_cost_plan_items i ON i.company_id=v.company_id AND i.version_id=v.id
      WHERE p.company_id=${context.membership.company_id}::uuid AND p.job_id=${id}::uuid
      ORDER BY v.version_number DESC, i.sort_order, i.created_at
    `;
  }) : [];
  const costPlanGroups = costPlan.reduce<Array<{version_id:string;version_number:number;status:string;title:string;reason:string|null;published_at:Date|null;version_total_czk:string|null;items:typeof costPlan}>>((groups,row)=>{
    let group=groups.find((item)=>item.version_id===row.version_id);
    if(!group){group={version_id:row.version_id,version_number:row.version_number,status:row.status,title:row.title,reason:row.reason,published_at:row.published_at,version_total_czk:row.version_total_czk,items:[]};groups.push(group);}
    if(row.item_id) group.items.push(row);
    return groups;
  },[]);
  const latestPublishedPlan = costPlanGroups.find((version)=>version.status==="published");
  const directCosts = canViewInternalCosts ? await withContext(context.user.id, context.membership.company_id, async (tx) => tx.$queryRaw<Array<{
    id:string;category:string;description:string;occurred_on:Date;amount_czk:string;supplier_name:string|null;note:string|null;created_at:Date;voided_at:Date|null;void_reason:string|null;
  }>>`
    SELECT id::text,category,description,occurred_on,amount_czk::text,supplier_name,note,created_at,voided_at,void_reason
    FROM job_direct_costs WHERE company_id=${context.membership.company_id}::uuid AND job_id=${id}::uuid
    ORDER BY occurred_on DESC,created_at DESC
  `) : [];

  const importablePurchaseAllocations = canManageCostPlan && canViewPurchaseCosts && canAllocatePurchases ? await withContext(context.user.id, context.membership.company_id, async (tx) => tx.$queryRaw<Array<{
    allocation_id:string;item_name:string;amount_czk:string;supplier_name:string|null;issued_on:Date|null;document_number:string|null;
  }>>`
    SELECT a.id::text AS allocation_id,pi.name AS item_name,a.amount::text AS amount_czk,
           pd.supplier_name,pd.issued_on,pd.supplier_document_number AS document_number
    FROM purchase_item_allocations a
    JOIN purchase_items pi ON pi.company_id=a.company_id AND pi.id=a.item_id
    JOIN purchase_documents pd ON pd.company_id=pi.company_id AND pd.id=pi.document_id
    WHERE a.company_id=${context.membership.company_id}::uuid AND a.job_id=${id}::uuid
      AND pd.currency='CZK' AND pd.status='recorded' AND pi.material_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM job_direct_costs dc
        WHERE dc.company_id=a.company_id AND dc.source_allocation_id=a.id)
    ORDER BY pd.issued_on DESC NULLS LAST,pi.name
  `) : [];
  const categoryComparison = latestPublishedPlan && canViewInternalCosts ? await withContext(context.user.id, context.membership.company_id, async (tx) => tx.$queryRaw<Array<{category:string;planned_czk:string;actual_czk:string|null}>>`
    WITH planned AS (
      SELECT category, SUM(quantity * unit_cost_czk)::numeric(14,2) AS amount
      FROM job_cost_plan_items
      WHERE company_id=${context.membership.company_id}::uuid AND version_id=${latestPublishedPlan.version_id}::uuid
      GROUP BY category
    ), actual AS (
      SELECT 'material'::text AS category,
        SUM(CASE WHEN sm.movement_type='return' THEN -sml.cost_total_czk ELSE sml.cost_total_czk END)::numeric(14,2) AS amount
      FROM stock_movement_lines sml
      JOIN stock_movements sm ON sm.company_id=sml.company_id AND sm.id=sml.movement_id
      WHERE sml.company_id=${context.membership.company_id}::uuid AND sml.job_id=${id}::uuid
        AND sm.movement_type IN ('consumption','return') AND sml.cost_total_czk IS NOT NULL
      UNION ALL
      SELECT 'labor', SUM(wl.labor_cost_snapshot_czk)::numeric(14,2)
      FROM work_logs wl
      WHERE wl.company_id=${context.membership.company_id}::uuid AND wl.job_id=${id}::uuid
        AND wl.status='approved' AND wl.voided_at IS NULL AND wl.labor_cost_snapshot_czk IS NOT NULL
      UNION ALL
      SELECT dc.category, SUM(dc.amount_czk)::numeric(14,2)
      FROM job_direct_costs dc
      WHERE dc.company_id=${context.membership.company_id}::uuid AND dc.job_id=${id}::uuid AND dc.voided_at IS NULL
      GROUP BY dc.category
    )
    SELECT p.category, p.amount::text AS planned_czk,
      COALESCE(a.amount,0)::text AS actual_czk
    FROM planned p LEFT JOIN actual a ON a.category=p.category
    ORDER BY p.category
  `) : [];
  const plannedCost = latestPublishedPlan?.version_total_czk === null || latestPublishedPlan?.version_total_czk === undefined ? null : Number(latestPublishedPlan.version_total_czk);
  const actualCost = jobCostSummary ? Number(jobCostSummary.material_cost_czk) + Number(jobCostSummary.labor_cost_czk) + Number(jobCostSummary.direct_cost_czk) : null;
  const actualCostComplete = !!jobCostSummary && Number(jobCostSummary.unvalued_material_lines)===0 && Number(jobCostSummary.unvalued_work_logs)===0 && Number(jobCostSummary.unlinked_returns)===0;
  const query = await searchParams;
  const canChangeStatus = context.permissions.has("*") || context.permissions.has("jobs.change_status");
  const canUpdate = context.permissions.has("*") || context.permissions.has("jobs.update");
  const canViewCustomers = context.permissions.has("*") || context.permissions.has("customers.view");
  const siteSnapshot = job.site_address_snapshot;
  const siteAddress = siteSnapshot && typeof siteSnapshot === "object" && !Array.isArray(siteSnapshot)
    ? siteSnapshot as Record<string, unknown>
    : null;
  const siteAddressLabel = siteAddress
    ? [siteAddress.street, [siteAddress.zip, siteAddress.city].filter((part) => typeof part === "string").join(" "), siteAddress.country]
        .filter((part) => typeof part === "string" && part.length > 0)
        .join(", ")
    : null;
  const assignedIds = new Set(job.jobAssignments.map((assignment) => assignment.membership_id));
  const availableMembers = activeMembers.filter((member) => !assignedIds.has(member.id));

  return (
    <main className="job-detail">
      <p className="back-link"><Link href="/">← Přehled zakázek</Link></p>
      <div className="job-detail-heading">
        <div><div className="eyebrow">ZAKÁZKA {job.job_number}</div><h1>{job.title}</h1></div>
        <span className={"status-pill status-" + job.status}>{STATUS_LABELS[job.status] ?? job.status}</span>
      </div>
      {query.status === "updated" && <p role="status">Stav zakázky byl změněn.</p>}
      {query.updated === "1" && <p role="status">Zakázka byla upravena.</p>}
      {query.workers === "updated" && <p role="status">Přiřazení pracovníků bylo aktualizováno.</p>}
      {query.diary === "created" && <p role="status">Zápis byl přidán do deníku.</p>}
      {query.diary === "updated" && <p role="status">Nová revize zápisu byla uložena.</p>}
      {query.diary === "file-added" && <p role="status">Příloha byla bezpečně nahrána.</p>}
      {query.diary === "file-removed" && <p role="status">Příloha byla odstraněna.</p>}
      {query.diary === "file-updated" && <p role="status">Nastavení přílohy bylo uloženo.</p>}
      {query.stock === "updated" && <p role="status">Skladový pohyb byl uložen.</p>}
      {query.costplan === "updated" && <p role="status">Rozpočet byl aktualizován.</p>}
      {query.costplan === "published" && <p role="status">Rozpočet byl publikován a uzamčen.</p>}
      {query.directcost === "created" && <p role="status">Přímý náklad byl zaevidován.</p>}
      {query.directcost === "voided" && <p role="status">Přímý náklad byl zneplatněn a zůstává v historii.</p>}
      {query.directcost === "imported" && <p role="status">Náklad z nákupní alokace byl převzat do ekonomiky zakázky.</p>}
      {canViewCostPlan && <section className="purchase-section">
        <div className="section-heading"><div><div className="eyebrow">EKONOMIKA ZAKÁZKY</div><h2>Plánované náklady</h2></div></div>
        <p className="muted">Interní plán nákladů je oddělený od zákaznické nabídky, skutečné spotřeby a fakturace. Publikovaná verze se už neupravuje.</p>
        {costPlanGroups.length === 0 ? <p className="empty-state">Rozpočet zatím nebyl vytvořen.</p> : costPlanGroups.map((version, index) => <div key={version.version_id} className="purchase-document-list">
          <h3>Verze {version.version_number} · {version.status === "published" ? "Publikovaná" : "Koncept"}</h3>
          {version.reason && <p className="muted">Důvod: {version.reason}</p>}
          {version.items.length===0 ? <p className="muted">Koncept zatím neobsahuje položky.</p> : version.items.map((item)=><div key={item.item_id} className="purchase-document-row">
            {canManageCostPlan && version.status==="draft" ? <form action={saveJobCostPlanItem} className="purchase-form-grid" style={{width:"100%"}}>
              <input type="hidden" name="job_id" value={id}/><input type="hidden" name="item_id" value={item.item_id}/>
              <label>Kategorie<select name="category" defaultValue={item.category ?? "other"}><option value="material">Materiál</option><option value="labor">Práce</option><option value="subcontract">Subdodávka</option><option value="transport">Doprava</option><option value="other">Ostatní</option></select></label>
              <label>Popis<input name="description" required maxLength={500} defaultValue={item.description ?? ""}/></label>
              <label>Množství<input name="quantity" required inputMode="decimal" defaultValue={item.quantity ?? "1"}/></label>
              <label>Jednotka<input name="unit" maxLength={20} defaultValue={item.unit ?? ""}/></label>
              <label>Náklad / jednotku (Kč)<input name="unit_cost_czk" required inputMode="decimal" defaultValue={item.unit_cost_czk ?? "0"}/></label>
              <strong className="purchase-document-total">{Number(item.total_czk).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</strong>
              <button type="submit">Uložit změny</button>
            </form> : <><span><strong>{item.description}</strong><small>{item.category} · {item.quantity} {item.unit || ""} · {item.unit_cost_czk} Kč / jednotku</small></span><span className="purchase-document-total">{Number(item.total_czk).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</span></>}
            {canManageCostPlan && version.status === "draft" && <form action={deleteJobCostPlanItem}><input type="hidden" name="job_id" value={id}/><input type="hidden" name="item_id" value={item.item_id}/><button type="submit">Odebrat</button></form>}
          </div>)}
          <p><strong>Celkem verze: {Number(version.version_total_czk ?? 0).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</strong></p>
          {index === 0 && version.status === "draft" && canManageCostPlan && <form action={publishJobCostPlan} className="purchase-form-grid"><input type="hidden" name="job_id" value={id}/><label className="purchase-form-wide">Důvod publikace<input name="reason" required minLength={5} maxLength={900} placeholder="Např. schválený interní rozpočet" /></label><button type="submit">Publikovat a uzamknout verzi</button></form>}
        </div>)}
        {canViewInternalCosts && <div className="purchase-document-list">
          <h3>Skutečné přímé náklady</h3>
          <p className="muted">Subdodávky, doprava a ostatní výdaje mimo sklad a pracovní výkazy. Záznamy se neupravují ani nemažou; chybný záznam lze zneplatnit s uvedením důvodu.</p>
          {directCosts.length===0 ? <p className="muted">Přímé náklady zatím nejsou evidovány.</p> : directCosts.map((cost)=><div className="purchase-document-row" key={cost.id}>
            <span><strong>{cost.description}</strong><small>{({subcontract:"Subdodávka",transport:"Doprava",other:"Ostatní"} as Record<string,string>)[cost.category] ?? cost.category} · {cost.occurred_on.toLocaleDateString("cs-CZ")} {cost.supplier_name ? "· "+cost.supplier_name : ""}</small>
              {cost.voided_at && <small>Zneplatněno: {cost.void_reason}</small>}
            </span>
            <strong className="purchase-document-total">{Number(cost.amount_czk).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</strong>
            {canManageCostPlan && !cost.voided_at && <form action={voidJobDirectCost} className="purchase-form-grid"><input type="hidden" name="job_id" value={id}/><input type="hidden" name="cost_id" value={cost.id}/><label>Důvod zneplatnění<input name="reason" required minLength={5} maxLength={900} placeholder="Proč záznam rušíte" /></label><button type="submit">Zneplatnit</button></form>}
          </div>)}
          {importablePurchaseAllocations.length>0 && <div className="purchase-document-list">
            <h4>Nepřevzaté alokace nákupů</h4>
            <p className="muted">Převzít lze pouze položky služeb a ostatních nákupů v CZK. Materiál přiřazený ke skladu se započítá až při skutečné spotřebě, aby nevznikl dvojí náklad.</p>
            {importablePurchaseAllocations.map((allocation)=><form action={importPurchaseAllocationAsDirectCost} className="purchase-form-grid" key={allocation.allocation_id}>
              <input type="hidden" name="job_id" value={id}/><input type="hidden" name="allocation_id" value={allocation.allocation_id}/>
              <strong>{allocation.item_name}</strong>
              <small>{allocation.supplier_name ?? "Dodavatel neuveden"} · {allocation.document_number ?? "Bez čísla dokladu"} · {allocation.issued_on ? allocation.issued_on.toLocaleDateString("cs-CZ") : "Bez data"}</small>
              <strong>{Number(allocation.amount_czk).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</strong>
              <label>Zařadit jako<select name="category"><option value="subcontract">Subdodávka</option><option value="transport">Doprava</option><option value="other">Ostatní</option></select></label>
              <button type="submit">Převzít do skutečných nákladů</button>
            </form>)}
          </div>}
          <p><strong>Aktivní přímé náklady: {directCosts.filter((cost)=>!cost.voided_at).reduce((sum,cost)=>sum+Number(cost.amount_czk),0).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</strong></p>
          {canManageCostPlan && <form action={createJobDirectCost} className="purchase-form-grid">
            <input type="hidden" name="job_id" value={id}/>
            <h3 className="purchase-form-wide">Přidat skutečný přímý náklad</h3>
            <label>Kategorie<select name="category"><option value="subcontract">Subdodávka</option><option value="transport">Doprava</option><option value="other">Ostatní</option></select></label>
            <label>Popis<input name="description" required maxLength={500} placeholder="Např. elektroinstalační práce" /></label>
            <label>Datum<input name="occurred_on" type="date" required /></label>
            <label>Částka (Kč)<input name="amount_czk" required inputMode="decimal" placeholder="0,00" /></label>
            <label>Dodavatel<input name="supplier_name" maxLength={200} /></label>
            <label className="purchase-form-wide">Poznámka<textarea name="note" maxLength={2000}/></label>
            <button type="submit">Zařadit do skutečných nákladů</button>
          </form>}
        </div>}
        {latestPublishedPlan && <div className="purchase-document-row">
          <span><strong>Poslední publikovaný plán</strong><small>Verze {latestPublishedPlan.version_number}</small></span>
          <strong className="purchase-document-total">{Number(latestPublishedPlan.version_total_czk ?? 0).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</strong>
        </div>}
        {categoryComparison.length>0 && <div className="job-material-list">
          <h3>Rozpad posledního publikovaného plánu</h3>
          {categoryComparison.map((row)=><div className="job-material-row" key={row.category}>
            <span><strong>{({material:"Materiál",labor:"Práce",subcontract:"Subdodávky",transport:"Doprava",other:"Ostatní"} as Record<string,string>)[row.category] ?? row.category}</strong>
              <small>{row.actual_czk===null ? "Skutečnost zatím není vedena v odpovídajícím nákladovém zdroji." : "Skutečné náklady z oceněné spotřeby / schválených výkazů."}</small></span>
            <span>Plán: {Number(row.planned_czk).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})} Kč</span>
            <strong>{row.actual_czk===null ? "Skutečnost: —" : "Skutečnost: "+Number(row.actual_czk).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})+" Kč"}</strong>
          </div>)}
        </div>}
        {latestPublishedPlan && canViewInternalCosts && jobCostSummary && <div className="purchase-document-row">
          <span><strong>Plán vs. skutečné náklady</strong><small>{actualCostComplete ? "Ocenění skutečných nákladů je podle evidovaných skladových a pracovních záznamů úplné." : "Porovnání je pouze orientační, skutečné náklady nejsou úplné."}</small></span>
          <strong className="purchase-document-total">{actualCostComplete ? (actualCost!-plannedCost!).toLocaleString("cs-CZ",{minimumFractionDigits:2,maximumFractionDigits:2})+" Kč" : "Nelze spolehlivě vyhodnotit"}</strong>
        </div>}
        {canManageCostPlan && <form action={saveJobCostPlanItem} className="purchase-form-grid"><input type="hidden" name="job_id" value={id}/><h3 className="purchase-form-wide">Přidat položku do konceptu</h3><label>Kategorie<select name="category"><option value="material">Materiál</option><option value="labor">Práce</option><option value="subcontract">Subdodávka</option><option value="transport">Doprava</option><option value="other">Ostatní</option></select></label><label>Popis<input name="description" required maxLength={500}/></label><label>Množství<input name="quantity" required inputMode="decimal" placeholder="1.000"/></label><label>Jednotka<input name="unit" maxLength={20}/></label><label>Plánovaný náklad / jednotku (CZK)<input name="unit_cost_czk" required inputMode="decimal" placeholder="0.00"/></label><button type="submit">Uložit položku rozpočtu</button></form>}
      </section> }
      <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
        <h2>Základní údaje</h2>
        <p>Zákazník: {canViewCustomers ? <Link href={"/customers/" + job.customer_id}>{job.customer.name}</Link> : job.customer.name}</p>
        <p>Realizační adresa: {siteAddressLabel ?? "Není nastavena"}</p>
        <p>Stav: <strong>{STATUS_LABELS[job.status] ?? job.status}</strong></p>
        <p>Verze záznamu: {job.version}</p>
      </section>

      <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
        <h2>Přiřazení pracovníci</h2>
        {job.jobAssignments.length === 0 ? <p>K zakázce zatím nikdo není přiřazen.</p> : (
          <ul>
            {job.jobAssignments.map((assignment) => (
              <li key={assignment.id} style={{ marginBottom: 8 }}>
                <strong>{assignment.membership.user.name}</strong>
                {" · "}{assignment.membership.user.email}
                {" · "}{assignment.membership.role.name}
                {canAssignWorkers && (
                  <form action={endWorkerAssignment} style={{ display: "inline", marginLeft: 12 }}>
                    <input type="hidden" name="job_id" value={job.id} />
                    <input type="hidden" name="assignment_id" value={assignment.id} />
                    <button type="submit">Odebrat</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {canAssignWorkers && (
          availableMembers.length > 0 ? (
            <form action={assignWorker} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <input type="hidden" name="job_id" value={job.id} />
              <label>
                Přidat pracovníka
                <select name="membership_id" required defaultValue="" style={{ display: "block", minWidth: 240, padding: 8 }}>
                  <option value="" disabled>Vyberte člena firmy</option>
                  {availableMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.user.name} · {member.role.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" style={{ alignSelf: "end", padding: 9 }}>Přiřadit</button>
            </form>
          ) : <p>Všichni aktivní členové firmy už jsou přiřazeni.</p>
        )}
      </section>

      <DiaryPanel jobId={job.id} userId={context.user.id} companyId={context.membership.company_id} canCreate={canCreateDiary} canEdit={canEditDiary} />
      {canViewPortalMessages && <section className="dashboard-section" style={{marginTop:20}}>
        <h2>Komunikace se zákazníkem</h2>
        {portalMessages.length===0 ? <p>Zatím zde nejsou žádné zprávy.</p> : <div className="job-list">
          {portalMessages.map(message=><article className="job-row" key={message.id}>
            <div className="job-main"><strong>{message.sender.name || message.sender.email} · {message.sender_membership_id ? "Firma" : "Zákazník"}</strong>
              <small>{message.created_at.toLocaleString("cs-CZ")}</small><p style={{whiteSpace:"pre-wrap"}}>{message.body}</p>
            </div>
          </article>)}
        </div>}
        <form action={sendCompanyPortalMessage} className="form-grid" style={{marginTop:14}}>
          <input type="hidden" name="job_id" value={job.id}/>
          <label>Odpověď zákazníkovi<textarea name="body" required maxLength={4000} rows={4}/></label>
          <button type="submit" className="primary-button">Odeslat zprávu</button>
        </form>
      </section>}

      <WorkLogPanel jobId={job.id} workLogs={job.workLogs} canCreate={canCreateWorkLog} canReview={canReviewWorkLogs} />

      {canViewInternalCosts && jobCostSummary && <section className="job-material-costs">
        <div className="section-heading"><div><div className="eyebrow">INTERNÍ NÁKLADY</div><h2>Skutečné náklady zakázky</h2></div><Link href="/settings/labor-costs">Nastavit hodinové sazby</Link></div>
        <div className="job-material-list">
          <div className="job-material-row"><strong>Materiál (oceněná skladová spotřeba)</strong><strong>{Number(jobCostSummary.material_cost_czk).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč</strong></div>
          <div className="job-material-row"><strong>Schválená práce ({Math.floor(Number(jobCostSummary.approved_minutes) / 60)} h {String(Number(jobCostSummary.approved_minutes) % 60).padStart(2, "0")} min)</strong><strong>{Number(jobCostSummary.labor_cost_czk).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč</strong></div>
          <div className="job-material-row"><strong>Celkem oceněno</strong><strong>{(Number(jobCostSummary.material_cost_czk) + Number(jobCostSummary.labor_cost_czk)).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč</strong></div>
        </div>
        <p>Propojené vratky snižují skutečný náklad materiálu. Starší vratky bez vazby na původní výdej jsou označené jako neúplné a nelze je bezpečně započítat.</p>
        {(Number(jobCostSummary.unvalued_material_lines) > 0 || Number(jobCostSummary.unvalued_work_logs) > 0 || Number(jobCostSummary.unlinked_returns) > 0) && <p role="status">Pozor: {Number(jobCostSummary.unvalued_material_lines)} skladových pohybů, {Number(jobCostSummary.unvalued_work_logs)} schválených výkazů nemá úplné ocenění a {Number(jobCostSummary.unlinked_returns)} starších vratek nemá vazbu na původní výdej. Zobrazený součet proto může být neúplný.</p>}
      </section>}

      {canViewPurchaseCosts && <section className="job-material-costs">
        <div className="section-heading"><div><div className="eyebrow">MATERIÁL NA ZAKÁZCE</div><h2>Přiřazené nákupy</h2></div><Link href="/purchases">Otevřít nákupy</Link></div>
        {materialAllocations.length === 0 ? <p>Zatím nejsou k zakázce přiřazené žádné nákupní položky.</p> : (
          <div className="job-material-list">
            {materialAllocations.map((allocation) => (
              <div className="job-material-row" key={allocation.id}>
                <span><strong>{allocation.item.name}</strong><small>{allocation.item.document.supplier_name || "Dodavatel neuveden"} · {allocation.item.document.issued_on ? new Intl.DateTimeFormat("cs-CZ", { timeZone: "UTC" }).format(allocation.item.document.issued_on) : "bez data"}</small></span>
                <span>{Number(allocation.quantity).toLocaleString("cs-CZ")} {allocation.item.unit || "ks"}</span>
                <strong>{Number(allocation.amount).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {allocation.item.document.currency}</strong>
              </div>
            ))}
          </div>
        )}
      </section>}

      {canViewStock && stockLocation && <section className="job-material-costs">
        <div className="section-heading"><div><div className="eyebrow">SKLADOVÁ EVIDENCE</div><h2>Spotřeba materiálu</h2></div><Link href="/stock">Otevřít sklad</Link></div>
        {(canConsumeStock && stockMaterials.length > 0) || (canReturnStock && returnableLines.length > 0) ? <form action={recordJobStockMovement} className="purchase-allocation-form">
          <input type="hidden" name="job_id" value={job.id} />
          <label>Typ pohybu<select name="movement_type" defaultValue={canConsumeStock ? "consumption" : "return"}>{canConsumeStock && <option value="consumption">Spotřeba na zakázce</option>}{canReturnStock && <option value="return">Vrácení ze zakázky</option>}</select></label>
          {canConsumeStock && <label>Materiál pro spotřebu<select name="material_id" defaultValue=""><option value="">Vyberte materiál</option>{stockMaterials.map((material) => <option key={material.id} value={material.id}>{material.name} · skladem {Number(material.quantity).toLocaleString("cs-CZ")} {material.unit || "ks"}</option>)}</select></label>}
          {canReturnStock && <label>Původní spotřeba pro vratku<select name="consumption_line_id" defaultValue=""><option value="">Vyberte původní výdej</option>{returnableLines.map((line) => <option key={line.id} value={line.id}>{line.material_name} · zbývá vrátit {Number(line.quantity_remaining).toLocaleString("cs-CZ")} {line.unit || "ks"}</option>)}</select></label>}
          <label>Množství<input name="quantity" type="number" min="0.001" step="0.001" required /></label>
          <button type="submit">Zapsat pohyb</button>
          <small>U vratky vyberte konkrétní původní spotřebu. Systém nepovolí vrátit více, než bylo z tohoto výdeje vydáno.</small>
        </form> : <p>{canConsumeStock || canReturnStock ? "Pro spotřebu není dostupný materiál nebo neexistuje vratitelný výdej." : "Nemáte oprávnění zapisovat skladové pohyby."}</p>}
        {stockEntries.length > 0 && <div className="purchase-allocations">
          <strong>Historie spotřeby a vratek</strong>
          {stockEntries.map((entry) => (
            <div className="purchase-allocation-row" key={entry.id}>
              <span>{STOCK_MOVEMENT_LABELS[entry.movement.movement_type] ?? entry.movement.movement_type} · {entry.material.name}<small>{entry.movement.author.user.name} · {new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague" }).format(entry.movement.created_at)}</small></span>
              <strong>{entry.direction === "in" ? "+" : "−"}{Number(entry.quantity).toLocaleString("cs-CZ", { maximumFractionDigits: 3 })} {entry.unit_snapshot || entry.material.unit || "ks"}{canViewInternalCosts && <small>{entry.cost_total_czk === null ? " · ocenění neúplné" : " · " + Number(entry.cost_total_czk).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Kč"}</small>}</strong>
            </div>
          ))}
        </div>}
      </section>}
      {canUpdate && (
        <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
          <h2>Upravit zakázku</h2>
          <form action={updateJob} style={{ display: "grid", gap: 10, maxWidth: 560 }}>
            <input type="hidden" name="id" value={job.id} />
            <input type="hidden" name="version" value={job.version} />
            <label>
              Název zakázky
              <input name="title" required maxLength={200} defaultValue={job.title} style={{ display: "block", width: "100%", padding: 10 }} />
            </label>
            <label>
              Realizační adresa
              <select name="site_address_id" defaultValue={job.site_address_id ?? ""} style={{ display: "block", width: "100%", padding: 10 }}>
                <option value="">Bez realizační adresy</option>
                {job.customer.customerAddresses.map((address) => (
                  <option key={address.id} value={address.id}>
                    {address.street}, {address.zip} {address.city}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" style={{ padding: 10, cursor: "pointer" }}>Uložit změny</button>
          </form>
        </section>
      )}

      {canChangeStatus && (
        <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
          <h2>Změnit stav</h2>
          <form action={changeJobStatus} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <input type="hidden" name="id" value={job.id} />
            <input type="hidden" name="version" value={job.version} />
            <select name="status" defaultValue={job.status} style={{ padding: 10, flex: 1 }}>
              {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button type="submit" style={{ padding: 10, cursor: "pointer" }}>Uložit stav</button>
          </form>
        </section>
      )}

      <section>
        <h2>Historie stavů</h2>
        {job.jobStatusHistories.length === 0 ? <p>Bez záznamu.</p> : (
          <ol>
            {job.jobStatusHistories.map((entry) => (
              <li key={entry.id}>
                {STATUS_LABELS[entry.to_status] ?? entry.to_status} · {entry.changed_at.toLocaleString("cs-CZ")} · {entry.author.user.name}
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
