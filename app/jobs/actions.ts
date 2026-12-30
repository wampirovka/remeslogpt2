"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

export async function createJob(formData: FormData) {
  const context = await requirePermission("jobs.create");
  const customerId = String(formData.get("customer_id") ?? "");
  const title = String(formData.get("title") ?? "").trim();

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) {
    throw new Error("Vyberte platného zákazníka.");
  }
  if (!title || title.length > 200) {
    throw new Error("Název zakázky musí mít 1 až 200 znaků.");
  }

  const year = Number(new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Prague",
    year: "numeric",
  }).format(new Date()));

  const jobId = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: {
        id: customerId,
        company_id: context.membership.company_id,
        archived_at: null,
      },
    });
    if (!customer) throw new Error("Zákazník neexistuje nebo je archivovaný.");

    // Atomicky naváže číselnou řadu i na již existující/importované zakázky.
    // Konfliktní INSERT čeká na předchozí transakci; následný UPDATE tak vidí
    // i zakázku, kterou souběžný požadavek právě založil.
    const sequenceRows = await tx.$queryRaw<Array<{ next_value: number }>>`
      INSERT INTO number_sequences (company_id, key, year, next_value)
      VALUES (
        ${context.membership.company_id}::uuid,
        'job',
        ${year},
        COALESCE((
          SELECT MAX(substring(job_number from 6)::integer)
          FROM jobs
          WHERE company_id = ${context.membership.company_id}::uuid
            AND job_number ~ ${`^${year}-[0-9]+"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

export async function createJob(formData: FormData) {
  const context = await requirePermission("jobs.create");
  const customerId = String(formData.get("customer_id") ?? "");
  const title = String(formData.get("title") ?? "").trim();

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) {
    throw new Error("Vyberte platného zákazníka.");
  }
  if (!title || title.length > 200) {
    throw new Error("Název zakázky musí mít 1 až 200 znaků.");
  }

  const year = Number(new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Prague",
    year: "numeric",
  }).format(new Date()));

  const jobId = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: {
        id: customerId,
        company_id: context.membership.company_id,
        archived_at: null,
      },
    });
    if (!customer) throw new Error("Zákazník neexistuje nebo je archivovaný.");

}
        ), 0) + 1
      )
      ON CONFLICT (company_id, key, year)
      DO UPDATE SET next_value = GREATEST(
        number_sequences.next_value + 1,
        COALESCE((
          SELECT MAX(substring(job_number from 6)::integer)
          FROM jobs
          WHERE company_id = ${context.membership.company_id}::uuid
            AND job_number ~ ${`^${year}-[0-9]+"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

export async function createJob(formData: FormData) {
  const context = await requirePermission("jobs.create");
  const customerId = String(formData.get("customer_id") ?? "");
  const title = String(formData.get("title") ?? "").trim();

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) {
    throw new Error("Vyberte platného zákazníka.");
  }
  if (!title || title.length > 200) {
    throw new Error("Název zakázky musí mít 1 až 200 znaků.");
  }

  const year = Number(new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Prague",
    year: "numeric",
  }).format(new Date()));

  const jobId = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: {
        id: customerId,
        company_id: context.membership.company_id,
        archived_at: null,
      },
    });
    if (!customer) throw new Error("Zákazník neexistuje nebo je archivovaný.");

}
        ), 0) + 1
      )
      RETURNING next_value
    `;
    const nextNumber = sequenceRows[0]?.next_value;
    if (!nextNumber) throw new Error("Nepodařilo se přidělit číslo zakázky.");
    const jobNumber = `${year}-${String(nextNumber).padStart(3, "0")}`;
    const job = await tx.job.create({
      data: {
        company_id: context.membership.company_id,
        job_number: jobNumber,
        title,
        customer_id: customer.id,
        customer_snapshot: {
          id: customer.id,
          type: customer.type,
          name: customer.name,
          ico: customer.ico,
          dic: customer.dic,
        },
      },
    });

    await tx.jobStatusHistory.create({
      data: {
        company_id: context.membership.company_id,
        job_id: job.id,
        from_status: null,
        to_status: "inquiry",
        changed_by: context.membership.id,
      },
    });

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.created",
      entity: "job",
      entityId: job.id,
      data: { jobNumber, customerId: customer.id, title },
    });

    return job.id;
  });

  revalidatePath("/");
  redirect(`/?created=1&job=${jobId}`);
}
