import { z } from "zod";
import { type DB, type Row, one, ins } from "./db";
import * as s from "./security";
import { ok } from "./auth";
import { base, fresh, mark } from "./business";
import { render } from "./render";
export async function qr(
  d: DB,
  c: s.Config,
  r: Request,
  p: string[],
  u: Row,
): Promise<Response | null> {
  const path = p.join("/"),
    m = r.method;
  if (
    p[0] === "practice-bases" &&
    p.length >= 3 &&
    ["zone", "qr"].includes(p[2])
  ) {
    const key = s.ID.parse(p[1]),
      b = await base(d, u, key),
      v = await one(d, "SELECT * FROM location_zones WHERE base_id=$1", [key]);
    if (!v) s.fail(409, "ZONE_MISSING", "Зона не инициализирована.");
    const zone = (x: Row) => ({
      baseId: key,
      latitude: x.latitude,
      longitude: x.longitude,
      radiusMeters: x.radius_meters,
      version: x.version,
      configured: x.latitude !== null && x.longitude !== null,
    });
    if (p[2] === "zone" && p.length === 3 && m === "GET") return ok(zone(v));
    if (p[2] === "zone" && p.length === 3 && m === "PUT") {
      const body = await s.body(
        r,
        z
          .object({
            latitude: z.number().finite().min(-90).max(90),
            longitude: z.number().finite().min(-180).max(180),
            radiusMeters: z.number().int().min(20).max(2000),
            expectedVersion: s.VER,
            reason: s.REASON,
          })
          .strict(),
      );
      await d.transaction(async (tx) => {
        const a = await fresh(tx, c, r);
        await base(tx, a, key);
        const old = await one(
          tx,
          "SELECT * FROM location_zones WHERE base_id=$1",
          [key],
        );
        s.version(old!.version, body.expectedVersion);
        await tx.query(
          "UPDATE location_zones SET latitude=$1,longitude=$2,radius_meters=$3,version=version+1,updated_at=$4 WHERE base_id=$5 AND version=$6 RETURNING id",
          [
            body.latitude,
            body.longitude,
            body.radiusMeters,
            s.now(c),
            key,
            body.expectedVersion,
          ],
        );
        await ins(tx, "zone_changes", {
          id: s.id(),
          institution_id: b.institution_id,
          base_id: key,
          actor_id: a.id,
          old_value: JSON.stringify(zone(old!)),
          new_value: JSON.stringify(body),
          reason: body.reason,
          created_at: s.now(c),
        });
        await s.audit(tx, c, a, "ZONE_CHANGED", "base", key, {
          from: zone(old!),
          to: {
            latitude: body.latitude,
            longitude: body.longitude,
            radiusMeters: body.radiusMeters,
          },
          reason: body.reason,
        }, b.institution_id);
        for (const admin of await tx.query(
          "SELECT id FROM users WHERE institution_id=$1 AND role='ADMIN' AND active=true",
          [b.institution_id],
        ))
          await ins(tx, "notifications", {
            id: s.id(),
            institution_id: b.institution_id,
            user_id: admin.id,
            title: "Изменена геозона",
            message: b.name + ": " + body.radiusMeters + " м. " + body.reason,
            read_at: null,
            created_at: s.now(c),
          });
      });
      return ok();
    }
    if (p[2] === "qr" && p.length === 3 && m === "GET")
      return ok({
        baseId: key,
        baseName: b.name,
        zoneConfigured: v.latitude !== null,
        radiusMeters: v.latitude === null ? null : v.radius_meters,
        zoneVersion: v.latitude === null ? null : v.version,
      });
    if (p[2] === "qr" && p[3] === "rotate" && p.length === 4 && m === "POST") {
      s.role(u, "ADMIN");
      const body = await s.body(
        r,
        z
          .object({
            expectedVersion: s.VER,
            confirmReprint: z.literal(true),
            reason: s.REASON,
          })
          .strict(),
      );
      await d.transaction(async (tx) => {
        const a = await fresh(tx, c, r);
        s.role(a, "ADMIN");
        const current = await base(tx, a, key);
        s.version(current.version, body.expectedVersion);
        await tx.query(
          "UPDATE qr_credentials SET revoked_at=$1 WHERE base_id=$2 AND revoked_at IS NULL RETURNING id",
          [s.now(c), key],
        );
        const raw = s.token();
        await ins(tx, "qr_credentials", {
          id: s.id(),
          institution_id: b.institution_id,
          base_id: key,
          token_hash: s.sha(raw),
          encrypted_token: s.seal(c, raw),
          revoked_at: null,
          created_at: s.now(c),
        });
        await tx.query(
          "UPDATE practice_bases SET version=version+1 WHERE id=$1 AND version=$2 RETURNING id",
          [key, body.expectedVersion],
        );
        await s.audit(tx, c, a, "QR_ROTATED_REPRINT_REQUIRED", "base", key, {
          reason: body.reason,
        }, b.institution_id);
      });
      return ok();
    }
    if (
      p[2] === "qr" &&
      p.length === 4 &&
      ["image", "pdf"].includes(p[3]) &&
      m === "GET"
    ) {
      await s.limit(d, c, "qr-export|" + u.id, 30, 60);
      if (v.latitude === null)
        s.fail(409, "ZONE_NOT_CONFIGURED", "Настройте зону.");
      const credential = await one(
        d,
        "SELECT * FROM qr_credentials WHERE base_id=$1 AND revoked_at IS NULL",
        [key],
      );
      if (!credential) s.fail(409, "QR_REVOKED", "Код недоступен.");
      const payload = `PRAKTIKA:v1:${key}:${s.unseal(c, credential.encrypted_token)}`,
        format = p[3] === "image" ? "png" : "pdf",
        data = await render({ kind: "qr", format, payload, name: b.name });
      await d.transaction((tx) =>
        s.audit(tx, c, u, "QR_DOWNLOADED", "base", key, { format }, b.institution_id),
      );
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": format === "png" ? "image/png" : "application/pdf",
          "Content-Disposition":
            format === "png"
              ? 'inline; filename="qr.png"'
              : 'attachment; filename="praktika-qr-a4.pdf"',
        },
      });
    }
  }
  if (path === "attendance/qr/check-in" && m === "POST") {
    s.role(u, "STUDENT");
    await s.limit(d, c, "check-in|" + u.id, 20, 60);
    const key = s.ID.parse(r.headers.get("idempotency-key")),
      b = await s.body(
        r,
        z
          .object({
            qrPayload: z.string().max(200),
            latitude: z.number().finite().min(-90).max(90),
            longitude: z.number().finite().min(-180).max(180),
            accuracyMeters: z.number().finite().positive().max(10000),
            capturedAt: z.iso.datetime(),
          })
          .strict(),
      ),
      hash = s.sha(JSON.stringify(b));
    return ok(
      await d.transaction(async (tx) => {
        const a = await fresh(tx, c, r);
        s.role(a, "STUDENT");
        const old = await one(
          tx,
          "SELECT * FROM idempotency WHERE user_id=$1 AND key=$2 AND expires_at>$3",
          [a.id, key, s.now(c)],
        );
        if (old) {
          if (!s.equal(old.request_hash, hash))
            s.fail(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Ключ относится к другому запросу.",
            );
          return JSON.parse(old.response);
        }
        await tx.query(
          "DELETE FROM idempotency WHERE user_id=$1 AND key=$2 AND expires_at<=$3 RETURNING id",
          [a.id, key, s.now(c)],
        );
        const parts = /^PRAKTIKA:v1:([a-f0-9-]{36}):([A-Za-z0-9_-]{43})$/.exec(
          b.qrPayload,
        );
        if (!parts || !s.ID.safeParse(parts[1]).success)
          s.fail(422, "INVALID_QR", "Недействительный код.");
        const credential = await one(
          tx,
          "SELECT q.id FROM qr_credentials q JOIN practice_bases b ON b.id=q.base_id WHERE q.base_id=$1 AND q.token_hash=$2 AND q.revoked_at IS NULL AND b.archived=false AND b.institution_id=$3",
          [parts[1], s.sha(parts[2]), a.institution_id],
        );
        if (!credential)
          s.fail(
            422,
            "INVALID_QR",
            "Код отозван или не относится к учреждению.",
          );
        const date = s.today(c),
          ps = await tx.query(
            "SELECT * FROM practices WHERE student_id=$1 AND institution_id=$2 AND base_id=$3 AND status='ACTIVE' AND start_date<=$4 AND end_date>=$4",
            [a.id, a.institution_id, parts[1], date],
          );
        if (ps.length !== 1)
          s.fail(
            403,
            "NO_PRACTICE",
            "Нет однозначного действующего назначения.",
          );
        const pp = ps[0];
        if (
          !pp.employer_id ||
          !(await one(
            tx,
            "SELECT u.id FROM users u JOIN employer_assignments e ON e.employer_id=u.id JOIN employer_institutions ei ON ei.employer_id=u.id AND ei.institution_id=e.institution_id WHERE u.id=$1 AND u.active=true AND u.role='EMPLOYER' AND e.base_id=$2 AND e.institution_id=$3",
            [pp.employer_id, pp.base_id, pp.institution_id],
          )) ||
          !(await one(
            tx,
            "SELECT id FROM users WHERE id=$1 AND active=true AND role='MASTER'",
            [pp.master_id],
          ))
        )
          s.fail(
            409,
            "ASSIGNMENT_INCOMPLETE",
            "Назначение мастера или наставника недоступно.",
          );
        const zone = await one(
          tx,
          "SELECT * FROM location_zones WHERE base_id=$1",
          [pp.base_id],
        );
        if (!zone || zone.latitude === null || zone.longitude === null)
          s.fail(409, "ZONE_NOT_CONFIGURED", "Зона не настроена.");
        const day = await one(
          tx,
          "SELECT * FROM calendar_days WHERE institution_id=$1 AND date=$2 AND (group_id=$3 OR group_id IS NULL) ORDER BY (group_id IS NULL) LIMIT 1",
          [a.institution_id, date, pp.group_id],
        );
        if (!day?.is_working)
          s.fail(409, "NON_WORKING_DAY", "Самоотметка недоступна в этот день.");
        const age = c.now().getTime() - Date.parse(b.capturedAt);
        if (age < -10000 || age > 60000)
          s.fail(422, "GPS_STALE", "Обновите координаты.");
        if (b.accuracyMeters > 100)
          s.fail(422, "GPS_ACCURACY", "Недостаточная точность.");
        const distance = s.distance(
          b.latitude,
          b.longitude,
          zone.latitude,
          zone.longitude,
        );
        if (distance + b.accuracyMeters > zone.radius_meters)
          s.fail(
            422,
            distance - b.accuracyMeters > zone.radius_meters
              ? "OUTSIDE_ZONE"
              : "GPS_UNCERTAIN",
            "Нахождение внутри зоны не подтверждено.",
          );
        const record = await one(
          tx,
          "SELECT * FROM attendance WHERE practice_id=$1 AND date=$2",
          [pp.id, date],
        );
        if (record && record.status !== "PRESENT")
          s.fail(409, "MANUAL_CONFLICT", "Обратитесь к наставнику.");
        if (!record)
          await mark(
            tx,
            c,
            a,
            pp,
            date,
            "PRESENT",
            0,
            "Разовая проверка QR",
            "QR",
            {
              zoneVersion: zone.version,
              distance: Math.round(distance),
              accuracy: Math.ceil(b.accuracyMeters),
            },
          );
        await ins(tx, "idempotency", {
          id: s.id(),
          user_id: a.id,
          key,
          request_hash: hash,
          response: JSON.stringify({ ok: true }),
          expires_at: s.after(c, 86400000),
        });
        return { ok: true };
      }),
    );
  }
  return null;
}
