import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "../../../../lib/session";
import { withContext } from "../../../../lib/db";
export const runtime="nodejs";
export const dynamic="force-dynamic";
function csv(value:unknown){const s=value===null||value===undefined?"":String(value);return '"'+s.replace(/"/g,'""')+'"';}
export async function GET(request:NextRequest){
 const c=await requirePermission("finance.tax_export");
 const from=request.nextUrl.searchParams.get("from")??"",to=request.nextUrl.searchParams.get("to")??"";
 const valid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
 if(!valid(from)||!valid(to)||from>to||to<"2000-01-01"||from>"2100-12-31")return NextResponse.json({error:"Zadejte platný rozsah dat."},{status:400});
 const format=request.nextUrl.searchParams.get("format")??"detail";
 if(format==="summary"){
  const summary=await withContext(c.user.id,c.membership.company_id,tx=>tx.$queryRaw<any[]>\`SELECT m.direction,m.currency,COALESCE(cat.code,'unclassified') AS category_code,
   COALESCE(cat.name,'Bez kategorie') AS category_name,COALESCE(cat.tax_treatment::text,'unknown') AS tax_treatment,
   sum(m.amount) AS total,count(*) AS movement_count
   FROM financial_movements m LEFT JOIN finance_categories cat ON cat.company_id=m.company_id AND cat.id=m.category_id
   WHERE m.company_id=\${c.membership.company_id}::uuid AND m.movement_kind<>'opening' AND m.occurred_on BETWEEN \${from}::date AND \${to}::date
   GROUP BY m.direction,m.currency,cat.code,cat.name,cat.tax_treatment ORDER BY m.direction,cat.name,m.currency\`);
  const lines=[["Směr","Kategorie","Kód","Daňové zařazení","Částka","Měna","Počet pohybů"],...summary.map(x=>[x.direction==="income"?"Příjmy":"Výdaje",x.category_name,x.category_code,x.tax_treatment,x.total,x.currency,x.movement_count])];
  const body="\uFEFF"+lines.map(row=>row.map(csv).join(";")).join("\r\n");
  return new NextResponse(body,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":\`attachment; filename="remeslo-danova-rekapitulace-\${from}-\${to}.csv"\`,"Cache-Control":"no-store"}});
 }
 if(format!=="detail")return NextResponse.json({error:"Neznámý formát exportu."},{status:400});
 const rows=await withContext(c.user.id,c.membership.company_id,tx=>tx.$queryRaw<any[]>\`SELECT m.id,m.occurred_on,m.direction,m.movement_kind,m.amount,m.currency,m.counterparty,m.description,m.external_reference,
  a.name AS account_name,a.account_type,cat.code AS category_code,cat.name AS category_name,cat.tax_treatment,
  COALESCE(string_agg(DISTINCT d.document_number,', ' ORDER BY d.document_number),'') AS linked_documents,
  COALESCE((SELECT sum(p2.amount) FROM payment_allocations p2 WHERE p2.company_id=m.company_id AND p2.movement_id=m.id),0) AS allocated_amount
  FROM financial_movements m
  JOIN finance_accounts a ON a.company_id=m.company_id AND a.id=m.account_id
  LEFT JOIN finance_categories cat ON cat.company_id=m.company_id AND cat.id=m.category_id
  LEFT JOIN payment_allocations p ON p.company_id=m.company_id AND p.movement_id=m.id
  LEFT JOIN billing_documents d ON d.company_id=p.company_id AND d.id=p.document_id
  WHERE m.company_id=\${c.membership.company_id}::uuid AND m.movement_kind<>'opening' AND m.occurred_on BETWEEN \${from}::date AND \${to}::date
  GROUP BY m.id,a.name,a.account_type,cat.code,cat.name,cat.tax_treatment
  ORDER BY m.occurred_on,m.created_at\`);
 const header=["Datum","Směr","Typ pohybu","Částka","Měna","Účet/pokladna","Typ účtu","Protistrana","Kategorie","Kód kategorie","Daňové zařazení","Přiřazeno k dokladům","Přiřazená částka","Popis","Reference","ID pohybu"];
 const lines=[header,...rows.map(r=>[new Date(r.occurred_on).toISOString().slice(0,10),r.direction==="income"?"Příjem":"Výdaj",r.movement_kind,r.amount,r.currency,r.account_name,r.account_type==="cash"?"Pokladna":"Banka",r.counterparty,r.category_name,r.category_code,r.tax_treatment,r.linked_documents,r.allocated_amount,r.description,r.external_reference,r.id])];
 const body="\uFEFF"+lines.map(row=>row.map(csv).join(";")).join("\r\n");
 return new NextResponse(body,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="remeslo-danova-evidence-${from}-${to}.csv"`,"Cache-Control":"no-store"}});
}
