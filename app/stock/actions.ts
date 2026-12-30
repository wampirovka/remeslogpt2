"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";
import type { Prisma } from "../../generated/client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fixedToScaled(value: string, scale: number): bigint {
  const pattern = new RegExp(`^\\d{1,11}(?:\\.\\d{1,${scale}})?$`);
  if (!pattern.test(value)) throw new Error("Zadejte platné množství s nejvýše třemi desetinnými místy.");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * (BigInt(10) ** BigInt(scale)) + BigInt(fraction.padEnd(scale, "0"));
}
function scaledToString(value: bigint, scale: number) {
  const base = BigInt(10) ** BigInt(scale);
  return `${value / base}.${String(value % base).padStart(scale, "0")}`;
}

function optionalCzkCost(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return null;
  if (!/^\\d{1,12}(?:\\.\\d{1,2})?$/.test(normalized)) {
    throw new Error("Oceňovací hodnota musí být částka v CZK s nejvýše dvěma desetinnými místy.");
  }
  const [whole, fraction = ""] = normalized.split(".");
  const scaled = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  if (scaled > BigInt("99999999999999")) throw new Error("Oceňovací hodnota je příliš vysoká.");
  return scaledToString(scaled, 2);
}
async function ensureDefaultLocation(tx: Prisma.TransactionClient, companyId: string) {
  await tx.$executeRaw`
    INSERT INTO stock_locations (id, company_id, name, is_default)
    VALUES (${randomUUID()}::uuid, ${companyId}::uuid, 'Hlavní sklad', true)
    ON CONFLICT (company_id, name) DO NOTHING
  `;
  const location = await tx.stockLocation.findFirst({
    where: { company_id: companyId, is_default: true },
    select: { id: true },
  });
  if (!location) throw new Error("Nepodařilo se připravit hlavní sklad.");
  return location.id;
}

export async function createMaterial(formData: FormData) {
  const context = await requirePermission("stock.manage");
  const name = String(formData.get("name") ?? "").trim();
  const unit = String(formData.get("unit") ?? "").trim();
  if (!name || name.length > 200 || unit.length > 20) throw new Error("Zadejte název materiálu (max. 200 znaků) a platnou jednotku.");
  const id = randomUUID();
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.material.create({ data: { id, company_id: context.membership.company_id, name, unit: unit || null } });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id, userId: context.user.id,
      action: "stock.material_created", entity: "material", entityId: id,
      data: { name, unit: unit || null },
    });
  });
  revalidatePath("/stock");
  redirect("/stock?created=1");
}

export async function receivePurchaseItem(formData: FormData) {
  const context = await requirePermission("stock.receive");
  const itemId = String(formData.get("item_id") ?? "");
  const materialId = String(formData.get("material_id") ?? "");
  const quantityValue = String(formData.get("quantity") ?? "");
  const costTotalCzk = optionalCzkCost(String(formData.get("cost_total_czk") ?? ""));
  if (!UUID.test(itemId) || !UUID.test(materialId)) throw new Error("Vyberte platnou položku nákupu a materiál.");
  const quantityScaled = fixedToScaled(quantityValue, 3);
  if (quantityScaled <= BigInt(0)) throw new Error("Množství musí být větší než nula.");

  const documentId = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; document_id: string; quantity: string; material_id: string | null; status: string; unit: string | null }>>`
      SELECT pi.id::text, pi.document_id::text, pi.quantity::text, pi.material_id::text, pd.status::text, pi.unit
      FROM purchase_items pi
      JOIN purchase_documents pd ON pd.company_id = pi.company_id AND pd.id = pi.document_id
      WHERE pi.company_id = ${context.membership.company_id}::uuid AND pi.id = ${itemId}::uuid
      FOR UPDATE OF pi
    `;
    const item = locked[0];
    if (!item || item.status !== "recorded") throw new Error("Položka nákupního dokladu neexistuje nebo je stornovaná.");
    if (item.material_id && item.material_id !== materialId) throw new Error("Tato položka nákupu už je propojena s jiným materiálem.");
    const material = await tx.material.findFirst({
      where: { id: materialId, company_id: context.membership.company_id, is_active: true },
      select: { id: true, unit: true },
    });
    if (!material) throw new Error("Materiál neexistuje nebo je neaktivní.");
    const purchaseUnit = item.unit?.trim() || null;
    const materialUnit = material.unit?.trim() || null;
    if (purchaseUnit && materialUnit && purchaseUnit.toLocaleLowerCase("cs-CZ") !== materialUnit.toLocaleLowerCase("cs-CZ")) {
      throw new Error(`Jednotka nákupní položky (${purchaseUnit}) neodpovídá jednotce materiálu (${materialUnit}).`);
    }
    const stockUnit = materialUnit ?? purchaseUnit;
    if (!materialUnit && purchaseUnit) {
      await tx.material.update({
        where: { company_id_id: { company_id: context.membership.company_id, id: materialId } },
        data: { unit: purchaseUnit },
      });
    }
    if (!item.material_id) {
      await tx.purchaseItem.update({ where: { company_id_id: { company_id: context.membership.company_id, id: itemId } }, data: { material_id: materialId } });
    }
    const locationId = await ensureDefaultLocation(tx, context.membership.company_id);
    const received = await tx.$queryRaw<Array<{ quantity: string }>>`
      SELECT COALESCE(SUM(sml.quantity), 0)::text AS quantity
      FROM stock_movement_lines sml
      JOIN stock_movements sm ON sm.company_id = sml.company_id AND sm.id = sml.movement_id
      WHERE sml.company_id = ${context.membership.company_id}::uuid
        AND sml.purchase_item_id = ${itemId}::uuid AND sm.movement_type = 'receipt'
    `;
    const alreadyReceived = fixedToScaled(received[0]?.quantity ?? "0", 3);
    const ordered = fixedToScaled(item.quantity, 3);
    if (alreadyReceived + quantityScaled > ordered) throw new Error("Příjem by překročil množství uvedené na nákupním dokladu.");
    const movementId = randomUUID();
    await tx.stockMovement.create({
      data: {
        id: movementId, company_id: context.membership.company_id,
        movement_type: "receipt", created_by: context.membership.id,
        note: `Příjem z nákupního dokladu ${item.document_id}`,
        lines: { create: [{
          id: randomUUID(),
          material_id: materialId, location_id: locationId,
          purchase_item_id: itemId, direction: "in",
          quantity: scaledToString(quantityScaled, 3), unit_snapshot: stockUnit,
          cost_total_czk: costTotalCzk,
        }] },
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id, userId: context.user.id,
      action: "stock.purchase_received", entity: "stock_movement", entityId: movementId,
      data: { itemId, materialId, quantity: scaledToString(quantityScaled, 3), documentId: item.document_id, costTotalCzk },
    });
    return item.document_id;
  });
  revalidatePath("/stock");
  revalidatePath("/purchases/" + documentId);
  redirect("/purchases/" + documentId + "?received=1");
}

export async function recordJobStockMovement(formData: FormData) {
  const movementType = String(formData.get("movement_type") ?? "");
  if (movementType !== "consumption" && movementType !== "return") throw new Error("Neplatný typ skladového pohybu.");
  const context = await requirePermission(movementType === "consumption" ? "stock.consume" : "stock.return");
  const jobId = String(formData.get("job_id") ?? "");
  const submittedMaterialId = String(formData.get("material_id") ?? "");
  const sourceLineId = String(formData.get("consumption_line_id") ?? "");
  const quantityValue = String(formData.get("quantity") ?? "");
  if (!UUID.test(jobId)) throw new Error("Vyberte platnou zakázku.");
  if (movementType === "consumption" && !UUID.test(submittedMaterialId)) throw new Error("Vyberte platný materiál.");
  if (movementType === "return" && !UUID.test(sourceLineId)) throw new Error("Vyberte původní spotřebu, ze které materiál vracíte.");
  const quantityScaled = fixedToScaled(quantityValue, 3);
  if (quantityScaled <= BigInt(0)) throw new Error("Množství musí být větší než nula.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAllJobs = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const job = await tx.job.findFirst({
      where: {
        id: jobId, company_id: context.membership.company_id, archived_at: null,
        ...(canViewAllJobs ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      select: { id: true, job_number: true },
    });
    if (!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");
    let materialId = submittedMaterialId;
    let unitSnapshot: string | null = null;
    let locationId: string;
    if (movementType === "return") {
      const source = await tx.stockMovementLine.findFirst({
        where: {
          id: sourceLineId,
          company_id: context.membership.company_id,
          job_id: jobId,
          direction: "out",
          movement: { movement_type: "consumption" },
        },
        select: { material_id: true, location_id: true, unit_snapshot: true },
      });
      if (!source) throw new Error("Původní spotřeba neexistuje nebo nepatří k této zakázce.");
      materialId = source.material_id;
      locationId = source.location_id;
      unitSnapshot = source.unit_snapshot;
    } else {
      const material = await tx.material.findFirst({
        where: { id: materialId, company_id: context.membership.company_id, is_active: true },
        select: { id: true, unit: true },
      });
      if (!material) throw new Error("Materiál neexistuje nebo je neaktivní.");
      unitSnapshot = material.unit;
      const location = await tx.stockLocation.findFirst({
        where: { company_id: context.membership.company_id, is_default: true },
        select: { id: true },
      });
      if (!location) throw new Error("Hlavní sklad zatím neobsahuje žádný materiál.");
      locationId = location.id;
    }
    const movementId = randomUUID();
    await tx.stockMovement.create({
      data: {
        id: movementId, company_id: context.membership.company_id,
        movement_type: movementType, created_by: context.membership.id,
        note: movementType === "consumption" ? `Spotřeba na zakázce ${job.job_number}` : `Vrácení ze zakázky ${job.job_number}`,
        lines: { create: [{
          id: randomUUID(),
          material_id: materialId, location_id: locationId, job_id: jobId,
          direction: movementType === "consumption" ? "out" : "in",
          quantity: scaledToString(quantityScaled, 3), unit_snapshot: unitSnapshot,
          ...(movementType === "return" ? { reverses_line_id: sourceLineId } : {}),
        }] },
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id, userId: context.user.id,
      action: movementType === "consumption" ? "stock.material_consumed" : "stock.material_returned",
      entity: "stock_movement", entityId: movementId,
      data: { jobId, materialId, quantity: scaledToString(quantityScaled, 3), movementType },
    });
  });
  revalidatePath("/stock");
  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?stock=updated");
}


export async function createStockAdjustment(formData: FormData) {
  const context = await requirePermission("stock.adjust");
  const materialId = String(formData.get("material_id") ?? "");
  const adjustmentType = String(formData.get("adjustment_type") ?? "");
  const quantityValue = String(formData.get("quantity") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  const costTotalCzk = adjustmentType === "adjustment_in"
    ? optionalCzkCost(String(formData.get("cost_total_czk") ?? ""))
    : null;

  if (!UUID.test(materialId)) throw new Error("Vyberte platný materiál.");
  if (adjustmentType !== "adjustment_in" && adjustmentType !== "adjustment_out") {
    throw new Error("Vyberte příjem nebo výdej při inventurní korekci.");
  }
  if (!reason || reason.length < 5 || reason.length > 900) {
    throw new Error("Důvod korekce musí mít 5 až 900 znaků.");
  }
  const quantityScaled = fixedToScaled(quantityValue, 3);
  if (quantityScaled <= BigInt(0)) throw new Error("Množství musí být větší než nula.");

  const movementId = randomUUID();
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const material = await tx.material.findFirst({
      where: { id: materialId, company_id: context.membership.company_id, is_active: true },
      select: { id: true, unit: true, name: true },
    });
    if (!material) throw new Error("Materiál neexistuje nebo je neaktivní.");
    const locationId = await ensureDefaultLocation(tx, context.membership.company_id);
    await tx.stockMovement.create({
      data: {
        id: movementId,
        company_id: context.membership.company_id,
        movement_type: adjustmentType,
        created_by: context.membership.id,
        note: reason,
        lines: { create: [{
          id: randomUUID(),
          material_id: material.id,
          location_id: locationId,
          direction: adjustmentType === "adjustment_in" ? "in" : "out",
          quantity: scaledToString(quantityScaled, 3),
          unit_snapshot: material.unit,
          ...(adjustmentType === "adjustment_in" ? { cost_total_czk: costTotalCzk } : {}),
        }] },
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: adjustmentType === "adjustment_in" ? "stock.inventory_adjustment_in" : "stock.inventory_adjustment_out",
      entity: "stock_movement",
      entityId: movementId,
      data: {
        materialId: material.id,
        materialName: material.name,
        quantity: scaledToString(quantityScaled, 3),
        reason,
        costTotalCzk,
      },
    });
  });
  revalidatePath("/stock");
  redirect("/stock?adjusted=1");
}
