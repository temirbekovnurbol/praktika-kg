import { z } from "zod";
import { randomInt } from "node:crypto";
import { type DB, type Row, one, ins } from "./db";
import * as s from "./security";
import {addEmployerInstitution} from "./employers";
export const ok = (data: unknown = { ok: true }) => Response.json({ data });
export async function mail(d: DB, c: s.Config, to: string, payload: Row) {
  await ins(d, "email_outbox", {
    id: s.id(),
    recipient: to,
    encrypted_payload: s.seal(c, JSON.stringify(payload)),
    attempts: 0,
    next_attempt_at: s.now(c),
    sent_at: null,
    last_error: null,
    lease_until: null,
    created_at: s.now(c),
  });
}
export async function invite(
  d: DB,
  c: s.Config,
  u: Row,
  b: { email: string; role: string; institutionId?: string; groupId?: string },
) {
  s.role(u, "ADMIN", "SUPERADMIN");
  const institution =
    u.role === "SUPERADMIN" ? b.institutionId : u.institution_id;
  if (
    !institution ||
    (u.role === "SUPERADMIN" && b.role !== "ADMIN") ||
    (u.role === "ADMIN" && ["ADMIN", "SUPERADMIN"].includes(b.role))
  )
    s.fail(403, "INVITE_ROLE", "Нельзя выдать эту роль.");
  const i = await one(
    d,
    "SELECT * FROM institutions WHERE id=$1 AND active=true",
    [institution],
  );
  if (!i) s.fail(404, "NOT_FOUND", "Учреждение не найдено.");
  if (
    b.groupId &&
    (b.role !== "STUDENT" ||
      !(await one(
        d,
        "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false",
        [b.groupId, institution],
      )))
  )
    s.fail(422, "INVALID_GROUP", "Проверьте группу.");
  const existing=await one(d,"SELECT id,role,active FROM users WHERE email=$1",[b.email]);
  if(existing && (b.role!=='EMPLOYER'||existing.role!=='EMPLOYER'||!existing.active))s.fail(409,'EMAIL_EXISTS','Адрес уже используется.');
  if(existing && await one(d,'SELECT id FROM employer_institutions WHERE employer_id=$1 AND institution_id=$2',[existing.id,institution]))s.fail(409,'ALREADY_CONNECTED','Работодатель уже связан с учреждением.');
  await d.query(
    "UPDATE invitations SET revoked_at=$1 WHERE email=$2 AND institution_id=$3 AND consumed_at IS NULL AND revoked_at IS NULL RETURNING id",
    [s.now(c), b.email, institution],
  );
  await d.query(
    "DELETE FROM email_outbox WHERE recipient=$1 AND sent_at IS NULL",
    [b.email],
  );
  const raw = s.token(),
    id = s.id(),
    expires = s.after(c, 48 * 3600000);
  await ins(d, "invitations", {
    id,
    institution_id: institution,
    email: b.email,
    role: b.role,
    group_id: b.groupId ?? null,
    token_hash: s.sha(raw),
    created_by: u.id,
    expires_at: expires,
    consumed_at: null,
    revoked_at: null,
    created_at: s.now(c),
  });
  await mail(d, c, b.email, {
    kind: "invitation",
    institutionName: i.name,
    url: c.origin + "/register?token=" + raw,
    expiresAt: expires,
  });
  await s.audit(
    d,
    c,
    u,
    "INVITATION_CREATED",
    "invitation",
    id,
    { role: b.role },
    institution,
  );
  return { id, expiresAt: expires };
}
export async function auth(
  d: DB,
  c: s.Config,
  r: Request,
  p: string[],
  u: Row | null,
): Promise<Response | null> {
  const path = p.join("/"),
    m = r.method;
  if (path === "auth/csrf" && m === "GET") {
    const co = s.cookies(r),
      n = s.names(c),
      seed = /^[A-Za-z0-9_-]{43}$/.test(co[n.csrf] ?? "")
        ? co[n.csrf]
        : s.token(),
      out = ok({ csrfToken: s.csrf(c, seed, co[n.sid] ?? "") });
    out.headers.append("Set-Cookie", s.cookie(c, n.csrf, seed, 7200));
    return out;
  }
  if (path === "auth/session" && m === "GET") {
    if (!u) s.fail(401, "UNAUTHENTICATED", "Войдите в аккаунт.");
    return ok(s.session(u));
  }
  if (path === "auth/login" && m === "POST") {
    const b = await s.body(
      r,
      z
        .object({
          email: s.EMAIL,
          password: z.string().min(1).max(200),
          rememberMe: z.boolean().default(false),
        })
        .strict(),
    );
    await s.limit(d, c, "login-ip|" + s.ip(c, r), 40, 900);
    await s.limit(d, c, "login-email|" + b.email, 5, 900);
    const v = await one(
        d,
        "SELECT u.*,i.name AS institution_name,i.active AS institution_active FROM users u LEFT JOIN institutions i ON i.id=u.institution_id WHERE email=$1",
        [b.email],
      ),
      valid = v
        ? await s.verify(b.password, v.password_hash)
        : await s.dummyVerify(b.password);
    if (
      !v ||
      !valid ||
      !v.active ||
      (v.institution_id && !v.institution_active)
    )
      s.fail(401, "CREDENTIALS", "Неверный email или пароль.");
    const raw = s.token(),
      hours = ["ADMIN", "SUPERADMIN"].includes(v.role)
        ? 12
        : b.rememberMe
          ? 720
          : 12,
      expires = s.after(c, hours * 3600000);
    await d.transaction(async (tx) => {
      const fresh = await one(
        tx,
        "SELECT u.*,i.active AS institution_active FROM users u LEFT JOIN institutions i ON i.id=u.institution_id WHERE u.id=$1",
        [v.id],
      );
      if (
        !fresh?.active ||
        (fresh.institution_id && !fresh.institution_active) ||
        fresh.password_hash !== v.password_hash ||
        fresh.session_version !== v.session_version
      )
        s.fail(401, "CREDENTIALS", "Неверный email или пароль.");
      await ins(tx, "sessions", {
        id: s.id(),
        user_id: v.id,
        token_hash: s.sha(raw),
        session_version: v.session_version,
        expires_at: expires,
        created_at: s.now(c),
      });
      await s.audit(tx, c, v, "LOGIN", "user", v.id);
    });
    const out = ok(s.session({ ...v, expires_at: expires }));
    out.headers.append(
      "Set-Cookie",
      s.cookie(c, s.names(c).sid, raw, hours * 3600),
    );
    return out;
  }
  if (path === "auth/logout" && m === "POST") {
    const raw = s.cookies(r)[s.names(c).sid];
    if (raw)
      await d.transaction(async (tx) => {
        await tx.query(
          "DELETE FROM sessions WHERE token_hash=$1 RETURNING id",
          [s.sha(raw)],
        );
        if (u) await s.audit(tx, c, u, "LOGOUT", "user", u.id);
      });
    const out = ok();
    out.headers.append("Set-Cookie", s.cookie(c, s.names(c).sid, "", 0));
    out.headers.append("Set-Cookie", s.cookie(c, s.names(c).csrf, "", 0));
    return out;
  }
  if (path === "auth/invitations/validate" && m === "GET") {
    await s.limit(d, c, "invite|" + s.ip(c, r), 100, 3600);
    const raw = new URL(r.url).searchParams.get("token") ?? "";
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw))
      s.fail(404, "INVALID_INVITATION", "Приглашение недействительно.");
    const v = await one(
      d,
      "SELECT v.*,i.name AS institution_name FROM invitations v JOIN institutions i ON i.id=v.institution_id WHERE token_hash=$1 AND expires_at>$2 AND consumed_at IS NULL AND revoked_at IS NULL AND i.active=true",
      [s.sha(raw), s.now(c)],
    );
    if (!v) s.fail(404, "INVALID_INVITATION", "Приглашение недействительно.");
    const existing=await one(d,'SELECT id FROM users WHERE email=$1',[v.email]);
    return ok({
      existingAccount:!!existing,
      email: v.email,
      role: v.role,
      institutionName: v.institution_name,
      expiresAt: v.expires_at,
    });
  }
  if (path === "auth/register" && m === "POST") {
    await s.limit(d, c, "register|" + s.ip(c, r), 15, 3600);
    const b = await s.body(
      r,
      z
        .object({
          invitationToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          fullName: s.NAME,
          password: s.PASSWORD,
        })
        .strict(),
    );
    if (
      !(await one(
        d,
        "SELECT id FROM invitations WHERE token_hash=$1 AND expires_at>$2 AND consumed_at IS NULL AND revoked_at IS NULL",
        [s.sha(b.invitationToken), s.now(c)],
      ))
    )
      s.fail(
        409,
        "INVALID_INVITATION",
        "Приглашение истекло или использовано.",
      );
    const h = await s.hash(b.password);
    await d.transaction(async (tx) => {
      const v = await one(
        tx,
        "SELECT v.* FROM invitations v JOIN institutions i ON i.id=v.institution_id WHERE token_hash=$1 AND expires_at>$2 AND consumed_at IS NULL AND revoked_at IS NULL AND i.active=true",
        [s.sha(b.invitationToken), s.now(c)],
      );
      if (!v)
        s.fail(
          409,
          "INVALID_INVITATION",
          "Приглашение истекло или использовано.",
        );

      const issuer = await one(
        tx,
        "SELECT * FROM users WHERE id=$1 AND active=true",
        [v.created_by],
      );
      if (
        !issuer ||
        !(
          (issuer.role === "SUPERADMIN" && v.role === "ADMIN") ||
          (issuer.role === "ADMIN" &&
            issuer.institution_id === v.institution_id &&
            !["ADMIN", "SUPERADMIN"].includes(v.role))
        )
      )
        s.fail(
          409,
          "INVALID_INVITATION",
          "Приглашение больше не действительно.",
        );
      if (
        v.group_id &&
        !(await one(
          tx,
          "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false",
          [v.group_id, v.institution_id],
        ))
      )
        s.fail(409, "INVALID_INVITATION", "Группа приглашения недоступна.");
      const existing=await one(tx,'SELECT * FROM users WHERE email=$1',[v.email]);
      if(existing && (v.role!=='EMPLOYER'||existing.role!=='EMPLOYER'||!existing.active||!await s.verify(b.password,existing.password_hash)))s.fail(403,'EXISTING_ACCOUNT','Для подключения учреждения введите текущий пароль работодателя.');
      if (
        !(
          await tx.query(
            "UPDATE invitations SET consumed_at=$1 WHERE id=$2 AND consumed_at IS NULL AND revoked_at IS NULL RETURNING id",
            [s.now(c), v.id],
          )
        ).length
      )
        s.fail(409, "INVITATION_USED", "Приглашение использовано.");
      const id = existing?.id ?? s.id();
      if(!existing)await ins(tx, "users", {
        id,
        institution_id: v.role==='EMPLOYER'?null:v.institution_id,
        group_id: v.group_id,
        name: b.fullName,
        email: v.email,
        role: v.role,
        password_hash: h,
        active: true,
        session_version: 0,
        version: 0,
        created_at: s.now(c),
        updated_at: s.now(c),
      });
      if(v.role==='EMPLOYER')await addEmployerInstitution(tx,c,id,v.institution_id);
      await s.audit(
        tx,
        c,
        null,
        existing?'EMPLOYER_INSTITUTION_ACCEPTED':"REGISTERED",
        "user",
        id,
        {},
        v.institution_id,
      );
    });
    return ok();
  }
  if (path === "auth/forgot-password" && m === "POST") {
    const b = await s.body(r, z.object({ email: s.EMAIL }).strict());
    await s.limit(d, c, "forgot-ip|" + s.ip(c, r), 20, 3600);
    if (!(await s.rate(d, c, "forgot-email|" + b.email, 3, 3600))) return ok();
    await d.transaction(async (tx) => {
      const v = await one(
        tx,
        "SELECT * FROM users WHERE email=$1 AND active=true",
        [b.email],
      );
      if (
        !v ||
        (await one(
          tx,
          "SELECT id FROM password_resets WHERE email=$1 AND locked_until>$2 LIMIT 1",
          [b.email, s.now(c)],
        ))
      )
        return;
      const prior = await one(
        tx,
        "SELECT attempts FROM password_resets WHERE email=$1 AND consumed_at IS NULL AND expires_at>$2 ORDER BY created_at DESC LIMIT 1",
        [b.email, s.now(c)],
      );
      await tx.query(
        "UPDATE password_resets SET consumed_at=$1 WHERE email=$2 AND consumed_at IS NULL RETURNING id",
        [s.now(c), b.email],
      );
      const id = s.id(),
        code = randomInt(0, 1000000).toString().padStart(6, "0");
      await ins(tx, "password_resets", {
        id,
        email: b.email,
        code_hash: s.mac(c, "reset|" + id + "|" + b.email + "|" + code),
        attempts: prior?.attempts ?? 0,
        locked_until: null,
        expires_at: s.after(c, 900000),
        consumed_at: null,
        created_at: s.now(c),
      });
      await mail(tx, c, b.email, {
        kind: "reset",
        code,
        expiresAt: s.after(c, 900000),
      });
      await s.audit(tx, c, v, "RESET_REQUESTED", "user", v.id);
    });
    return ok();
  }
  if (path === "auth/reset-password" && m === "POST") {
    const b = await s.body(
      r,
      z
        .object({
          email: s.EMAIL,
          code: z.string().regex(/^\d{6}$/),
          newPassword: s.PASSWORD,
        })
        .strict(),
    );
    await s.limit(d, c, "reset-ip|" + s.ip(c, r), 30, 1800);
    const check = async (tx: DB) => {
      const v = await one(
        tx,
        "SELECT * FROM password_resets WHERE email=$1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
        [b.email],
      );
      return v &&
        v.expires_at > s.now(c) &&
        (!v.locked_until || v.locked_until <= s.now(c))
        ? v
        : null;
    };
    const valid = await d.transaction(async (tx) => {
      const v = await check(tx);
      if (!v) return false;
      if (
        s.equal(
          v.code_hash,
          s.mac(c, "reset|" + v.id + "|" + b.email + "|" + b.code),
        )
      )
        return true;
      const n = Math.min(5, v.attempts + 1);
      await tx.query(
        "UPDATE password_resets SET attempts=$1,locked_until=$2 WHERE id=$3 RETURNING id",
        [n, n === 5 ? s.after(c, 1800000) : null, v.id],
      );
      return false;
    });
    if (!valid) s.fail(422, "RESET_INVALID", "Код недействителен или истёк.");
    const h = await s.hash(b.newPassword);
    await d.transaction(async (tx) => {
      const v = await check(tx);
      if (
        !v ||
        !s.equal(
          v.code_hash,
          s.mac(c, "reset|" + v.id + "|" + b.email + "|" + b.code),
        )
      )
        s.fail(422, "RESET_INVALID", "Код недействителен.");
      if (
        !(
          await tx.query(
            "UPDATE password_resets SET consumed_at=$1 WHERE id=$2 AND consumed_at IS NULL RETURNING id",
            [s.now(c), v.id],
          )
        ).length
      )
        s.fail(409, "RESET_USED", "Код уже использован.");
      const target = await one(
        tx,
        "UPDATE users SET password_hash=$1,session_version=session_version+1,version=version+1,updated_at=$2 WHERE email=$3 AND active=true RETURNING *",
        [h, s.now(c), b.email],
      );
      if (!target) s.fail(422, "RESET_INVALID", "Код недействителен.");
      await tx.query("DELETE FROM sessions WHERE user_id=$1 RETURNING id", [
        target.id,
      ]);
      await s.audit(tx, c, target, "PASSWORD_CHANGED", "user", target.id);
    });
    return ok();
  }
  if (path === "invitations" && m === "POST") {
    if (!u) s.fail(401, "UNAUTHENTICATED", "Войдите.");
    const b = await s.body(
      r,
      z
        .object({
          email: s.EMAIL,
          role: z.enum(["ADMIN", "MASTER", "EMPLOYER", "STUDENT"]),
          institutionId: s.ID.optional(),
          groupId: s.ID.optional(),
        })
        .strict(),
    );
    return ok(
      await d.transaction(async (tx) => {
        const fresh = await s.user(tx, c, r);
        if (!fresh) s.fail(401, "UNAUTHENTICATED", "Войдите.");
        return invite(tx, c, fresh, b);
      }),
    );
  }
  if (p[0] === "invitations" && p.length === 2 && m === "DELETE") {
    if (!u) s.fail(401, "UNAUTHENTICATED", "Войдите.");
    s.role(u, "ADMIN", "SUPERADMIN");
    const key = s.ID.parse(p[1]);
    await d.transaction(async (tx) => {
      const current = await s.user(tx, c, r);
      if (!current) s.fail(401, "UNAUTHENTICATED", "Войдите.");
      s.role(current, "ADMIN", "SUPERADMIN");
      u = current;
      const v = await one(tx, "SELECT * FROM invitations WHERE id=$1", [key]);
      if (!v || (u.role === "ADMIN" && v.institution_id !== u.institution_id))
        s.fail(404, "NOT_FOUND", "Не найдено.");
      await tx.query(
        "UPDATE invitations SET revoked_at=$1 WHERE id=$2 RETURNING id",
        [s.now(c), key],
      );
      await s.audit(
        tx,
        c,
        u,
        "INVITATION_REVOKED",
        "invitation",
        key,
        {},
        v.institution_id,
      );
    });
    return ok();
  }
  return null;
}
