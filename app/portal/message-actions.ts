"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, withContext } from "../../lib/db";
import { requirePermission } from "../../lib/session";
import { requirePortalUser } from "../../lib/portal-session";
import { recordAuditEvent } from "../../lib/audit";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function sendCustomerPortalMessage(formData:FormData) {
  const user=await requirePortalUser();
  const jobId=String(formData.get("job_id")??"");
  const body=String(formData.get("body")??"").trim();
  if(!UUID.test(jobId)||!body||body.length>4000) throw new Error("Zpráva musí mít 1 až 4 000 znaků.");
  await db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT set_config('app.user_id',${user.id},true),set_config('app.company_id','',true)`;
    await tx.$queryRaw`SELECT portal_customer_send_job_message(${jobId}::uuid,${body}::varchar)`;
  });
  revalidatePath("/portal");
  redirect("/portal?message=sent");
}

export async function sendCompanyPortalMessage(formData:FormData) {
  const context=await requirePermission("jobs.portal_messages");
  const jobId=String(formData.get("job_id")??"");
  const body=String(formData.get("body")??"").trim();
  if(!UUID.test(jobId)||!body||body.length>4000) throw new Error("Zpráva musí mít 1 až 4 000 znaků.");
  await withContext(context.user.id,context.membership.company_id,async tx=>{
    const canViewAll=context.permissions.has("*")||context.permissions.has("jobs.view_all");
    const job=await tx.job.findFirst({where:{
      id:jobId,company_id:context.membership.company_id,archived_at:null,
      ...(canViewAll?{}:{jobAssignments:{some:{membership_id:context.membership.id,valid_to:null}}})
    },select:{id:true}});
    if(!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");
    const id=randomUUID();
    await tx.portalJobMessage.create({data:{
      id,company_id:context.membership.company_id,job_id:jobId,
      sender_user_id:context.user.id,sender_membership_id:context.membership.id,body
    }});
    await recordAuditEvent(tx,{companyId:context.membership.company_id,userId:context.user.id,
      action:"portal.job_message_sent",entity:"portal_job_message",entityId:id,data:{jobId}});
  });
  revalidatePath("/jobs/"+jobId);
  revalidatePath("/portal");
  redirect("/jobs/"+jobId+"?portalMessage=sent");
}
