# PRAKTIKA.KG 0.3.1 — восстановленный full-stack checkpoint

Основа — присланный `PRAKTIKA-KG-backend-source-checkpoint.zip`; сохранены frontend и его оформление. Временный proxy уже заменён монолитным API. BACKEND_URL больше не нужен. Это **проверяемая версия для локальной интеграции, не подтверждённый production-ready релиз**.

## Что имеется
- Вход, сессии в БД, выход и отзыв сессий; регистрация только по приглашению.
- Восстановление по 6-значному коду, TTL/блокировки, зашифрованная очередь писем.
- Учреждения, пользователи, группы, назначения, места, календарь, практики.
- Ручная посещаемость PRESENT/ABSENT, история и версии, снятие без уничтожения истории.
- QR места, PNG/PDF A4, геозона 20–2000 м, атомарная самоотметка и идемпотентность.
- Дневник и проверка назначенным мастером; принятие завершает практику.
- Закрытые файлы с обязательным антивирусным сканированием, отчёты PDF/XLSX, импорт через предпросмотр и приглашения.
- Тесты обработчиков API с SQLite-адаптером; отдельный приёмочный тест настоящей PostgreSQL.

**Важно:** интерфейс из архива по-прежнему содержит простые читающие списки во многих административных разделах. Наличие API создания/изменения не означает, что все соответствующие кнопки и формы уже добавлены во frontend. Исходный дизайн не перевёрстывался.

## Требования
- Node.js **24 LTS**, npm.
- Docker Desktop с Linux containers (либо отдельная PostgreSQL 17, S3, SMTP и ClamAV).
- Python 3.11+ для QR/PDF/XLSX и импорта.
- На Windows желательно распаковать в `C:\Projects\praktika-kg`, не в OneDrive.

## Запуск на Windows (PowerShell)
Распакуйте в **новую папку**, не заменяйте без резервной копии рабочий проект, `.env.local` и БД.

```powershell
cd C:\Projects\praktika-kg
npm install
npm run setup:local
docker compose --env-file .env.docker up -d postgres minio mailpit clamav
```
`setup:local` создаёт случайные локальные секреты и пароль БД, не перезаписывая непустые значения. Дождитесь готовности PostgreSQL; ClamAV при первом запуске загружает базы и может запускаться несколько минут.

```powershell
python -m pip install -r requirements-render.txt
npm run db:migrate
npm run storage:init
npm run bootstrap
npm run dev
```
В другом терминале из той же папки:
```powershell
npm run worker
```
Первого суперадминистратора создаёт `bootstrap`: email, имя и **скрытый ввод пароля**. Нет стандартных логинов и паролей. Затем откройте **http://localhost:3000/login**. Локальные письма смотрите в **http://localhost:8025**. Без worker письма останутся в очереди.

Если используете Python virtualenv, укажите полный путь к его python в `PYTHON_BIN` файла `.env.local`. На Linux используется `python3`. Параметр `REPORT_FONT` позволяет явно указать TTF с кириллицей; на Windows по умолчанию используется Arial, в Docker — DejaVu Sans. Производные библиотеки установите именно для Python из `PYTHON_BIN`.

Не запускайте `docker compose down -v`: флаг удаляет данные. Перед миграциями реальной БД сделайте резервную копию. Существующий том PostgreSQL сохраняет прежний пароль: изменение `.env.docker` само по себе пароль в БД не меняет.

## Проверки
```powershell
python -m pip install -r requirements-test.txt
npm test
npm run test:backend
npm run typecheck
npm run build
```
Для реальной PostgreSQL создайте отдельную БД `praktika_test`:
```powershell
docker compose --env-file .env.docker exec postgres createdb -U praktika praktika_test
Copy-Item .env.test.example .env.test.local
# Укажите локальный пароль PostgreSQL в TEST_DATABASE_URL файла .env.test.local
npm run test:postgres
```
Тест создаёт отдельную временную схему, применяет миграции и удаляет **только её**. Он отказывается работать без ALLOW_POSTGRES_TESTS=1 и имени БД с `test`. На общей/рабочей БД его не запускайте.

Актуальные результаты этой поставки: `docs/TEST-REPORT.md` и `docs/qa/`. Отчёты из старого чата не считаются результатами текущего запуска.

## Важные условия
- Не выдавайте эту сборку за полностью готовую систему: см. `docs/KNOWN-LIMITATIONS.md`.
- Унаследованный backend использует **собственные opaque database sessions и scrypt**, не Auth.js/bcrypt. Это отклонение от названий библиотек исходного ТЗ, а не скрытая реализация Auth.js. Замена требует отдельного решения и миграции паролей/сессий.
- SQL параметризован; Prisma используется как PostgreSQL transport и для миграций. Это не полностью переписанный на модельный Prisma ORM слой.
- Первая установка создаёт lock-файл. До production требуется его зафиксировать, выполнить `npm audit` и пересобрать/протестировать с точными зависимостями.
- S3 bucket должен быть закрытым. Порт Mailpit — только локальная разработка. Production требует HTTPS, реального SMTP, ограниченных S3-прав, антивируса, резервных копий и независимой проверки безопасности.
