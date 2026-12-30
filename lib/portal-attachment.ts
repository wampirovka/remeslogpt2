import { db } from "./db";

export type PortalAttachmentPayload = {
  company_id: string;
  storage_key: string;
  mime_type: string;
  size_bytes: string;
  original_filename: string | null;
};

export async function getPortalAttachment(userId: string, attachmentId: string) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true), set_config('app.company_id', '', true)`;
    const rows = await tx.$queryRaw<Array<{payload:PortalAttachmentPayload|null}>>`SELECT portal_customer_attachment_payload(${attachmentId}::uuid) AS payload`;
    return rows[0]?.payload ?? null;
  });
}
