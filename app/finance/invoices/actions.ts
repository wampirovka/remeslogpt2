"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../../lib/session";
import { withContext } from "../../../lib/db";
import { recordAuditEvent } from "../../../lib/audit";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL=/^\d{1,10}(?:\.\d{1,4})?$/;
const AMOUNT=/^\d{1,12}(?:\.\d{1,2})?$/;
function date(value:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new Error("Zadejte platné datum.");const d=new Date(value+"T00:00:00.000Z");if(Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==value)throw new Error("Zadejte platné datum.");return value;}
function reason(value:string){const s=value.trim();if(s.length<5||s.length>1000)throw new Error("Důvod změny musí mít 5 až 1000 znaků.");return s;}
function amount(value:string){if(!AMOUNT.test(value)||Number(value)<=0)throw new Error("Částka musí být kladná a mít nejvýše dvě desetinná místa.");return value;}
function decimal(value:string){if(!DECIMAL.test(value)||Number(value)<=0)throw new Error("Množství musí být kladné.");return value;}
async function setReason(tx:any,value:string){await tx.$executeRaw`SELECT set_config('app.change_reason',${reason(value)},true)`;}

export async function createBillingDocument(form:FormData){
 const c=await requirePermission("finance.documents.manage");
 const customerId=String(form.get("customer_id")??""),jobId=String(form.get("job_id")??"")||null;
 const type=String(form.get("document_type")??"invoice"),title=String(form.get("title")??"").trim();
 const issueDate=date(String(form.get("issue_date")??""));
 const dueDate=String(form.get("due_date")??"")?date(String(form.get("due_date"))):null;\n const taxableDate=String(form.get("taxable_supply_date")??"")?date(String(form.get("taxable_supply_date"))):null;
 const note=String(form.get("note")??"").trim();
 if(!UUID.test(customerId)||(jobId&&!UUID.test(jobId)))throw new Error("Vyberte platného zákazníka a zakázku.");
 if(!["advance_request","invoice","final_invoice"].includes(type))throw new Error("Neplatný typ dokladu.");
 if(title.length<2||title.length>200||note.length>3000)throw new Error("Zkontrolujte název a poznámku dokladu.");
 const id=randomUUID();
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  const customer=await tx.customer.findFirst({where:{id:customerId,company_id:c.membership.company_id,archived_at:null}});
  if(!customer)throw new Error("Zákazník nebyl nalezen.");
  if(jobId){const job=await tx.job.findFirst({where:{id:jobId,company_id:c.membership.company_id,customer_id:customerId,archived_at:null}});if(!job)throw new Error("Zakázka nepatří vybranému zákazníkovi.");}
  const company=await tx.company.findUnique({where:{id:c.membership.company_id}});
  await tx.$executeRaw`INSERT INTO billing_documents(id,company_id,customer_id,job_id,document_type,issue_date,due_date,taxable_supply_date,title,note,issuer_snapshot,customer_snapshot,created_by)
   VALUES(${id}::uuid,${c.membership.company_id}::uuid,${customerId}::uuid,${jobId}::uuid,${type}::"BillingDocumentType",${issueDate}::date,${dueDate}::date,${taxableDate}::date,${title},${note||null},
   ${JSON.stringify({name:company?.name??"",ico:company?.ico??null,dic:company?.dic??null})}::jsonb,
   ${JSON.stringify({id:customer.id,type:customer.type,name:customer.name,ico:customer.ico,dic:customer.dic})}::jsonb,${c.membership.id}::uuid)`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.billing_document_created",entity:"billing_document",entityId:id,data:{documentType:type,customerId,jobId}});
 });
 revalidatePath("/finance/invoices");redirect("/finance/invoices/"+id);
}

export async function addBillingDocumentItem(form:FormData){
 const c=await requirePermission("finance.documents.manage"),documentId=String(form.get("document_id")??"");
 const description=String(form.get("description")??"").trim(),qty=decimal(String(form.get("quantity")??"")),unit=String(form.get("unit")??"").trim();
 const price=String(form.get("unit_price")??""),vat=String(form.get("vat_rate")??"");
 if(!UUID.test(documentId)||description.length<1||description.length>500||unit.length>20||!DECIMAL.test(price)||Number(price)<0|| (vat!==""&&(!DECIMAL.test(vat)||Number(vat)>100)))throw new Error("Zkontrolujte popis, množství, cenu a sazbu DPH.");
 const id=randomUUID();
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  const doc=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM billing_documents WHERE company_id=${c.membership.company_id}::uuid AND id=${documentId}::uuid AND status<>'voided' FOR UPDATE`;
  if(!doc.length)throw new Error("Doklad nebyl nalezen nebo je stornovaný.");
  await setReason(tx,"Přidání položky dokladu");
  await tx.$executeRaw`INSERT INTO billing_document_items(id,company_id,document_id,sort_order,description,quantity,unit,unit_price,vat_rate,line_net,line_vat,line_total)
   SELECT ${id}::uuid,${c.membership.company_id}::uuid,${documentId}::uuid,
    COALESCE((SELECT max(sort_order)+1 FROM billing_document_items WHERE company_id=${c.membership.company_id}::uuid AND document_id=${documentId}::uuid),0),
    ${description},${qty}::numeric,${unit||null},${price}::numeric,${vat===""?null:vat}::numeric,
    round(${qty}::numeric*${price}::numeric,2),
    round(${qty}::numeric*${price}::numeric*COALESCE(${vat===""?null:vat}::numeric,0)/100,2),
    round(${qty}::numeric*${price}::numeric,2)+round(${qty}::numeric*${price}::numeric*COALESCE(${vat===""?null:vat}::numeric,0)/100,2)`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.billing_item_created",entity:"billing_document_item",entityId:id,data:{documentId,description}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?item=added");
}

export async function updateBillingDocumentItem(form:FormData){
 const c=await requirePermission("finance.documents.manage"),documentId=String(form.get("document_id")??""),itemId=String(form.get("item_id")??"");
 const description=String(form.get("description")??"").trim(),qty=decimal(String(form.get("quantity")??"")),unit=String(form.get("unit")??"").trim(),price=String(form.get("unit_price")??""),vat=String(form.get("vat_rate")??""),why=reason(String(form.get("reason")??""));
 if(!UUID.test(documentId)||!UUID.test(itemId)||!description||description.length>500||unit.length>20||!DECIMAL.test(price)||Number(price)<0||(vat!==""&&(!DECIMAL.test(vat)||Number(vat)>100)))throw new Error("Zkontrolujte údaje položky.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  const rows=await tx.$executeRaw`UPDATE billing_document_items SET description=${description},quantity=${qty}::numeric,unit=${unit||null},unit_price=${price}::numeric,vat_rate=${vat===""?null:vat}::numeric,
   line_net=round(${qty}::numeric*${price}::numeric,2),line_vat=round(${qty}::numeric*${price}::numeric*COALESCE(${vat===""?null:vat}::numeric,0)/100,2),
   line_total=round(${qty}::numeric*${price}::numeric,2)+round(${qty}::numeric*${price}::numeric*COALESCE(${vat===""?null:vat}::numeric,0)/100,2)
   WHERE company_id=${c.membership.company_id}::uuid AND document_id=${documentId}::uuid AND id=${itemId}::uuid`;
  if(!rows)throw new Error("Položka nebyla nalezena.");
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.billing_item_edited",entity:"billing_document_item",entityId:itemId,data:{documentId,reason:why}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?item=updated");
}

export async function deleteBillingDocumentItem(form:FormData){
 const c=await requirePermission("finance.documents.manage"),documentId=String(form.get("document_id")??""),itemId=String(form.get("item_id")??""),why=reason(String(form.get("reason")??""));
 if(!UUID.test(documentId)||!UUID.test(itemId))throw new Error("Neplatná položka.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  await tx.$executeRaw`DELETE FROM billing_document_items WHERE company_id=${c.membership.company_id}::uuid AND document_id=${documentId}::uuid AND id=${itemId}::uuid`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.billing_item_deleted",entity:"billing_document",entityId:documentId,data:{itemId,reason:why}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?item=deleted");
}

export async function updateBillingDocument(form:FormData){
 const c=await requirePermission("finance.documents.manage"),id=String(form.get("document_id")??"");
 const title=String(form.get("title")??"").trim(),issue=date(String(form.get("issue_date")??"")),due=String(form.get("due_date")??"")?date(String(form.get("due_date"))):null,taxable=String(form.get("taxable_supply_date")??"")?date(String(form.get("taxable_supply_date"))):null,note=String(form.get("note")??"").trim(),why=reason(String(form.get("reason")??""));
 if(!UUID.test(id)||title.length<2||title.length>200||note.length>3000)throw new Error("Zkontrolujte údaje dokladu.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  const result=await tx.$executeRaw`UPDATE billing_documents SET title=${title},issue_date=${issue}::date,due_date=${due}::date,taxable_supply_date=${taxable}::date,note=${note||null},version=version+1
   WHERE company_id=${c.membership.company_id}::uuid AND id=${id}::uuid AND status<>'voided'`;
  if(!result)throw new Error("Doklad nebyl nalezen nebo je stornovaný.");
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.billing_document_edited",entity:"billing_document",entityId:id,data:{reason:why}});
 });
 revalidatePath("/finance/invoices/"+id);redirect("/finance/invoices/"+id+"?updated=1");
}

export async function issueBillingDocument(form:FormData){
 const c=await requirePermission("finance.documents.issue"),id=String(formData.get("document_id")??"");
 if(!UUID.test(id))throw new Error("Neplatný doklad.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await tx.$queryRaw`SELECT id FROM billing_documents WHERE company_id=${c.membership.company_id}::uuid AND id=${id}::uuid FOR UPDATE`;
  const docs=await tx.$queryRaw<Array<{document_type:string;status:string;issue_date:Date;total:string}>>`SELECT document_type,status,issue_date,total::text FROM billing_documents WHERE company_id=${c.membership.company_id}::uuid AND id=${id}::uuid`;
  const d=docs[0];if(!d||d.status!=="draft")throw new Error("Vystavit lze pouze koncept.");
  if(Number(d.total)<=0)throw new Error("Doklad musí obsahovat položky s nenulovou částkou.");
  const year=Number(new Intl.DateTimeFormat("en",{timeZone:"Europe/Prague",year:"numeric"}).format(new Date()));
  const prefix=({advance_request:"ZAL",invoice:"FAK",final_invoice:"KON",credit_note:"DOB",advance_tax_document:"DDZ"} as Record<string,string>)[d.document_type]??"DOK";
  const seq=await tx.$queryRaw<Array<{next_value:number}>>`INSERT INTO number_sequences(company_id,key,year,next_value) VALUES(${c.membership.company_id}::uuid,${"billing_"+d.document_type},${year},1)
   ON CONFLICT(company_id,key,year) DO UPDATE SET next_value=number_sequences.next_value+1 RETURNING next_value`;
  const number=prefix+"-"+year+"-"+String(seq[0]?.next_value??0).padStart(4,"0");
  await setReason(tx,"Vystavení dokladu");
  await tx.$executeRaw`UPDATE billing_documents SET document_number=${number},status='issued',issued_at=now(),issued_by=${c.membership.id}::uuid,version=version+1
   WHERE company_id=${c.membership.company_id}::uuid AND id=${id}::uuid`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.billing_document_issued",entity:"billing_document",entityId:id,data:{number,type:d.document_type}});
 });
 revalidatePath("/finance/invoices");revalidatePath("/finance");redirect("/finance/invoices/"+id+"?issued=1");
}

export async function applyAdvanceToFinalInvoice(form:FormData){
 const c=await requirePermission("finance.documents.manage"),finalId=String(formData.get("final_document_id")??""),advanceId=String(formData.get("advance_document_id")??""),value=amount(String(formData.get("amount")??"")),why=String(formData.get("reason")??"").trim();
 if(!UUID.test(finalId)||!UUID.test(advanceId)||why.length>500)throw new Error("Zkontrolujte vybranou zálohu a částku.");
 const id=randomUUID();
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await tx.$executeRaw`INSERT INTO advance_applications(id,company_id,final_document_id,advance_document_id,amount,reason,created_by)
   VALUES(${id}::uuid,${c.membership.company_id}::uuid,${finalId}::uuid,${advanceId}::uuid,${value}::numeric,${why||null},${c.membership.id}::uuid)`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.advance_applied",entity:"billing_document",entityId:finalId,data:{advanceDocumentId:advanceId,amount:value}});
 });
 revalidatePath("/finance/invoices/"+finalId);redirect("/finance/invoices/"+finalId+"?advance=applied");
}

export async function allocatePaymentToDocument(formData:FormData){
 const c=await requirePermission("finance.payments.allocate"),documentId=String(formData.get("document_id")??""),movementId=String(formData.get("movement_id")??""),value=amount(String(formData.get("amount")??""));
 if(!UUID.test(documentId)||!UUID.test(movementId))throw new Error("Vyberte platný doklad a pohyb.");
 const id=randomUUID();
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await tx.$executeRaw`INSERT INTO payment_allocations(id,company_id,movement_id,document_id,amount,created_by)
   VALUES(${id}::uuid,${c.membership.company_id}::uuid,${movementId}::uuid,${documentId}::uuid,${value}::numeric,${c.membership.id}::uuid)`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.payment_allocated",entity:"payment_allocation",entityId:id,data:{documentId,movementId,amount:value}});
 });
 revalidatePath("/finance/invoices/"+documentId);revalidatePath("/finance");redirect("/finance/invoices/"+documentId+"?payment=allocated");
}

export async function changePaymentAllocation(formData:FormData){
 const c=await requirePermission("finance.payments.allocate"),documentId=String(formData.get("document_id")??""),allocationId=String(formData.get("allocation_id")??""),value=amount(String(formData.get("amount")??"")),why=reason(String(formData.get("reason")??""));
 if(!UUID.test(documentId)||!UUID.test(allocationId))throw new Error("Neplatná platba.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  await tx.$executeRaw`UPDATE payment_allocations SET amount=${value}::numeric WHERE company_id=${c.membership.company_id}::uuid AND id=${allocationId}::uuid AND document_id=${documentId}::uuid`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.payment_allocation_edited",entity:"payment_allocation",entityId:allocationId,data:{documentId,reason:why}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?payment=updated");
}

export async function removePaymentAllocation(formData:FormData){
 const c=await requirePermission("finance.payments.allocate"),documentId=String(formData.get("document_id")??""),allocationId=String(formData.get("allocation_id")??""),why=reason(String(formData.get("reason")??""));
 if(!UUID.test(documentId)||!UUID.test(allocationId))throw new Error("Neplatná platba.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  await tx.$executeRaw`DELETE FROM payment_allocations WHERE company_id=${c.membership.company_id}::uuid AND id=${allocationId}::uuid AND document_id=${documentId}::uuid`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.payment_allocation_removed",entity:"billing_document",entityId:documentId,data:{allocationId,reason:why}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?payment=removed");
}


export async function changeAdvanceApplication(formData:FormData){
 const c=await requirePermission("finance.documents.manage"),documentId=String(formData.get("final_document_id")??""),applicationId=String(formData.get("application_id")??""),value=amount(String(formData.get("amount")??"")),why=reason(String(formData.get("reason")??""));
 if(!UUID.test(documentId)||!UUID.test(applicationId))throw new Error("Neplatný odečet zálohy.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  await tx.$executeRaw`UPDATE advance_applications SET amount=${value}::numeric WHERE company_id=${c.membership.company_id}::uuid AND id=${applicationId}::uuid AND final_document_id=${documentId}::uuid`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.advance_application_edited",entity:"advance_application",entityId:applicationId,data:{documentId,amount:value,reason:why}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?advance=updated");
}

export async function removeAdvanceApplication(formData:FormData){
 const c=await requirePermission("finance.documents.manage"),documentId=String(formData.get("final_document_id")??""),applicationId=String(formData.get("application_id")??""),why=reason(String(formData.get("reason")??""));
 if(!UUID.test(documentId)||!UUID.test(applicationId))throw new Error("Neplatný odečet zálohy.");
 await withContext(c.user.id,c.membership.company_id,async tx=>{
  await setReason(tx,why);
  await tx.$executeRaw`DELETE FROM advance_applications WHERE company_id=${c.membership.company_id}::uuid AND id=${applicationId}::uuid AND final_document_id=${documentId}::uuid`;
  await recordAuditEvent(tx,{companyId:c.membership.company_id,userId:c.user.id,action:"finance.advance_application_removed",entity:"billing_document",entityId:documentId,data:{applicationId,reason:why}});
 });
 revalidatePath("/finance/invoices/"+documentId);redirect("/finance/invoices/"+documentId+"?advance=removed");
}
