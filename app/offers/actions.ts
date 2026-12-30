"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

export async function createOffer(formData: FormData) {
  const context = await requirePermission("offers.create");
  const jobId = String(formData.get("job_id") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(jobId)) throw new Error("Vyberte platnou zakázku.");
  if (!title || title.length > 200) throw new Error("Název nabídky musí mít 1 až 200 znaků.");

  const id = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const job = await tx.job.findFirst({
      where: { id: jobId, company_id: context.membership.company_id, archived_at: null },
      include: { customer: true },
    });
    if (!job) throw new Error("Zakázka nebyla nalezena.");
    const company = await tx.company.findUnique({ where: { id: context.membership.company_id } });
    if (!company) throw new Error("Firma nebyla nalezena.");
    const year = Number(new Intl.DateTimeFormat("en", { timeZone: "Europe/Prague", year: "numeric" }).format(new Date()));
    const rows = await tx.$queryRaw<Array<{ next_value: number }>>`
      INSERT INTO number_sequences(company_id,key,year,next_value)
      VALUES (${context.membership.company_id}::uuid,'offer',${year},1)
      ON CONFLICT(company_id,key,year)
      DO UPDATE SET next_value=number_sequences.next_value+1
      RETURNING next_value
    `;
    const number = "NAB-" + year + "-" + String(rows[0]?.next_value ?? 0).padStart(3,"0");
    if (number.endsWith("000")) throw new Error("Nepodařilo se přidělit číslo nabídky.");
    const offer = await tx.offer.create({
      data: {
        company_id: context.membership.company_id,
        job_id: job.id,
        offer_number: number,
        created_by: context.membership.id,
        versions: {
          create: {
            company_id: context.membership.company_id,
            version_number: 1,
            title,
            issued_on: new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Prague" }) + "T00:00:00.000Z"),
            customer_snapshot: {
              id: job.customer.id, type: job.customer.type, name: job.customer.name,
              ico: job.customer.ico, dic: job.customer.dic,
            },
            company_snapshot: { name: company.name, ico: company.ico, dic: company.dic },
            created_by: context.membership.id,
          },
        },
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "offer.created",
      entity: "offer",
      entityId: offer.id,
      data: { offerNumber: number, jobId: job.id, title },
    });
    return offer.id;
  });
  revalidatePath("/offers");
  redirect("/offers/" + id);
}
