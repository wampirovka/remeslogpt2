"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amountPattern = /^\d{1,12}(?:\.\d{1,2})?$/;
function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Zadejte platné datum.");
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error("Zadejte platné datum.");
  return date;
}
function parseAmount(value: string) {
  if (!amountPattern.test(value) || Number(value) <= 0) throw new Error("Částka musí být kladná a mít nejvýše dvě desetinná místa.");
  const [whole, fraction = ""] = value.split(".");
  return whole + "." + fraction.padEnd(2, "0");
}

export async function createFinanceAccount(formData: FormData) {
  const context = await requirePermission("finance.accounts.manage");
  const type = String(formData.get("account_type") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const currency = String(formData.get("currency") ?? "CZK").trim().toUpperCase();
  const number = String(formData.get("bank_account_number") ?? "").trim();
  const bankCode = String(formData.get("bank_code") ?? "").trim();
  const iban = String(formData.get("iban") ?? "").trim().toUpperCase();
  const opening = String(formData.get("opening_amount") ?? "").trim();
  const openingDirection = String(formData.get("opening_direction") ?? "income");
  const openingDate = String(formData.get("opening_date") ?? "");
  if (!["bank", "cash"].includes(type)) throw new Error("Vyberte bankovní účet nebo pokladnu.");
  if (name.length < 2 || name.length > 120) throw new Error("Název musí mít 2 až 120 znaků.");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Měna musí být třípísmenný kód.");
  if (type === "bank" && !number && !iban) throw new Error("U bankovního účtu zadejte číslo účtu nebo IBAN.");
  if (number.length > 64 || bankCode.length > 8 || iban.length > 34) throw new Error("Bankovní údaje jsou příliš dlouhé.");
  if (opening && !["income", "expense"].includes(openingDirection)) throw new Error("Neplatný směr počátečního zůstatku.");
  const id = randomUUID();
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.financeAccount.create({ data: {
      id, company_id: context.membership.company_id, account_type: type as "bank" | "cash",
      name, currency, bank_account_number: number || null, bank_code: bankCode || null,
      iban: iban || null, created_by: context.membership.id,
    }});
    if (opening) {
      const amount = parseAmount(opening);
      const openingMovementId = randomUUID();
      await tx.financialMovement.create({ data: {
        id: openingMovementId, company_id: context.membership.company_id, account_id: id,
        direction: openingDirection as "income" | "expense", movement_kind: "opening",
        occurred_on: parseDate(openingDate || new Date().toISOString().slice(0, 10)),
        amount, currency, created_by: context.membership.id,
        description: "Počáteční zůstatek",
      }});
      await recordAuditEvent(tx, { companyId: context.membership.company_id, userId: context.user.id,
        action: "finance.opening_movement_recorded", entity: "financial_movement", entityId: openingMovementId,
        data: { accountId: id, direction: openingDirection, amount, currency } });
    }
    await recordAuditEvent(tx, { companyId: context.membership.company_id, userId: context.user.id,
      action: "finance.account_created", entity: "finance_account", entityId: id,
      data: { accountType: type, name, currency, openingBalance: opening || null, openingDirection } });
  });
  revalidatePath("/finance");
  redirect("/finance?account=created");
}

export async function createFinanceCategory(formData: FormData) {
  const context = await requirePermission("finance.categories.manage");
  const direction = String(formData.get("direction") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const code = String(formData.get("code") ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  const taxTreatment = String(formData.get("tax_treatment") ?? "unknown");
  if (!["income", "expense"].includes(direction)) throw new Error("Vyberte směr kategorie.");
  if (!["unknown", "deductible", "non_deductible"].includes(taxTreatment)) throw new Error("Vyberte platné daňové zařazení.");
  if (name.length < 2 || name.length > 120 || code.length < 2 || code.length > 40) throw new Error("Zadejte platný název a kód kategorie.");
  const id = randomUUID();
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.financeCategory.create({ data: { id, company_id: context.membership.company_id,
      direction: direction as "income" | "expense", code, name, tax_treatment: taxTreatment as "unknown" | "deductible" | "non_deductible",
      created_by: context.membership.id }});
    await recordAuditEvent(tx, { companyId: context.membership.company_id, userId: context.user.id,
      action: "finance.category_created", entity: "finance_category", entityId: id,
      data: { direction, code, name, taxTreatment } });
  });
  revalidatePath("/finance");
  redirect("/finance?category=created");
}

export async function createFinancialMovement(formData: FormData) {
  const context = await requirePermission("finance.movements.create");
  const accountId = String(formData.get("account_id") ?? "");
  const categoryId = String(formData.get("category_id") ?? "");
  const direction = String(formData.get("direction") ?? "");
  const amount = parseAmount(String(formData.get("amount") ?? "").trim());
  const occurredOn = parseDate(String(formData.get("occurred_on") ?? ""));
  const counterparty = String(formData.get("counterparty") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const externalReference = String(formData.get("external_reference") ?? "").trim();
  if (!UUID.test(accountId) || (categoryId && !UUID.test(categoryId))) throw new Error("Vyberte platný účet a kategorii.");
  if (!["income", "expense"].includes(direction)) throw new Error("Vyberte příjem nebo výdaj.");
  if (counterparty.length > 200 || description.length > 500 || externalReference.length > 120) throw new Error("Některý text je příliš dlouhý.");
  const id = randomUUID();
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const account = await tx.financeAccount.findFirst({ where: { id: accountId, company_id: context.membership.company_id, is_active: true }});
    if (!account) throw new Error("Účet není aktivní nebo nepatří této firmě.");
    if (categoryId) {
      const category = await tx.financeCategory.findFirst({ where: { id: categoryId, company_id: context.membership.company_id, direction: direction as "income" | "expense", is_active: true }});
      if (!category) throw new Error("Kategorie neodpovídá směru pohybu.");
    }
    await tx.financialMovement.create({ data: { id, company_id: context.membership.company_id,
      account_id: accountId, direction: direction as "income" | "expense", movement_kind: "transaction",
      occurred_on: occurredOn, amount, currency: account.currency, category_id: categoryId || null,
      counterparty: counterparty || null, description: description || null,
      external_reference: externalReference || null, created_by: context.membership.id }});
    await recordAuditEvent(tx, { companyId: context.membership.company_id, userId: context.user.id,
      action: "finance.movement_recorded", entity: "financial_movement", entityId: id,
      data: { accountId, direction, amount, currency: account.currency, categoryId: categoryId || null } });
  });
  revalidatePath("/finance");
  redirect("/finance?movement=created");
}

export async function reverseFinancialMovement(formData: FormData) {
  const context = await requirePermission("finance.movements.reverse");
  const movementId = String(formData.get("movement_id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!UUID.test(movementId)) throw new Error("Neplatný finanční pohyb.");
  if (reason.length < 5 || reason.length > 1000) throw new Error("Důvod storna musí mít 5 až 1000 znaků.");
  const reversalId = randomUUID();
  const reversalDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date());
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const original = await tx.financialMovement.findFirst({
      where: { id: movementId, company_id: context.membership.company_id, movement_kind: "transaction" },
      include: { reversalMovements: true },
    });
    if (!original) throw new Error("Pohyb nebyl nalezen nebo jej nelze stornovat.");
    if (original.reversalMovements.length) throw new Error("Tento pohyb už byl stornován.");
    await tx.financialMovement.create({ data: {
      id: reversalId,
      company_id: context.membership.company_id,
      account_id: original.account_id,
      direction: original.direction === "income" ? "expense" : "income",
      movement_kind: "reversal",
      occurred_on: parseDate(reversalDate),
      amount: original.amount,
      currency: original.currency,
      counterparty: original.counterparty,
      description: "Storno pohybu " + original.id.slice(0, 8),
      reverses_movement_id: original.id,
      reversal_reason: reason,
      created_by: context.membership.id,
    }});
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "finance.movement_reversed",
      entity: "financial_movement",
      entityId: reversalId,
      data: { originalMovementId: original.id, reason, amount: original.amount.toString(), currency: original.currency },
    });
  });
  revalidatePath("/finance");
  revalidatePath("/finance/payables");
  revalidatePath("/finance/invoices");
  redirect("/finance?movement=reversed");
}


export async function correctCashVoucher(formData: FormData) {
  const context = await requirePermission("finance.vouchers.manage");
  const voucherId = String(formData.get("voucher_id") ?? "");
  const counterparty = String(formData.get("counterparty") ?? "").trim();
  const purpose = String(formData.get("purpose") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  if (!UUID.test(voucherId)) throw new Error("Neplatný pokladní doklad.");
  if (counterparty.length > 200 || purpose.length > 500) throw new Error("Text pokladního dokladu je příliš dlouhý.");
  if (reason.length < 5 || reason.length > 1000) throw new Error("Důvod opravy musí mít 5 až 1000 znaků.");
  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.change_reason', ${reason}, true)`;
    const result = await tx.cashVoucher.updateMany({
      where: { id: voucherId, company_id: context.membership.company_id },
      data: { counterparty: counterparty || null, purpose: purpose || null },
    });
    if (result.count !== 1) throw new Error("Pokladní doklad nebyl nalezen.");
  });
  revalidatePath("/finance");
  revalidatePath("/finance/cash-vouchers/" + voucherId);
  redirect("/finance?voucher=corrected");
}
