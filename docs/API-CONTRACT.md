# Контракт frontend 0.2

Авторитетные JSON-схемы: `src/lib/contracts.ts`. Клиент: `src/lib/api.ts`. Кабинеты: `workspace.tsx` и `zone-editor.tsx`. Auth: `auth-screen.tsx`. Не придумывайте названия полей вместо чтения этих файлов.

Префикс `/api/v1`. Успех JSON: `{data:T}`; ошибка: `{error:{code:string,message:string,fields?:Record<string,string>}}`. 401 без сессии, 403 нет прав, 409 конфликт версии/существующей отметки, 422 ошибка полей, 429 rate limit, 503 сервис недоступен. Не подменять сбой пустым массивом.

Все мутации предваряются GET `/auth/csrf` → `{data:{csrfToken}}`, cookie и токен в `X-CSRF-Token`. Cookies HttpOnly для сессии, SameSite, Secure на production; same-origin proxy переносит Set-Cookie. Backend проверяет Origin и CSRF. `Idempotency-Key` используется для чувствительных повторов.

| Маршрут | Метод | Данные / результат |
|---|---|---|
| /auth/csrf | GET | csrfToken + соответствующая cookie |
| /auth/login | POST | email,password → sessionSchema |
| /auth/logout | POST | без body → {ok:true} и отзыв cookie |
| /auth/session | GET | sessionSchema либо 401 |
| /auth/invitations/validate?token=... | GET | invitationSchema; не логировать token |
| /auth/register | POST | invitationToken,fullName,password → {ok:true}; без выбора роли |
| /auth/forgot-password | POST | email → нейтральное {ok:true} |
| /auth/reset-password | POST | email,code,newPassword → {ok:true} |
| /dashboard | GET | dashboardSchema, фильтрация по сессии |
| /students?q=&page=&pageSize=&date=&attendance=true | GET | studentsSchema, только доступные студенты; default date задаёт сервер |
| /attendance | POST | practiceId,date,status,expectedVersion → {ok:true} |
| /me/practice | GET | practiceSchema или null |
| /me/attendance | GET | attendanceSchema |
| /me/diary | GET | diarySchema или null |
| /diaries/:id/entries | POST | date,description → {ok:true} |
| /diaries/:id/entries/:entryId | PATCH | date,description,expectedVersion → {ok:true} |
| /diaries/:id/submit | POST | expectedVersion → {ok:true} |
| /practice-bases | GET | basesSchema, только доступные места |
| /practice-bases/:id/qr | GET | qrSchema |
| /practice-bases/:id/qr/image | GET | защищённый image/png, не JSON |
| /practice-bases/:id/qr/pdf | GET | application/pdf с Content-Disposition |
| /practice-bases/:id/zone | GET | zoneSchema; null центр для ненастроенной зоны |
| /practice-bases/:id/zone | PUT | latitude,longitude,radiusMeters,expectedVersion,reason → {ok:true} |
| /attendance/qr/check-in | POST | qrPayload,latitude,longitude,accuracyMeters,capturedAt + Idempotency-Key → {ok:true}; сервер сам проверяет всё |
| /groups,/users?role=MASTER/EMPLOYER/ADMIN,/practice-bases/list,/practices,/calendar,/documents,/audit,/institutions,/diaries,/reports | GET | listSchema: items[{id,title,subtitle?,status?}],total; это текущие читающие списки, CRUD дорабатывается по ТЗ |

Сессия `{user:{id,name,email,role,institutionId,institutionName},expiresAt}`. Роли uppercase. Списки, canEdit/canSubmit и фильтрация вычисляются сервером. Дополнительные mutation endpoints полного ТЗ реализовать вместе с соответствующими формами, не выдавая чтение списка за полный CRUD.

Даты дней ISO YYYY-MM-DD, моменты ISO UTC. Локализация даты на клиенте не меняет бизнес-часовой пояс Asia/Bishkek. Статусы посещаемости PRESENT/ABSENT или null. Метрики dashboard реальны, не фиксированные числа.

При отдельном backend BACKEND_URL — только доверенный origin, не frontend. При монолите удалить proxy/HTTP session adapter, заменить их прямыми Route Handlers и auth-сервисом. Сам frontend уже закрывает страницу кабинета проверенной серверной сессией; API обязан повторять предметную авторизацию.
