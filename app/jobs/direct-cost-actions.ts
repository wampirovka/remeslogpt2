"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function amount(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!/^[0-9]{1,12}(?:\.[0-9]{1,2})?$/.test(normalized) || Number(normalized) <= 0) {
    throw new Error("Částka musí být kladná a nejvýše na dvě desetinná místa.");
  }
  return normalized;
}

export async function createJobDirectCost(formData: FormData) {
  const context = await requirePermission("jobs.cost_plan.manage");
  const jobId = String(formData.get("job_id") ?? "");
  const category = String(formData.get("category") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const occurredOn = String(formData.get("occurred_on") ?? "");
  const amountCzk = amount(String(formData.get("amount_czk") ?? ""));
  const supplierName = String(formData.get("supplier_name") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();
  if (!UUID.test(jobId) || !["subcontract","transport","other"].includes(category)
      || !description || description.length > 500 || !/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)
      || supplierName.length > 200 || note.length > 2000) {
    throw new Error("Zkontrolujte údaje přímého nákladu.");
  }
  const parsedDate = new Date(occurredOn + "T12:00:00.000Z");
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0,10) !== occurredOn) {
    throw new Error("Datum nákladu není platné.");
  }
  const companyId = context.membership.company_id;
  await withContext(context.user.id, companyId, async (tx) => {
    const job = await tx.job.findFirst({where:{id:jobId,company_id:companyId,archived_at:null},select:{id:true}});
    if (!job) throw new Error("Zakázka neexistuje nebo je archivovaná.");
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO job_direct_costs
      (id,company_id,job_id,category,description,occurred_on,amount_czk,supplier_name,note,created_by)
      VALUES (${id}::uuid,${companyId}::uuid,${jobId}::uuid,${category},${description},${occurredOn}::date,
        ${amountCzk}::numeric,${supplierName || null},${note || null},${context.membership.id}::uuid)`;
    await recordAuditEvent(tx,{companyId,userId:context.user.id,action:"job.direct_cost_created",entity:"job_direct_cost",entityId:id,data:{jobId,category,description,occurredOn,amountCzk,supplierName}});
  });
  revalidatePath("/jobs/"+jobId);
  redirect("/jobs/"+jobId+"?directcost=created");
}

export async function voidJobDirectCost(formData: FormData) {
  const context = await requirePermission("jobs.cost_plan.manage");
  const jobId = String(formData.get("job_id") ?? "");
  const costId = String(formData.get("cost_id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!UUID.test(jobId) || !UUID.test(costId) || reason.length < 5 || reason.length > 900) {
    throw new Error("Uveďte platný důvod zneplatnění (5 až 900 znaků).");
  }
  const companyId = context.membership.company_id;
  await withContext(context.user.id, companyId, async (tx) => {
    const updated = await tx.$executeRaw`UPDATE job_direct_costs
      SET voided_at=now(),voided_by=${context.membership.id}::uuid,void_reason=${reason}
      WHERE company_id=${companyId}::uuid AND job_id=${jobId}::uuid AND id=${costId}::uuid AND voided_at IS NULL`;
    if (updated !== 1) throw new Error("Náklad nebyl nalezen nebo už byl zneplatněn.");
    await recordAuditEvent(tx,{companyId,userId:context.user.id,action:"job.direct_cost_voided",entity:"job_direct_cost",entityId:costId,data:{jobId,reason}});
  });
  revalidatePath("/jobs/"+jobId);
  redirect("/jobs/"+jobId+"?directcost=voided");
}


export async function importPurchaseAllocationAsDirectCost(formData: FormData) {
  const context = await requirePermission("jobs.cost_plan.manage");
  if (!context.permissions.has("*") && (!context.permissions.has("purchases.view") || !context.permissions.has("purchases.allocate"))) {
    throw new Error("K převzetí nákupní alokace potřebujete také oprávnění k nákupům.");
  }
  const allocationId = String(formData.get("allocation_id") ?? "");
  const category = String(formData.get("category") ?? "");
  const jobId = String(formData.get("job_id") ?? "");
  if (!UUID.test(allocationId) || !UUID.test(jobId) || !["subcontract","transport","other"].includes(category)) {
    throw new Error("Vyberte platnou alokaci a kategorii nákladu.");
  }
  const companyId = context.membership.company_id;
  await withContext(context.user.id, companyId, async (tx) => {
    const inserted = await tx.$executeRaw`
      INSERT INTO job_direct_costs
        (id,company_id,job_id,category,description,occurred_on,amount_czk,supplier_name,
         source_type,source_allocation_id,created_by)
      SELECT gen_random_uuid(),a.company_id,a.job_id,${category},pi.name,
             COALESCE(pd.issued_on,CURRENT_DATE),a.amount,pd.supplier_name,
             'purchase_allocation',a.id,${context.membership.id}::uuid
      FROM purchase_item_allocations a
      JOIN purchase_items pi ON pi.company_id=a.company_id AND pi.id=a.item_id
      JOIN purchase_documents pd ON pd.company_id=pi.company_id AND pd.id=pi.document_id
      WHERE a.company_id=${companyId}::uuid AND a.id=${allocationId}::uuid
        AND a.job_id=${jobId}::uuid AND pd.currency='CZK' AND pd.status='recorded'
        AND pi.material_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM job_direct_costs dc
          WHERE dc.company_id=a.company_id AND dc.source_allocation_id=a.id)
    `;
    if (inserted !== 1) throw new Error("Alokaci nelze převzít. Ověřte měnu, stav dokladu, typ položky nebo zda už nebyla použita.");
    await recordAuditEvent(tx,{companyId,userId:context.user.id,action:"job.direct_cost_imported_from_purchase",entity:"purchase_item_allocation",entityId:allocationId,data:{jobId,category}});
  });
  revalidatePath("/jobs/"+jobId);
  redirect("/jobs/"+jobId+"?directcost=imported");
}
