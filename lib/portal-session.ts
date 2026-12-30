import { headers } from "next/headers";
import { auth } from "./auth";

export async function requirePortalUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) throw new Error("Pro přístup do zákaznického portálu se nejprve přihlaste.");
  if (!session.user.emailVerified) throw new Error("Pro zákaznický portál je nutné ověřit e-mailovou adresu.");
  return session.user;
}
