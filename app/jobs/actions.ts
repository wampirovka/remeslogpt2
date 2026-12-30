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
  const siteAddressIdValue = String(formData.get("site_address_id") ?? "").trim();
  const siteAddressId = siteAddressIdValue || null;

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) {
    throw new Error("Vyberte platného zákazníka.");
  }
  if (!title || title.length > 200) {
    throw new Error("Název zakázky musí mít 1 až 200 znaků.");
  }
  if (siteAddressId && !/^[0-9a-f-]{36}$/i.test(siteAddressId)) {
    throw new Error("Vyberte platnou realizační adresu.");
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
    const siteAddress = siteAddressId
      ? await tx.customerAddress.findFirst({
          where: {
            id: siteAddressId,
            company_id: context.membership.company_id,
            customer_id: customer.id,
            type: "site",
          },
        })
      : null;
    if (siteAddressId && !siteAddress) {
      throw new Error("Realizační adresa nepatří vybranému zákazníkovi nebo není označena jako realizační.");
    }

    // Číselná řada se atomicky srovná s již existujícími zakázkami.
    // Při souběhu konflikt na primárním klíči serializuje přidělení čísla.
    const sequenceRows = await tx.$queryRaw<Array<{ next_value: number }>>`
      INSERT INTO number_sequences (company_id, key, year, next_value)
      VALUES (
        ${context.membership.company_id}::uuid,
        'job',
        ${year},
        COALESCE((
          SELECT MAX(CASE
            WHEN job_number ~ ('^' || ${year}::text || '-[0-9]+$')
            THEN substring(job_number from 6)::integer
          END)
          FROM jobs
          WHERE company_id = ${context.membership.company_id}::uuid
        ), 0) + 1
      )
      ON CONFLICT (company_id, key, year)
      DO UPDATE SET next_value = GREATEST(
        number_sequences.next_value + 1,
        COALESCE((
          SELECT MAX(CASE
            WHEN job_number ~ ('^' || ${year}::text || '-[0-9]+$')
            THEN substring(job_number from 6)::integer
          END)
          FROM jobs
          WHERE company_id = ${context.membership.company_id}::uuid
        ), 0) + 1
      )
      RETURNING next_value
    `;
    const nextNumber = sequenceRows[0]?.next_value;
    if (!nextNumber) throw new Error("Nepodařilo se přidělit číslo zakázky.");
    const jobNumber = year + "-" + String(nextNumber).padStart(3, "0");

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
        ...(siteAddress ? {
          site_address_id: siteAddress.id,
          site_address_snapshot: {
            id: siteAddress.id,
            type: siteAddress.type,
            street: siteAddress.street,
            city: siteAddress.city,
            zip: siteAddress.zip,
            country: siteAddress.country,
          },
        } : {}),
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
  redirect("/?created=1&job=" + jobId);
}

const JOB_STATUSES = new Set([
  "inquiry",
  "planned",
  "in_progress",
  "done",
  "ready_to_bill",
  "closed",
  "cancelled",
]);

export async function changeJobStatus(formData: FormData) {
  const context = await requirePermission("jobs.change_status");
  const id = String(formData.get("id") ?? "");
  const version = Number(formData.get("version"));
  const nextStatus = String(formData.get("status") ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      || !Number.isInteger(version) || version < 1 || !JOB_STATUSES.has(nextStatus)) {
    throw new Error("Neplatný požadavek na změnu stavu zakázky.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const job = await tx.job.findFirst({
      where: {
        id,
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
    });
    if (!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");
    if (job.version !== version) throw new Error("Zakázka byla mezitím změněna. Obnovte stránku.");
    if (job.status === nextStatus) throw new Error("Zakázka už je v tomto stavu.");

    const updated = await tx.job.updateMany({
      where: {
        id,
        company_id: context.membership.company_id,
        version,
        archived_at: null,
        ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      data: { status: nextStatus as "inquiry" | "planned" | "in_progress" | "done" | "ready_to_bill" | "closed" | "cancelled", version: { increment: 1 } },
    });
    if (updated.count !== 1) throw new Error("Zakázka byla mezitím změněna. Obnovte stránku.");

    await tx.jobStatusHistory.create({
      data: {
        company_id: context.membership.company_id,
        job_id: id,
        from_status: job.status,
        to_status: nextStatus as "inquiry" | "planned" | "in_progress" | "done" | "ready_to_bill" | "closed" | "cancelled",
        changed_by: context.membership.id,
      },
    });

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.status_changed",
      entity: "job",
      entityId: id,
      data: { from: job.status, to: nextStatus, previousVersion: version },
    });
  });

  revalidatePath("/");
  revalidatePath("/jobs/" + id);
  redirect("/jobs/" + id + "?status=updated");
}


export async function updateJob(formData: FormData) {
  const context = await requirePermission("jobs.update");
  const id = String(formData.get("id") ?? "");
  const version = Number(formData.get("version"));
  const title = String(formData.get("title") ?? "").trim();
  const siteAddressIdValue = String(formData.get("site_address_id") ?? "").trim();
  const siteAddressId = siteAddressIdValue || null;

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      || !Number.isInteger(version) || version < 1) {
    throw new Error("Neplatný požadavek na úpravu zakázky.");
  }
  if (!title || title.length > 200) {
    throw new Error("Název zakázky musí mít 1 až 200 znaků.");
  }
  if (siteAddressId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(siteAddressId)) {
    throw new Error("Vyberte platnou realizační adresu.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const where = {
      id,
      company_id: context.membership.company_id,
      archived_at: null,
      ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
    };
    const job = await tx.job.findFirst({ where });
    if (!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");
    if (job.version !== version) throw new Error("Zakázka byla mezitím změněna. Obnovte stránku.");

    const siteAddress = siteAddressId
      ? await tx.customerAddress.findFirst({
          where: {
            id: siteAddressId,
            company_id: context.membership.company_id,
            customer_id: job.customer_id,
            type: "site",
          },
        })
      : null;
    if (siteAddressId && !siteAddress) {
      throw new Error("Realizační adresa nepatří zákazníkovi této zakázky.");
    }

    const updated = await tx.job.updateMany({
      where: { ...where, version },
      data: {
        title,
        site_address_id: siteAddress?.id ?? null,
        site_address_snapshot: siteAddress ? {
          id: siteAddress.id,
          type: siteAddress.type,
          street: siteAddress.street,
          city: siteAddress.city,
          zip: siteAddress.zip,
          country: siteAddress.country,
        } : null,
        version: { increment: 1 },
      },
    });
    if (updated.count !== 1) throw new Error("Zakázka byla mezitím změněna. Obnovte stránku.");

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.updated",
      entity: "job",
      entityId: id,
      data: {
        previousVersion: version,
        changedFields: ["title", "site_address_id", "site_address_snapshot"],
      },
    });
  });

  revalidatePath("/");
  revalidatePath("/jobs/" + id);
  redirect("/jobs/" + id + "?updated=1");
}


export async function assignWorker(formData: FormData) {
  const context = await requirePermission("jobs.assign_workers");
  const jobId = String(formData.get("job_id") ?? "");
  const membershipId = String(formData.get("membership_id") ?? "");
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(jobId) || !uuidPattern.test(membershipId)) {
    throw new Error("Vyberte platnou zakázku a pracovníka.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const job = await tx.job.findFirst({
      where: {
        id: jobId,
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      select: { id: true },
    });
    if (!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");

    const worker = await tx.membership.findFirst({
      where: {
        id: membershipId,
        company_id: context.membership.company_id,
        status: "active",
      },
      select: { id: true },
    });
    if (!worker) throw new Error("Pracovník nemá aktivní členství v této firmě.");

    const existing = await tx.jobAssignment.findFirst({
      where: {
        company_id: context.membership.company_id,
        job_id: jobId,
        membership_id: membershipId,
        valid_to: null,
      },
      select: { id: true },
    });
    if (existing) throw new Error("Pracovník už je k této zakázce přiřazen.");

    const assignment = await tx.jobAssignment.create({
      data: {
        company_id: context.membership.company_id,
        job_id: jobId,
        membership_id: membershipId,
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.worker_assigned",
      entity: "job_assignment",
      entityId: assignment.id,
      data: { jobId, membershipId },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?workers=updated");
}

export async function endWorkerAssignment(formData: FormData) {
  const context = await requirePermission("jobs.assign_workers");
  const jobId = String(formData.get("job_id") ?? "");
  const assignmentId = String(formData.get("assignment_id") ?? "");
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(jobId) || !uuidPattern.test(assignmentId)) {
    throw new Error("Neplatný požadavek na odebrání pracovníka.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const job = await tx.job.findFirst({
      where: {
        id: jobId,
        company_id: context.membership.company_id,
        archived_at: null,
        ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
      },
      select: { id: true },
    });
    if (!job) throw new Error("Zakázka neexistuje nebo k ní nemáte přístup.");

    const assignment = await tx.jobAssignment.findFirst({
      where: {
        id: assignmentId,
        company_id: context.membership.company_id,
        job_id: jobId,
        valid_to: null,
      },
      select: { id: true, membership_id: true },
    });
    if (!assignment) throw new Error("Aktivní přiřazení už neexistuje.");

    const endedAt = new Date();
    const updated = await tx.jobAssignment.updateMany({
      where: {
        id: assignment.id,
        company_id: context.membership.company_id,
        valid_to: null,
      },
      data: { valid_to: endedAt },
    });
    if (updated.count !== 1) throw new Error("Přiřazení bylo mezitím změněno.");

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.worker_unassigned",
      entity: "job_assignment",
      entityId: assignment.id,
      data: { jobId, membershipId: assignment.membership_id, validTo: endedAt.toISOString() },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?workers=updated");
}
