"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

export async function createCustomer(formData: FormData) {
  const context = await requirePermission("customers.create");

  const typeValue = formData.get("type");
  const type = typeValue === "company" || typeValue === "person" ? typeValue : null;
  const name = String(formData.get("name") ?? "").trim();
  const icoValue = String(formData.get("ico") ?? "").trim();
  const dicValue = String(formData.get("dic") ?? "").trim();
  const ico = icoValue || null;
  const dic = dicValue || null;

  if (!type) throw new Error("Vyberte typ zákazníka.");
  if (!name || name.length > 200) throw new Error("Název zákazníka musí mít 1 až 200 znaků.");
  if (ico && ico.length > 20) throw new Error("IČO je příliš dlouhé.");
  if (dic && dic.length > 30) throw new Error("DIČ je příliš dlouhé.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const customer = await tx.customer.create({
      data: {
        company_id: context.membership.company_id,
        type,
        name,
        ico,
        dic,
      },
    });

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "customer.created",
      entity: "customer",
      entityId: customer.id,
      data: { type, name, hasIco: Boolean(ico), hasDic: Boolean(dic) },
    });
  });

  revalidatePath("/customers");
  redirect("/customers?created=1");
}
