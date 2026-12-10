import { z } from "zod";
import { type DB, type Row, one, ins } from "./db";
import * as s from "./security";
import { ok } from "./auth";
import { fresh, practice } from "./business";
import {employerMember} from "./employers";
async function staff(d: DB, key: string, inst: string, role: string) {
  if(role==='EMPLOYER')return employerMember(d,key,inst);
  const u = await one(
    d,
    "SELECT * FROM users WHERE id=$1 AND institution_id=$2 AND role=$3 AND active=true",
    [key, inst, role],
  );
  if (!u) s.fail(422, "ASSIGNMENT", "Проверьте пользователя и учреждение.");
  return u;
}
export async function admin(
  d: DB,
  c: s.Config,
  r: Request,
  p: string[],
  u: Row,
): Promise<Response | null> {
  const path = p.join("/"),
    m = r.method,
    url = new URL(r.url),
    t = s.now(c),
    name = s.NAME;

  if(path==='institutions'&&m==='GET'){
    s.role(u,'SUPERADMIN');
    const page=z.coerce.number().int().min(1).max(100000).parse(url.searchParams.get('page')??1),pageSize=z.coerce.number().int().min(1).max(100).parse(url.searchParams.get('pageSize')??20);
    const q=z.string().trim().max(200).parse(url.searchParams.get('q')??''),state=z.enum(['ALL','ACTIVE','DISABLED']).parse(url.searchParams.get('state')??'ALL');
    const args:unknown[]=[],where:string[]=[];
    if(q){args.push('%'+q.toLowerCase().replaceAll('!','!!').replaceAll('%','!%').replaceAll('_','!_')+'%');where.push("LOWER(i.name) LIKE $"+args.length+" ESCAPE '!'");}
    if(state!=='ALL'){args.push(state==='ACTIVE');where.push('i.active=$'+args.length);}
    const filter=where.length?' WHERE '+where.join(' AND '):'',count=await one(d,'SELECT COUNT(*) AS n FROM institutions i'+filter,args);
    const rows=await d.query("SELECT i.id,i.name,i.active,i.version,(SELECT COUNT(*) FROM users u WHERE u.institution_id=i.id OR (u.role='EMPLOYER' AND EXISTS(SELECT 1 FROM employer_institutions ei WHERE ei.employer_id=u.id AND ei.institution_id=i.id))) AS user_count,(SELECT COUNT(*) FROM users u WHERE u.institution_id=i.id AND u.role='STUDENT') AS student_count,(SELECT COUNT(*) FROM users u WHERE u.institution_id=i.id AND u.role='STUDENT' AND u.active=true) AS active_student_count FROM institutions i"+filter+' ORDER BY i.name,i.id LIMIT $'+(args.length+1)+' OFFSET $'+(args.length+2),[...args,pageSize,(page-1)*pageSize]);
    const admins=rows.length?await d.query("SELECT id,institution_id,name,email,active FROM users WHERE role='ADMIN' AND institution_id IN("+rows.map((_,i)=>'$'+(i+1)).join(',')+') ORDER BY name,id',rows.map(x=>x.id)):[];
    return ok({items:rows.map(x=>({id:x.id,title:x.name,status:x.active?'ACTIVE':'DISABLED',version:x.version,userCount:Number(x.user_count),studentCount:Number(x.student_count),activeStudentCount:Number(x.active_student_count),admins:admins.filter(a=>a.institution_id===x.id).map(a=>({id:a.id,name:a.name,email:a.email,active:!!a.active}))})),total:Number(count!.n),page,pageSize});
  }
  if(p[0]==='institutions'&&p.length===3&&p[2]==='users'&&m==='GET'){
    s.role(u,'SUPERADMIN');const iid=s.ID.parse(p[1]);
    const institution=await one(d,'SELECT id,name,active FROM institutions WHERE id=$1',[iid]);if(!institution)s.fail(404,'NOT_FOUND','Учреждение не найдено.');
    const page=z.coerce.number().int().min(1).max(100000).parse(url.searchParams.get('page')??1),pageSize=z.coerce.number().int().min(1).max(100).parse(url.searchParams.get('pageSize')??20),q=z.string().trim().max(200).parse(url.searchParams.get('q')??''),role=z.enum(['ALL','ADMIN','MASTER','EMPLOYER','STUDENT']).parse(url.searchParams.get('role')??'ALL'),state=z.enum(['ALL','ACTIVE','DISABLED']).parse(url.searchParams.get('state')??'ALL');
    const args:unknown[]=[iid],where=["(u.institution_id=$1 OR (u.role='EMPLOYER' AND EXISTS(SELECT 1 FROM employer_institutions ei WHERE ei.employer_id=u.id AND ei.institution_id=$1)))"];
    if(q){args.push('%'+q.toLowerCase().replaceAll('!','!!').replaceAll('%','!%').replaceAll('_','!_')+'%');where.push("(LOWER(u.name) LIKE $"+args.length+" ESCAPE '!' OR LOWER(u.email) LIKE $"+args.length+" ESCAPE '!')");}
    if(role!=='ALL'){args.push(role);where.push('u.role=$'+args.length);}if(state!=='ALL'){args.push(state==='ACTIVE');where.push('u.active=$'+args.length);}
    const filter=' WHERE '+where.join(' AND '),count=await one(d,'SELECT COUNT(*) AS n FROM users u'+filter,args),counts=await d.query(`SELECT role,COUNT(*) AS total FROM users WHERE institution_id=$1 OR (role='EMPLOYER' AND EXISTS(SELECT 1 FROM employer_institutions ei WHERE ei.employer_id=users.id AND ei.institution_id=$1)) GROUP BY role`,[iid]);
    const rows=await d.query('SELECT u.id,u.name,u.email,u.role,u.active,u.created_at,g.name AS group_name FROM users u LEFT JOIN groups g ON g.id=u.group_id AND g.institution_id=u.institution_id'+filter+' ORDER BY u.name,u.id LIMIT $'+(args.length+1)+' OFFSET $'+(args.length+2),[...args,pageSize,(page-1)*pageSize]);
    return ok({institution:{id:institution.id,name:institution.name,active:!!institution.active},items:rows.map(x=>({id:x.id,name:x.name,email:x.email,role:x.role,active:!!x.active,groupName:x.group_name,createdAt:x.created_at})),counts:Object.fromEntries(counts.map(x=>[x.role,Number(x.total)])),total:Number(count!.n),page,pageSize});
  }
  if (path === "users" && m === "GET") {
    s.role(u, "SUPERADMIN", "ADMIN");
    const role = z
      .enum(["ADMIN", "MASTER", "EMPLOYER", "STUDENT"])
      .parse(
        url.searchParams.get("role") ??
          (u.role === "SUPERADMIN" ? "ADMIN" : "STUDENT"),
      );
    if (u.role === "SUPERADMIN" && role !== "ADMIN")
      s.fail(403, "FORBIDDEN", "Недостаточно прав.");
    if(u.role==='ADMIN'&&role==='EMPLOYER'){
      const rows=await d.query("SELECT u.id,u.name,u.email,u.active,u.version FROM users u JOIN employer_institutions ei ON ei.employer_id=u.id WHERE ei.institution_id=$1 AND u.role='EMPLOYER' ORDER BY u.name,u.id LIMIT 1000",[u.institution_id]);
      return ok({items:rows.map(x=>({id:x.id,title:x.name,subtitle:x.email,values:{name:x.name,active:!!x.active,role:'EMPLOYER',groupId:null,institutionId:null},status:x.active?'ACTIVE':'DISABLED',version:x.version})),total:rows.length});
    }
    const rows = await d.query(
      "SELECT id,name,email,role,group_id,institution_id,active,version FROM users WHERE role=$1" +
        (u.role === "ADMIN" ? " AND institution_id=$2" : "") +
        " ORDER BY name,id LIMIT 1000",
      u.role === "ADMIN" ? [role, u.institution_id] : [role],
    );
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.name,
        subtitle: x.email,
        values:{name:x.name,active:!!x.active,role:x.role,groupId:x.group_id,institutionId:x.institution_id},
        status: x.active ? "ACTIVE" : "DISABLED",
        version: x.version,
      })),
      total: rows.length,
    });
  }
  if (path === "groups" && m === "GET") {
    s.role(u, "ADMIN", "MASTER");
    const rows = await d.query(
      "SELECT * FROM groups g WHERE institution_id=$1" +
        (u.role === "MASTER"
          ? " AND EXISTS(SELECT 1 FROM master_assignments a WHERE a.group_id=g.id AND a.master_id=$2)"
          : "") +
        " ORDER BY name LIMIT 1000",
      u.role === "MASTER" ? [u.institution_id, u.id] : [u.institution_id],
    );
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.name,
        values:{name:x.name,archived:!!x.archived},
        status: x.archived ? "ARCHIVED" : "ACTIVE",
        version: x.version,
      })),
      total: rows.length,
    });
  }
  if (path === "practice-bases/list" && m === "GET") {
    s.role(u, "ADMIN");
    const rows = await d.query(
      "SELECT * FROM practice_bases WHERE institution_id=$1 ORDER BY name LIMIT 1000",
      [u.institution_id],
    );
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.name,
        subtitle: x.address,
        values:{name:x.name,address:x.address,archived:!!x.archived},
        status: x.archived ? "ARCHIVED" : "ACTIVE",
        version: x.version,
      })),
      total: rows.length,
    });
  }
  if (
    ["institutions", "groups", "practice-bases"].includes(path) &&
    m === "POST"
  ) {
    s.role(u, path === "institutions" ? "SUPERADMIN" : "ADMIN");
    const b: any = await s.body(
        r,
        path === "practice-bases"
          ? z
              .object({ name, address: z.string().trim().min(3).max(500) })
              .strict()
          : z.object({ name }).strict(),
      ),
      key = s.id(),
      table = path === "practice-bases" ? "practice_bases" : path;
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, path === "institutions" ? "SUPERADMIN" : "ADMIN");
      await ins(
        tx,
        table,
        path === "institutions"
          ? { id: key, name: b.name, active: true, version: 0, created_at: t }
          : {
              id: key,
              institution_id: a.institution_id,
              name: b.name,
              ...(path === "practice-bases" ? { address: b.address } : {}),
              archived: false,
              version: 0,
              created_at: t,
            },
      );
      if (path === "practice-bases") {
        await ins(tx, "location_zones", {
          id: s.id(),
          institution_id: a.institution_id,
          base_id: key,
          latitude: null,
          longitude: null,
          radius_meters: 100,
          version: 0,
          updated_at: t,
        });
        const raw = s.token();
        await ins(tx, "qr_credentials", {
          id: s.id(),
          institution_id: a.institution_id,
          base_id: key,
          token_hash: s.sha(raw),
          encrypted_token: s.seal(c, raw),
          revoked_at: null,
          created_at: t,
        });
      }
      await s.audit(
        tx,
        c,
        a,
        table.toUpperCase() + "_CREATED",
        table,
        key,
        {},
        path === "institutions" ? key : a.institution_id,
      );
    });
    return ok({ id: key });
  }
  if (
    ["institutions", "groups", "practice-bases"].includes(p[0]) &&
    p.length === 2 &&
    m === "PATCH"
  ) {
    const institution = p[0] === "institutions",
      isBase = p[0] === "practice-bases";
    s.role(u, institution ? "SUPERADMIN" : "ADMIN");
    const schema = institution
        ? z.object({
            name,
            active: z.boolean(),
            expectedVersion: s.VER,
            reason: s.REASON,
          })
        : isBase
          ? z.object({
              name,
              address: z.string().trim().min(3).max(500),
              archived: z.boolean(),
              expectedVersion: s.VER,
              reason: s.REASON,
            })
          : z.object({
              name,
              archived: z.boolean(),
              expectedVersion: s.VER,
              reason: s.REASON,
            }),
      b: any = await s.body(r, schema.strict()),
      key = s.ID.parse(p[1]),
      table = isBase ? "practice_bases" : p[0];
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, institution ? "SUPERADMIN" : "ADMIN");
      const v = await one(
        tx,
        `SELECT * FROM ${table} WHERE id=$1` +
          (institution ? "" : " AND institution_id=$2"),
        institution ? [key] : [key, a.institution_id],
      );
      if (!v) s.fail(404, "NOT_FOUND", "Не найдено.");
      s.version(v.version, b.expectedVersion);
      if (!institution && b.archived) {
        const used = isBase
          ? await one(
              tx,
              "SELECT id FROM practices WHERE base_id=$1 AND status IN ('DRAFT','ACTIVE') LIMIT 1",
              [key],
            )
          : await one(
              tx,
              "SELECT id FROM users WHERE group_id=$1 AND active=true LIMIT 1",
              [key],
            );
        if (used) s.fail(409, "IN_USE", "Есть активные назначения.");
      }
      const fields: Row = {
          name: b.name,
          ...(institution ? { active: b.active } : { archived: b.archived }),
          ...(isBase ? { address: b.address } : {}),
        },
        keys = Object.keys(fields),
        args = [...Object.values(fields), key, b.expectedVersion];
      await tx.query(
        `UPDATE ${table} SET ${keys.map((k, i) => k + "=$" + (i + 1)).join(",")},version=version+1 WHERE id=$${keys.length + 1} AND version=$${keys.length + 2} RETURNING id`,
        args,
      );
      if (institution && !b.active)
        await tx.query(
          "DELETE FROM sessions WHERE user_id IN(SELECT id FROM users WHERE institution_id=$1) RETURNING id",
          [key],
        );
      await s.audit(
        tx,
        c,
        a,
        table.toUpperCase() + "_CHANGED",
        table,
        key,
        { reason: b.reason, ...fields },
        institution ? key : a.institution_id,
      );
    });
    return ok();
  }
  if (p[0] === "users" && p.length === 2 && m === "PATCH") {
    s.role(u, "ADMIN", "SUPERADMIN");
    const key = s.ID.parse(p[1]),
      b = await s.body(
        r,
        z
          .object({
            name,
            active: z.boolean(),
            role: z.enum(["ADMIN", "MASTER", "EMPLOYER", "STUDENT"]),
            groupId: s.ID.nullable().default(null),
            expectedVersion: s.VER,
            reason: s.REASON,
          })
          .strict(),
      );
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN", "SUPERADMIN");
      const v = await one(tx, "SELECT * FROM users WHERE id=$1", [key]);
      if (!v || (a.role === "ADMIN" && v.institution_id !== a.institution_id))
        s.fail(404, "NOT_FOUND", "Не найдено.");
      if (
        v.id === a.id ||
        v.role === "SUPERADMIN" ||
        (a.role === "SUPERADMIN" &&
          (v.role !== "ADMIN" || b.role !== "ADMIN")) ||
        (a.role === "ADMIN" && (v.role === "ADMIN" || b.role === "ADMIN"))
      )
        s.fail(403, "ROLE", "Нельзя изменить эту роль.");
      if(v.role==='EMPLOYER')s.fail(403,'GLOBAL_ACCOUNT','Учреждение управляет назначениями, но не общим аккаунтом работодателя.');
      s.version(v.version, b.expectedVersion);
      if (
        b.groupId &&
        (b.role !== "STUDENT" ||
          !(await one(
            tx,
            "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false",
            [b.groupId, v.institution_id],
          )))
      )
        s.fail(422, "GROUP", "Проверьте группу.");
      if (v.role !== b.role || v.group_id !== b.groupId) {
        if (
          (await one(
            tx,
            "SELECT id FROM practices WHERE student_id=$1 OR master_id=$1 LIMIT 1",
            [key],
          )) ||
          (await one(
            tx,
            "SELECT id FROM employer_assignments WHERE employer_id=$1 LIMIT 1",
            [key],
          )) ||
          (await one(
            tx,
            "SELECT id FROM master_assignments WHERE master_id=$1 LIMIT 1",
            [key],
          ))
        )
          s.fail(
            409,
            "ROLE_IN_USE",
            "Сначала урегулируйте назначения и историю.",
          );
      }
      await tx.query(
        "UPDATE users SET name=$1,active=$2,role=$3,group_id=$4,version=version+1,session_version=session_version+1,updated_at=$5 WHERE id=$6 AND version=$7 RETURNING id",
        [b.name, b.active, b.role, b.groupId, t, key, b.expectedVersion],
      );
      await tx.query("DELETE FROM sessions WHERE user_id=$1 RETURNING id", [
        key,
      ]);
      await s.audit(
        tx,
        c,
        a,
        "USER_CHANGED",
        "user",
        key,
        { role: b.role, active: b.active, reason: b.reason },
        v.institution_id,
      );
    });
    return ok();
  }
  if (
    ["master-assignments", "employer-assignments"].includes(path) &&
    m === "POST"
  ) {
    s.role(u, "ADMIN");
    const master = path === "master-assignments",
      b: any = await s.body(
        r,
        master
          ? z.object({ masterId: s.ID, groupId: s.ID }).strict()
          : z.object({ employerId: s.ID, baseId: s.ID }).strict(),
      ),
      key = s.id();
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      await staff(
        tx,
        master ? b.masterId : b.employerId,
        a.institution_id,
        master ? "MASTER" : "EMPLOYER",
      );
      if (
        !(await one(
          tx,
          `SELECT id FROM ${master ? "groups" : "practice_bases"} WHERE id=$1 AND institution_id=$2 AND archived=false`,
          [master ? b.groupId : b.baseId, a.institution_id],
        ))
      )
        s.fail(422, "ASSIGNMENT", "Объект недоступен.");
      await ins(tx, master ? "master_assignments" : "employer_assignments", {
        id: key,
        institution_id: a.institution_id,
        [master ? "master_id" : "employer_id"]: master
          ? b.masterId
          : b.employerId,
        [master ? "group_id" : "base_id"]: master ? b.groupId : b.baseId,
        version: 0,
        created_at: t,
      });
      await s.audit(tx, c, a, "ASSIGNMENT_CREATED", path, key);
    });
    return ok({ id: key });
  }
  if (
    ["master-assignments", "employer-assignments"].includes(p[0]) &&
    p.length === 2 &&
    m === "DELETE"
  ) {
    s.role(u, "ADMIN");
    const key = s.ID.parse(p[1]),
      b = await s.body(
        r,
        z.object({ expectedVersion: s.VER, reason: s.REASON }).strict(),
      ),
      table =
        p[0] === "master-assignments"
          ? "master_assignments"
          : "employer_assignments";
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      const v = await one(
        tx,
        `SELECT * FROM ${table} WHERE id=$1 AND institution_id=$2`,
        [key, a.institution_id],
      );
      if (!v) s.fail(404, "NOT_FOUND", "Не найдено.");
      s.version(v.version, b.expectedVersion);
      await tx.query(
        `DELETE FROM ${table} WHERE id=$1 AND version=$2 RETURNING id`,
        [key, b.expectedVersion],
      );
      await s.audit(tx, c, a, "ASSIGNMENT_DELETED", p[0], key, {
        reason: b.reason,
      });
    });
    return ok();
  }
  if (path === "calendar" && m === "GET") {
    s.role(u, "ADMIN", "MASTER");
    const a = s.DAY.parse(
        url.searchParams.get("start") ?? s.today(c).slice(0, 4) + "-01-01",
      ),
      b = s.DAY.parse(
        url.searchParams.get("end") ?? s.today(c).slice(0, 4) + "-12-31",
      );
    s.days(a, b);
    const groupId = url.searchParams.get("groupId");
    if (groupId) {
      await one(d, "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false", [groupId, u.institution_id]) || s.fail(404, "NOT_FOUND", "Группа не найдена.");
    }
    const rows = await d.query(
      "SELECT * FROM calendar_days WHERE institution_id=$1 AND group_id IS NOT DISTINCT FROM $4 AND date>=$2 AND date<=$3 ORDER BY date",
      [u.institution_id, a, b, groupId],
    );
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.date,
        subtitle: x.is_working ? x.hours + " часов" : "Нерабочий день",
        status: x.is_working ? "WORKING" : "OFF",
        version: x.version,
        date: x.date,
        isWorking: !!x.is_working,
        hours: x.hours,
      })),
      total: rows.length,
    });
  }
  if (path === "calendar/generate" && m === "POST") {
    s.role(u, "ADMIN");
    const b = await s.body(
        r,
        z
          .object({
            start: s.DAY,
            end: s.DAY,
            hours: z.number().positive().max(12),
            groupId: s.ID,
            confirm: z.literal(true),
          })
          .strict(),
      ),
      days = s.days(b.start, b.end);
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      if (!(await one(tx, "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false", [b.groupId, a.institution_id]))) s.fail(404, "NOT_FOUND", "Группа не найдена.");
      for (const date of days) {
        const weekday = new Date(date + "T00:00:00Z").getUTCDay(),
          working = weekday !== 0 && weekday !== 6;
        await tx.query(
          "INSERT INTO calendar_days(id,institution_id,group_id,date,is_working,hours,version) VALUES($1,$2,$3,$4,$5,$6,0) ON CONFLICT(institution_id,group_id,date) DO NOTHING RETURNING id",
          [s.id(), a.institution_id, b.groupId, date, working, working ? b.hours : 0],
        );
      }
      await s.audit(
        tx,
        c,
        a,
        "CALENDAR_GENERATED",
        "calendar",
        a.institution_id,
        { ...b, policy: "MON_FRI; public holidays must be configured" },
      );
    });
    return ok();
  }
  if (p[0] === "calendar" && p.length === 2 && m === "PUT") {
    s.role(u, "ADMIN");
    const key = s.ID.parse(p[1]),
      b = await s.body(
        r,
        z
          .object({
            expectedVersion: s.VER,
            isWorking: z.boolean(),
            hours: z.number().min(0).max(12),
            reason: s.REASON,
          })
          .strict(),
      );
    if ((b.isWorking && b.hours === 0) || (!b.isWorking && b.hours !== 0))
      s.fail(422, "HOURS", "Проверьте часы.");
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      const v = await one(
        tx,
          "SELECT * FROM calendar_days WHERE id=$1 AND institution_id=$2",
        [key, a.institution_id],
      );
      if (!v) s.fail(404, "NOT_FOUND", "Не найдено.");
      s.version(v.version, b.expectedVersion);
      if (
        await one(
          tx,
          "SELECT id FROM practices WHERE institution_id=$1 AND group_id IS NOT DISTINCT FROM $3 AND status='COMPLETED' AND start_date<=$2 AND end_date>=$2 LIMIT 1",
          [a.institution_id, v.date, v.group_id],
        )
      )
        s.fail(
          409,
          "CALENDAR_LOCKED",
          "Дата затрагивает завершённую практику.",
        );
      if (
        await one(
          tx,
          "SELECT at.id FROM attendance at JOIN practices p ON p.id=at.practice_id AND p.institution_id=at.institution_id WHERE at.institution_id=$1 AND at.date=$2 AND p.group_id IS NOT DISTINCT FROM $3 LIMIT 1",
          [a.institution_id, v.date, v.group_id],
        )
      )
        s.fail(
          409,
          "CALENDAR_LOCKED",
          "Есть отметки: нужен отдельно согласованный перерасчёт.",
        );
      await tx.query(
        "UPDATE calendar_days SET is_working=$1,hours=$2,version=version+1 WHERE id=$3 AND version=$4 RETURNING id",
        [b.isWorking, b.hours, key, b.expectedVersion],
      );
      await s.audit(tx, c, a, "CALENDAR_CHANGED", "calendar", key, {
        reason: b.reason,
      });
    });
    return ok();
  }
  if (path === "practices" && m === "POST") {
    s.role(u, "ADMIN", "MASTER");
    const b = await s.body(
      r,
      z
        .object({
          studentId: s.ID,
          masterId: s.ID,
          employerId: s.ID,
          hoursPerDay: z.number().positive().max(12).default(8),
          baseId: s.ID,
          name,
          startDate: s.DAY,
          endDate: s.DAY,
        })
        .strict(),
    );
    s.days(b.startDate, b.endDate);
    const key = s.id();
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN", "MASTER");
      const student = await staff(tx, b.studentId, a.institution_id, "STUDENT");
      if(a.role==='MASTER' && (b.masterId!==a.id || !await one(tx,'SELECT id FROM master_assignments WHERE master_id=$1 AND group_id=$2 AND institution_id=$3',[a.id,student.group_id,a.institution_id])))s.fail(403,'ASSIGNMENT','Можно создать практику только своей группе и назначить себя мастером.');
      await staff(tx, b.masterId, a.institution_id, "MASTER");
      await staff(tx, b.employerId, a.institution_id, "EMPLOYER");
      if (
        !(await one(
          tx,
          "SELECT id FROM employer_assignments WHERE employer_id=$1 AND base_id=$2 AND institution_id=$3",
          [b.employerId, b.baseId, a.institution_id],
        ))
      )
        s.fail(
          422,
          "EMPLOYER_ASSIGNMENT",
          "Назначьте наставника на место практики.",
        );

      if (
        !student.group_id ||
        !(await one(
          tx,
          "SELECT id FROM groups WHERE id=$1 AND institution_id=$2 AND archived=false",
          [student.group_id, a.institution_id],
        )) ||
        !(await one(
          tx,
          "SELECT id FROM practice_bases WHERE id=$1 AND institution_id=$2 AND archived=false",
          [b.baseId, a.institution_id],
        ))
      )
        s.fail(422, "ASSIGNMENT", "Нужны действующие группа и место.");
      if (
        await one(
          tx,
          "SELECT id FROM practices WHERE student_id=$1 AND status IN ('ACTIVE','DRAFT') AND start_date<=$2 AND end_date>=$3 LIMIT 1",
          [student.id, b.endDate, b.startDate],
        )
      )
        s.fail(409, "OVERLAP", "Периоды практики пересекаются.");
      await ins(tx, "practices", {
        id: key,
        institution_id: a.institution_id,
        student_id: student.id,
        master_id: b.masterId,
        employer_id: b.employerId,
        hours_per_day: b.hoursPerDay,
        base_id: b.baseId,
        group_id: student.group_id,
        name: b.name,
        start_date: b.startDate,
        end_date: b.endDate,
        status: "ACTIVE",
        version: 0,
        created_at: t,
      });
      await ins(tx, "diaries", {
        id: s.id(),
        institution_id: a.institution_id,
        practice_id: key,
        status: "DRAFT",
        comment: null,
        version: 0,
        created_at: t,
      });
      await s.audit(tx, c, a, "PRACTICE_CREATED", "practice", key);
    });
    return ok({ id: key });
  }
  if (p[0] === "practices" && p.length === 2 && m === "PATCH") {
    s.role(u, "ADMIN");
    const key = s.ID.parse(p[1]),
      b = await s.body(
        r,
        z
          .object({
            expectedVersion: s.VER,
            name,
            masterId: s.ID,
            employerId: s.ID,
            hoursPerDay: z.number().positive().max(12),
            baseId: s.ID,
            startDate: s.DAY,
            endDate: s.DAY,
            reason: s.REASON,
          })
          .strict(),
      );
    s.days(b.startDate, b.endDate);
    await d.transaction(async (tx) => {
      const a = await fresh(tx, c, r);
      s.role(a, "ADMIN");
      const v = await practice(tx, a, key);
      s.version(v.version, b.expectedVersion);
      if (!["ACTIVE", "DRAFT"].includes(v.status))
        s.fail(409, "PRACTICE_LOCKED", "Практика закрыта.");
      await staff(tx, b.masterId, a.institution_id, "MASTER");
      await staff(tx, b.employerId, a.institution_id, "EMPLOYER");
      if (
        !(await one(
          tx,
          "SELECT id FROM employer_assignments WHERE employer_id=$1 AND base_id=$2 AND institution_id=$3",
          [b.employerId, b.baseId, a.institution_id],
        ))
      )
        s.fail(
          422,
          "EMPLOYER_ASSIGNMENT",
          "Назначьте наставника на место практики.",
        );

      if (
        !(await one(
          tx,
          "SELECT id FROM practice_bases WHERE id=$1 AND institution_id=$2 AND archived=false",
          [b.baseId, a.institution_id],
        ))
      )
        s.fail(422, "BASE", "Проверьте место.");
      const history =
        (await one(
          tx,
          "SELECT id FROM attendance WHERE practice_id=$1 LIMIT 1",
          [key],
        )) ||
        (await one(
          tx,
          "SELECT e.id FROM diary_entries e JOIN diaries d ON d.id=e.diary_id WHERE d.practice_id=$1 LIMIT 1",
          [key],
        ));
      if (
        history &&
        (v.hours_per_day !== b.hoursPerDay ||
          v.base_id !== b.baseId ||
          v.start_date !== b.startDate ||
          v.end_date !== b.endDate)
      )
        s.fail(
          409,
          "HAS_HISTORY",
          "Изменение места и периода защищено историей.",
        );
      if (
        await one(
          tx,
          "SELECT id FROM practices WHERE student_id=$1 AND id<>$2 AND status IN ('ACTIVE','DRAFT') AND start_date<=$3 AND end_date>=$4 LIMIT 1",
          [v.student_id, key, b.endDate, b.startDate],
        )
      )
        s.fail(409, "OVERLAP", "Периоды пересекаются.");
      await tx.query(
        "UPDATE practices SET name=$1,master_id=$2,base_id=$3,start_date=$4,end_date=$5,employer_id=$8,hours_per_day=$9,status='ACTIVE',version=version+1 WHERE id=$6 AND version=$7 RETURNING id",
        [
          b.name,
          b.masterId,
          b.baseId,
          b.startDate,
          b.endDate,
          key,
          b.expectedVersion,
          b.employerId,
          b.hoursPerDay,
        ],
      );
      await s.audit(tx, c, a, "PRACTICE_CHANGED", "practice", key, {
        reason: b.reason,
      });
    });
    return ok();
  }
  if (path === "audit" && m === "GET") {
    s.role(u, "ADMIN", "SUPERADMIN");
    const rows = await d.query(
      "SELECT id,action,entity_type,created_at FROM audit_logs" +
        (u.role === "ADMIN" ? " WHERE institution_id=$1" : "") +
        " ORDER BY created_at DESC,id LIMIT 500",
      u.role === "ADMIN" ? [u.institution_id] : [],
    );
    return ok({
      items: rows.map((x) => ({
        id: x.id,
        title: x.action,
        subtitle: x.entity_type + " · " + x.created_at,
      })),
      total: rows.length,
    });
  }
  return null;
}
