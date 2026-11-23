import { z } from "zod";
import { type DB, one, database } from "./db";
import * as s from "./security";
import {account} from "./account";
import { auth, ok } from "./auth";
import {localCabinets,clearLocalCabinets,type LocalCabinetsSettings} from "./local-cabinets";
import { admin } from "./admin";
import {management} from "./management";
import { business } from "./business";
import { qr } from "./qr";
import { files, storage, scan, type Storage, type Scanner } from "./files";
export function createApp(
  d: DB,
  c: s.Config,
  deps: { storage?: Storage; scan?: Scanner; log?: (v: unknown) => void; localCabinets?:LocalCabinetsSettings } = {},
) {
  const st = deps.storage ?? storage(),
    av = deps.scan ?? scan;
  return async (r: Request) => {
    const requestId = s.id();
    let out: Response;
    try {
      if (new URL(r.url).origin !== c.origin)
        s.fail(403, "HOST", "Недопустимый адрес приложения.");
      const url = new URL(r.url);
      if (url.pathname.length > 1000 || url.search.length > 2000)
        s.fail(414, "URI", "Слишком длинный адрес.");
      if (!url.pathname.startsWith("/api/v1/"))
        s.fail(404, "NOT_FOUND", "Маршрут не найден.");
      let p: string[];
      try {
        p = url.pathname.slice(8).split("/").map(decodeURIComponent);
      } catch {
        s.fail(400, "PATH", "Некорректный адрес.");
      }
      if (
        p!.some(
          (x) => !x || x === "." || x === ".." || !/^[A-Za-z0-9_.-]+$/.test(x),
        )
      )
        s.fail(400, "PATH", "Некорректный адрес.");
      if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(r.method))
        s.fail(405, "METHOD", "Метод не поддерживается.");
      await s.limit(d, c, "api|" + s.ip(c, r), 600, 60);
      if (r.method !== "GET") s.protect(c, r);
      const u = await s.user(d, c, r);
      let response = await localCabinets(d,c,r,p!,u,deps.localCabinets) ?? await account(d,c,r,p!,u,deps.localCabinets) ?? await auth(d, c, r, p!, u);
      if(response?.ok && r.method==='POST' && ['auth/login','auth/logout'].includes(p!.join('/')))await clearLocalCabinets(d,c,r,response,deps.localCabinets);
      if (!response) {
        if (p![0] === "health" && r.method === "GET") {
          await one(d, "SELECT 1 AS ready");
          response = ok({ status: "ok" });
        } else {
          if (!u) s.fail(401, "UNAUTHENTICATED", "Войдите в аккаунт.");
          response =
            (await management(d,c,r,p!,u)) ||
            (await admin(d, c, r, p!, u)) ||
            (await business(d, c, r, p!, u)) ||
            (await qr(d, c, r, p!, u)) ||
            (await files(d, c, r, p!, u, st, av));
        }
      }
      if (!response) s.fail(404, "NOT_FOUND", "Маршрут не найден.");
      out = response!;
    } catch (e: any) {
      let status = 500,
        code = "INTERNAL_ERROR",
        message = "Ошибка сервера. Передайте номер запроса администратору.";
      if (e instanceof s.Fault) {
        status = e.status;
        code = e.code;
        message = e.message;
      } else if (e instanceof z.ZodError) {
        status = 422;
        code = "VALIDATION";
        message = "Проверьте поля формы.";
      } else if (
        [
          "P2002",
          "P2003",
          "23505",
          "23503",
          "23514",
          "SQLITE_CONSTRAINT_UNIQUE",
          "SQLITE_CONSTRAINT_FOREIGNKEY",
          "SQLITE_CONSTRAINT_CHECK",
          "SQLITE_CONSTRAINT_PRIMARYKEY",
        ].includes(e.code) ||
        (e.code === "P2010" &&
          ["23505", "23503", "23514"].includes(e.meta?.code))
      ) {
        status = 409;
        code = "DATA_CONFLICT";
        message = "Конфликт данных или связей. Обновите страницу.";
      } else if (e.code === "P2034") {
        status = 409;
        code = "CONCURRENT_CHANGE";
        message = "Повторите запрос после обновления данных.";
      } else if (
        ["P1001", "P1002", "P1008", "P1017", "ECONNREFUSED"].includes(e.code)
      ) {
        status = 503;
        code = "DATABASE_UNAVAILABLE";
        message = "База данных недоступна.";
      }
      if (status >= 500)
        (deps.log ?? console.error)({ requestId, code, status });
      out = Response.json({ error: { code, message } }, { status });
      if (status === 429) out.headers.set("Retry-After", "60");
    }
    const h = out.headers;
    h.set("Cache-Control", "no-store, private");
    h.set("X-Content-Type-Options", "nosniff");
    h.set("X-Frame-Options", "DENY");
    h.set("Referrer-Policy", "no-referrer");
    h.set("X-Request-Id", requestId);
    if (c.production) h.set("Strict-Transport-Security", "max-age=31536000");
    return out;
  };
}
let app: Promise<ReturnType<typeof createApp>> | undefined;
export async function handle(r: Request) {
  try {
    app ??= database().then((d) => createApp(d, s.config()));
    return (await app)(r);
  } catch {
    app = undefined;
    return Response.json(
      {
        error: {
          code: "BACKEND_NOT_CONFIGURED",
          message: "Проверьте подключение к БД и секреты сервера.",
        },
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
