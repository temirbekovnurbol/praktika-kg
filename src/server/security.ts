import {
  randomBytes,
  randomUUID,
  createHash,
  createHmac,
  timingSafeEqual,
  scrypt,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { z } from "zod";
import { type DB, type Row, one, ins } from "./db";
export class Fault extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function fail(status: number, code: string, message: string): never {
  throw new Fault(status, code, message);
}
export const id = () => randomUUID(),
  token = () => randomBytes(32).toString("base64url"),
  sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
export type Config = {
  origin: string;
  secret: string;
  dataKey: string;
  production: boolean;
  trustProxy: boolean;
  now: () => Date;
};
export function config(): Config {
  const origin = process.env.APP_ORIGIN ?? "http://localhost:3000",
    secret = process.env.AUTH_SECRET ?? "",
    dataKey = process.env.DATA_ENCRYPTION_KEY ?? "",
    production =
      process.env.APP_ENV === "production" ||
      (process.env.NODE_ENV === "production" &&
        process.env.APP_ENV !== "development");
  if (
    !production &&
    process.env.NODE_ENV === "production" &&
    !["localhost", "127.0.0.1"].includes(new URL(origin).hostname)
  )
    throw Error("LOCAL_DEV_ORIGIN_ONLY");
  if (
    new URL(origin).origin !== origin ||
    (production && !origin.startsWith("https://")) ||
    secret.length < 43 ||
    new Set(secret).size < 16 ||
    !/^[a-f0-9]{64}$/i.test(dataKey)
  )
    throw Error("INVALID_SECURITY_CONFIGURATION");
  return {
    origin,
    secret,
    dataKey,
    production,
    trustProxy: process.env.TRUST_PROXY === "true",
    now: () => new Date(),
  };
}
export const now = (c: Config) => c.now().toISOString(),
  after = (c: Config, n: number) =>
    new Date(c.now().getTime() + n).toISOString(),
  mac = (c: Config, v: string) =>
    createHmac("sha256", c.secret).update(v).digest("base64url");
export function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function seal(c: Config, v: string) {
  const iv = randomBytes(12),
    x = createCipheriv("aes-256-gcm", Buffer.from(c.dataKey, "hex"), iv),
    b = Buffer.concat([x.update(v), x.final()]);
  return [iv, x.getAuthTag(), b].map((x) => x.toString("base64url")).join(".");
}
export function unseal(c: Config, v: string) {
  const [iv, tag, b] = v.split(".").map((x) => Buffer.from(x, "base64url")),
    x = createDecipheriv("aes-256-gcm", Buffer.from(c.dataKey, "hex"), iv);
  x.setAuthTag(tag);
  return Buffer.concat([x.update(b), x.final()]).toString();
}
export const ID = z.uuid(),
  VER = z.number().int().min(0).max(2147483646),
  DAY = z.iso.date(),
  EMAIL = z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((x) => x.toLowerCase()),
  PASSWORD = z
    .string()
    .min(12)
    .refine((x) => Buffer.byteLength(x) <= 72),
  NAME = z.string().trim().min(2).max(200),
  REASON = z.string().trim().min(10).max(1000);
let busy = 0;
async function derive(p: string, salt: Buffer) {
  if (busy >= 2) fail(429, "AUTH_BUSY", "Повторите попытку позже.");
  busy++;
  try {
    return await new Promise<Buffer>((ok, no) =>
      scrypt(
        p,
        salt,
        32,
        { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
        (e, b) => (e ? no(e) : ok(b)),
      ),
    );
  } finally {
    busy--;
  }
}
export async function hash(p: string) {
  PASSWORD.parse(p);
  const salt = randomBytes(16);
  return (
    "scrypt$131072$8$1$" +
    salt.toString("hex") +
    "$" +
    (await derive(p, salt)).toString("hex")
  );
}
export async function verify(p: string, h: string) {
  const v = h.split("$");
  if (
    v.length !== 6 ||
    v.slice(0, 4).join("$") !== "scrypt$131072$8$1" ||
    !/^[a-f0-9]{32}$/.test(v[4]) ||
    !/^[a-f0-9]{64}$/.test(v[5])
  )
    return false;
  return equal(
    (await derive(p, Buffer.from(v[4], "hex"))).toString("hex"),
    v[5],
  );
}
let dummy: Promise<string> | undefined;
export async function dummyVerify(p: string) {
  return verify(p, await (dummy ??= hash(token())));
}
export const today = (c: Config) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bishkek",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(c.now());
export const next = (d: string) =>
  new Date(Date.parse(d + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
export function days(a: string, b: string) {
  if (a > b) fail(422, "PERIOD", "Некорректный период.");
  const v = [];
  for (let d = a; d <= b; d = next(d)) {
    if (v.length >= 1100) fail(422, "PERIOD", "Слишком длинный период.");
    v.push(d);
  }
  return v;
}
export function names(c: Config) {
  return {
    sid: c.production ? "__Host-pk-session" : "pk-session",
    csrf: c.production ? "__Host-pk-csrf" : "pk-csrf",
  };
}
export function cookies(r: Request) {
  const o: Record<string, string> = {};
  for (const p of (r.headers.get("cookie") ?? "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0) {
      const k = p.slice(0, i).trim();
      if (k in o) fail(400, "COOKIE", "Обновите данные браузера.");
      o[k] = p.slice(i + 1).trim();
    }
  }
  return o;
}
export function cookie(c: Config, k: string, v: string, seconds: number) {
  return `${k}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${c.production ? "; Secure" : ""}`;
}
export function csrf(
  c: Config,
  seed: string,
  sid: string,
  stamp = Math.floor(c.now().getTime() / 1000).toString(),
) {
  return stamp + "." + mac(c, "csrf|" + seed + "|" + sid + "|" + stamp);
}
export function protect(c: Config, r: Request) {
  if (r.headers.get("origin") !== c.origin)
    fail(403, "ORIGIN", "Недопустимый источник запроса.");
  const co = cookies(r),
    n = names(c),
    value = r.headers.get("x-csrf-token") ?? "",
    [stamp] = value.split("."),
    age = c.now().getTime() / 1000 - Number(stamp);
  if (
    !/^\d{10}$/.test(stamp) ||
    !/^[A-Za-z0-9_-]{43}$/.test(co[n.csrf] ?? "") ||
    age < -30 ||
    age > 7200 ||
    !equal(value, csrf(c, co[n.csrf], co[n.sid] ?? "", stamp))
  )
    fail(403, "CSRF", "Обновите страницу и повторите запрос.");
}
export async function bytes(r: Request, max = 65536) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = r.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      fail(413, "BODY_TOO_LARGE", "Слишком большой запрос.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
export async function body<S extends z.ZodType>(
  r: Request,
  schema: S,
): Promise<z.output<S>> {
  if (
    r.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    fail(415, "CONTENT_TYPE", "Ожидается JSON.");
  let v;
  try {
    v = JSON.parse((await bytes(r)).toString());
  } catch (e) {
    if (e instanceof Fault) throw e;
    fail(400, "INVALID_JSON", "Некорректный JSON.");
  }
  return schema.parse(v) as z.output<S>;
}
export function role(u: Row, ...roles: string[]) {
  if (!roles.includes(u.role)) fail(403, "FORBIDDEN", "Недостаточно прав.");
}
export function version(a: number, b: number) {
  if (a !== b)
    fail(409, "VERSION_CONFLICT", "Данные уже изменились. Обновите страницу.");
}
export async function user(d: DB, c: Config, r: Request) {
  const raw = cookies(r)[names(c).sid];
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw ?? "")) return null;
  return one(
    d,
    "SELECT u.*,i.name AS institution_name,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN institutions i ON i.id=u.institution_id WHERE s.token_hash=$1 AND s.expires_at>$2 AND s.session_version=u.session_version AND u.active=true AND (u.institution_id IS NULL OR i.active=true)",
    [sha(raw), now(c)],
  );
}
export function session(u: Row) {
  return {
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      institutionId: u.institution_id,
      institutionName: u.institution_name ?? null,
    },
    expiresAt: u.expires_at,
  };
}
export async function audit(
  d: DB,
  c: Config,
  u: Row | null,
  action: string,
  type: string,
  key: string,
  details: Row = {},
  institution?: string | null,
) {
  await ins(d, "audit_logs", {
    id: id(),
    institution_id: institution ?? u?.institution_id ?? null,
    actor_id: u?.id ?? null,
    action,
    entity_type: type,
    entity_id: key,
    details: JSON.stringify(details),
    created_at: now(c),
  });
}
export async function rate(
  d: DB,
  c: Config,
  key: string,
  max: number,
  seconds: number,
) {
  const w = Math.floor(c.now().getTime() / 1000 / seconds);
  return d.transaction(async (tx) => {
    const a = await one(
      tx,
      'INSERT INTO rate_limits(id,key_hash,"window","count",expires_at) VALUES($1,$2,$3,1,$4) ON CONFLICT(key_hash,"window") DO UPDATE SET "count"=rate_limits."count"+1 RETURNING "count"',
      [
        id(),
        mac(c, "rate|" + key),
        w,
        new Date((w + 2) * seconds * 1000).toISOString(),
      ],
    );
    return a!.count <= max;
  });
}
export async function limit(
  d: DB,
  c: Config,
  k: string,
  max: number,
  seconds: number,
) {
  if (!(await rate(d, c, k, max, seconds)))
    fail(429, "RATE_LIMIT", "Слишком много запросов. Повторите позже.");
}
export const ip = (c: Config, r: Request) =>
  sha(
    c.trustProxy
      ? (r.headers.get("x-forwarded-for") ?? "unknown")
          .split(",")[0]
          .slice(0, 100)
      : "untrusted-network",
  );
export function distance(a: number, b: number, c: number, d: number) {
  const R = Math.PI / 180,
    v =
      Math.sin(((c - a) * R) / 2) ** 2 +
      Math.cos(a * R) * Math.cos(c * R) * Math.sin(((d - b) * R) / 2) ** 2;
  return (
    6371000 *
    2 *
    Math.atan2(Math.sqrt(Math.min(1, v)), Math.sqrt(Math.max(0, 1 - v)))
  );
}
