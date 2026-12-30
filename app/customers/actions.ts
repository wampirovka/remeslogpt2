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


export async function addCustomerContact(formData: FormData) {
  const context = await requirePermission("customers.update");
  const customerId = String(formData.get("customer_id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const phoneValue = String(formData.get("phone") ?? "").trim();
  const emailValue = String(formData.get("email") ?? "").trim();
  const phone = phoneValue || null;
  const email = emailValue || null;

  if (!/^[0-9a-f-]{36}$/i.test(customerId)) throw new Error("Neplatný zákazník.");
  if (!name || name.length > 200) throw new Error("Jméno kontaktu musí mít 1 až 200 znaků.");
  if (phone && phone.length > 50) throw new Error("Telefon je příliš dlouhý.");
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error("Zadejte platnou e-mailovou adresu.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: customerId, company_id: context.membership.company_id, archived_at: null },
      select: { id: true },
    });
    if (!customer) throw new Error("Zákazník neexistuje nebo je archivovaný.");

    const contact = await tx.customerContact.create({
      data: {
        company_id: context.membership.company_id,
        customer_id: customerId,
        name,
        phone,
        email,
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "customer.contact_created",
      entity: "customer_contact",
      entityId: contact.id,
      data: { customerId, name, hasPhone: Boolean(phone), hasEmail: Boolean(email) },
    });
  });

  revalidatePath(`/customers/${customerId}`);
  redirect(`/customers/${customerId}?contactAdded=1`);
}

export async function addCustomerAddress(formData: FormData) {
  const context = await requirePermission("customers.update");
  const customerId = String(formData.get("customer_id") ?? "");
  const typeValue = String(formData.get("type") ?? "");
  const street = String(formData.get("street") ?? "").trim();
  const city = String(formData.get("city") ?? "").trim();
  const zip = String(formData.get("zip") ?? "").trim();
  const countryValue = String(formData.get("country") ?? "CZ").trim().toUpperCase();
  const validTypes = new Set(["billing", "site", "contact", "other"]);

  if (!/^[0-9a-f-]{36}$/i.test(customerId)) throw new Error("Neplatný zákazník.");
  if (!validTypes.has(typeValue)) throw new Error("Vyberte typ adresy.");
  if (!street || street.length > 200 || !city || city.length > 100 || !zip || zip.length > 20) {
    throw new Error("Vyplňte ulici, město a PSČ v povolené délce.");
  }
  if (!/^[A-Z]{2}$/.test(countryValue)) throw new Error("Kód země musí mít dva znaky.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: customerId, company_id: context.membership.company_id, archived_at: null },
      select: { id: true },
    });
    if (!customer) throw new Error("Zákazník neexistuje nebo je archivovaný.");

    const address = await tx.customerAddress.create({
      data: {
        company_id: context.membership.company_id,
        customer_id: customerId,
        type: typeValue as "billing" | "site" | "contact" | "other",
        street,
        city,
        zip,
        country: countryValue,
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "customer.address_created",
      entity: "customer_address",
      entityId: address.id,
      data: { customerId, type: typeValue, city, country: countryValue },
    });
  });

  revalidatePath(`/customers/${customerId}`);
  redirect(`/customers/${customerId}?addressAdded=1`);
}
