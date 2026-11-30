import { db } from "@/server/db";

/** Empties every table in the test database (never the dev database; see vitest.config.ts). */
export async function resetDatabase() {
  if (!process.env.DATABASE_URL?.includes("_test")) throw new Error("Not a test database");
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`;
  // One connection for all statements, so the foreign-key switch applies to the truncates.
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of tables) await tx.$executeRawUnsafe(`TRUNCATE TABLE \`${t.name}\``);
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
  });
}

export { db };
