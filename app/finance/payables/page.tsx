import Link from "next/link";
import { requirePermission } from "../../../lib/session";
import { withContext } from "../../../lib/db";
import { allocateSupplierPayment, updateSupplierPaymentAllocation, deleteSupplierPaymentAllocation } from "./actions";

export const dynamic="force-dynamic";
const money=(value:number,currency:string)=>new Intl.NumberFormat("cs-CZ",{style:"currency",currency}).format(value);
const date=(value:Date|null)=>value?new Intl.DateTimeFormat("cs-CZ",{timeZone:"UTC"}).format(value):"—";

export default async function SupplierPaymentsPage({searchParams}:{searchParams:Promise<{status?:string}>}){
 const context=await requirePermission("finance.purchase_payments.view");
 const params=await searchParams;
 const canManage=context.permissions.has("*")||context.permissions.has("finance.purchase_payments.manage");
 const data=await withContext(context.user.id,context.membership.company_id,async tx=>{
  const [documents,movements,changes]=await Promise.all([
   tx.purchaseDocument.findMany({where:{company_id:context.membership.company_id,status:"recorded"},include:{paymentAllocations:{include:{movement:{include:{account:true}}}}},orderBy:[{issued_on:"desc"},{created_at:"desc"}],take:200}),
   tx.financialMovement.findMany({where:{company_id:context.membership.company_id,direction:"expense",movement_kind:"transaction"},include:{account:true,purchasePaymentAllocations:true},orderBy:[{occurred_on:"desc"},{created_at:"desc"}],take:300}),
   tx.purchasePaymentAllocationChange.findMany({where:{company_id:context.membership.company_id},orderBy:{changed_at:"desc"},take:100})
  ]);
  return {documents,movements,changes};
 });
 const availableMovements=data.movements.map(m=>({...m,remaining:Number(m.amount)-m.purchasePaymentAllocations.reduce((sum,a)=>sum+Number(a.amount),0)})).filter(m=>m.remaining>0&&!data.movements.some(r=>r.reverses_movement_id===m.id));
 return <main className="page-shell">
  <header className="page-header"><div><div className="eyebrow">FINANCE · ZÁVAZKY</div><h1>Úhrady přijatých dokladů</h1><p>Přiřazení skutečných bankovních a pokladních výdajů k fakturám a účtenkám dodavatelů.</p><nav style={{display:"flex",gap:12,flexWrap:"wrap"}}><Link href="/finance">Finance</Link><Link href="/purchases">Přijaté doklady</Link></nav></div></header>
  {params.status==="allocated"&&<p role="status">Úhrada byla přiřazena.</p>}
  {params.status==="updated"&&<p role="status">Přiřazení úhrady bylo opraveno a změna zaznamenána.</p>}
  {params.status==="deleted"&&<p role="status">Přiřazení bylo odstraněno a změna zaznamenána.</p>}
  <section className="panel"><h2>Přehled přijatých dokladů</h2>
   {data.documents.length===0?<p>Nejsou evidované žádné přijaté doklady.</p>:<div className="worklog-list">{data.documents.map(doc=>{
    const paid=doc.paymentAllocations.reduce((sum,a)=>sum+Number(a.amount),0);
    return <article className="worklog-row" key={doc.id}><div className="worklog-main"><strong>{doc.supplier_name||"Neznámý dodavatel"} · {doc.supplier_document_number||"Bez čísla dokladu"}</strong><span>{date(doc.issued_on)} · {doc.purchaseItems?.length??0} položek · Uhrazено {money(paid,doc.currency)}</span><span>{doc.note||"Bez poznámky"}</span><Link href={"/purchases/"+doc.id}>Otevřít přijatý doklad</Link></div><strong>{money(Math.max(0,Number(doc.total)-paid),doc.currency)} zbývá</strong></article>;
   })}</div>}
  </section>
  {canManage&&<section className="panel"><h2>Přiřadit skutečnou úhradu</h2>
   {data.documents.length===0||availableMovements.length===0?<p>Pro přiřazení musí existovat přijatý doklad a dosud nerozdělený výdajový pohyb ve stejné měně.</p>:<form action={allocateSupplierPayment} className="worklog-form">
    <label>Přijatý doklad<select name="purchase_document_id" required>{data.documents.map(doc=><option key={doc.id} value={doc.id}>{doc.supplier_name||"Dodavatel"} · {doc.supplier_document_number||doc.id.slice(0,8)} · {money(Number(doc.total),doc.currency)}</option>)}</select></label>
    <label>Skutečný výdajový pohyb<select name="movement_id" required>{availableMovements.map(m=><option key={m.id} value={m.id}>{date(m.occurred_on)} · {m.account.name} · {m.counterparty||m.description||"Výdaj"} · volných {money(m.remaining,m.currency)}</option>)}</select></label>
    <label>Částka úhrady<input name="amount" type="number" min="0.01" step="0.01" required/></label>
    <button type="submit">Propojit úhradu s dokladem</button>
   </form>}
  </section>}
  <section className="panel"><h2>Jednotlivá přiřazení</h2>
   {data.documents.every(doc=>doc.paymentAllocations.length===0)?<p>Zatím nejsou propojené žádné úhrady.</p>:<div className="worklog-list">{data.documents.flatMap(doc=>doc.paymentAllocations.map(allocation=><article className="worklog-row" key={allocation.id}><div className="worklog-main"><strong>{doc.supplier_name||"Dodavatel"} · {doc.supplier_document_number||"Doklad"}</strong><span>{date(allocation.movement.occurred_on)} · {allocation.movement.account.name} · {allocation.movement.counterparty||allocation.movement.description||"Výdaj"}</span>{canManage&&<div className="worklog-form"><form action={updateSupplierPaymentAllocation}><input type="hidden" name="allocation_id" value={allocation.id}/><label>Opravená částka<input name="amount" type="number" min="0.01" step="0.01" defaultValue={Number(allocation.amount).toFixed(2)} required/></label><label>Důvod opravy<input name="reason" minLength={5} maxLength={1000} placeholder="Proč se částka mění" required/></label><button type="submit">Uložit opravu</button></form><form action={deleteSupplierPaymentAllocation}><input type="hidden" name="allocation_id" value={allocation.id}/><label>Důvod odstranění<input name="reason" minLength={5} maxLength={1000} placeholder="Proč se vazba ruší" required/></label><button type="submit">Zrušit přiřazení</button></form></div>}</div><strong>{money(Number(allocation.amount),doc.currency)}</strong></article>))}</div>}
  </section>
  <section className="panel"><h2>Historie oprav úhrad</h2>
   {data.changes.length===0?<p>Zatím nebyla provedena žádná oprava ani odstranění přiřazení.</p>:<div className="worklog-list">{data.changes.map(change=><article className="worklog-row" key={change.id}><div className="worklog-main"><strong>{change.operation==="UPDATE"?"Oprava přiřazení":"Odstranění přiřazení"}</strong><span>{date(change.changed_at)} · {change.reason}</span><span>Původní hodnota: {String((change.before_data as Record<string,unknown>).amount??"—")} · Nová hodnota: {String((change.after_data as Record<string,unknown>|null)?.amount??"—")}</span></div></article>)}</div>}
  </section>
 </main>;
}
