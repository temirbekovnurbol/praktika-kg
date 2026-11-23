import { z } from "zod";
import net from "node:net";
import { type DB, type Row, one, ins } from "./db";
import * as s from "./security";
import { ok, invite } from "./auth";
import { practice, allPractices, stats, fresh } from "./business";
import { render } from "./render";
export interface Storage {
  put(k: string, b: Buffer, m: string): Promise<void>;
  get(k: string): Promise<Buffer>;
  remove(k: string): Promise<void>;
}
export type Scanner = (b: Buffer) => Promise<void>;
export function storage(): Storage {
  const client = async () => {
    if (
      !process.env.S3_BUCKET ||
      !process.env.S3_ACCESS_KEY ||
      !process.env.S3_SECRET_KEY
    )
      throw new s.Fault(
        503,
        "STORAGE_NOT_CONFIGURED",
        "Хранилище не настроено.",
      );
    const sdk = await import("@aws-sdk/client-s3");
    if (
      process.env.APP_ENV === "production" &&
      process.env.S3_ENDPOINT &&
      !process.env.S3_ENDPOINT.startsWith("https://") &&
      process.env.ALLOW_PRIVATE_S3_HTTP !== "true"
    )
      throw Error("S3_TLS_REQUIRED");
    return {
      sdk,
      bucket: process.env.S3_BUCKET,
      client: new sdk.S3Client({
        region: process.env.S3_REGION ?? "us-east-1",
        endpoint: process.env.S3_ENDPOINT,
        forcePathStyle: !!process.env.S3_ENDPOINT,
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY!,
          secretAccessKey: process.env.S3_SECRET_KEY!,
        },
        requestHandler: { connectionTimeout: 5000, requestTimeout: 10000 },
      }),
    };
  };
  return {
    async put(k, b, m) {
      const x = await client();
      await x.client.send(
        new x.sdk.PutObjectCommand({
          Bucket: x.bucket,
          Key: k,
          Body: b,
          ContentType: m,
          ContentDisposition: "attachment",
          CacheControl: "private, no-store",
        }),
      );
    },
    async get(k) {
      const x = await client(),
        o = await x.client.send(
          new x.sdk.GetObjectCommand({ Bucket: x.bucket, Key: k }),
        );
      if (!o.Body || !o.ContentLength || o.ContentLength > 10485760)
        throw Error("INVALID_OBJECT");
      return Buffer.from(await o.Body.transformToByteArray());
    },
    async remove(k) {
      const x = await client();
      await x.client.send(
        new x.sdk.DeleteObjectCommand({ Bucket: x.bucket, Key: k }),
      );
    },
  };
}
export const scan: Scanner = async (b) => {
  if (!process.env.CLAMAV_HOST)
    throw new s.Fault(
      503,
      "SCANNER_NOT_CONFIGURED",
      "Проверка файлов недоступна.",
    );
  await new Promise<void>((ok, no) => {
    const sock = net.createConnection({
      host: process.env.CLAMAV_HOST!,
      port: Number(process.env.CLAMAV_PORT ?? 3310),
    });
    let out = "";
    const timer = setTimeout(() => {
      sock.destroy();
      no(new s.Fault(503, "SCAN_TIMEOUT", "Сканер не ответил."));
    }, 10000);
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < b.length; i += 65536) {
        const chunk = b.subarray(i, i + 65536),
          n = Buffer.alloc(4);
        n.writeUInt32BE(chunk.length);
        sock.write(n);
        sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
    sock.on("data", (x) => {
      out += x.toString();
      if (out.length > 4096) sock.destroy();
    });
    sock.on("error", () => {
      clearTimeout(timer);
      no(new s.Fault(503, "SCANNER_UNAVAILABLE", "Сканер недоступен."));
    });
    sock.on("close", () => {
      clearTimeout(timer);
      /stream: OK\0?$/.test(out)
        ? ok()
        : no(
            new s.Fault(
              out.includes("FOUND") ? 422 : 503,
              "SCAN_FAILED",
              "Файл не прошёл проверку безопасности.",
            ),
          );
    });
  });
};
async function multipart(r: Request) {
  const b = await s.bytes(r, 11 * 1024 * 1024);
  let f;
  try {
    f = await new Request(r.url, {
      method: "POST",
      headers: { "content-type": r.headers.get("content-type") ?? "" },
      body: new Uint8Array(b),
    }).formData();
  } catch {
    s.fail(400, "MULTIPART", "Некорректная форма.");
  }
  const file = f!.get("file");
  if (!(file instanceof File) || file.size === 0 || file.size > 10485760)
    s.fail(422, "FILE_SIZE", "Ожидается файл до 10 МБ.");
  return { form: f!, file, b: Buffer.from(await file.arrayBuffer()) };
}
async function clean(b: Buffer, mime: string) {
  if (mime === "application/pdf") {
    const text = b.toString("latin1");
    if (
      !text.startsWith("%PDF-") ||
      !text.slice(-2048).includes("%%EOF") ||
      /\/(JS|JavaScript|OpenAction|Launch|EmbeddedFile|AA)\b/i.test(text)
    )
      s.fail(
        422,
        "UNSAFE_PDF",
        "PDF повреждён или содержит активное содержимое.",
      );
    return b;
  }
  if (!["image/png", "image/jpeg"].includes(mime))
    s.fail(422, "FILE_TYPE", "Разрешены PDF, JPG и PNG.");
  if (
    (mime === "image/png" &&
      !b
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    (mime === "image/jpeg" && !(b[0] === 255 && b[1] === 216 && b[2] === 255))
  )
    s.fail(422, "FILE_CONTENT", "Содержимое не соответствует MIME.");
  try {
    const { default: sharp } = await import("sharp");
    const im = sharp(b, {
      limitInputPixels: 25000000,
      animated: false,
      failOn: "error",
    }).rotate();
    return await (
      mime === "image/png" ? im.png() : im.jpeg({ quality: 90 })
    ).toBuffer();
  } catch {
    s.fail(422, "INVALID_IMAGE", "Изображение повреждено.");
  }
}
async function doc(d: DB, u: Row, key: string) {
  s.role(u, "ADMIN", "MASTER", "STUDENT");
  const v = await one(
    d,
    "SELECT * FROM documents WHERE id=$1 AND institution_id=$2 AND status='AVAILABLE'",
    [key, u.institution_id],
  );
  if (!v) s.fail(404, "NOT_FOUND", "Документ не найден.");
  if (v.category === "CONSENT" && u.role !== "ADMIN")
    s.fail(404, "NOT_FOUND", "Документ не найден.");
  if (v.practice_id) await practice(d, u, v.practice_id);
  return v;
}
export async function files(
  d: DB,
  c: s.Config,
  r: Request,
  p: string[],
  u: Row,
  store: Storage,
  av: Scanner,
): Promise<Response | null> {
  const path = p.join("/"),
    m = r.method;
  if (path === "documents" && m === "GET") {
    s.role(u, "ADMIN", "MASTER", "STUDENT");
    const allowed = new Set((await allPractices(d, u)).map((x) => x.id)),
      rows = (
        await d.query(
          "SELECT id,title,practice_id,created_at,version,category,mime FROM documents WHERE institution_id=$1 AND status='AVAILABLE' ORDER BY created_at DESC LIMIT 5000",
          [u.institution_id],
        )
      ).filter(
        (x) =>
          (u.role === "ADMIN" || x.category !== "CONSENT") &&
          (!x.practice_id || allowed.has(x.practice_id)),
      );
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.title,
        values:{mime:x.mime,category:x.category,practiceId:x.practice_id},
        subtitle: x.created_at,
        version: x.version,
      })),
      total: rows.length,
    });
  }
  if (path === "documents" && m === "POST") {
    s.role(u, "ADMIN");
    await s.limit(d, c, "upload|" + u.id, 20, 3600);
    const v = await multipart(r),
      title = s.NAME.parse(v.form.get("title")),
      category = z
        .enum(["MATERIAL", "PRACTICE", "CONSENT"])
        .parse(v.form.get("category") ?? "MATERIAL"),
      audience = z
        .enum(["INSTITUTION", "PRACTICE"])
        .parse(v.form.get("audience")),
      pid =
        audience === "PRACTICE" ? s.ID.parse(v.form.get("practiceId")) : null;
    if (category === "CONSENT" && !pid)
      s.fail(422, "CONSENT_SCOPE", "Согласие привязывается к практике.");
    if (audience === "INSTITUTION") s.role(u, "ADMIN");
    if (pid) await practice(d, u, pid);
    await av(v.b);
    const b = await clean(v.b, v.file.type);
    if (b.length > 10485760)
      s.fail(413, "FILE_SIZE", "Файл после обработки превышает 10 МБ.");
    const key = s.id(),
      object = u.institution_id + "/" + key;
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      if (audience === "INSTITUTION") s.role(a, "ADMIN");
      if (pid) await practice(tx, a, pid);
      await ins(tx, "documents", {
        id: key,
        institution_id: a.institution_id,
        practice_id: pid,
        uploaded_by: a.id,
        title,
        category,
        object_key: object,
        mime: v.file.type,
        size_bytes: b.length,
        sha256: s.sha(b),
        status: "PENDING",
        version: 0,
        created_at: s.now(c),
      });
      await s.audit(tx, c, a, "DOCUMENT_PENDING", "document", key, {
        audience,
        practiceId: pid,
      });
    });
    try {
      await store.put(object, b, v.file.type);
      await d.transaction(async (tx) => {
        const a = await fresh(tx, c, r);
        s.role(a, "ADMIN");
        if (audience === "INSTITUTION") s.role(a, "ADMIN");
        if (pid) await practice(tx, a, pid);
        await tx.query(
          "UPDATE documents SET status='AVAILABLE',version=version+1 WHERE id=$1 AND status='PENDING' RETURNING id",
          [key],
        );
        await s.audit(tx, c, a, "DOCUMENT_AVAILABLE", "document", key);
      });
    } catch {
      await store.remove(object).catch(() => {});
      await d.transaction(async (tx) => {
        await tx.query(
          "UPDATE documents SET status='FAILED',version=version+1 WHERE id=$1 RETURNING id",
          [key],
        );
        await s.audit(tx, c, u, "DOCUMENT_UPLOAD_FAILED", "document", key);
      });
      s.fail(503, "STORAGE_WRITE", "Файл не опубликован. Повторите позже.");
    }
    return ok({ id: key });
  }
  if (
    p[0] === "documents" &&
    p.length === 3 &&
    p[2] === "download" &&
    m === "GET"
  ) {
    const v = await doc(d, u, s.ID.parse(p[1])),
      b = await store.get(v.object_key);
    if (b.length !== v.size_bytes || !s.equal(s.sha(b), v.sha256))
      s.fail(503, "INTEGRITY", "Целостность файла не подтверждена.");
    await d.transaction((tx) =>
      s.audit(tx, c, u, "DOCUMENT_DOWNLOADED", "document", v.id),
    );
    const ext =
      v.mime === "application/pdf"
        ? "pdf"
        : v.mime === "image/png"
          ? "png"
          : "jpg";
    return new Response(new Uint8Array(b), {
      headers: {
        "Content-Type": v.mime,
        "Content-Disposition": `attachment; filename="document-${v.id}.${ext}"`,
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  }
  if (p[0] === "documents" && p.length === 2 && m === "DELETE") {
    s.role(u, "ADMIN");
    const key = s.ID.parse(p[1]),
      b = await s.body(
        r,
        z.object({ expectedVersion: s.VER, reason: s.REASON }).strict(),
      );
    const object = await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      const v = await doc(tx, a, key);
      s.version(v.version, b.expectedVersion);
      await tx.query(
        "UPDATE documents SET status='DELETED',version=version+1 WHERE id=$1 AND version=$2 RETURNING id",
        [key, b.expectedVersion],
      );
      await s.audit(tx, c, a, "DOCUMENT_DELETED", "document", key, {
        reason: b.reason,
      });
      return v.object_key;
    });
    await store.remove(object).catch(() => {});
    return ok();
  }
  if (path === "reports" && m === "GET") {
    s.role(u, "ADMIN", "MASTER");
    return ok({
      items: [
        {
          id: "attendance",
          title: "Посещаемость и часы",
          subtitle: "Выгрузка: /api/v1/reports/attendance.xlsx или .pdf",
        },
      ],
      total: 1,
    });
  }
  if (
    p[0] === "reports" &&
    p.length === 2 &&
    /^attendance\.(xlsx|pdf)$/.test(p[1]) &&
    m === "GET"
  ) {
    s.role(u, "ADMIN", "MASTER");
    await s.limit(d, c, "report|" + u.id, 10, 60);
    const filter = new URL(r.url).searchParams.get("practiceId");
    if (filter) s.ID.parse(filter);
    const ps = (await allPractices(d, u)).filter(
      (x) => !filter || x.id === filter,
    );
    if (ps.length > 500)
      s.fail(413, "REPORT_SIZE", "Уточните фильтр: максимум 500 практик.");
    const rows = [];
    for (const v of ps) {
      const x = await stats(d, v);
      rows.push([
        v.student_name,
        v.group_name,
        v.base_name,
        v.start_date,
        v.end_date,
        x.plannedHours,
        x.actualHours,
        x.progress === null ? "—" : Math.round(x.progress) + "%",
      ]);
    }
    const format = p[1].endsWith("xlsx") ? "xlsx" : "pdf",
      b = await render({
        kind: "report",
        format,
        headers: [
          "Студент",
          "Группа",
          "Место",
          "Начало",
          "Окончание",
          "План, ч",
          "Факт, ч",
          "Прогресс",
        ],
        rows,
      });
    await d.transaction((tx) =>
      s.audit(tx, c, u, "REPORT_DOWNLOADED", "report", "attendance", {
        format,
        count: rows.length,
      }),
    );
    return new Response(new Uint8Array(b), {
      headers: {
        "Content-Type":
          format === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="attendance.${format}"`,
      },
    });
  }
  if(path==='imports/students/template' && m==='GET'){
    s.role(u,'ADMIN');await s.limit(d,c,'import-template|'+u.id,10,60);
    const b=await render({kind:'report',format:'xlsx',headers:['email','fullName','groupId'],rows:[]});
    return new Response(new Uint8Array(b),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="students-template.xlsx"'}});
  }
  if (path === "imports/students/preview" && m === "POST") {
    s.role(u, "ADMIN");
    await s.limit(d, c, "import|" + u.id, 5, 3600);
    const f = await multipart(r);
    if (
      !f.file.name.toLowerCase().endsWith(".xlsx") ||
      f.b.length > 5 * 1024 * 1024
    )
      s.fail(422, "IMPORT_FILE", "Ожидается XLSX до 5 МБ.");
    await av(f.b);
    let rows: any;
    try {
      rows = z
        .array(
          z
            .object({ email: s.EMAIL, fullName: s.NAME, groupId: s.ID })
            .strict(),
        )
        .min(1)
        .max(500)
        .parse(
          JSON.parse(
            (
              await render({ kind: "import", bytes: f.b.toString("base64") })
            ).toString(),
          ),
        );
    } catch {
      s.fail(
        422,
        "IMPORT_ROWS",
        "Проверьте файл и колонки email, fullName, groupId.",
      );
    }
    if (new Set(rows.map((x: any) => x.email)).size !== rows.length)
      s.fail(422, "DUPLICATES", "Email повторяются.");
    const key = s.id();
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      for (const row of rows)
        if (
          (await one(tx, "SELECT id FROM users WHERE email=$1", [row.email])) ||
          !(await one(
            tx,
            "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false",
            [row.groupId, a.institution_id],
          ))
        )
          s.fail(
            409,
            "IMPORT_CONFLICT",
            "Есть существующие пользователи или недоступные группы.",
          );
      await ins(tx, "import_jobs", {
        id: key,
        institution_id: a.institution_id,
        created_by: a.id,
        encrypted_rows: s.seal(c, JSON.stringify(rows)),
        expires_at: s.after(c, 3600000),
        consumed_at: null,
        version: 0,
        created_at: s.now(c),
      });
      await s.audit(tx, c, a, "IMPORT_PREVIEW", "import", key, {
        count: rows.length,
      });
    });
    return ok({ id: key, expectedVersion: 0, rows });
  }
  if (path === "imports/students/confirm" && m === "POST") {
    s.role(u, "ADMIN");
    const b = await s.body(
      r,
      z
        .object({ id: s.ID, expectedVersion: s.VER, confirm: z.literal(true) })
        .strict(),
    );
    const count = await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      const v = await one(
        tx,
        "SELECT * FROM import_jobs WHERE id=$1 AND institution_id=$2 AND created_by=$3 AND expires_at>$4 AND consumed_at IS NULL",
        [b.id, a.institution_id, a.id, s.now(c)],
      );
      if (!v)
        s.fail(409, "IMPORT_EXPIRED", "Предпросмотр истёк или использован.");
      s.version(v.version, b.expectedVersion);
      const rows = JSON.parse(s.unseal(c, v.encrypted_rows));
      for (const row of rows)
        await invite(tx, c, a, {
          email: row.email,
          role: "STUDENT",
          groupId: row.groupId,
        });
      await tx.query(
        "UPDATE import_jobs SET consumed_at=$1,version=version+1 WHERE id=$2 AND version=$3 RETURNING id",
        [s.now(c), v.id, b.expectedVersion],
      );
      await s.audit(tx, c, a, "IMPORT_CONFIRMED", "import", v.id, {
        count: rows.length,
      });
      return rows.length;
    });
    return ok({ ok: true, count });
  }
  return null;
}
