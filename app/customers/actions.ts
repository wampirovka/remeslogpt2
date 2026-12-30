"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";
import { withContext } from "../../lib/db";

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


export async function updateCustomer(formData: FormData) {
  const context = await requirePermission("customers.update");
  const id = String(formData.get("id") ?? "");
  const version = Number(formData.get("version"));
  const typeValue = formData.get("type");
  const type = typeValue === "company" || typeValue === "person" ? typeValue : null;
  const name = String(formData.get("name") ?? "").trim();
  const icoValue = String(formData.get("ico") ?? "").trim();
  const dicValue = String(formData.get("dic") ?? "").trim();
  const ico = icoValue || null;
  const dic = dicValue || null;

  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(version) || version < 1) {
    throw new Error("Neplatný identifikátor nebo verze zákazníka.");
  }
  if (!type) throw new Error("Vyberte typ zákazníka.");
  if (!name || name.length > 200) throw new Error("Název zákazníka musí mít 1 až 200 znaků.");
  if (ico && ico.length > 20) throw new Error("IČO je příliš dlouhé.");
  if (dic && dic.length > 30) throw new Error("DIČ je příliš dlouhé.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const result = await tx.customer.updateMany({
      where: {
        id,
        company_id: context.membership.company_id,
        version,
        archived_at: null,
      },
      data: { type, name, ico, dic, version: { increment: 1 } },
    });
    if (result.count !== 1) {
      throw new Error("Zákazník byl mezitím změněn nebo archivován. Obnovte stránku.");
    }
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "customer.updated",
      entity: "customer",
      entityId: id,
      data: { changedFields: ["type", "name", "ico", "dic"], previousVersion: version },
    });
  });

  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
  redirect(`/customers/${id}?saved=1`);
}

export async function archiveCustomer(formData: FormData) {
  const context = await requirePermission("customers.archive");
  const id = String(formData.get("id") ?? "");
  const version = Number(formData.get("version"));
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(version) || version < 1) {
    throw new Error("Neplatný identifikátor nebo verze zákazníka.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const result = await tx.customer.updateMany({
      where: {
        id,
        company_id: context.membership.company_id,
        version,
        archived_at: null,
      },
      data: { archived_at: new Date(), version: { increment: 1 } },
    });
    if (result.count !== 1) {
      throw new Error("Zákazník byl mezitím změněn nebo archivován. Obnovte stránku.");
    }
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "customer.archived",
      entity: "customer",
      entityId: id,
      data: { previousVersion: version },
    });
  });

  revalidatePath("/customers");
  redirect("/customers?archived=1");
}
