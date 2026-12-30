"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";
import { recordAuditEvent } from "../../lib/audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createWorkLog(formData: FormData) {
  const context = await requirePermission("jobs.worklog.create");
  const jobId = String(formData.get("job_id") ?? "");
  const startedValue = String(formData.get("started_at") ?? "");
  const endedValue = String(formData.get("ended_at") ?? "");
  const breakMinutes = Number(formData.get("break_minutes") ?? 0);
  const descriptionValue = String(formData.get("description") ?? "").trim();

  if (!UUID.test(jobId)) throw new Error("Neplatná zakázka.");
  const startedOffset = Number(formData.get("started_timezone_offset") ?? 0);
  const endedOffset = Number(formData.get("ended_timezone_offset") ?? 0);
  const localDatePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  const validOffset = (value: number) => Number.isInteger(value) && value >= -840 && value <= 840;
  if (!validOffset(startedOffset) || !validOffset(endedOffset) ||
      !localDatePattern.test(startedValue) || !localDatePattern.test(endedValue)) {
    throw new Error("Vyplňte platný začátek a konec práce.");
  }
  const toUtcDate = (value: string, offsetMinutes: number) => {
    const sign = offsetMinutes >= 0 ? "-" : "+";
    const absolute = Math.abs(offsetMinutes);
    const offset = `${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
    return new Date(`${value}:00${offset}`);
  };
  const startedAt = toUtcDate(startedValue, startedOffset);
  const endedAt = toUtcDate(endedValue, endedOffset);
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime())) {
    throw new Error("Vyplňte platný začátek a konec práce.");
  }
  const durationMinutes = Math.floor((endedAt.getTime() - startedAt.getTime()) / 60000);
  if (durationMinutes <= 0 || durationMinutes > 24 * 60) throw new Error("Pracovní výkaz musí trvat déle než 0 a nejvýše 24 hodin.");
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes >= durationMinutes) {
    throw new Error("Přestávka musí být nezáporná a kratší než celková doba.");
  }
  if (startedAt.getTime() > Date.now() + 5 * 60 * 1000 || endedAt.getTime() > Date.now() + 5 * 60 * 1000) {
    throw new Error("Pracovní výkaz nemůže končit v budoucnosti.");
  }
  if (descriptionValue.length > 2000) throw new Error("Popis může mít nejvýše 2 000 znaků.");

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

    const id = randomUUID();
    await tx.workLog.create({
      data: {
        id,
        company_id: context.membership.company_id,
        job_id: jobId,
        membership_id: context.membership.id,
        started_at: startedAt,
        ended_at: endedAt,
        break_minutes: breakMinutes,
        description: descriptionValue || null,
        status: "submitted",
      },
    });
    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: "job.work_log_submitted",
      entity: "work_log",
      entityId: id,
      data: { jobId, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(), breakMinutes },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?worklog=submitted");
}

export async function reviewWorkLog(formData: FormData) {
  const context = await requirePermission("jobs.worklog.review");
  const jobId = String(formData.get("job_id") ?? "");
  const workLogId = String(formData.get("work_log_id") ?? "");
  const version = Number(formData.get("version"));
  const decision = String(formData.get("decision") ?? "");

  if (!UUID.test(jobId) || !UUID.test(workLogId) || !Number.isInteger(version) || version < 1) {
    throw new Error("Neplatný pracovní výkaz.");
  }
  if (decision !== "approved" && decision !== "rejected") throw new Error("Neplatné rozhodnutí.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const log = await tx.workLog.findFirst({
      where: {
        id: workLogId,
        company_id: context.membership.company_id,
        job_id: jobId,
        voided_at: null,
        status: "submitted",
        version,
        job: {
          archived_at: null,
          ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
        },
      },
      select: { id: true, status: true, version: true, membership_id: true, started_at: true, ended_at: true, break_minutes: true },
    });
    if (!log) throw new Error("Výkaz už byl zpracován, změněn nebo k němu nemáte přístup.");

    const netMinutes = Math.round((log.ended_at.getTime() - log.started_at.getTime()) / 60000) - log.break_minutes;
    let hourlyRateCzk: string | null = null;
    let laborCostCzk: string | null = null;
    const calculatedAt = decision === "approved" ? new Date() : null;
    if (decision === "approved") {
      const memberRate = await tx.laborCostRate.findFirst({
        where: {
          company_id: context.membership.company_id,
          membership_id: log.membership_id,
          effective_from: { lte: log.started_at },
        },
        orderBy: { effective_from: "desc" },
        select: { hourly_rate_czk: true },
      });
      const companyRate = memberRate ? null : await tx.laborCostRate.findFirst({
        where: {
          company_id: context.membership.company_id,
          membership_id: null,
          effective_from: { lte: log.started_at },
        },
        orderBy: { effective_from: "desc" },
        select: { hourly_rate_czk: true },
      });
      const selectedRate = memberRate?.hourly_rate_czk ?? companyRate?.hourly_rate_czk ?? null;
      if (selectedRate !== null) {
        hourlyRateCzk = selectedRate.toFixed(2);
        const [whole, fraction] = hourlyRateCzk.split(".");
        const hourlyCents = BigInt(whole) * BigInt(100) + BigInt(fraction);
        const totalCents = (hourlyCents * BigInt(netMinutes) + BigInt(30)) / BigInt(60);
        laborCostCzk = `${totalCents / BigInt(100)}.${String(totalCents % BigInt(100)).padStart(2, "0")}`;
      }
    }

    const updated = await tx.workLog.updateMany({
      where: {
        id: workLogId,
        company_id: context.membership.company_id,
        job_id: jobId,
        status: "submitted",
        version,
        voided_at: null,
      },
      data: {
        status: decision,
        version: { increment: 1 },
        ...(decision === "approved" ? {
          net_minutes_snapshot: netMinutes,
          hourly_rate_snapshot_czk: hourlyRateCzk,
          labor_cost_snapshot_czk: laborCostCzk,
          cost_calculated_at: calculatedAt,
        } : {}),
      },
    });
    if (updated.count !== 1) throw new Error("Výkaz mezitím změnil někdo jiný.");

    await recordAuditEvent(tx, {
      companyId: context.membership.company_id,
      userId: context.user.id,
      action: decision === "approved" ? "job.work_log_approved" : "job.work_log_rejected",
      entity: "work_log",
      entityId: workLogId,
      data: { jobId, membershipId: log.membership_id, previousVersion: version, ...(decision === "approved" ? { netMinutes, hourlyRateCzk, laborCostCzk } : {}) },
    });
  });

  revalidatePath("/jobs/" + jobId);
  redirect("/jobs/" + jobId + "?worklog=" + decision);
}
