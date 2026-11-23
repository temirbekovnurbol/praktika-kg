import { type DB, one } from "./db";
import * as s from "./security";
export async function deliverOnce(
  d: DB,
  c: s.Config,
  send?: (to: string, payload: any) => Promise<void>,
) {
  const job = await d.transaction(async (tx) => {
    const v = await one(
      tx,
      "SELECT * FROM email_outbox WHERE sent_at IS NULL AND next_attempt_at<=$1 AND (lease_until IS NULL OR lease_until<$1) AND attempts<10 ORDER BY created_at,id LIMIT 1",
      [s.now(c)],
    );
    if (!v) return null;
    return (
      await tx.query(
        "UPDATE email_outbox SET lease_until=$1 WHERE id=$2 AND (lease_until IS NULL OR lease_until<$3) RETURNING id",
        [s.after(c, 120000), v.id, s.now(c)],
      )
    ).length
      ? v
      : null;
  });
  if (!job) return false;
  try {
    const payload = JSON.parse(s.unseal(c, job.encrypted_payload));
    if (payload.expiresAt && payload.expiresAt <= s.now(c)) {
      await d.query(
        "UPDATE email_outbox SET sent_at=$1,encrypted_payload=$2,lease_until=NULL,last_error=$3 WHERE id=$4 RETURNING id",
        [s.now(c), "REDACTED_EXPIRED", "EXPIRED", job.id],
      );
      return true;
    }
    if (send) await send(job.recipient, payload);
    else {
      if (!process.env.SMTP_HOST || !process.env.MAIL_FROM)
        throw Error("SMTP_NOT_CONFIGURED");
      const { default: nodemailer } = await import("nodemailer");
      const t = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === "true",
        requireTLS: c.production,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
          : undefined,
        connectionTimeout: 8000,
        socketTimeout: 12000,
        tls: { rejectUnauthorized: true },
      });
      try {
        await t.sendMail({
          from: process.env.MAIL_FROM,
          to: job.recipient,
          subject:
            payload.kind === "reset"
              ? "Восстановление PRAKTIKA.KG"
              : "Приглашение PRAKTIKA.KG",
          text:
            payload.kind === "reset"
              ? `Код: ${payload.code}\nДействует 15 минут. Никому не передавайте код.`
              : `${payload.institutionName}\n${payload.url}\nПриглашение действует 48 часов.`,
          disableFileAccess: true,
          disableUrlAccess: true,
        });
      } finally {
        t.close();
      }
    }
    await d.query(
      "UPDATE email_outbox SET sent_at=$1,encrypted_payload=$2,lease_until=NULL,last_error=NULL WHERE id=$3 RETURNING id",
      [s.now(c), "REDACTED_AFTER_DELIVERY", job.id],
    );
  } catch {
    await d.query(
      "UPDATE email_outbox SET attempts=attempts+1,next_attempt_at=$1,lease_until=NULL,last_error=$2 WHERE id=$3 RETURNING id",
      [
        s.after(c, Math.min(3600000, 30000 * 2 ** job.attempts)),
        "DELIVERY_FAILED",
        job.id,
      ],
    );
  }
  return true;
}
export async function cleanup(d: DB, c: s.Config) {
  for (const table of ["sessions", "rate_limits", "idempotency"])
    await d.query(`DELETE FROM ${table} WHERE expires_at<$1 RETURNING id`, [
      s.now(c),
    ]);
  await d.query(
    "DELETE FROM password_resets WHERE expires_at<$1 AND (locked_until IS NULL OR locked_until<$1) RETURNING id",
    [s.now(c)],
  );
  await d.query(
    "DELETE FROM email_outbox WHERE sent_at IS NOT NULL AND sent_at<$1 RETURNING id",
    [s.after(c, -7 * 86400000)],
  );
}
