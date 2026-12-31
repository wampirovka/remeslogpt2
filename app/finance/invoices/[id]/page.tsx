import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "../../../../lib/session";
import { withContext } from "../../../../lib/db";
import {
 addBillingDocumentItem, updateBillingDocumentItem, deleteBillingDocumentItem,
 updateBillingDocument, issueBillingDocument, applyAdvanceToFinalInvoice,
 allocatePaymentToDocument, changePaymentAllocation, removePaymentAllocation, changeAdvanceApplication, removeAdvanceApplication,
} from "../actions";

export const dynamic="force-dynamic";
const money=(n:string|number,currency:string)=>new Intl.NumberFormat("cs-CZ",{style:"currency",currency}).format(Number(n));
const date=(v:Date|string|null)=>v?new Intl.DateTimeFormat("cs-CZ",{timeZone:"UTC"}).format(new Date(v)): "—";
const inputDate=(v:Date|string|null)=>v?new Date(v).toISOString().slice(0,10):"";
const types:Record<string,string>={advance_request:"Zálohová faktura / výzva",invoice:"Faktura",final_invoice:"Konečná faktura",advance_tax_document:"Daňový doklad k záloze",credit_note:"Dobropis"};
const status:Record<string,string>={draft:"Koncept",issued:"Vystaveno",voided:"Stornováno"};

export default async function BillingDocumentDetail({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{issued?:string;advance?:string;payment?:string;updated?:string;item?:string}>}){
 const c=await requirePermission("finance.documents.view"),{id}=await params,query=await searchParams;
 const canManage=c.permissions.has("*")||c.permissions.has("finance.documents.manage");
 const canIssue=c.permissions.has("*")||c.permissions.has("finance.documents.issue");
 const canAllocate=c.permissions.has("*")||c.permissions.has("finance.payments.allocate");
 const data=await withContext(c.user.id,c.membership.company_id,async tx=>{
  const docs=await tx.$queryRaw<any[]>\`SELECT d.*,c.name AS customer_name,j.job_number,j.title AS job_title FROM billing_documents d
   JOIN customers c ON c.company_id=d.company_id AND c.id=d.customer_id
   LEFT JOIN jobs j ON j.company_id=d.company_id AND j.id=d.job_id
   WHERE d.company_id=\${c.membership.company_id}::uuid AND d.id=\${id}::uuid\`;
  if(!docs.length)return null;
  const [items,applications,allocations,advances,movements,changes,events]=await Promise.all([
   tx.$queryRaw<any[]>\`SELECT * FROM billing_document_items WHERE company_id=\${c.membership.company_id}::uuid AND document_id=\${id}::uuid ORDER BY sort_order,id\`,
   tx.$queryRaw<any[]>\`SELECT a.*,d.document_number,d.title,d.total AS advance_total FROM advance_applications a JOIN billing_documents d ON d.company_id=a.company_id AND d.id=a.advance_document_id WHERE a.company_id=\${c.membership.company_id}::uuid AND a.final_document_id=\${id}::uuid ORDER BY a.created_at\`,
   tx.$queryRaw<any[]>\`SELECT p.*,m.occurred_on,m.amount AS movement_amount,m.currency,m.counterparty,m.description,m.external_reference,a.name AS account_name FROM payment_allocations p JOIN financial_movements m ON m.company_id=p.company_id AND m.id=p.movement_id JOIN finance_accounts a ON a.company_id=m.company_id AND a.id=m.account_id WHERE p.company_id=\${c.membership.company_id}::uuid AND p.document_id=\${id}::uuid ORDER BY m.occurred_on DESC\`,
   tx.$queryRaw<any[]>\`SELECT d.id,d.document_number,d.title,d.total,d.currency,d.issue_date,
    COALESCE((SELECT sum(p.amount) FROM payment_allocations p WHERE p.company_id=d.company_id AND p.document_id=d.id),0) AS paid,
    COALESCE((SELECT sum(a.amount) FROM advance_applications a WHERE a.company_id=d.company_id AND a.advance_document_id=d.id),0) AS applied
    FROM billing_documents d WHERE d.company_id=\${c.membership.company_id}::uuid AND d.customer_id=\${docs[0].customer_id}::uuid
    AND d.document_type='advance_request' AND d.status='issued' AND d.currency=\${docs[0].currency}::char(3) ORDER BY d.issue_date DESC\`,
   tx.$queryRaw<any[]>\`SELECT m.id,m.occurred_on,m.amount,m.currency,m.counterparty,m.description,a.name AS account_name,
    m.amount-COALESCE((SELECT sum(p.amount) FROM payment_allocations p WHERE p.company_id=m.company_id AND p.movement_id=m.id),0) AS unallocated
    FROM financial_movements m JOIN finance_accounts a ON a.company_id=m.company_id AND a.id=m.account_id
    WHERE m.company_id=\${c.membership.company_id}::uuid AND m.direction='income' AND m.movement_kind='transaction' AND NOT EXISTS(SELECT 1 FROM financial_movements r WHERE r.company_id=m.company_id AND r.reverses_movement_id=m.id)
      AND m.currency=\${docs[0].currency}::char(3)
      AND m.amount>COALESCE((SELECT sum(p.amount) FROM payment_allocations p WHERE p.company_id=m.company_id AND p.movement_id=m.id),0)
    ORDER BY m.occurred_on DESC LIMIT 100\`,
   tx.$queryRaw<any[]>\`SELECT id,entity_type,entity_id,operation,changed_at,reason,before_data,after_data FROM billing_document_change_log
    WHERE company_id=\${c.membership.company_id}::uuid AND document_id=\${id}::uuid ORDER BY changed_at DESC LIMIT 100\`,
   tx.$queryRaw<any[]>\`SELECT a.id,a.action,a.entity,a.entity_id,a.data,a.at,u.name AS actor_name FROM audit_logs a JOIN users u ON u.id=a.user_id
    WHERE a.company_id=\${c.membership.company_id}::uuid AND ( (a.entity='billing_document' AND a.entity_id=\${id}::uuid) OR a.data->>'documentId'=\${id} )
    ORDER BY a.at DESC LIMIT 100\`,
  ]);
  return {doc:docs[0],items,applications,allocations,advances,movements,changes,events};
 });
 if(!data)notFound();
 const d=data.doc;
 const applied=Number(data.applications.reduce((s:number,a:any)=>s+Number(a.amount),0));
 const paid=Number(data.allocations.reduce((s:number,a:any)=>s+Number(a.amount),0));
 const due=Math.max(0,Number(d.total)-applied-paid);
 const eligibleAdvances=data.advances.filter((a:any)=>Number(a.paid)-Number(a.applied)>0.009);
 const canApply=canManage&&d.document_type==="final_invoice"&&d.status!=="voided";
 return <main className="page-shell">
  <header className="page-header"><div><div className="eyebrow">FINANCE · DOKLAD</div><h1>{d.document_number??"Koncept"} · {d.title}</h1><p>{types[d.document_type]??d.document_type} · {status[d.status]} · {d.customer_name}{d.job_number?" · Zakázka "+d.job_number:""}</p></div><Link href="/finance/invoices">Zpět na faktury</Link></header>
  {query.issued&&<p role="status">Doklad byl vystaven.</p>}{query.advance&&<p role="status">Záloha byla odečtena.</p>}{query.payment&&<p role="status">Platba byla upravena.</p>}
  <section className="panel"><h2>Souhrn</h2><div className="worklog-list">
   <article className="worklog-row"><span>Celkem doklad</span><strong>{money(d.total,d.currency)}</strong></article>
   <article className="worklog-row"><span>Odečtené zálohy</span><strong>−{money(applied,d.currency)}</strong></article>
   <article className="worklog-row"><span>Přijaté platby</span><strong>−{money(paid,d.currency)}</strong></article>
   <article className="worklog-row"><strong>Zbývá uhradit</strong><strong>{money(due,d.currency)}</strong></article>
  </div><p>Vystavení: {date(d.issue_date)} · Splatnost: {date(d.due_date)} · DPH datum: {date(d.taxable_supply_date)}</p>
  {canManage&&d.status!=="voided"&&<form action={updateBillingDocument} className="worklog-form"><input type="hidden" name="document_id" value={id}/><label>Název<input name="title" defaultValue={d.title} required maxLength={200}/></label><label>Datum vystavení<input type="date" name="issue_date" defaultValue={inputDate(d.issue_date)} required/></label><label>Splatnost<input type="date" name="due_date" defaultValue={inputDate(d.due_date)}/></label><label>Datum uskutečnění zdanitelného plnění<input type="date" name="taxable_supply_date" defaultValue={inputDate(d.taxable_supply_date)}/></label><label>Poznámka<input name="note" defaultValue={d.note??""} maxLength={3000}/></label><label>Důvod změny<input name="reason" required minLength={5} placeholder="Proč se doklad upravuje"/></label><button>Uložit změny</button></form>}
  {canIssue&&d.status==="draft"&&<form action={issueBillingDocument}><input type="hidden" name="document_id" value={id}/><button type="submit">Vystavit doklad</button></form>}
  </section>
  <section className="panel"><h2>Položky</h2>{data.items.length===0?<p>Doklad zatím nemá položky.</p>:<div className="worklog-list">{data.items.map((item:any)=><article className="worklog-row" key={item.id}><div className="worklog-main"><strong>{item.description}</strong><span>{item.quantity} {item.unit??"ks"} × {money(item.unit_price,d.currency)} · DPH {item.vat_rate??"—"} %</span>{canManage&&<details><summary>Upravit položku</summary><form action={updateBillingDocumentItem} className="worklog-form"><input type="hidden" name="document_id" value={id}/><input type="hidden" name="item_id" value={item.id}/><label>Popis<input name="description" defaultValue={item.description} required/></label><label>Množství<input name="quantity" type="number" step="0.001" defaultValue={item.quantity} required/></label><label>Jednotka<input name="unit" defaultValue={item.unit??""}/></label><label>Cena bez DPH za jednotku<input name="unit_price" type="number" step="0.0001" defaultValue={item.unit_price} required/></label><label>DPH %<input name="vat_rate" type="number" step="0.01" defaultValue={item.vat_rate??""}/></label><label>Důvod změny<input name="reason" required minLength={5}/></label><button>Uložit položku</button></form><form action={deleteBillingDocumentItem} className="worklog-form"><input type="hidden" name="document_id" value={id}/><input type="hidden" name="item_id" value={item.id}/><label>Důvod odstranění<input name="reason" required minLength={5}/></label><button type="submit">Odstranit položku</button></form></details>}</div><strong>{money(item.line_total,d.currency)}</strong></article>)}</div>}
  {canManage&&d.status!=="voided"&&<><h3>Přidat položku</h3><form action={addBillingDocumentItem} className="worklog-form"><input type="hidden" name="document_id" value={id}/><label>Popis<input name="description" required maxLength={500}/></label><label>Množství<input name="quantity" type="number" min="0.001" step="0.001" defaultValue="1" required/></label><label>Jednotka<input name="unit" maxLength={20}/></label><label>Cena bez DPH za jednotku<input name="unit_price" type="number" min="0" step="0.0001" required/></label><label>DPH %<input name="vat_rate" type="number" min="0" max="100" step="0.01" placeholder="nepovinné"/></label><button>Přidat položku</button></form></>}
  <p>Mezisoučet {money(d.subtotal,d.currency)} · DPH {money(d.vat_total,d.currency)} · Celkem {money(d.total,d.currency)}</p>
  </section>
  {canApply&&<section className="panel"><h2>Odečet zaplacených záloh</h2><p>Odečíst lze pouze skutečně přijaté a dosud nepoužité platby záloh stejného zákazníka a měny. Nezaplacená zálohová výzva se tváří jako pohledávka, nikoli jako peníze. Revoluční koncept, vím.</p>
   {eligibleAdvances.length===0?<p>Žádná zaplacená záloha tohoto zákazníka není k dispozici.</p>:<div className="worklog-list">{eligibleAdvances.map((a:any)=><article className="worklog-row" key={a.id}><div className="worklog-main"><strong>{a.document_number} · {a.title}</strong><span>Zaplaceno {money(a.paid,d.currency)} · Již odečteno {money(a.applied,d.currency)} · Volné {money(Number(a.paid)-Number(a.applied),d.currency)}</span></div><form action={applyAdvanceToFinalInvoice} className="worklog-form"><input type="hidden" name="final_document_id" value={id}/><input type="hidden" name="advance_document_id" value={a.id}/><label>Odečíst částku<input name="amount" type="number" min="0.01" max={Number(a.paid)-Number(a.applied)} step="0.01" required/></label><label>Poznámka<input name="reason" maxLength={500}/></label><button>Odečíst zálohu</button></form></article>)}</div>}
   {data.applications.map((a:any)=><article className="worklog-row" key={a.id}><div className="worklog-main"><strong>Odečteno {money(a.amount,d.currency)} z {a.document_number}</strong><span>{a.reason??"Bez poznámky"} · záznam {a.id}</span></div>{canManage&&<details><summary>Opravit odečet</summary><form action={changeAdvanceApplication} className="worklog-form"><input type="hidden" name="final_document_id" value={id}/><input type="hidden" name="application_id" value={a.id}/><label>Částka<input name="amount" type="number" min="0.01" step="0.01" defaultValue={a.amount}/></label><label>Důvod změny<input name="reason" required minLength={5}/></label><button>Uložit změnu</button></form><form action={removeAdvanceApplication} className="worklog-form"><input type="hidden" name="final_document_id" value={id}/><input type="hidden" name="application_id" value={a.id}/><label>Důvod odebrání<input name="reason" required minLength={5}/></label><button>Odebrat odečet</button></form></details>}</article>)}
  </section>}
  <section className="panel"><h2>Propojené platby</h2>{data.allocations.length===0?<p>Zatím není přiřazena žádná platba.</p>:<div className="worklog-list">{data.allocations.map((p:any)=><article className="worklog-row" key={p.id}><div className="worklog-main"><strong>{money(p.amount,p.currency)} · {p.account_name}</strong><span>{date(p.occurred_on)} · {p.counterparty??p.description??"Bankovní/pokladní pohyb"} · pohyb {p.movement_id}</span>{canAllocate&&<details><summary>Opravit přiřazení</summary><form action={changePaymentAllocation} className="worklog-form"><input type="hidden" name="document_id" value={id}/><input type="hidden" name="allocation_id" value={p.id}/><label>Částka<input name="amount" type="number" min="0.01" step="0.01" defaultValue={p.amount}/></label><label>Důvod změny<input name="reason" required minLength={5}/></label><button>Uložit</button></form><form action={removePaymentAllocation} className="worklog-form"><input type="hidden" name="document_id" value={id}/><input type="hidden" name="allocation_id" value={p.id}/><label>Důvod odpojení<input name="reason" required minLength={5}/></label><button>Odpojit platbu</button></form></details>}</div></article>)}</div>}
  {canAllocate&&d.status==="issued"&&due>0.009&&data.movements.length>0&&<><h3>Přiřadit přijatou platbu</h3><form action={allocatePaymentToDocument} className="worklog-form"><input type="hidden" name="document_id" value={id}/><label>Finanční pohyb<select name="movement_id" required>{data.movements.map((m:any)=><option key={m.id} value={m.id}>{date(m.occurred_on)} · {money(m.unallocated,m.currency)} volné · {m.account_name} · {m.counterparty??m.description??m.id}</option>)}</select></label><label>Přiřazená částka<input name="amount" type="number" min="0.01" max={due} step="0.01" defaultValue={due} required/></label><button>Přiřadit platbu</button></form></>}
  </section>
  <section className="panel"><h2>Historie a audit dokladu</h2>{data.events.length===0?<p>Doklad zatím nemá zaznamenané události.</p>:<div className="worklog-list">{data.events.map((ev:any)=><article className="worklog-row" key={ev.id}><div className="worklog-main"><strong>{ev.action}</strong><span>{date(ev.at)} · {ev.actor_name} · {ev.entity} · {ev.entity_id}</span>{ev.data&&<details><summary>Podrobnosti události</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(ev.data,null,2)}</pre></details>}</div></article>)}</div>}
   {data.changes.length>0&&<><h3>Historické hodnoty před a po opravě</h3><div className="worklog-list">{data.changes.map((ch:any)=><article className="worklog-row" key={ch.id}><div className="worklog-main"><strong>{ch.entity_type==="document"?"Hlavička dokladu":"Položka dokladu"} · {ch.operation==="INSERT"?"vytvoření":ch.operation==="DELETE"?"odstranění":"úprava"}</strong><span>{date(ch.changed_at)} · {ch.reason} · záznam {ch.entity_id}</span><details><summary>Zobrazit předchozí a nové hodnoty</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify({před:ch.before_data,po:ch.after_data},null,2)}</pre></details></div></article>)}</div></>}</section>
 </main>;
}
