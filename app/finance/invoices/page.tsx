import Link from "next/link";
import { requirePermission } from "../../../lib/session";
import { withContext } from "../../../lib/db";
import { createBillingDocument } from "./actions";
export const dynamic="force-dynamic";
const money=(n:string|number,c:string)=>new Intl.NumberFormat("cs-CZ",{style:"currency",currency:c}).format(Number(n));
const date=(v:Date|string)=>new Intl.DateTimeFormat("cs-CZ",{timeZone:"UTC"}).format(new Date(v));
const labels:Record<string,string>={advance_request:"Záloha",invoice:"Faktura",final_invoice:"Konečná faktura",advance_tax_document:"Daňový doklad k záloze",credit_note:"Dobropis"};
export default async function InvoicesPage(){
 const c=await requirePermission("finance.documents.view"),canManage=c.permissions.has("*")||c.permissions.has("finance.documents.manage");\n const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Prague"}).format(new Date());
 const data=await withContext(c.user.id,c.membership.company_id,async tx=>{
  const [customers,jobs,docs]=await Promise.all([
   tx.customer.findMany({where:{company_id:c.membership.company_id,archived_at:null},orderBy:{name:"asc"}}),
   tx.job.findMany({where:{company_id:c.membership.company_id,archived_at:null},include:{customer:true},orderBy:{job_number:"desc"},take:200}),
   tx.$queryRaw<any[]>\`SELECT d.id,d.document_number,d.document_type,d.status,d.title,d.issue_date,d.due_date,d.currency,d.total,c.name AS customer_name,
    COALESCE((SELECT sum(p.amount) FROM payment_allocations p WHERE p.company_id=d.company_id AND p.document_id=d.id),0) AS paid,
    COALESCE((SELECT sum(a.amount) FROM advance_applications a WHERE a.company_id=d.company_id AND a.final_document_id=d.id),0) AS advances
    FROM billing_documents d JOIN customers c ON c.company_id=d.company_id AND c.id=d.customer_id
    WHERE d.company_id=\${c.membership.company_id}::uuid ORDER BY d.issue_date DESC,d.created_at DESC LIMIT 200\`,
  ]);
  return {customers,jobs,docs};
 });
 return <main className="page-shell">
  <header className="page-header"><div><div className="eyebrow">FIRMA · FINANCE</div><h1>Fakturace</h1><p>Vydané doklady, zálohy a skutečně přijaté platby.</p></div><Link href="/finance">Finance</Link></header>
  {canManage&&<section className="panel"><h2>Nový doklad</h2><form action={createBillingDocument} className="worklog-form">
   <label>Typ dokladu<select name="document_type"><option value="invoice">Faktura</option><option value="advance_request">Zálohová faktura / výzva</option><option value="final_invoice">Konečná faktura</option></select></label>
   <label>Zákazník<select name="customer_id" required><option value="">Vyberte zákazníka</option>{data.customers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
   <label>Zakázka (nepovinná)<select name="job_id"><option value="">Bez zakázky</option>{data.jobs.map(x=><option key={x.id} value={x.id}>{x.job_number} · {x.title} · {x.customer.name}</option>)}</select></label>
   <label>Název / účel<input name="title" required maxLength={200} placeholder="Záloha na realizaci koupelny"/></label>
   <label>Datum vystavení<input type="date" name="issue_date" defaultValue={today} required/></label>
   <label>Splatnost<input type="date" name="due_date"/></label><label>Datum uskutečnění zdanitelného plnění<input type="date" name="taxable_supply_date"/></label>
   <label>Poznámka<input name="note" maxLength={3000}/></label>
   <button type="submit">Vytvořit koncept</button>
  </form></section>}
  <section className="panel"><h2>Doklady</h2>{data.docs.length===0?<p>Zatím nejsou vytvořené žádné doklady.</p>:<div className="worklog-list">{data.docs.map((d:any)=>{
   const due=Math.max(0,Number(d.total)-Number(d.paid)-Number(d.advances));
   return <Link key={d.id} href={"/finance/invoices/"+d.id} className="worklog-row" style={{textDecoration:"none",color:"inherit"}}><div className="worklog-main"><strong>{d.document_number??"Koncept"} · {d.title}</strong><span>{labels[d.document_type]??d.document_type} · {d.customer_name} · {date(d.issue_date)} · {d.status==="issued"?"Vystaveno":d.status==="voided"?"Stornováno":"Koncept"}</span></div><strong>{money(due,d.currency)} k úhradě</strong></Link>;
  })}</div>}</section>
 </main>;
}
