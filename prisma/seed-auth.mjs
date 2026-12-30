// POUZE PRO VÝVOJ: demo účty. Spustit: node --env-file=.env prisma/seed-auth.mjs
import pg from "pg";
import { hashPassword } from "better-auth/crypto";

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const hash = await hashPassword("demo-heslo-123");
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const q = (sql, v) => c.query(`${sql} ON CONFLICT DO NOTHING`, v);
await c.query("BEGIN");
await q("INSERT INTO permissions(code,description) VALUES ('jobs.view_all','Vidět všechny zakázky')");
await q("INSERT INTO companies(id,name) VALUES ($1,'Druhá firma')", [id(10)]);
for (const [rid, company, name, systemKey] of [
  [11, 1, "Majitel", "OWNER"],
  [14, 1, "Administrátor", "ADMIN"],
  [12, 1, "Zaměstnanec", "EMPLOYEE"],
  [13, 10, "Zaměstnanec", "EMPLOYEE"],
]) {
  await q("INSERT INTO roles(id,company_id,name,system_key) VALUES ($1,$2,$3,$4)", [id(rid), id(company), name, systemKey]);
  await c.query("UPDATE roles SET system_key = $1 WHERE id = $2 AND company_id = $3 AND system_key IS NULL", [systemKey, id(rid), id(company)]);
}
await q("INSERT INTO role_permissions(company_id,role_id,permission_code) VALUES ($1,$2,'jobs.view_all')", [id(1), id(11)]);
for (const [uid, email, name] of [[20, "majitel@demo.cz", "Majitel Demo"], [21, "zamestnanec@demo.cz", "Zaměstnanec Demo"]]) {
  await q("INSERT INTO users(id,email,name) VALUES ($1,$2,$3)", [id(uid), email, name]);
  await q("INSERT INTO accounts(id,user_id,account_id,provider_id,password) VALUES ($1,$2,$2::uuid::text,'credential',$3)", [id(uid + 10), id(uid), hash]);
}
for (const [mid, company, user, role] of [[40, 1, 20, 11], [41, 10, 20, 13], [42, 1, 21, 12]])
  await q("INSERT INTO memberships(id,company_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [id(mid), id(company), id(user), id(role)]);
await q(`INSERT INTO jobs(id,company_id,job_number,title,customer_id,customer_snapshot) VALUES ($1,$2,'2027-002','Podkroví',$3,'{"name":"Novákovi"}')`, [id(50), id(1), id(2)]);
await q("INSERT INTO job_assignments(id,company_id,job_id,membership_id) VALUES ($1,$2,$3,$4)", [id(60), id(1), id(3), id(42)]);
await c.query("COMMIT");
await c.end();
console.log("Hotovo: majitel@demo.cz a zamestnanec@demo.cz, heslo demo-heslo-123");
