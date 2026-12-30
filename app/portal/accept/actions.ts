"use server";

import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { db } from "../../../lib/db";
import { requirePortalUser } from "../../../lib/portal-session";

export async function redeemCustomerPortalInvite(formData: FormData) {
  const user = await requirePortalUser();
  const token = String(formData.get("token") ?? "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new Error("Pozvánka není platná.");
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${user.id}, true), set_config('app.company_id', '', true)`;
    await tx.$queryRaw`SELECT portal_redeem_access_token(${tokenHash}::char(64))`;
  });
  redirect("/portal?joined=1");
}
