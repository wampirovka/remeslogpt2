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


export async function addOfferItem(formData: FormData) {
  const context = await requirePermission("offers.manage");
  const offerId = String(formData.get("offer_id") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "");
  const unit = String(formData.get("unit") ?? "").trim();
  const unitPrice = String(formData.get("unit_price") ?? "");
  const discount = String(formData.get("discount_percent") ?? "0");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const decimal = /^\d{1,10}(?:\.\d{1,4})?$/;
  if (!uuid.test(offerId) || !description || description.length > 500 ||
      !decimal.test(quantity) || Number(quantity) <= 0 ||
      !decimal.test(unitPrice) || !decimal.test(discount) ||
      Number(discount) > 100 || unit.length > 20) {
    throw new Error("Zkontrolujte popis, množství, cenu a slevu položky.");
  }
  await withContext(context.user.id,context.membership.company_id,async(tx)=>{
    const offer = await tx.offer.findFirst({where:{id:offerId,company_id:context.membership.company_id},include:{versions:{where:{status:"draft"},take:1}}});
    const draft = offer?.versions[0];
    if(!offer || !draft) throw new Error("Nabídka nemá upravitelný koncept.");
    await tx.$executeRaw`
      INSERT INTO offer_items(id,company_id,version_id,sort_order,description,quantity,unit,unit_price,discount_percent,line_total)
      SELECT gen_random_uuid(),${context.membership.company_id}::uuid,${draft.id}::uuid,
        COALESCE((SELECT MAX(sort_order)+1 FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${draft.id}::uuid),0),
        ${description},${quantity}::numeric,${unit || null},${unitPrice}::numeric,${discount}::numeric,
        round(${quantity}::numeric * ${unitPrice}::numeric * (1-${discount}::numeric/100),2)
    `;
    await tx.$executeRaw`
      UPDATE offer_versions SET
        subtotal=(SELECT COALESCE(SUM(quantity*unit_price),0) FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${draft.id}::uuid),
        discount_total=(SELECT COALESCE(SUM(quantity*unit_price-line_total),0) FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${draft.id}::uuid),
        total=(SELECT COALESCE(SUM(line_total),0) FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${draft.id}::uuid)
      WHERE company_id=${context.membership.company_id}::uuid AND id=${draft.id}::uuid
    `;
    await recordAuditEvent(tx,{companyId:context.membership.company_id,userId:context.user.id,action:"offer.item_added",entity:"offer",entityId:offerId,data:{versionId:draft.id,description}});
  });
  revalidatePath("/offers/"+offerId);
  redirect("/offers/"+offerId+"?item=added");
}

export async function publishOffer(formData: FormData) {
  const context = await requirePermission("offers.publish");
  const offerId = String(formData.get("offer_id") ?? "");
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offerId)) throw new Error("Neplatná nabídka.");
  await withContext(context.user.id,context.membership.company_id,async(tx)=>{
    await tx.$queryRaw`SELECT id FROM offers WHERE company_id=${context.membership.company_id}::uuid AND id=${offerId}::uuid FOR UPDATE`;
    const offer = await tx.offer.findFirst({where:{id:offerId,company_id:context.membership.company_id},include:{versions:{where:{status:"draft"},take:1}}});
    const draft=offer?.versions[0];
    if(!offer || !draft) throw new Error("Nabídka nemá koncept k publikaci.");
    const count=await tx.offerItem.count({where:{company_id:context.membership.company_id,version_id:draft.id}});
    if(count===0) throw new Error("Před publikací přidejte alespoň jednu položku.");
    const now=new Date();
    await tx.offerVersion.update({where:{company_id_id:{company_id:context.membership.company_id,id:draft.id}},data:{status:"published",published_at:now,published_by:context.membership.id}});
    await tx.offer.update({where:{company_id_id:{company_id:context.membership.company_id,id:offerId}},data:{status:"sent",version:{increment:1}}});
    await recordAuditEvent(tx,{companyId:context.membership.company_id,userId:context.user.id,action:"offer.published",entity:"offer",entityId:offerId,data:{versionId:draft.id,versionNumber:draft.version_number}});
  });
  revalidatePath("/offers");
  revalidatePath("/offers/"+offerId);
  redirect("/offers/"+offerId+"?published=1");
}


export async function deleteOfferItem(formData: FormData) {
  const context = await requirePermission("offers.manage");
  const offerId = String(formData.get("offer_id") ?? "");
  const itemId = String(formData.get("item_id") ?? "");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(offerId) || !uuid.test(itemId)) throw new Error("Neplatná položka nabídky.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const rows = await tx.$queryRaw<Array<{ version_id: string }>>`
      SELECT i.version_id
      FROM offer_items i
      JOIN offer_versions v ON v.company_id=i.company_id AND v.id=i.version_id
      WHERE i.company_id=${context.membership.company_id}::uuid
        AND i.id=${itemId}::uuid AND v.offer_id=${offerId}::uuid
        AND v.status='draft'
      FOR UPDATE OF v
    `;
    const versionId = rows[0]?.version_id;
    if (!versionId) throw new Error("Položka neexistuje nebo už není součástí upravitelného konceptu.");

    await tx.$executeRaw`
      DELETE FROM offer_items
      WHERE company_id=${context.membership.company_id}::uuid AND id=${itemId}::uuid
    `;
    await tx.$executeRaw`
      UPDATE offer_versions SET
        subtotal=(SELECT COALESCE(SUM(quantity*unit_price),0) FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${versionId}::uuid),
        discount_total=(SELECT COALESCE(SUM(quantity*unit_price-line_total),0) FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${versionId}::uuid),
        total=(SELECT COALESCE(SUM(line_total),0) FROM offer_items WHERE company_id=${context.membership.company_id}::uuid AND version_id=${versionId}::uuid)
      WHERE company_id=${context.membership.company_id}::uuid AND id=${versionId}::uuid
    `;
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "offer.item_removed",
      entity: "offer",
      entityId: offerId,
      data: { versionId, itemId },
    });
  });
  revalidatePath("/offers/" + offerId);
  redirect("/offers/" + offerId + "?item=removed");
}


export async function createOfferRevision(formData: FormData) {
  const context = await requirePermission("offers.manage");
  const offerId = String(formData.get("offer_id") ?? "");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(offerId)) throw new Error("Neplatná nabídka.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    // Serialize revision creation with publication and other revision requests.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM offers
      WHERE company_id = ${context.membership.company_id}::uuid AND id = ${offerId}::uuid
      FOR UPDATE
    `;
    if (!locked.length) throw new Error("Nabídka nebyla nalezena.");

    const offer = await tx.offer.findFirst({
      where: { id: offerId, company_id: context.membership.company_id },
      include: {
        versions: {
          orderBy: { version_number: "desc" },
          include: { items: { orderBy: { sort_order: "asc" } } },
        },
      },
    });
    if (!offer) throw new Error("Nabídka nebyla nalezena.");
    if (offer.versions.some((version) => version.status === "draft")) {
      throw new Error("Nabídka už má rozpracovanou verzi. Nejprve ji dokončete nebo publikujte.");
    }
    const source = offer.versions.find((version) => version.status === "published");
    if (!source) throw new Error("Nejprve publikujte první verzi nabídky.");

    const nextVersion = Math.max(...offer.versions.map((version) => version.version_number)) + 1;
    const revision = await tx.offerVersion.create({
      data: {
        company_id: context.membership.company_id,
        offer_id: offer.id,
        version_number: nextVersion,
        title: source.title,
        scope_description: source.scope_description,
        issued_on: new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Prague" }) + "T00:00:00.000Z"),
        valid_until: source.valid_until,
        currency: source.currency,
        subtotal: source.subtotal,
        discount_total: source.discount_total,
        total: source.total,
        payment_terms: source.payment_terms,
        delivery_terms: source.delivery_terms,
        note: source.note,
        customer_snapshot: source.customer_snapshot,
        company_snapshot: source.company_snapshot,
        created_by: context.membership.id,
      },
    });
    if (source.items.length) {
      await tx.offerItem.createMany({
        data: source.items.map((item) => ({
          company_id: context.membership.company_id,
          version_id: revision.id,
          sort_order: item.sort_order,
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          unit_price: item.unit_price,
          discount_percent: item.discount_percent,
          line_total: item.line_total,
        })),
      });
    }
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "offer.revision_created",
      entity: "offer",
      entityId: offer.id,
      data: { sourceVersionId: source.id, versionId: revision.id, versionNumber: nextVersion },
    });
  });
  revalidatePath("/offers");
  revalidatePath("/offers/" + offerId);
  redirect("/offers/" + offerId + "?version=created");
}
