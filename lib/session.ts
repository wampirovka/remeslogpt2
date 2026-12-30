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
  const permissionSet = new Set(permissions.map((p) => p.permission_code));
  // OWNER a ADMIN mají plná oprávnění pouze v rámci ověřené aktivní firmy.
  if (membership.role.system_key === "OWNER" || membership.role.system_key === "ADMIN") {
    permissionSet.add("*");
  }
  return { user, membership, permissions: permissionSet };
}


export class AuthorizationError extends Error {
  readonly status = 403;
  constructor() {
    super("FORBIDDEN");
    this.name = "AuthorizationError";
  }
}

const OWNER_ONLY_PERMISSIONS = new Set([
  "company.transfer_ownership",
  "company.delete",
  "company.close_permanently",
  "company.remove_last_owner",
]);

export async function requirePermission(permission: string) {
  const context = await requireMembership();
  const roleKey = context.membership.role.system_key;

  // Wildcard OWNER/ADMIN nesmí obejít operace vyhrazené výhradně vlastníkovi.
  if (OWNER_ONLY_PERMISSIONS.has(permission) && roleKey !== "OWNER") {
    throw new AuthorizationError();
  }
  if (!context.permissions.has("*") && !context.permissions.has(permission)) {
    throw new AuthorizationError();
  }
  return context;
}

export async function requireAnyPermission(required: string[]) {
  const context = await requireMembership();
  const roleKey = context.membership.role.system_key;
  const hasAllowedPermission = required.some((permission) => {
    if (OWNER_ONLY_PERMISSIONS.has(permission) && roleKey !== "OWNER") return false;
    return context.permissions.has("*") || context.permissions.has(permission);
  });
  if (!hasAllowedPermission) {
    throw new AuthorizationError();
  }
  return context;
}

export async function requireOwnerOrAdmin() {
  const context = await requireMembership();
  const roleKey = context.membership.role.system_key;
  if (roleKey !== "OWNER" && roleKey !== "ADMIN") {
    throw new AuthorizationError();
  }
  return context;
}

export async function requireOwner() {
  const context = await requireMembership();
  if (context.membership.role.system_key !== "OWNER") {
    throw new AuthorizationError();
  }
  return context;
}
