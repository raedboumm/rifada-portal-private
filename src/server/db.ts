import "server-only";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { connection } from "next/server";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Waits for a real request before touching the database. While a page is prerendered this never
 * resolves, so the page's data stays request-time and no query runs at build time (D-157).
 */
async function atRequestTime(): Promise<void> {
  let pending: Promise<void>;
  try {
    pending = connection();
  } catch {
    return; // Not rendering (scripts, tests, the proxy, after()): nothing to protect.
  }
  await pending;
}

// The MySQL pool reads `Date.now()` as soon as it is called, which Cache Components refuses during
// prerendering; every call that reaches the pool waits for the request first.
function mysqlAdapter(connectionString: string) {
  const factory = new PrismaMariaDb(connectionString);
  const connect = factory.connect.bind(factory);
  factory.connect = async () => {
    await atRequestTime();
    const adapter = await connect();
    const { queryRaw, executeRaw, executeScript, startTransaction } = adapter;
    adapter.queryRaw = async (q) => (await atRequestTime(), queryRaw.call(adapter, q));
    adapter.executeRaw = async (q) => (await atRequestTime(), executeRaw.call(adapter, q));
    adapter.executeScript = async (s) => (await atRequestTime(), executeScript.call(adapter, s));
    adapter.startTransaction = async (l) => (await atRequestTime(), startTransaction.call(adapter, l));
    return adapter;
  };
  return factory;
}

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: mysqlAdapter(connectionString) });
}

// Reuse one client across hot reloads in development, unless `prisma generate` has replaced the
// class: an old client rejects fields of the new schema until the server restarts (D-135).
const globalForDb = globalThis as unknown as { rifadaDb?: ReturnType<typeof createClient>; rifadaDbClass?: unknown };

if (globalForDb.rifadaDb && globalForDb.rifadaDbClass !== PrismaClient) {
  void globalForDb.rifadaDb.$disconnect();
  globalForDb.rifadaDb = undefined;
}

export const db = globalForDb.rifadaDb ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForDb.rifadaDb = db;
  globalForDb.rifadaDbClass = PrismaClient;
}

export type Db = typeof db;
