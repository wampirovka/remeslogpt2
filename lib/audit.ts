import type { Prisma } from "../generated/client";

export type AuditEvent = {
  companyId: string;
  userId: string;
  action: string;
  entity: string;
  entityId: string;
  data?: Prisma.InputJsonValue;
};

/**
 * Zapisuje auditní událost v transakci, která provádí doménovou změnu.
 * Volej pouze uvnitř withContext() a předej stejný tx objekt jako pro změnu.
 * Pokud selže audit, musí selhat i doménová transakce.
 */
export function recordAuditEvent(tx: Prisma.TransactionClient, event: AuditEvent) {
  return tx.auditLog.create({
    data: {
      company_id: event.companyId,
      user_id: event.userId,
      action: event.action,
      entity: event.entity,
      entity_id: event.entityId,
      ...(event.data === undefined ? {} : { data: event.data }),
    },
  });
}
