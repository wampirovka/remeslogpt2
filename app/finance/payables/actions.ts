"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../../lib/session";
import { withContext } from "../../../lib/db";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT=/^\d{1,12}(?:\.\d{1,2})?$/;
function parseAmount(value:string){if(!AMOUNT.test(value)||Number(value)<=0)throw new Error("Částka musí být kladná a mít nejvýše dvě desetinná místa.");const [whole,fraction=""]=value.split(".");return whole+"."+fraction.padEnd(2,"0");}
function parseReason(value:string){const result=value.trim();if(result.length<5||result.length>1000)throw new Error("Důvod změny musí mít 5 až 1000 znaků.");return result;}
async function setReason(tx:any,value:string){await tx.$executeRaw`SELECT set_config('app.change_reason',${value},true)`;}

export async function allocateSupplierPayment(formData:FormData){
 const context=await requirePermission("finance.purchase_payments.manage");
 const documentId=String(formData.get("purchase_document_id")??"");
 const movementId=String(formData.get("movement_id")??"");
 const amount=parseAmount(String(formData.get("amount")??"").trim());
 if(!UUID.test(documentId)||!UUID.test(movementId))throw new Error("Vyberte platný přijatý doklad a výdajový pohyb.");
 const id=randomUUID();
 await withContext(context.user.id,context.membership.company_id,async tx=>{
  const document=await tx.purchaseDocument.findFirst({where:{id:documentId,company_id:context.membership.company_id,status:"recorded"}});
  const movement=await tx.financialMovement.findFirst({where:{id:movementId,company_id:context.membership.company_id,direction:"expense",movement_kind:"transaction"},include:{account:true}});
  if(!document||!movement||document.currency!==movement.currency)throw new Error("Doklad a skutečný výdajový pohyb musí existovat ve stejné měně.");
  await tx.purchasePaymentAllocation.create({data:{id,company_id:context.membership.company_id,purchase_document_id:documentId,movement_id:movementId,amount,created_by:context.membership.id}});
  await tx.auditLog.create({data:{id:randomUUID(),company_id:context.membership.company_id,user_id:context.user.id,action:"finance.purchase_payment_allocated",entity:"purchase_payment_allocation",entity_id:id,data:{documentId,movementId,amount}}});
 });
 revalidatePath("/finance");revalidatePath("/finance/payables");redirect("/finance/payables?status=allocated");
}

export async function updateSupplierPaymentAllocation(formData:FormData){
 const context=await requirePermission("finance.purchase_payments.manage");
 const id=String(formData.get("allocation_id")??"");
 const amount=parseAmount(String(formData.get("amount")??"").trim());
 const changeReason=parseReason(String(formData.get("reason")??""));
 if(!UUID.test(id))throw new Error("Neplatná vazba platby.");
 await withContext(context.user.id,context.membership.company_id,async tx=>{
  await setReason(tx,changeReason);
  const result=await tx.purchasePaymentAllocation.updateMany({where:{id,company_id:context.membership.company_id},data:{amount}});
  if(result.count!==1)throw new Error("Vazba platby nebyla nalezena.");
 });
 revalidatePath("/finance");revalidatePath("/finance/payables");redirect("/finance/payables?status=updated");
}

export async function deleteSupplierPaymentAllocation(formData:FormData){
 const context=await requirePermission("finance.purchase_payments.manage");
 const id=String(formData.get("allocation_id")??"");
 const changeReason=parseReason(String(formData.get("reason")??""));
 if(!UUID.test(id))throw new Error("Neplatná vazba platby.");
 await withContext(context.user.id,context.membership.company_id,async tx=>{
  await setReason(tx,changeReason);
  const result=await tx.purchasePaymentAllocation.deleteMany({where:{id,company_id:context.membership.company_id}});
  if(result.count!==1)throw new Error("Vazba platby nebyla nalezena.");
 });
 revalidatePath("/finance");revalidatePath("/finance/payables");redirect("/finance/payables?status=deleted");
}
