export type Row = Record<string, any>;
export interface DB {
  query(sql: string, args?: unknown[]): Promise<Row[]>;
  transaction<T>(f: (tx: DB) => Promise<T>): Promise<T>;
  close?(): Promise<void>;
}
export async function one(d: DB, q: string, a: unknown[] = []) {
  return (await d.query(q, a))[0] ?? null;
}
export async function ins(d: DB, t: string, o: Row) {
  if (
    !/^[a-z_][a-z0-9_]*$/.test(t) ||
    Object.keys(o).some((k) => !/^[a-z_][a-z0-9_]*$/.test(k))
  )
    throw Error("SQL_IDENTIFIER");
  const k = Object.keys(o);
  return one(
    d,
    `INSERT INTO "${t}" (${k.map((x) => '"' + x + '"')}) VALUES (${k.map((_, i) => "$" + (i + 1))}) RETURNING *`,
    Object.values(o),
  );
}
export function typedSQL(q: string) {
  const types = new Map<string, string>(),
    dates = new Set(["date", "start_date", "end_date"]),
    times = new Set([
      "created_at",
      "updated_at",
      "expires_at",
      "consumed_at",
      "revoked_at",
      "locked_until",
      "marked_at",
      "read_at",
      "sent_at",
      "next_attempt_at",
      "lease_until",
    ]);
  const set = (k: string, n: string) => {
    if (dates.has(k)) types.set(n, "date");
    if (times.has(k)) types.set(n, "timestamptz");
  };
  for (const m of q.matchAll(/\b([a-z_]+)"?\s*(?:=|>=|<=|>|<)\s*\$(\d+)\b/g))
    set(m[1], m[2]);
  const m =
    /INSERT INTO\s+"?[a-z_]+"?\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i.exec(q);
  if (m) {
    const k = m[1].split(",").map((s) => s.trim().replaceAll('"', ""));
    m[2].split(",").forEach((x, i) => {
      const n = /^\s*\$(\d+)\s*$/.exec(x);
      if (n) set(k[i], n[1]);
    });
  }
  return q.replace(/\$(\d+)\b(?!:)/g, (x, n) =>
    types.has(n) ? x + "::" + types.get(n) : x,
  );
}

export async function connectPostgres(url: string): Promise<DB> {
  if (!/^postgres(?:ql)?:/.test(url)) throw Error("DATABASE_NOT_CONFIGURED");
  const { PrismaClient } = await import("@prisma/client");
  const client = new PrismaClient({ log: [], datasourceUrl: url });
  const wrap = (connection: any): DB => ({
    async query(q, args = []) {
      const rows = await connection.$queryRawUnsafe(typedSQL(q), ...args);
      return rows.map((row: Row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            value instanceof Date
              ? key === "date" || key.endsWith("_date")
                ? value.toISOString().slice(0, 10)
                : value.toISOString()
              : typeof value === "bigint"
                ? Number(value)
                : value,
          ]),
        ),
      );
    },
    async transaction(fn) {
      if (connection !== client) return fn(wrap(connection));
      for (let attempt = 0; ; attempt++)
        try {
          return await client.$transaction((tx: any) => fn(wrap(tx)), {
            isolationLevel: "Serializable",
            timeout: 20000,
            maxWait: 5000,
          });
        } catch (error: any) {
          const retry =
            error.code === "P2034" ||
            (error.code === "P2010" &&
              ["40001", "40P01"].includes(error.meta?.code));
          if (!retry || attempt >= 3) throw error;
          await new Promise((resolve) =>
            setTimeout(resolve, 20 * (attempt + 1)),
          );
        }
    },
    async close() {
      await client.$disconnect();
    },
  });
  try {
    await client.$connect();
    return wrap(client);
  } catch (error) {
    await client.$disconnect().catch(() => {});
    throw error;
  }
}
let cache: Promise<DB> | undefined;
export function database(): Promise<DB> {
  if (!cache)
    cache = connectPostgres(process.env.DATABASE_URL ?? "").catch((error) => {
      cache = undefined;
      throw error;
    });
  return cache;
}
