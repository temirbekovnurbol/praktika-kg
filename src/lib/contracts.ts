import {z} from 'zod';
export const roleSchema=z.enum(['SUPERADMIN','ADMIN','MASTER','EMPLOYER','STUDENT']);
export type Role=z.infer<typeof roleSchema>;
export const roleSlugs={SUPERADMIN:'superadmin',ADMIN:'admin',MASTER:'master',EMPLOYER:'employer',STUDENT:'student'} as const;
export const roleLabels:Record<Role,string>={SUPERADMIN:'Суперадминистратор',ADMIN:'Администрация',MASTER:'Мастер',EMPLOYER:'Работодатель',STUDENT:'Студент'};
export const userSchema=z.object({id:z.string().min(1),name:z.string(),email:z.email(),role:roleSchema,institutionId:z.string().nullable(),institutionName:z.string().nullable()});
export const sessionSchema=z.object({user:userSchema,expiresAt:z.iso.datetime()});
export type Session=z.infer<typeof sessionSchema>;
export const invitationSchema=z.object({email:z.email(),institutionName:z.string(),existingAccount:z.boolean().default(false),role:roleSchema,expiresAt:z.iso.datetime()});
export const studentSchema=z.object({id:z.string(),name:z.string(),institutionId:z.string(),institutionName:z.string(),groupId:z.string().nullable(),startDate:z.string().nullable(),endDate:z.string().nullable(),group:z.string().nullable(),baseName:z.string().nullable(),attendanceStatus:z.enum(['PRESENT','ABSENT']).nullable(),diaryStatus:z.enum(['DRAFT','SUBMITTED','ACCEPTED','REVISION']).nullable(),practiceId:z.string().nullable(),canMark:z.boolean().optional(),markUnavailableReason:z.string().nullable().optional(),attendanceId:z.string().nullable().optional(),diaryId:z.string().nullable().optional(),version:z.number().int().nonnegative()});
export const studentsSchema=z.object({items:z.array(studentSchema),total:z.number().int().nonnegative(),page:z.number().int().positive(),pageSize:z.number().int().positive(),institutions:z.array(z.object({id:z.string(),name:z.string()})).default([]),groups:z.array(z.object({id:z.string(),name:z.string()})).default([])});
export type Student=z.infer<typeof studentSchema>;
export const listSchema=z.object({items:z.array(z.object({id:z.string(),title:z.string(),subtitle:z.string().optional(),status:z.string().optional()})),total:z.number().int().nonnegative()});
export const dashboardSchema=z.object({metrics:z.array(z.object({id:z.string(),label:z.string(),value:z.union([z.string(),z.number()]),description:z.string()})),tasks:z.array(z.object({id:z.string(),title:z.string(),description:z.string()}))});
export const baseSchema=z.object({id:z.string(),name:z.string(),institution_name:z.string().optional()});export const basesSchema=z.object({items:z.array(baseSchema)});
export const zoneSchema=z.object({baseId:z.string(),latitude:z.number().min(-90).max(90).nullable(),longitude:z.number().min(-180).max(180).nullable(),radiusMeters:z.number().int().min(20).max(2000),version:z.number().int().nonnegative(),configured:z.boolean()});export type Zone=z.infer<typeof zoneSchema>;
export const radiusSchema=z.coerce.number().finite().int('Введите целое число').min(20,'Минимальный радиус — 20 м').max(2000,'Максимальный радиус — 2000 м');
export const qrSchema=z.object({baseId:z.string(),baseName:z.string(),zoneConfigured:z.boolean(),radiusMeters:z.number().nullable(),zoneVersion:z.number().nullable()});
export const practiceSchema=z.object({id:z.string(),name:z.string(),baseName:z.string(),groupName:z.string().nullable(),startDate:z.string(),endDate:z.string(),masterName:z.string().nullable(),employerName:z.string().nullable(),plannedHours:z.number(),actualHours:z.number(),progress:z.number().nullable(),status:z.enum(['DRAFT','ACTIVE','COMPLETED','FAILED'])}).nullable();
export const attendanceSchema=z.object({items:z.array(z.object({id:z.string(),date:z.string(),baseName:z.string(),status:z.enum(['PRESENT','ABSENT']),markedAt:z.string()})),present:z.number(),absent:z.number()});
export const diarySchema=z.object({id:z.string(),status:z.enum(['DRAFT','SUBMITTED','ACCEPTED','REVISION']),canEdit:z.boolean(),canSubmit:z.boolean(),submitAvailableAt:z.string().nullable(),comment:z.string().nullable(),version:z.number(),entries:z.array(z.object({id:z.string(),date:z.string(),description:z.string(),version:z.number()}))}).nullable();
export const mutationSchema=z.object({ok:z.literal(true)});
export type Menu={id:string;label:string};export const menus:Record<Role,Menu[]>={
STUDENT:[{id:'overview',label:'Главная'},{id:'practice',label:'Моя практика'},{id:'attendance',label:'Посещаемость'},{id:'diary',label:'Дневник'},{id:'documents',label:'Документы'},{id:'profile',label:'Профиль'}],
EMPLOYER:[{id:'overview',label:'Главная'},{id:'students',label:'Студенты'},{id:'attendance',label:'Посещаемость'},{id:'qr',label:'QR-код'},{id:'profile',label:'Профиль'}],
MASTER:[{id:'overview',label:'Главная'},{id:'students',label:'Мои студенты'},{id:'practices',label:'Практики'},{id:'diaries',label:'Дневники'},{id:'documents',label:'Документы'},{id:'reports',label:'Отчёты'},{id:'profile',label:'Профиль'}],
ADMIN:[{id:'overview',label:'Главная'},{id:'students',label:'Студенты'},{id:'groups',label:'Учебные группы'},{id:'masters',label:'Мастера'},{id:'employers',label:'Работодатели'},{id:'bases',label:'Базы практики'},{id:'practices',label:'Практики'},{id:'calendar',label:'Календарь'},{id:'attendance',label:'Посещаемость'},{id:'documents',label:'Документы'},{id:'diaries',label:'Дневники'},{id:'reports',label:'Отчёты'},{id:'audit',label:'Журнал действий'},{id:'profile',label:'Настройки'}],
SUPERADMIN:[{id:'overview',label:'Главная'},{id:'institutions',label:'Учреждения'},{id:'users',label:'Администраторы'},{id:'audit',label:'Журнал действий'},{id:'profile',label:'Настройки'}]};
export function slugToRole(slug:string):Role|null{return (Object.keys(roleSlugs) as Role[]).find(r=>roleSlugs[r]===slug)??null;}
export function safeReturnTo(value:string|null|undefined,fallback:string){return value&&/^\/(?!\/)/.test(value)&&!/[\\\r\n]/.test(value)?value:fallback;}
