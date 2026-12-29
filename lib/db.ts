import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "../generated/client";

export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.APP_DATABASE_URL }) });

// Každý dotaz na firemní data musí jít přes tuto funkci, jinak RLS nevrátí nic.
export function withContext<T>(userId: string, companyId: string | null, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true), set_config('app.company_id', ${companyId ?? ""}, true)`;
    return fn(tx);
  });
}
