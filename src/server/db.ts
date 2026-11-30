import "server-only";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { setImmediate as nextTask } from "node:timers/promises";
import { PrismaClient } from "@/generated/prisma/client";

// The MySQL pool reads `Date.now()` as soon as it is called, which Cache Components refuses during
// prerendering. Starting each pool call in a later task makes the read request-time (D-157).
function mysqlAdapter(connectionString: string) {
  const factory = new PrismaMariaDb(connectionString);
  const connect = factory.connect.bind(factory);
  factory.connect = async () => {
    await nextTask();
    const adapter = await connect();
    const queryRaw = adapter.queryRaw.bind(adapter);
    adapter.queryRaw = async (query) => {
      await nextTask();
      return queryRaw(query);
    };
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
