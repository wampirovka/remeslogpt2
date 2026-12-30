"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "../../../lib/db";
import { requirePortalUser } from "../../../lib/portal-session";

export async function submitCustomerOfferDecision(formData: FormData) {
  const user = await requirePortalUser();
  const offerId = String(formData.get("offer_id") ?? "");
  const versionId = String(formData.get("version_id") ?? "");
  const decision = String(formData.get("decision") ?? "");
  const comment = String(formData.get("comment") ?? "").trim();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(offerId) || !uuid.test(versionId) || !["accepted", "rejected"].includes(decision) || comment.length > 2000) {
    throw new Error("Neplatné rozhodnutí nabídky.");
  }

  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${user.id}, true), set_config('app.company_id', '', true)`;
    await tx.$queryRaw`SELECT portal_decide_offer(${offerId}::uuid, ${versionId}::uuid, ${decision}::"OfferDecisionType", ${comment || null}::varchar)`;
  });
  revalidatePath("/portal/offers/" + offerId);
  redirect("/portal/offers/" + offerId + "?decision=saved");
}
