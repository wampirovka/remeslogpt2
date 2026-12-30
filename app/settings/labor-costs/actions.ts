"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwnerOrAdmin } from "../../../lib/session";
import { withContext } from "../../../lib/db";
import { recordAuditEvent } from "../../../lib/audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createLaborCostRate(formData: FormData) {
  const context = await requireOwnerOrAdmin();
  const membershipValue = String(formData.get("membership_id") ?? "").trim();
  const effectiveValue = String(formData.get("effective_from") ?? "");
  const rateValue = String(formData.get("hourly_rate_czk") ?? "").trim();
  if (membershipValue && !UUID.test(membershipValue)) throw new Error("Vyberte platného pracovníka.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveValue)) throw new Error("Vyberte platné datum účinnosti.");
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(rateValue)) throw new Error("Zadejte hodinovou sazbu v CZK, nejvýše dvě desetinná místa.");
  const effectiveFrom = new Date(`${effectiveValue}T00:00:00.000Z`);
  if (Number.isNaN(effectiveFrom.getTime()) || effectiveFrom.toISOString().slice(0, 10) !== effectiveValue) throw new Error("Neplatné datum účinnosti.");
  const [whole, fraction = ""] = rateValue.split(".");
  const normalizedRate = `${whole}.${fraction.padEnd(2, "0")}`;
  const id = randomUUID();

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    if (membershipValue) {
      const member = await tx.membership.findFirst({
        where: { id: membershipValue, company_id: context.membership.company_id, status: "active" },
        select: { id: true },
      });
      if (!member) throw new Error("Pracovník není aktivním členem této firmy.");
    }
    await tx.$executeRaw`SELECT id FROM companies WHERE id = ${context.membership.company_id}::uuid FOR UPDATE`;
    await tx.laborCostRate.create({
      data: {
        id,
        company_id: context.membership.company_id,
        membership_id: membershipValue || null,
        effective_from: effectiveFrom,
        hourly_rate_czk: normalizedRate,
        created_by: context.membership.id,
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "labor_cost.rate_created",
      entity: "labor_cost_rate",
      entityId: id,
      data: { membershipId: membershipValue || null, effectiveFrom: effectiveFrom.toISOString(), hourlyRateCzk: normalizedRate },
    });
  });
  revalidatePath("/settings/labor-costs");
  redirect("/settings/labor-costs?created=1");
}
