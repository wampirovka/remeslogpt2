"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requirePermission } from "../../lib/session";
import { withContext } from "../../lib/db";

export type PortalInviteState = {
  error?: string;
  inviteUrl?: string;
};

export async function createCustomerPortalInvite(
  _previousState: PortalInviteState,
  formData: FormData,
): Promise<PortalInviteState> {
  const context = await requirePermission("customers.portal.manage");
  const customerId = String(formData.get("customer_id") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(customerId)) return { error: "Neplatný zákazník." };
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Zadejte platnou e-mailovou adresu." };
  }

  const baseUrl = process.env.BETTER_AUTH_URL?.replace(/\/$/, "");
  if (!baseUrl) return { error: "Chybí nastavení veřejné adresy aplikace." };

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  try {
    await withContext(context.user.id, context.membership.company_id, async (tx) => {
      await tx.$queryRaw`SELECT portal_create_access_token(
        ${customerId}::uuid,
        ${email}::varchar,
        ${tokenHash}::char(64),
        ${expiresAt}::timestamptz
      )`;
    });
  } catch {
    return { error: "Pozvánku se nepodařilo vytvořit. Zkontrolujte zákazníka a oprávnění." };
  }

  return { inviteUrl: `${baseUrl}/portal/accept?token=${encodeURIComponent(token)}` };
}


export async function revokeCustomerPortalInvite(formData: FormData) {
  const context = await requirePermission("customers.portal.manage");
  const customerId = String(formData.get("customer_id") ?? "");
  const tokenId = String(formData.get("token_id") ?? "");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(customerId) || !uuid.test(tokenId)) throw new Error("Neplatná pozvánka.");

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.$queryRaw`SELECT portal_revoke_access_token(${tokenId}::uuid)`;
  });
  revalidatePath(`/customers/${customerId}`);
}


export async function setCustomerPortalIdentityStatus(formData: FormData) {
  const context = await requirePermission("customers.portal.manage");
  const customerId = String(formData.get("customer_id") ?? "");
  const identityId = String(formData.get("identity_id") ?? "");
  const status = String(formData.get("status") ?? "");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(customerId) || !uuid.test(identityId) || !["active", "disabled"].includes(status)) {
    throw new Error("Neplatná zákaznická identita.");
  }

  await withContext(context.user.id, context.membership.company_id, async (tx) => {
    await tx.$queryRaw`SELECT portal_set_identity_status(${identityId}::uuid, ${status}::"CustomerPortalIdentityStatus")`;
  });
  revalidatePath(`/customers/${customerId}`);
}
