import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { withContext } from "../../lib/db";
import { requireUser } from "../../lib/session";
import Logout from "../logout";

export const dynamic = "force-dynamic";

async function choose(form: FormData) {
  "use server";
  const user = await requireUser();
  const id = String(form.get("company"));
  const ok = await withContext(user.id, null, (tx) =>
    tx.membership.findFirst({ where: { user_id: user.id, company_id: id, status: "active" } }),
  );
  if (!ok) redirect("/companies");
  (await cookies()).set("company", id, { httpOnly: true, sameSite: "lax", secure: process.env.BETTER_AUTH_URL?.startsWith("https"), path: "/" });
  redirect("/");
}

export default async function Companies() {
  const user = await requireUser();
  const companies = await withContext(user.id, null, (tx) =>
    tx.company.findMany({ orderBy: { name: "asc" } }),
  );
  return (
    <main>
      <h1>Vyberte firmu</h1>
      <form action={choose}>
        {companies.map((c) => (
          <button key={c.id} name="company" value={c.id} style={{ display: "block", width: "100%", padding: 14, marginBottom: 10, fontSize: 16 }}>
            {c.name}
          </button>
        ))}
      </form>
      <Logout />
    </main>
  );
}
