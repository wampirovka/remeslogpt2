"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fixedToScaled(value: string, scale: number, maxWholeDigits = 11): bigint {
  const pattern = new RegExp(`^\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${scale}})?$`);
  if (!pattern.test(value)) throw new Error("Číselná hodnota má neplatný formát nebo příliš mnoho desetinných míst.");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * (BigInt(10) ** BigInt(scale)) + BigInt(fraction.padEnd(scale, "0"));
}

function scaledToString(value: bigint, scale: number): string {
  const base = BigInt(10) ** BigInt(scale);
  return `${value / base}.${String(value % base).padStart(scale, "0")}`;
}

export async function createPurchaseDocument(formData: FormData) {
  const context = await requirePermission("purchases.create");
  const supplierName = String(formData.get("supplier_name") ?? "").trim();
  const supplierDocumentNumber = String(formData.get("supplier_document_number") ?? "").trim();
  const issuedOnValue = String(formData.get("issued_on") ?? "");
  const currency = String(formData.get("currency") ?? "").trim().toUpperCase();
  const note = String(formData.get("note") ?? "").trim();

  if (!supplierName || supplierName.length > 200) throw new Error("Vyplňte dodavatele (max. 200 znaků).");
  if (supplierDocumentNumber.length > 100) throw new Error("Číslo dokladu může mít nejvýše 100 znaků.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedOnValue)) throw new Error("Vyplňte platné datum dokladu.");
  const issuedOn = new Date(issuedOnValue + "T00:00:00.000Z");
  if (Number.isNaN(issuedOn.getTime()) || issuedOn.toISOString().slice(0, 10) !== issuedOnValue) throw new Error("Datum dokladu není platné.");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Měna musí být třípísmenný kód, například CZK.");
  if (note.length > 2000) throw new Error("Poznámka může mít nejvýše 2 000 znaků.");

  const names = formData.getAll("item_name").map((value) => String(value));
  const quantities = formData.getAll("item_quantity").map((value) => String(value));
  const units = formData.getAll("item_unit").map((value) => String(value));
  const totals = formData.getAll("item_total").map((value) => String(value));
  if (names.length < 1 || names.length > 50 || quantities.length !== names.length ||
      units.length !== names.length || totals.length !== names.length) {
    throw new Error("Doklad musí obsahovat 1 až 50 správně vyplněných položek.");
  }

  const items = names.map((rawName, index) => {
    const name = rawName.trim();
    const quantityScaled = fixedToScaled(quantities[index], 3);
    const unit = units[index].trim();
    const totalScaled = fixedToScaled(totals[index], 2, 12);
    if (!name || name.length > 200 || unit.length > 20) throw new Error("Každá položka musí mít název (max. 200 znaků); jednotka může mít nejvýše 20 znaků.");
    if (quantityScaled <= BigInt(0)) throw new Error("Množství položky musí být větší než nula.");
    const unitPriceScaled = (totalScaled * BigInt(100000) + quantityScaled / BigInt(2)) / quantityScaled;
    if (unitPriceScaled > BigInt("99999999999999")) throw new Error("Jednotková cena položky je příliš vysoká.");
    return {
      id: randomUUID(),
      name,
      quantity: scaledToString(quantityScaled, 3),
      unit: unit || null,
      unitPrice: scaledToString(unitPriceScaled, 4),
      total: scaledToString(totalScaled, 2),
      totalScaled,
    };
  });
  const documentTotal = items.reduce((sum, item) => sum + item.totalScaled, BigInt(0));
  if (documentTotal > BigInt("99999999999999")) throw new Error("Celková částka dokladu je příliš vysoká.");

  const documentId = randomUUID();
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.purchaseDocument.create({
      data: {
        id: documentId,
        company_id: context.membership.company_id,
        supplier_name: supplierName,
        supplier_document_number: supplierDocumentNumber || null,
        issued_on: issuedOn,
        currency,
        note: note || null,
        total: scaledToString(documentTotal, 2),
        created_by: context.membership.id,
      },
    });
    await tx.purchaseItem.createMany({
      data: items.map((item) => ({
        id: item.id,
        company_id: context.membership.company_id,
        document_id: documentId,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        unit_price: item.unitPrice,
        vat_rate: null,
        total: item.total,
      })),
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "purchase.document_created",
      entity: "purchase_document",
      entityId: documentId,
      data: {
        supplierName,
        supplierDocumentNumber: supplierDocumentNumber || null,
        issuedOn: issuedOnValue,
        currency,
        itemCount: items.length,
        total: scaledToString(documentTotal, 2),
      },
    });
  });

  revalidatePath("/purchases");
  redirect("/purchases/" + documentId + "?created=1");
}

export async function allocatePurchaseItemToJob(formData: FormData) {
  const context = await requirePermission("purchases.allocate");
  const itemId = String(formData.get("item_id") ?? "");
  const jobId = String(formData.get("job_id") ?? "");
  const quantityValue = String(formData.get("quantity") ?? "");
  const amountValue = String(formData.get("amount") ?? "");
  if (!UUID.test(itemId) || !UUID.test(jobId)) throw new Error("Vyberte platnou položku a zakázku.");

  const quantityScaled = fixedToScaled(quantityValue, 3);
  const amountScaled = fixedToScaled(amountValue, 2, 12);
  if (quantityScaled <= BigInt(0) || amountScaled < BigInt(0)) throw new Error("Množství musí být větší než nula a částka nesmí být záporná.");

  const canViewAllJobs = context.permissions.has("*") || context.permissions.has("jobs.view_all");
  const documentId = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const lockedItems = await tx.$queryRaw<Array<{ id: string; quantity: string; total: string; document_id: string; status: string }>>`
      SELECT pi.id::text, pi.quantity::text, pi.total::text,
             pi.document_id::text, pd.status::text
      FROM purchase_items pi
      JOIN purchase_documents pd
        ON pd.company_id = pi.company_id AND pd.id = pi.document_id
      WHERE pi.company_id = ${context.membership.company_id}::uuid
        AND pi.id = ${itemId}::uuid
      FOR UPDATE OF pi
    `;
    const item = lockedItems[0];
    if (!item || item.status !== "recorded") throw new Error("Položka dokladu neexistuje nebo je doklad stornovaný.");

    const job = await tx.job.findFirst({
      where: {
        id: jobId,
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAllJobs ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      select: { id: true },
    });
    if (!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");

    const sums = await tx.$queryRaw<Array<{ quantity: string; amount: string }>>`
      SELECT COALESCE(SUM(quantity), 0)::text AS quantity,
             COALESCE(SUM(amount), 0)::text AS amount
      FROM purchase_item_allocations
      WHERE company_id = ${context.membership.company_id}::uuid
        AND item_id = ${itemId}::uuid
    `;
    const allocatedQuantity = fixedToScaled(sums[0]?.quantity ?? "0", 3);
    const allocatedAmount = fixedToScaled(sums[0]?.amount ?? "0", 2, 12);
    const itemQuantity = fixedToScaled(item.quantity, 3);
    const itemTotal = fixedToScaled(item.total, 2, 12);
    if (allocatedQuantity + quantityScaled > itemQuantity) throw new Error("Rozdělované množství je vyšší než dosud nepřiřazené množství.");
    if (allocatedAmount + amountScaled > itemTotal) throw new Error("Rozdělovaná částka je vyšší než dosud nepřiřazená částka.");

    const allocationId = randomUUID();
    await tx.purchaseItemAllocation.create({
      data: {
        id: allocationId,
        company_id: context.membership.company_id,
        item_id: itemId,
        job_id: jobId,
        quantity: scaledToString(quantityScaled, 3),
        amount: scaledToString(amountScaled, 2),
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "purchase.item_allocated_to_job",
      entity: "purchase_item_allocation",
      entityId: allocationId,
      data: {
        itemId,
        jobId,
        quantity: scaledToString(quantityScaled, 3),
        amount: scaledToString(amountScaled, 2),
        documentId: item.document_id,
      },
    });
    return item.document_id;
  });

  revalidatePath("/purchases");
  revalidatePath("/purchases/" + documentId);
  revalidatePath("/jobs/" + jobId);
  redirect("/purchases/" + documentId + "?allocated=1");
}
