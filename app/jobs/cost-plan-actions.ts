"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";
import type { Prisma } from "../../generated/client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decimal(value: string, scale: number, label: string) {
  const pattern = scale === 3 ? /^\d{1,11}(?:\.\d{1,3})?$/ : /^\d{1,12}(?:\.\d{1,2})?$/;
  if (!pattern.test(value)) throw new Error("Neplatná hodnota: " + label);
  const [whole, fraction = ""] = value.split(".");
  return whole + "." + fraction.padEnd(scale, "0");
}

async function ensureDraft(tx: Prisma.TransactionClient, companyId: string, jobId: string, membershipId: string) {
  await tx.$queryRaw`SELECT id FROM jobs WHERE company_id = ${companyId}::uuid AND id = ${jobId}::uuid FOR UPDATE`;
  let plan = await tx.$queryRaw<Array<{id:string}>>`SELECT id::text FROM job_cost_plans WHERE company_id = ${companyId}::uuid AND job_id = ${jobId}::uuid FOR UPDATE`;
  if (!plan[0]) {
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO job_cost_plans(id,company_id,job_id,created_by) VALUES (${id}::uuid,${companyId}::uuid,${jobId}::uuid,${membershipId}::uuid)`;
    plan = [{id}];
  }
  let draft = await tx.$queryRaw<Array<{id:string}>>`SELECT id::text FROM job_cost_plan_versions WHERE company_id = ${companyId}::uuid AND plan_id = ${plan[0].id}::uuid AND status = 'draft' FOR UPDATE`;
  if (!draft[0]) {
    const latest = await tx.$queryRaw<Array<{next_number:number}>>`SELECT COALESCE(MAX(version_number),0)+1 AS next_number FROM job_cost_plan_versions WHERE company_id = ${companyId}::uuid AND plan_id = ${plan[0].id}::uuid`;
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO job_cost_plan_versions(id,company_id,plan_id,version_number,created_by) VALUES (${id}::uuid,${companyId}::uuid,${plan[0].id}::uuid,${latest[0].next_number},${membershipId}::uuid)`;
    draft = [{id}];
  }
  return draft[0].id;
}

export async function saveJobCostPlanItem(formData: FormData) {
  const context = await requirePermission("jobs.cost_plan.manage");
  const jobId = String(formData.get("job_id") ?? "");
  const category = String(formData.get("category") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const quantity = decimal(String(formData.get("quantity") ?? ""),3,"množství");
  const unitCost = decimal(String(formData.get("unit_cost_czk") ?? ""),2,"jednotkový náklad");
  const unit = String(formData.get("unit") ?? "").trim();
  const itemId = String(formData.get("item_id") ?? "");
  if (!UUID.test(jobId) || !["material","labor","subcontract","transport","other"].includes(category) || !description || description.length > 500 || unit.length > 20 || Number(quantity) <= 0) throw new Error("Zkontrolujte položku rozpočtu.");
  const companyId = context.membership.company_id;
  await withContext(context.user.id, companyId, async (tx) => {
    const job = await tx.job.findFirst({where:{id:jobId,company_id:companyId,archived_at:null},select:{id:true}});
    if (!job) throw new Error("Zakázka neexistuje nebo je archivovaná.");
    const versionId = await ensureDraft(tx,companyId,jobId,context.membership.id);
    if (itemId) {
      if (!UUID.test(itemId)) throw new Error("Neplatná položka.");
      const changed = await tx.$executeRaw`UPDATE job_cost_plan_items SET category=${category},description=${description},quantity=${quantity}::numeric,unit=${unit || null},unit_cost_czk=${unitCost}::numeric WHERE company_id=${companyId}::uuid AND id=${itemId}::uuid AND version_id=${versionId}::uuid`;
      if (changed !== 1) throw new Error("Položka už není součástí aktuálního konceptu.");
    } else {
      await tx.$executeRaw`INSERT INTO job_cost_plan_items(id,company_id,version_id,category,description,quantity,unit,unit_cost_czk) VALUES (${randomUUID()}::uuid,${companyId}::uuid,${versionId}::uuid,${category},${description},${quantity}::numeric,${unit || null},${unitCost}::numeric)`;
    }
    await recordAuditEvent(tx,{companyId,userId:context.user.id,action:"job.cost_plan_item_saved",entity:"job_cost_plan_version",entityId:versionId,data:{jobId,category,description,quantity,unit,unitCostCzk:unitCost}});
  });
  revalidatePath("/jobs/"+jobId);
  redirect("/jobs/"+jobId+"?costplan=updated");
}

export async function deleteJobCostPlanItem(formData: FormData) {
  const context = await requirePermission("jobs.cost_plan.manage");
  const jobId=String(formData.get("job_id")??""), itemId=String(formData.get("item_id")??"");
  if(!UUID.test(jobId)||!UUID.test(itemId)) throw new Error("Neplatná položka rozpočtu.");
  await withContext(context.user.id,context.membership.company_id,async tx=>{
    const row=await tx.$queryRaw<Array<{id:string;version_id:string}>>`SELECT i.id::text,i.version_id::text FROM job_cost_plan_items i JOIN job_cost_plan_versions v ON v.company_id=i.company_id AND v.id=i.version_id JOIN job_cost_plans p ON p.company_id=v.company_id AND p.id=v.plan_id WHERE i.company_id=${context.membership.company_id}::uuid AND i.id=${itemId}::uuid AND p.job_id=${jobId}::uuid AND v.status='draft' FOR UPDATE OF i`;
    if(!row[0]) throw new Error("Položku konceptu se nepodařilo najít.");
    await tx.$executeRaw`DELETE FROM job_cost_plan_items WHERE company_id=${context.membership.company_id}::uuid AND id=${itemId}::uuid`;
    await recordAuditEvent(tx,{companyId:context.membership.company_id,userId:context.user.id,action:"job.cost_plan_item_deleted",entity:"job_cost_plan_version",entityId:row[0].version_id,data:{jobId,itemId}});
  });
  revalidatePath("/jobs/"+jobId);
  redirect("/jobs/"+jobId+"?costplan=updated");
}

export async function publishJobCostPlan(formData: FormData) {
  const context=await requirePermission("jobs.cost_plan.manage");
  const jobId=String(formData.get("job_id")??""), reason=String(formData.get("reason")??"").trim();
  if(!UUID.test(jobId)||reason.length<5||reason.length>900) throw new Error("Uveďte důvod publikace (5 až 900 znaků).");
  await withContext(context.user.id,context.membership.company_id,async tx=>{
    const row=await tx.$queryRaw<Array<{id:string}>>`SELECT v.id::text FROM job_cost_plans p JOIN job_cost_plan_versions v ON v.company_id=p.company_id AND v.plan_id=p.id WHERE p.company_id=${context.membership.company_id}::uuid AND p.job_id=${jobId}::uuid AND v.status='draft' FOR UPDATE OF v`;
    if(!row[0]) throw new Error("Koncept rozpočtu nebyl nalezen.");
    const count=await tx.$queryRaw<Array<{item_count:bigint}>>`SELECT COUNT(*) AS item_count FROM job_cost_plan_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${row[0].id}::uuid`;
    if(!count[0]||count[0].item_count===BigInt(0)) throw new Error("Prázdný rozpočet nelze publikovat.");
    const updated=await tx.$executeRaw`UPDATE job_cost_plan_versions SET status='published',reason=${reason},published_by=${context.membership.id}::uuid,published_at=now() WHERE company_id=${context.membership.company_id}::uuid AND id=${row[0].id}::uuid AND status='draft'`;
    if(updated!==1) throw new Error("Koncept mezitím změnil stav. Obnovte stránku.");
    await recordAuditEvent(tx,{companyId:context.membership.company_id,userId:context.user.id,action:"job.cost_plan_published",entity:"job_cost_plan_version",entityId:row[0].id,data:{jobId,reason}});
  });
  revalidatePath("/jobs/"+jobId);
  redirect("/jobs/"+jobId+"?costplan=published");
}
