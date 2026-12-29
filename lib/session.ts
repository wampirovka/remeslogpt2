import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";
import { withContext } from "./db";

export async function requireUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  return session.user;
}

// Cookie říká jen, kterou firmu uživatel chce. Členství se ověřuje při každém požadavku.
export async function requireMembership() {
  const user = await requireUser();
  const companyId = (await cookies()).get("company")?.value;
  if (!companyId || !/^[0-9a-f-]{36}$/i.test(companyId)) redirect("/companies");
  const membership = await withContext(user.id, companyId, (tx) =>
    tx.membership.findFirst({
      where: { company_id: companyId, user_id: user.id, status: "active" },
      include: { company: true, role: true },
    }),
  );
  if (!membership) redirect("/companies");
  const permissions = await withContext(user.id, companyId, (tx) =>
    tx.rolePermission.findMany({ where: { company_id: companyId, role_id: membership.role_id } }),
  );
  return { user, membership, permissions: new Set(permissions.map((p) => p.permission_code)) };
}
