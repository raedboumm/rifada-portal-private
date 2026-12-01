import "server-only";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { PrismaClient } from "@/generated/prisma/client";

// The MySQL pool reads `Date.now()` on every call, and Cache Components treats the clock inside a render
// as page I/O and aborts the render. The pool's clock is bookkeeping, not output, so every pool call runs
// outside the render's store: queries then behave as they did with Postgres (D-157). Next is pinned
// (D-001); re-check this internal import when upgrading it.
// Outside a Next server (tests, scripts) the store is a stand-in whose exit() throws; there is nothing to leave.
const outsideRender = <T>(call: () => Promise<T>): Promise<T> =>
  workUnitAsyncStorage.getStore() === undefined ? call() : workUnitAsyncStorage.exit(call);

/** Wraps the named methods of a driver object so they run outside the render. */
function detach<T extends object>(target: T, names: readonly (keyof T)[]): T {
  for (const name of names) {
    const method = target[name] as (...args: unknown[]) => Promise<unknown>;
    target[name] = ((...args: unknown[]) => outsideRender(() => method.apply(target, args))) as T[keyof T];
  }
  return target;
}

function mysqlAdapter(connectionString: string) {
  const factory = new PrismaMariaDb(connectionString);
  const connect = factory.connect.bind(factory);
  factory.connect = () =>
    outsideRender(async () => {
      const adapter = detach(await connect(), ["queryRaw", "executeRaw", "executeScript", "dispose"]);
      const startTransaction = adapter.startTransaction.bind(adapter);
      adapter.startTransaction = (level) =>
        outsideRender(async () => detach(await startTransaction(level), ["queryRaw", "executeRaw", "commit", "rollback"]));
      return adapter;
    });
  return factory;
}

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  // The services were written for READ COMMITTED (Postgres): a read after a lock or claim must see the
  // previous holder's commit, which MySQL's default REPEATABLE READ snapshot hides (D-157).
  return new PrismaClient({ adapter: mysqlAdapter(connectionString), transactionOptions: { isolationLevel: "ReadCommitted" } });
}

// Reuse one client across hot reloads in development, unless `prisma generate` has replaced the
// class: an old client rejects fields of the new schema until the server restarts (D-135).
const globalForDb = globalThis as unknown as { portalDb?: ReturnType<typeof createClient>; portalDbClass?: unknown };

if (globalForDb.portalDb && globalForDb.portalDbClass !== PrismaClient) {
  void globalForDb.portalDb.$disconnect();
  globalForDb.portalDb = undefined;
}

export const db = globalForDb.portalDb ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForDb.portalDb = db;
  globalForDb.portalDbClass = PrismaClient;
}

export type Db = typeof db;
