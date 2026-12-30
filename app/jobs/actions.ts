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

    const sequence = await tx.numberSequence.upsert({
      where: {
        company_id_key_year: {
          company_id: context.membership.company_id,
          key: "job",
          year,
        },
      },
      create: {
        company_id: context.membership.company_id,
        key: "job",
        year,
        next_value: 1,
      },
      update: { next_value: { increment: 1 } },
    });

    const jobNumber = `${year}-${String(sequence.next_value).padStart(3, "0")}`;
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
