"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";
import { deleteLocalObject } from "../../lib/storage/local-filesystem";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createDiaryEntry(formData: FormData) {
  const context = await requirePermission("jobs.diary.create");
  const jobId = String(formData.get("job_id") ?? "");
  const text = String(formData.get("text") ?? "").trim();
  const occurredAtValue = String(formData.get("occurred_at") ?? "").trim();

  if (!UUID.test(jobId)) throw new Error("Neplatná zakázka.");
  if (!text || text.length > 10000) throw new Error("Zápis musí mít 1 až 10 000 znaků.");
  const occurredAt = occurredAtValue ? new Date(occurredAtValue) : new Date();
  if (Number.isNaN(occurredAt.getTime())) throw new Error("Neplatné datum zápisu.");
  if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000) throw new Error("Datum zápisu nemůže být v budoucnosti.");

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

    const entryId = randomUUID();
    await tx.diaryEntry.create({
      data: {
        id: entryId,
        company_id: context.membership.company_id,
        job_id: jobId,
        author_id: context.membership.id,
        occurred_at: occurredAt,
        diaryEntryRevisions: {
          create: {
            revision: 1,
            text,
            edited_by: context.membership.id,
          },
        },
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.diary_entry_created",
      entity: "diary_entry",
      entityId: entryId,
      data: { jobId, revision: 1, occurredAt: occurredAt.toISOString() },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?diary=created");
}

export async function reviseDiaryEntry(formData: FormData) {
  const context = await requirePermission("jobs.diary.edit");
  const entryId = String(formData.get("entry_id") ?? "");
  const jobId = String(formData.get("job_id") ?? "");
  const expectedRevision = Number(formData.get("revision") ?? 0);
  const text = String(formData.get("text") ?? "").trim();

  if (!UUID.test(entryId) || !UUID.test(jobId)) throw new Error("Neplatný zápis deníku.");
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw new Error("Neplatná verze zápisu.");
  if (!text || text.length > 10000) throw new Error("Zápis musí mít 1 až 10 000 znaků.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const entry = await tx.diaryEntry.findFirst({
      where: {
        id: entryId,
        company_id: context.membership.company_id,
        job_id: jobId,
        voided_at: null,
        job: {
          archived_at: null,
          ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
        },
      },
      select: { id: true },
    });
    if (!entry) throw new Error("Zápis neexistuje nebo k němu nemáte přístup.");

    const latest = await tx.diaryEntryRevision.findFirst({
      where: { company_id: context.membership.company_id, entry_id: entryId },
      orderBy: { revision: "desc" },
      select: { revision: true },
    });
    if (!latest || latest.revision !== expectedRevision) {
      throw new Error("Zápis mezitím změnil někdo jiný. Obnovte stránku a zkuste to znovu.");
    }

    const nextRevision = expectedRevision + 1;
    await tx.diaryEntryRevision.create({
      data: {
        company_id: context.membership.company_id,
        entry_id: entryId,
        revision: nextRevision,
        text,
        edited_by: context.membership.id,
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.diary_entry_revised",
      entity: "diary_entry",
      entityId: entryId,
      data: { jobId, revision: nextRevision },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?diary=updated");
}



export async function updateDiaryEntryVisibility(formData: FormData) {
  const context = await requirePermission("jobs.diary.edit");
  const entryId = String(formData.get("entry_id") ?? "");
  const jobId = String(formData.get("job_id") ?? "");
  const customerVisible = formData.get("customer_visible") === "on";
  if (!UUID.test(entryId) || !UUID.test(jobId)) throw new Error("Neplatný zápis deníku.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const entry = await tx.diaryEntry.findFirst({
      where: {
        id: entryId, company_id: context.membership.company_id, job_id: jobId,
        voided_at: null,
        job: {
          archived_at: null,
          ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
        },
      },
      select: { id: true, customer_visible: true },
    });
    if (!entry) throw new Error("Zápis neexistuje nebo k němu nemáte přístup.");
    if (entry.customer_visible === customerVisible) return;
    await tx.diaryEntry.update({
      where: { id: entryId },
      data: { customer_visible: customerVisible },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: customerVisible ? "job.diary_entry_published_to_customer" : "job.diary_entry_hidden_from_customer",
      entity: "diary_entry",
      entityId: entryId,
      data: { jobId, customerVisible },
    });
  });
  revalidatePath("/jobs/" + jobId);
  revalidatePath("/portal");
  redirect("/jobs/" + jobId + "?diary=visibility-updated");
}

export async function updateDiaryAttachment(formData: FormData) {
  const context = await requirePermission("jobs.diary.edit");
  const attachmentId = String(formData.get("attachment_id") ?? "");
  const jobId = String(formData.get("job_id") ?? "");
  const captionValue = String(formData.get("caption") ?? "").trim();
  const customerVisible = formData.get("customer_visible") === "on";
  const sortOrder = Number(formData.get("sort_order") ?? 0);

  if (!UUID.test(attachmentId) || !UUID.test(jobId)) throw new Error("Neplatná příloha.");
  if (captionValue.length > 500) throw new Error("Popisek může mít nejvýše 500 znaků.");
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) throw new Error("Neplatné pořadí přílohy.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const attachment = await tx.fileAttachment.findFirst({
      where: {
        id: attachmentId,
        company_id: context.membership.company_id,
        diary_entry: {
          job_id: jobId,
          voided_at: null,
          job: {
            archived_at: null,
            ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
          },
        },
      },
      select: { id: true, caption: true, customer_visible: true, sort_order: true },
    });
    if (!attachment) throw new Error("Příloha neexistuje nebo k ní nemáte přístup.");

    const caption = captionValue || null;
    await tx.fileAttachment.update({
      where: { id: attachmentId },
      data: { caption, customer_visible: customerVisible, sort_order: sortOrder },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.diary_file_metadata_updated",
      entity: "file_attachment",
      entityId: attachmentId,
      data: {
        jobId,
        captionChanged: attachment.caption !== caption,
        customerVisible: customerVisible,
        sortOrder,
      },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?diary=file-updated");
}

export async function removeDiaryAttachment(formData: FormData) {
  const context = await requirePermission("jobs.diary.edit");
  const attachmentId = String(formData.get("attachment_id") ?? "");
  const jobId = String(formData.get("job_id") ?? "");
  if (!UUID.test(attachmentId) || !UUID.test(jobId)) throw new Error("Neplatná příloha.");

  const result = await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const attachment = await tx.fileAttachment.findFirst({
      where: {
        id: attachmentId,
        company_id: context.membership.company_id,
        diary_entry: {
          job_id: jobId,
          voided_at: null,
          job: {
            archived_at: null,
            ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
          },
        },
      },
      include: { file: true },
    });
    if (!attachment) throw new Error("Příloha neexistuje nebo k ní nemáte přístup.");

    await tx.fileAttachment.delete({
      where: { id: attachmentId },
    });
    const remaining = await tx.fileAttachment.count({
      where: { company_id: context.membership.company_id, file_id: attachment.file_id },
    });

    let storageKey: string | null = null;
    if (remaining === 0 && attachment.file.status !== "deleted") {
      await tx.file.update({
        where: { company_id_id: { company_id: context.membership.company_id, id: attachment.file_id } },
        data: { status: "deleted", deleted_at: new Date() },
      });
      storageKey = attachment.file.storage_key;
    }

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.diary_file_detached",
      entity: "file_attachment",
      entityId: attachmentId,
      data: { jobId, fileId: attachment.file_id, physicalFileDeleted: storageKey !== null },
    });
    return { storageKey };
  });

  if (result.storageKey) {
    await deleteLocalObject(result.storageKey).catch(() => undefined);
  }
  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?diary=file-removed");
}
