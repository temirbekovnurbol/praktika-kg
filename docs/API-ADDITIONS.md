# Дополнения к контракту frontend
Префикс `/api/v1`, успех `{data:...}`, ошибки `{error:{code,message}}`. Все мутации требуют Origin=APP_ORIGIN и CSRF из `/auth/csrf`. Не сохранять пароли/сессии в localStorage.

- `POST /invitations`: email, role, groupId?; SUPERADMIN для ADMIN дополнительно передаёт institutionId. Результат id/expiresAt, токен уходит только письмом. `DELETE /invitations/:id` отзывает ссылку.
- `POST /practices`: studentId, masterId, **employerId**, baseId, name, startDate, endDate, **hoursPerDay** (по умолчанию 8, для реальных данных передавать явно). Все участники должны принадлежать учреждению, наставник назначен на базу. `PATCH /practices/:id` — те же изменяемые поля, expectedVersion/reason; история защищает место/период/норму.
- `POST /master-assignments`: masterId/groupId. `POST /employer-assignments`: employerId/baseId.
- `POST /calendar/generate`: start/end/hours/confirm=true; создаёт отсутствующие даты Пн–Пт, **не загружает автоматически праздники Кыргызстана**. `PUT /calendar/:id`: expectedVersion/isWorking/hours/reason.
- `POST /attendance` сохраняет PRESENT/ABSENT; `DELETE /attendance` снимает по practiceId/date/expectedVersion/reason. ADMIN всегда передаёт причину не короче 10 символов. `GET /attendance/:id/history` — история.
- `GET /diaries/:id` — детали с предметной авторизацией. `POST /diaries/:id/review`: expectedVersion, decision=`ACCEPT` или `REVISION`, comment (обязателен при возврате).
- `POST /practice-bases/:id/qr/rotate`: expectedVersion места, confirmReprint=true, reason. Старые бумажные коды становятся недействительны.
- `POST /documents` — multipart file/title/audience=INSTITUTION|PRACTICE/practiceId?/category=MATERIAL|PRACTICE|CONSENT. Только ADMIN. `GET /documents/:id/download`, `DELETE /documents/:id` с expectedVersion/reason.
- `GET /reports/attendance.xlsx` или `.pdf`; поддерживается practiceId. Остальные фильтры полного ТЗ ещё не реализованы.
- `POST /imports/students/preview` — multipart file .xlsx, колонки email/fullName/groupId, максимум 500 строк. `POST /imports/students/confirm`: id, expectedVersion, confirm=true. Создаются приглашения, а не аккаунты с общим паролем. Повтор подтверждения — 409 без дублей. Имя из preview не устанавливается автоматически: получатель вводит его при регистрации.

Списки могут отдавать дополнительные поля version. API-CONTRACT.md унаследован от frontend; при расхождении фактические доп. пути описаны здесь. Не вызывать старый `/auth/invitations` для выдачи приглашения — текущий путь `/invitations`.
