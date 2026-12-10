import { z } from "zod";
import { type DB, type Row, one, ins } from "./db";
import * as s from "./security";
import { ok } from "./auth";
export function scope(u: Row) {
  s.role(u, "ADMIN", "MASTER", "EMPLOYER", "STUDENT");
  if(u.role==='EMPLOYER')return {q:"p.employer_id=$1 AND EXISTS(SELECT 1 FROM employer_assignments ea JOIN employer_institutions ei ON ei.employer_id=ea.employer_id AND ei.institution_id=ea.institution_id JOIN institutions i ON i.id=ea.institution_id WHERE ea.base_id=p.base_id AND ea.institution_id=p.institution_id AND ea.employer_id=$1 AND i.active=true)",a:[u.id] as unknown[]};
  const a: unknown[] = [u.institution_id];
  let q = "p.institution_id=$1";
  if (u.role !== "ADMIN") {
    a.push(u.id);
    q +=
      u.role === "MASTER"
        ? " AND p.master_id=$2"
        : u.role === "STUDENT"
          ? " AND p.student_id=$2"
          : " AND p.employer_id=$2 AND EXISTS(SELECT 1 FROM employer_assignments ea WHERE ea.base_id=p.base_id AND ea.employer_id=$2)";
  }
  return { q, a };
}
export async function allPractices(d: DB, u: Row) {
  const { q, a } = scope(u);
  return d.query(
    "SELECT p.*,i.name AS institution_name,b.name AS base_name,g.name AS group_name,m.name AS master_name,st.name AS student_name FROM practices p JOIN institutions i ON i.id=p.institution_id JOIN practice_bases b ON b.id=p.base_id JOIN groups g ON g.id=p.group_id JOIN users m ON m.id=p.master_id JOIN users st ON st.id=p.student_id WHERE " +
      q +
      " ORDER BY p.start_date DESC,p.id LIMIT 5000",
    a,
  );
}
export async function practice(d: DB, u: Row, key: string) {
  const { q, a } = scope(u),
    v = await one(
      d,
      `SELECT p.* FROM practices p WHERE ${q} AND p.id=$${a.length + 1}`,
      [...a, key],
    );
  if (!v) s.fail(404, "NOT_FOUND", "Практика не найдена.");
  return v;
}
export async function base(d: DB, u: Row, key: string) {
  s.role(u, "ADMIN", "EMPLOYER");
  const b=await one(d,u.role==='EMPLOYER'?
  "SELECT b.* FROM practice_bases b JOIN institutions i ON i.id=b.institution_id WHERE b.id=$1 AND b.archived=false AND i.active=true AND EXISTS(SELECT 1 FROM employer_assignments e JOIN employer_institutions ei ON ei.employer_id=e.employer_id AND ei.institution_id=e.institution_id WHERE e.base_id=b.id AND e.institution_id=b.institution_id AND e.employer_id=$2)":
  "SELECT * FROM practice_bases WHERE id=$1 AND institution_id=$2 AND archived=false",[key,u.role==='EMPLOYER'?u.id:u.institution_id]);
  if(!b)s.fail(404,'NOT_FOUND','Место не найдено.');
  return b;
}
export async function stats(d: DB, p: Row) {
  const days = await d.query(
    "SELECT DISTINCT ON (date) * FROM calendar_days WHERE institution_id=$1 AND date>=$2 AND date<=$3 AND (group_id=$4 OR group_id IS NULL) ORDER BY date,(group_id IS NULL)",
    [p.institution_id, p.start_date, p.end_date, p.group_id],
  );
  if (days.length !== s.days(p.start_date, p.end_date).length)
    s.fail(
      409,
      "CALENDAR_INCOMPLETE",
      "Календарь практики заполнен не полностью.",
    );
  const present = new Set(
      (
        await d.query(
          "SELECT date FROM attendance WHERE practice_id=$1 AND status='PRESENT'",
          [p.id],
        )
      ).map((v) => v.date),
    ),
    planned = days.reduce(
      (a, x) => a + (x.is_working ? Number(p.hours_per_day) : 0),
      0,
    ),
    actual = days.reduce(
      (a, x) =>
        a + (x.is_working && present.has(x.date) ? Number(p.hours_per_day) : 0),
      0,
    );
  return {
    plannedHours: planned,
    actualHours: actual,
    progress: planned ? Math.min(100, (actual / planned) * 100) : null,
  };
}
export async function mark(
  d: DB,
  c: s.Config,
  u: Row,
  p: Row,
  date: string,
  status: string | null,
  expected: number,
  reason: string,
  source = "MANUAL",
  evidence: Row = {},
) {
  const old = await one(
    d,
    "SELECT * FROM attendance WHERE practice_id=$1 AND date=$2",
    [p.id, date],
  );
  s.version(old?.version ?? 0, expected);
  const key = old?.id ?? s.id();
  if (old) {
    const changed = await d.query(
      "UPDATE attendance SET status=$1,version=version+1,marked_by=$2,marked_at=$3,source=$4,zone_version=$5,distance_meters=$6,accuracy_meters=$7 WHERE id=$8 AND version=$9 RETURNING id",
      [
        status,
        u.id,
        s.now(c),
        source,
        evidence.zoneVersion ?? null,
        evidence.distance ?? null,
        evidence.accuracy ?? null,
        key,
        expected,
      ],
    );
    if (!changed.length) s.fail(409, "VERSION_CONFLICT", "Обновите данные.");
  } else
    await ins(d, "attendance", {
      id: key,
      institution_id: p.institution_id,
      practice_id: p.id,
      date,
      status,
      marked_by: u.id,
      marked_at: s.now(c),
      source,
      zone_version: evidence.zoneVersion ?? null,
      distance_meters: evidence.distance ?? null,
      accuracy_meters: evidence.accuracy ?? null,
      version: 1,
    });
  await ins(d, "attendance_events", {
    id: s.id(),
    institution_id: p.institution_id,
    attendance_id: key,
    actor_id: u.id,
    old_status: old?.status ?? null,
    new_status: status,
    reason,
    created_at: s.now(c),
  });
  await s.audit(d, c, u, "ATTENDANCE_CHANGED", "attendance", key, {
    date,
    from: old?.status ?? null,
    to: status,
    reason,
    source,
    ...evidence,
  });
}
export async function fresh(d: DB, c: s.Config, r: Request) {
  const u = await s.user(d, c, r);
  if (!u) s.fail(401, "UNAUTHENTICATED", "Войдите в аккаунт.");
  return u;
}
async function my(d: DB, u: Row, c:s.Config) {
  s.role(u, "STUDENT");
  const ps = await allPractices(d, u);
  const today=s.today(c);return ps.find(v=>v.status==='ACTIVE'&&v.start_date<=today&&v.end_date>=today)??ps.find(v=>v.status==='ACTIVE'&&v.end_date<today)??ps.find(v=>v.status==='ACTIVE')??ps[0]??null;
}
export async function business(
  d: DB,
  c: s.Config,
  r: Request,
  p: string[],
  u: Row,
): Promise<Response | null> {
  const path = p.join("/"),
    m = r.method,
    url = new URL(r.url),
    t = s.now(c);
  if (path === "dashboard" && m === "GET") {
    if (u.role === "SUPERADMIN") {
      const n = await one(d, "SELECT COUNT(*) AS n FROM institutions");
      return ok({
        metrics: [
          {
            id: "institutions",
            label: "Учреждения",
            value: Number(n!.n),
            description: "Зарегистрированные учреждения",
          },
        ],
        tasks: [],
      });
    }
    const ps = await allPractices(d, u);
    if(u.role==='EMPLOYER')return ok({metrics:[{id:'students',label:'Закреплённые студенты',value:new Set(ps.map(p=>p.student_id)).size,description:'Из всех сотрудничающих учреждений'}],tasks:[]});
    const ids = new Set(ps.map((v) => v.id)),
      submitted = (
        await d.query(
          "SELECT practice_id FROM diaries WHERE institution_id=$1 AND status='SUBMITTED'",
          [u.institution_id],
        )
      ).filter((v) => ids.has(v.practice_id)).length;
    return ok({
      metrics: [
        {
          id: "practices",
          label: "Практики",
          value: ps.length,
          description: "В пределах ваших назначений",
        },
        {
          id: "diaries",
          label: "Дневники на проверке",
          value: submitted,
          description: "Ожидают решения назначенного мастера",
        },
      ],
      tasks: submitted
        ? [
            {
              id: "diaries",
              title: "Дневники на проверке",
              description: String(submitted),
            },
          ]
        : [],
    });
  }
  if (path === "students" && m === "GET") {
    s.role(u, "ADMIN", "MASTER", "EMPLOYER");
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .parse(url.searchParams.get("page") ?? 1),
      pageSize = z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .parse(url.searchParams.get("pageSize") ?? 20),
      date = s.DAY.parse(url.searchParams.get("date") ?? s.today(c)),
      q = z
        .string()
        .max(200)
        .parse(url.searchParams.get("q") ?? "")
        .toLowerCase(),
      ps = await allPractices(d, u),
      allowed = new Set(ps.map((v) => v.student_id)),
      rows = (
        await d.query(
          "SELECT u.id,u.name,u.institution_id,u.group_id,i.name AS institution_name,g.name AS group_name FROM users u JOIN institutions i ON i.id=u.institution_id LEFT JOIN groups g ON g.id=u.group_id AND g.institution_id=u.institution_id WHERE u.role='STUDENT' AND i.active=true AND "+(u.role==='EMPLOYER'?"EXISTS(SELECT 1 FROM practices p WHERE p.student_id=u.id AND "+scope(u).q+")":u.role==='MASTER'?"u.institution_id=$1 AND (EXISTS(SELECT 1 FROM master_assignments ma WHERE ma.master_id=$2 AND ma.group_id=u.group_id AND ma.institution_id=u.institution_id) OR EXISTS(SELECT 1 FROM practices p WHERE p.student_id=u.id AND p.master_id=$2 AND p.institution_id=$1))":"u.institution_id=$1")+" ORDER BY u.name,u.id LIMIT 10000",
          u.role==='EMPLOYER'?[u.id]:u.role==='MASTER'?[u.institution_id,u.id]:[u.institution_id],
        )
      ).filter(
        (v) =>
          (u.role !== "EMPLOYER" || allowed.has(v.id)) &&
          (v.name.toLowerCase().includes(q) ||
            (v.group_name ?? "").toLowerCase().includes(q) || v.institution_name.toLowerCase().includes(q) || ps.some(p=>p.student_id===v.id&&p.base_name.toLowerCase().includes(q))),
      ),
      items = [];
    const institutions=Array.from(new Map(rows.map(v=>[v.institution_id,{id:v.institution_id,name:v.institution_name}])).values());
    const institutionFilter=url.searchParams.get('institutionId')??'',groupFilter=url.searchParams.get('groupId')??'';
    const groups=Array.from(new Map(rows.filter(v=>!institutionFilter||v.institution_id===institutionFilter).filter(v=>v.group_id).map(v=>[v.group_id,{id:v.group_id,name:v.group_name}])).values());
    const filtered=rows.filter(v=>(!institutionFilter||v.institution_id===institutionFilter)&&(!groupFilter||v.group_id===groupFilter));
    const attendanceView=url.searchParams.get('attendance')==='true';
    for (const row of filtered.slice((page - 1) * pageSize, page * pageSize)) {
      const candidates=ps.filter(x=>x.student_id===row.id),matching=candidates.filter(x=>x.start_date<=date&&x.end_date>=date),attendance=url.searchParams.get('attendance')==='true';
      const pp = matching.find(x=>x.status==='ACTIVE')??matching[0]??(attendance?null:candidates.find(x=>x.status==='ACTIVE'&&x.end_date<date)??candidates.find(x=>x.status==='ACTIVE')??candidates[0]),
        a = pp
          ? await one(
              d,
              "SELECT * FROM attendance WHERE practice_id=$1 AND date=$2",
              [pp.id, date],
            )
          : null,
        diary = pp
          ? await one(d, "SELECT id,status FROM diaries WHERE practice_id=$1", [
              pp.id,
            ])
          : null;
      const calendar=attendanceView&&pp?await one(d,'SELECT is_working FROM calendar_days WHERE institution_id=$1 AND date=$2 AND (group_id=$3 OR group_id IS NULL) ORDER BY (group_id IS NULL) LIMIT 1',[pp.institution_id,date,pp.group_id]):null;
      const nextDays=attendanceView&&pp&&u.role==='EMPLOYER'?await d.query('SELECT date FROM calendar_days WHERE institution_id=$1 AND is_working=true AND date>$2 AND (group_id=$3 OR group_id IS NULL) ORDER BY date,(group_id IS NULL) LIMIT 3',[pp.institution_id,date,pp.group_id]):[];
      items.push({
        institutionId:row.institution_id,institutionName:row.institution_name,groupId:row.group_id,
        startDate:pp?.start_date??null,endDate:pp?.end_date??null,
        id: row.id,
        name: row.name,
        group: row.group_name,
        baseName: pp?.base_name ?? candidates[0]?.base_name ?? null,
        practiceId: pp?.id ?? null,
        diaryStatus:u.role==='EMPLOYER'?null: diary?.status ?? null,
        diaryId:u.role==='EMPLOYER'?null:diary?.id ?? null,
        attendanceStatus: a?.status ?? null,
        attendanceId:a?.id ?? null,
        markUnavailableReason:!attendanceView?null:!pp?'На эту дату практика не назначена':pp.status!=='ACTIVE'?'Практика закрыта':date>s.today(c)?'Нельзя отмечать будущую дату':!calendar?.is_working?'Нерабочий день или не заполнен календарь':u.role==='EMPLOYER'&&!(nextDays.length===3&&s.today(c)<=nextDays[2].date)?'Срок изменения истёк. Обратитесь к администрации':null,
        canMark:attendanceView&&['ADMIN','EMPLOYER'].includes(u.role)&&!!pp&&pp.status==='ACTIVE'&&!!calendar?.is_working&&date<=s.today(c)&&(u.role==='ADMIN'||nextDays.length===3&&s.today(c)<=nextDays[2].date),
        version: a?.version ?? 0,
      });
    }
    return ok({ items, total: filtered.length, page, pageSize, institutions, groups });
  }
  if (path === "me/practice" && m === "GET") {
    const v = await my(d, u, c);
    if (!v) return ok(null);
    const e = await one(
      d,
      "SELECT u.name FROM users u JOIN employer_assignments e ON e.employer_id=u.id WHERE u.id=$1 AND e.base_id=$2 AND u.active=true LIMIT 1",
      [v.employer_id, v.base_id],
    );
    return ok({
      id: v.id,
      name: v.name,
      baseName: v.base_name,
      groupName: v.group_name,
      startDate: v.start_date,
      endDate: v.end_date,
      masterName: v.master_name,
      employerName: e?.name ?? null,
      status: v.status,
      ...(await stats(d, v)),
    });
  }
  if (path === "me/attendance" && m === "GET") {
    s.role(u, "STUDENT");
    const rows = await d.query(
      'SELECT a.id,a.date,a.status,a.marked_at AS "markedAt",b.name AS "baseName" FROM attendance a JOIN practices p ON p.id=a.practice_id JOIN practice_bases b ON b.id=p.base_id WHERE p.student_id=$1 AND p.institution_id=$2 AND a.status IS NOT NULL ORDER BY a.date DESC LIMIT 5000',
      [u.id, u.institution_id],
    );
    return ok({
      items: rows,
      present: rows.filter((x) => x.status === "PRESENT").length,
      absent: rows.filter((x) => x.status === "ABSENT").length,
    });
  }
  if (path === "me/diary" && m === "GET") {
    const pp = await my(d, u, c);
    if (!pp) return ok(null);
    const v = await one(d, "SELECT * FROM diaries WHERE practice_id=$1", [
      pp.id,
    ]);
    if (!v) return ok(null);
    const entries = await d.query(
        "SELECT id,date,description,version FROM diary_entries WHERE diary_id=$1 ORDER BY date,id",
        [v.id],
      ),
      editable =
        ["DRAFT", "REVISION"].includes(v.status) && pp.status === "ACTIVE" && s.today(c)>=pp.start_date;
    return ok({
      id: v.id,
      status: v.status,
      version: v.version,
      comment: v.comment,
      canEdit: editable,
      canSubmit: editable && s.today(c) > pp.end_date && entries.length > 0,
      submitAvailableAt: new Date(
        s.next(pp.end_date) + "T00:00:00+06:00",
      ).toISOString(),
      entries,
    });
  }
  if (p[0] === "diaries" && p.length === 2 && m === "GET") {
    s.role(u, "ADMIN", "MASTER", "STUDENT");
    const v = await one(d, "SELECT * FROM diaries WHERE id=$1", [
      s.ID.parse(p[1]),
    ]);
    if (!v) s.fail(404, "NOT_FOUND", "Дневник не найден.");
    const pp = await practice(d, u, v.practice_id),
      entries = await d.query(
        "SELECT id,date,description,version FROM diary_entries WHERE diary_id=$1 ORDER BY date,id",
        [v.id],
      );
    const editable =
      u.role === "STUDENT" &&
      ["DRAFT", "REVISION"].includes(v.status) &&
      pp.status === "ACTIVE" && s.today(c)>=pp.start_date;
    return ok({
      id: v.id,
      status: v.status,
      version: v.version,
      comment: v.comment,
      canEdit: editable,
      canSubmit: editable && s.today(c) > pp.end_date && entries.length > 0,
      submitAvailableAt: new Date(
        s.next(pp.end_date) + "T00:00:00+06:00",
      ).toISOString(),
      entries,
    });
  }
  if (path === "attendance" && ["POST", "DELETE"].includes(m)) {
    const b = await s.body(
      r,
      z
        .object({
          practiceId: s.ID,
          date: s.DAY,
          status: z.enum(["PRESENT", "ABSENT"]).optional(),
          expectedVersion: s.VER,
          reason: z.string().trim().max(1000).default(""),
        })
        .strict(),
    );
    if (m === "POST" && !b.status) s.fail(422, "STATUS", "Выберите статус.");
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN", "EMPLOYER");
      const pp = await practice(tx, a, b.practiceId);
      if (
        pp.status !== "ACTIVE" ||
        b.date < pp.start_date ||
        b.date > pp.end_date ||
        b.date > s.today(c)
      )
        s.fail(409, "PERIOD", "Дата недоступна.");
      const day = await one(
        tx,
        "SELECT * FROM calendar_days WHERE institution_id=$1 AND date=$2 AND (group_id=$3 OR group_id IS NULL) ORDER BY (group_id IS NULL) LIMIT 1",
        [pp.institution_id, b.date, pp.group_id],
      );
      if (!day?.is_working)
        s.fail(409, "WORKING_DAY", "Дата не является рабочим днём.");
      const future = await tx.query(
          "SELECT date FROM calendar_days WHERE institution_id=$1 AND is_working=true AND date>$2 AND (group_id=$3 OR group_id IS NULL) ORDER BY date,(group_id IS NULL) LIMIT 3",
          [pp.institution_id, b.date, pp.group_id],
        ),
        onTime = future.length === 3 && s.today(c) <= future[2].date;
      if (!onTime && (a.role !== "ADMIN" || b.reason.length < 10))
        s.fail(
          403,
          "ATTENDANCE_LOCKED",
          "Срок исправления истёк или календарь не заполнен. Нужен администратор и причина.",
        );
      if (a.role === "ADMIN" && b.reason.length < 10)
        s.fail(
          422,
          "REASON_REQUIRED",
          "Укажите причину административного изменения.",
        );
      await mark(
        tx,
        c,
        a,
        pp,
        b.date,
        m === "DELETE" ? null : b.status!,
        b.expectedVersion,
        b.reason,
      );
    });
    return ok();
  }
  if (
    p[0] === "attendance" &&
    p.length === 3 &&
    p[2] === "history" &&
    m === "GET"
  ) {
    s.role(u, "ADMIN", "MASTER", "EMPLOYER");
    const a = await one(d, "SELECT * FROM attendance WHERE id=$1", [
      s.ID.parse(p[1]),
    ]);
    if (!a) s.fail(404, "NOT_FOUND", "Не найдено.");
    await practice(d, u, a.practice_id);
    return ok({
      items: await d.query(
        "SELECT * FROM attendance_events WHERE attendance_id=$1 ORDER BY created_at,id",
        [a.id],
      ),
    });
  }
  if (p[0] === "diaries" && p.length >= 3 && m !== "GET") {
    const key = s.ID.parse(p[1]),
      action = p[2];
    if (
      action === "entries" &&
      ["POST", "PATCH", "DELETE"].includes(m) &&
      ((p.length === 3 && m === "POST") || (p.length === 4 && m !== "POST"))
    ) {
      const b: any = await s.body(
        r,
        m === "DELETE"
          ? z.object({ expectedVersion: s.VER }).strict()
          : z
              .object({
                date: s.DAY,
                description: z.string().trim().min(10).max(2000),
                expectedVersion: m === "POST" ? s.VER.optional() : s.VER,
              })
              .strict(),
      );
      await d.transaction(async (tx) => {
        const a = await fresh(tx, c, r);
        s.role(a, "STUDENT");
        const v = await one(tx, "SELECT * FROM diaries WHERE id=$1", [key]);
        if (!v) s.fail(404, "NOT_FOUND", "Не найдено.");
        const pp = await practice(tx, a, v.practice_id);
        if (!["DRAFT", "REVISION"].includes(v.status) || pp.status !== "ACTIVE")
          s.fail(409, "DIARY_LOCKED", "Дневник закрыт для редактирования.");
        if (
          b.date &&
          (b.date < pp.start_date ||
            b.date > pp.end_date ||
            b.date > s.today(c))
        )
          s.fail(422, "ENTRY_DATE", "Проверьте дату записи.");
        let entry;
        if (m === "POST") {
          entry = s.id();
          await ins(tx, "diary_entries", {
            id: entry,
            institution_id: a.institution_id,
            diary_id: key,
            date: b.date,
            description: b.description,
            version: 0,
            created_at: t,
            updated_at: t,
          });
        } else {
          entry = s.ID.parse(p[3]);
          const e = await one(
            tx,
            "SELECT * FROM diary_entries WHERE id=$1 AND diary_id=$2",
            [entry, key],
          );
          if (!e) s.fail(404, "NOT_FOUND", "Запись не найдена.");
          s.version(e.version, b.expectedVersion);
          if (m === "DELETE")
            await tx.query(
              "DELETE FROM diary_entries WHERE id=$1 AND version=$2 RETURNING id",
              [entry, b.expectedVersion],
            );
          else
            await tx.query(
              "UPDATE diary_entries SET date=$1,description=$2,version=version+1,updated_at=$3 WHERE id=$4 AND version=$5 RETURNING id",
              [b.date, b.description, t, entry, b.expectedVersion],
            );
        }
        await tx.query(
          "UPDATE diaries SET version=version+1 WHERE id=$1 AND version=$2 RETURNING id",
          [key, v.version],
        );
        await s.audit(tx, c, a, "DIARY_ENTRY_" + m, "diary", key, {
          entryId: entry,
        });
      });
      return ok();
    }
    if (
      ["submit", "review"].includes(action) &&
      p.length === 3 &&
      m === "POST"
    ) {
      const b: any = await s.body(
        r,
        action === "submit"
          ? z.object({ expectedVersion: s.VER }).strict()
          : z
              .object({
                expectedVersion: s.VER,
                decision: z.enum(["ACCEPT", "REVISION"]),
                comment: z.string().trim().max(2000).default(""),
              })
              .strict(),
      );
      await d.transaction(async (tx) => {
        const a = await fresh(tx, c, r);
        s.role(a, action === "submit" ? "STUDENT" : "MASTER");
        const v = await one(tx, "SELECT * FROM diaries WHERE id=$1", [key]);
        if (!v) s.fail(404, "NOT_FOUND", "Не найдено.");
        const pp = await practice(tx, a, v.practice_id);
        s.version(v.version, b.expectedVersion);
        if (pp.status !== "ACTIVE")
          s.fail(409, "DIARY_LOCKED", "Практика закрыта.");
        if (action === "submit") {
          if (
            !["DRAFT", "REVISION"].includes(v.status) ||
            s.today(c) <= pp.end_date ||
            !(await one(
              tx,
              "SELECT id FROM diary_entries WHERE diary_id=$1 LIMIT 1",
              [key],
            ))
          )
            s.fail(409, "CANNOT_SUBMIT", "Отправка недоступна.");
          await tx.query(
            "UPDATE diaries SET status='SUBMITTED',version=version+1 WHERE id=$1 AND version=$2 RETURNING id",
            [key, b.expectedVersion],
          );
        } else {
          if (v.status !== "SUBMITTED")
            s.fail(409, "NOT_SUBMITTED", "Дневник не отправлен на проверку.");
          if (b.decision === "REVISION" && b.comment.length < 10)
            s.fail(422, "COMMENT_REQUIRED", "Укажите причину возврата.");
          await tx.query(
            "UPDATE diaries SET status=$1,comment=$2,version=version+1 WHERE id=$3 AND version=$4 RETURNING id",
            [
              b.decision === "ACCEPT" ? "ACCEPTED" : "REVISION",
              b.comment || null,
              key,
              b.expectedVersion,
            ],
          );
          if (b.decision === "ACCEPT")
            await tx.query(
              "UPDATE practices SET status='COMPLETED',version=version+1 WHERE id=$1 RETURNING id",
              [pp.id],
            );
        }
        if (action === "review")
          await ins(tx, "notifications", {
            id: s.id(),
            institution_id: a.institution_id,
            user_id: pp.student_id,
            title:
              b.decision === "ACCEPT" ? "Дневник принят" : "Дневник возвращён",
            message: b.comment || "Практика завершена.",
            read_at: null,
            created_at: t,
          });
        await s.audit(
          tx,
          c,
          a,
          action === "submit" ? "DIARY_SUBMITTED" : "DIARY_" + b.decision,
          "diary",
          key,
          { comment: b.comment ?? "" },
        );
      });
      return ok();
    }
  }
  if (path === "practices" && m === "GET") {
    const rows = await allPractices(d, u);
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.name,
        subtitle: x.student_name + " · " + x.start_date + " — " + x.end_date,
        status: x.status,
        version: x.version,
        values:{name:x.name,studentId:x.student_id,masterId:x.master_id,employerId:x.employer_id,baseId:x.base_id,startDate:x.start_date,endDate:x.end_date,hoursPerDay:Number(x.hours_per_day),studentName:x.student_name,groupName:x.group_name,baseName:x.base_name,masterName:x.master_name},
      })),
      total: rows.length,
    });
  }
  if (path === "diaries" && m === "GET") {
    s.role(u, "ADMIN", "MASTER");
    const ps = await allPractices(d, u),
      by = new Map(ps.map((x) => [x.id, x])),
      rows = (
        await d.query(
          "SELECT * FROM diaries WHERE institution_id=$1 ORDER BY created_at DESC LIMIT 5000",
          [u.institution_id],
        )
      ).filter((x) => by.has(x.practice_id));
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: by.get(x.practice_id)!.student_name,
        subtitle: by.get(x.practice_id)!.name,
        status: x.status,
        version: x.version,
      })),
      total: rows.length,
    });
  }
  if (path === "practice-bases" && m === "GET") {
    s.role(u, "ADMIN", "EMPLOYER");
    if(u.role==='EMPLOYER')return ok({items:await d.query("SELECT b.id,b.name,i.name AS institution_name FROM practice_bases b JOIN institutions i ON i.id=b.institution_id WHERE b.archived=false AND i.active=true AND EXISTS(SELECT 1 FROM employer_assignments e JOIN employer_institutions ei ON ei.employer_id=e.employer_id AND ei.institution_id=e.institution_id WHERE e.base_id=b.id AND e.institution_id=b.institution_id AND e.employer_id=$1) ORDER BY i.name,b.name LIMIT 1000",[u.id])});
    const rows = await d.query(
      `SELECT b.id,b.name FROM practice_bases b WHERE b.institution_id=$1 AND b.archived=false ${u.role === "EMPLOYER" ? "AND EXISTS(SELECT 1 FROM employer_assignments e WHERE e.base_id=b.id AND e.employer_id=$2)" : ""} ORDER BY b.name LIMIT 1000`,
      u.role === "EMPLOYER" ? [u.institution_id, u.id] : [u.institution_id],
    );
    return ok({ items: rows });
  }
  if (path === "notifications" && m === "GET")
    return ok({
      items: await d.query(
        "SELECT id,title,message,created_at,read_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",
        [u.id],
      ),
    });
  if (p[0] === "notifications" && p.length === 2 && m === "PATCH") {
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      if (
        !(await one(
          tx,
          "UPDATE notifications SET read_at=$1 WHERE id=$2 AND user_id=$3 RETURNING id",
          [t, s.ID.parse(p[1]), a.id],
        ))
      )
        s.fail(404, "NOT_FOUND", "Не найдено.");
    });
    return ok();
  }
  return null;
}
