# Правила роботи АІ в CRM

Цей файл діє для всього репозиторію. Перед змінами прочитай його, а потім лише файли, потрібні для задачі. Опис нижче фіксує поточну архітектуру; правила стилю задають єдиний стандарт для нового та зміненого коду.

## Швидка карта проєкту

- Стек: Node.js 24, TypeScript strict ESM, Express 5, Zod 4, Prisma 5, PostgreSQL 17, Nunjucks. Версії — package-lock.json.
- `src/app.ts` — спочатку dotenv/config, потім стандартні express.json(), cookieParser(), static, Nunjucks, API/SSR registries, errorHandler; trust proxy=false. Секрет/TTL JWT, origins, Secure і bcrypt перевіряються до listen.
- `src/modules/auth/` містить лише auth.constants.ts, auth.controller.ts, auth.routes.ts, auth.service.ts, auth.types.ts. Стандартні authService/authController; routes default export під /api/auth. Публічної реєстрації немає.
- AuthService використовує реальний userAccountService: нормалізований email, bcrypt/dummy hash, isActive, `Company.deletedAt` (м'яко видалена компанія — той самий 401; вже видані JWT діють до кінця TTL), JWT userId+roleKey+companyId, оновлення lastLoginAt. Ніяких Employee-запитів/створення під час login.
- Мультитенантність: `Company` — тенант; Employee, UserAccount, Hierarchy, AboutUs, Event, EventParticipant, Project, ProjectLink, Estimate, TimeType, WorkTimePolicy, LeavePolicy, EmployeeLeaveBalance, EmployeeLeaveTransaction, EmployeeLeaveRequest мають обов'язковий `companyId`. Компанія береться лише з JWT через `getAuthUser(req)` (`src/utils/auth-user.util.ts`), ніколи з тіла запиту; controller передає `companyId` у service, кожен repository-запит фільтрує за ним. Чужі записи — 404. Складені FK `[id, companyId]` не дають пов'язати записи різних компаній; FK на companies — Restrict. Email UserAccount унікальний глобально, бо логін не вибирає компанію. Профіль (/api/profile) прив'язаний до власного акаунта.
- `src/modules/user-accounts/` — внутрішні service/repository; timestamp і атомарне створення Company (find-or-create за назвою)+Employee+UserAccount із заданою роллю для seed. Ідемпотентний seed не оновлює існуючі credentials; concurrent duplicate обробляється після відкату вкладеного write.
- `src/modules/employees/` — CRUD для автентифікованих: читання доступне всім ролям, POST — OWNER/RECRUITER, PATCH — OWNER/HR/MANAGER, DELETE — OWNER/HR; POST створює пов'язаний UserAccount із паролем форми, збереженим лише як bcrypt hash, і в тій самій транзакції відкриває баланси відпусток; `hireDate` (необов'язковий, за замовчуванням сьогодні за Europe/Kyiv) — якір нарахувань; PATCH змінює його лише OWNER/HR (інакше 404): нараховані рядки лишаються, якір балансу переноситься на нову дату, тільки якщо він ще не нарахував жодного періоду, у тій самій транзакції (`leaveBalanceService.afterHireDateChange`); версії salary й відкриті пейроли не змінюються. PATCH-перевірка MANAGER обмежена прямими підлеглими через hierarchyService.isManager. Salary — версії `EmployeeSalary` (`src/modules/salaries/`, /api/employees/:employeeId/salaries: GET історія, POST нова версія з effectiveFrom (за замовчуванням сьогодні, Europe/Kyiv), POST /:id/replace — виправлення: стара позначається superseded (хто й коли), нова з тією самою датою; рядки незмінні — тригер у міграції, одна активна версія на дату — partial unique). 409 — дата вже зайнята, дата раніше кінця останнього CLOSED/PAID пейролу компанії, або зміна валюти відкритого місяця з активними adjustments у старій валюті; валюта змінюється лише з 1-го числа (також на початку наступної версії), інакше 422. У тій самій Serializable-транзакції (FOR SHARE на OPEN пейроли від дати) `payrollEntryService.applySalaryVersion` переоцінює рядки OPEN пейролів у [effectiveFrom, наступна версія). POST /api/employees приймає salary (+currency, за замовчуванням USD) як першу версію від hireDate. Спільний employee-personal-data service повертає поточну salary (версія, чинна сьогодні) і дозволяє змінювати її OWNER, HR та прямому MANAGER; сам працівник бачить свою salary й історію, але не змінює їх; непрямий керівник — ні. `getSalaryViewScope` + `salaryScopeWhere` дають той самий фільтр для списків (payments, payroll-entries).
- `src/modules/notifications/` — внутрішній сервіс сповіщень для драйверів платформ і особиста скринька (API списку, лічильника, прочитання; дзвіночок у header). `notificationsService.notify(input, tx?)` приймає type (реєстр Zod-схем payload у notifications.schema.ts), payload, готовий title/body, локальний targetPath і кілька recipientAccountIds; пише в транзакції викликача або власній; неактивні акаунти та м'яко видалені компанії мовчки пропускає; дублікати за deduplicationKey не перезаписує. Повертає created/duplicateRecipientIds/skippedRecipientIds. Драйвер викликає registerChannel(name) на старті, далі outbox `notification_deliveries`: claimDeliveries (FOR UPDATE SKIP LOCKED, lease 5 хв), markDeliverySent/markDeliveryFailed за claim {id, attempt}; ретраї з експоненційною затримкою до 5 спроб, доставка at-least-once. lastError не має містити секретів. Dev-seed використовує ключі дедуплікації.
- `src/modules/telegram/` — драйвер каналу `telegram` і /api/telegram (GET статус, POST /link — одноразовий deep link на 15 хв, DELETE — відʼєднати; зміни з Origin). `TelegramConnection` — один на акаунт, chatId унікальний, токен лише як sha256. TELEGRAM_ENABLED default false; при true TELEGRAM_BOT_TOKEN/TELEGRAM_BOT_USERNAME перевіряються до listen, APP_BASE_URL необовʼязковий (посилання в повідомленнях). Worker у процесі app: long polling `/start <token>` (один інстанс на токен) і доставка з outbox; кожен процес, що створює сповіщення, викликає `telegramService.registerChannel()` (app, daily:process). Новий тип сповіщення мусить задати в `NOTIFICATION_EXTERNAL_CONTENT` (notifications.constants.ts, спільне з email), чи текст іде назовні (`full`) чи лише загальна фраза (`generic` — зарплати й виплати). Картка підключення — на /profile (`profile-telegram.js`).
- `src/modules/email-notifications/` — драйвер каналу `email` (nodemailer, SMTP) і /api/email-notifications (GET налаштування, PATCH { subscribed } з Origin). Opt-in: `UserAccount.emailNotificationsEnabled` default false, лист іде на поточний email логіну. EMAIL_ENABLED default false; при true SMTP_HOST/SMTP_USER/SMTP_PASSWORD перевіряються до listen. Worker у процесі app, реєстрація каналу — як у Telegram. Перемикач — на /profile (`profile-email.js`).
- `src/modules/about-us/` — CRUD About Us: читання для автентифікованих ролей, зміни лише OWNER; SSR-сторінку About Us видалено у frontend-гілці.
- `src/modules/hierarchy/` — CRUD зв'язків керівник–підлеглий; захист циклів, самопризначення й дублікатів. Транзакції Serializable з максимум трьома спробами P2034.
- PATCH /api/profile змінює лише власний Employee: ім'я, login email і контактні поля. GET /hierarchy показує реальне дерево.
- `src/schemas/auth.schema.ts`, `src/schemas/jwt.schema.ts` — strict login та claims; JWT role береться з Prisma Role, типи виведені зі schema.
- `src/services/auth-rate-limit.service.ts` — спільний singleton, sliding window 5 failures/300s (env), черга email+IP. Технічні помилки не рахуються, успіх не стирає невдачі, заблоковані запити не подовжують вікно. Перезапуск скидає пам'ять, процеси не мають спільного ліміту.
- `src/middlewares/auth-origin.middleware.ts` — точний обов'язковий Origin за AUTH_ALLOWED_ORIGINS для state-changing auth, hierarchy, employee, profile, event, time-types та leave-requests routes.
- `src/utils/auth-cookie.util.ts` — HttpOnly, SameSite=Lax, host-only, Path=/; встановлення/очищення видаляють legacy cookie на /api. Cache-Control: no-store. Logout очищає cookie, але не відкликає JWT.

- `src/config/jwt.config.ts` — єдине джерело TTL (JWT_EXPIRES_IN, default 3600); JWT_SECRET без default, мінімум 32 байти. `src/utils/jwt.util.ts` і isAuth перевіряють HS256, signature, expiry та claims.
- `src/middlewares/access.middleware.ts` — `accessFor(roles)` перевіряє лише `req.user.role`; кожен route має явне правило, а `PUBLIC` застосовується до відкритих. Після `isAuth` відсутня роль або недозволена роль отримує 404, ідентичний відсутньому ресурсу. Порядок у захищеному маршруті: `isAuth, accessFor(["OWNER", "WORKER"])`.
- `src/config/auth.config.ts` — BCRYPT_COST (12), LOGIN_MAX_FAILED_ATTEMPTS (5), LOGIN_ATTEMPT_WINDOW_SECONDS (300), AUTH_COOKIE_SECURE та список origins. Secure=false тільки для development.
- `src/scripts/auth-seed.script.ts`, `src/config/seed.config.ts` — `npm run db:seed` створює по 20 акаунтів у `Default company` (example1–5 і 11–25@example.com) та `Second company` (example6–10 і 26–40@example.com): у кожній компанії один OWNER, 7 MANAGER (зокрема Senior Manager 2–4) і по 4 RECRUITER, HR, WORKER; позиція відповідає назві (Owner → CEO тощо), телефон, месенджери, досвід і сертифікати заповнені фейковими даними. Створює ієрархію з кількох рівнів, додаючи зв'язки лише для підлеглих без керівника. Ідемпотентно; наявні credentials, зв'язки та compensation не змінює (compensation створюється лише тим, у кого його ще немає); у профілі заповнює лише порожні поля, а seed-акаунту з роллю, відмінною від конфігу (колишні Owner 2–4), виставляє роль і ім'я з конфігу. Також створює мок-естімейти з `MOCK_SEED_ESTIMATES`: новий (за назвою в компанії) вмикає лише у вказаних проєктах, у решті він вимкнений; наявні естімейти та їхні статуси не змінює. Тест — `tests/script/auth-seed.script.test.ts`. Запуск лише за NODE_ENV=development; credentials не беруться з env і не логуються, у БД лише bcrypt hash.
- `src/scripts/time-types-seed.script.ts` — викликається з `npm run db:seed` після акаунтів; `provisionTimeTypes(companyId)` дає кожній не видаленій компанії системні типи `SYSTEM_TIME_TYPES` (2 WORK з WorkTimePolicy.defaultMultiplier: work, overtime_work — Holiday Work і Training немає (Training уже створений у наявних БД лишається, seed його не видаляє); 7 LEAVE з LeavePolicy без грантів і нарахувань — компанія налаштовує їх сама: paid_time_off і personal_leave — баланс, оплачено ×1; paid_day_off — баланс, ×0.8; paid_sick_leave — без балансу, ×1; unpaid_leave, unpaid_sick_leave, unpaid_day_off — без балансу й оплати, без річних лімітів — їх задає компанія; це продуктові значення, не вимоги закону). Ідемпотентно: createMany skipDuplicates за codeName (і за назвою), наявні типи, назви, isActive і множники не змінює; policy (work чи leave) додає лише системним типам без неї й лише своєї категорії. Компанії створюються лише seed-ом, тому інших точок провізіонування немає. Проєкти не чіпає. Після нього seed викликає `leaveBalanceService.processAll()` (баланси й initialGrant seed-працівникам). Тест — `tests/script/time-types-seed.script.test.ts`.
- `src/scripts/demo-seed.script.ts` — `npm run db:seed:demo` після `db:seed`: обʼємні дані для ручних перевірок (лише NODE_ENV=development, один раз — маркер demo1@example.com; повтор нічого не змінює, після збою посередині потрібна чиста БД). Усе через доменні сервіси: по 20 додаткових працівників (demo1–40@example.com, той самий пароль, що в seed), проєкти з типами, налаштовані політики відпусток (зокрема річні ліміти всіх типів без балансу), версії salary, робочі дні за 4 попередні місяці й поточний, запити відпусток, бонуси, команди, кімнати, події, естімейти, сповіщення. Чотири попередні місяці закриті й повністю PAID (аванс 20-го числа місяця й зарплата 5-го наступного для кожного п'ятого, решті — одна виплата; `paidAt` виставляється на ці дати), поточний лишається OPEN. GOOGLE_CALENDAR_ENABLED примусово false. Тест — `tests/script/demo-seed.script.test.ts`.
- `src/modules/auth-ssr/` — GET /login; після входу захищений GET /home (дашборд за роллю з реальних даних: працівники, проєкти й дедлайни, події, сповіщення; метрики без джерела даних показують "—"; картка Vacation balance у WORKER показує залишок одного LEAVE-типу (за замовчуванням paid_time_off) з вибором типу в кастомному селекті `invoice-select.js`, вибір зберігається в localStorage — `auth-ssr.home-leave.ts` поверх `getLeaveBankData`; Open/Pending approvals у OWNER/HR/MANAGER — кількість PENDING відпусток, які саме цей користувач може погодити (`homeRepository.leaveReviewCount`)), GET /profile редагує власні ім'я й контакти через PATCH /api/profile і під формою показує банк відпусток (`partials/leave-bank.njk`; заголовок — вкладка-закладка над карткою, на всю ширину лівої колонки; leave-bank.js задає картці Profile information min-height = висота правої колонки − закладка й піднімає закладку в це місце; заголовок — посилання #leave-bank з плавною прокруткою, дані — `authPageService.getLeaveBankData` → чиста `buildLeaveBank` у `auth-ssr.leave-bank.ts`: картки всіх активних LEAVE-типів в одній каруселі (понад три — горизонтальний скрол): з балансом — доступно = баланс − ще не використані дні APPROVED, окремо PENDING, нарахування й наступна дата; без балансу за поточний рік — з yearlyLimit залишок ліміту (пн–пт дні APPROVED/COMPLETED і PENDING), шкала й дата скидання, без ліміту — кількість використаних днів; акордеони власних запитів (скасування через PATCH /api/leave-requests/:id/cancel) та історії балансу (догрузка /api/leave-balances/transactions); логіка — `src/public/js/leave-bank.js`, стилі — `src/public/css/leave-bank.css`); фото профілю зберігається в EmployeePhoto, завантаження власного через PUT /api/employees/:id/photo (до 5 MiB). GET /design-preview відкритий.
- `src/modules/employees-ssr/` — захищені GET /employees/:id/profile і /employees/create (окремого списку /employees немає — працівники переглядаються в /hierarchy); `src/modules/employee-profile-ssr/` рендерить профіль поточного акаунта.
- `src/modules/hierarchy-ssr/` — GET /hierarchy формує реальне дерево; пошук, фільтри й керування зв'язками; вкладка Leave використовує /api/events.
- `src/modules/teams/` — CRUD команд і учасників компанії; читання для всіх ролей, зміни для OWNER/MANAGER із перевіркою Origin. GET /api/employees приймає teamId. POST /api/projects/:id/teams додає поточний активний склад в одній транзакції.
- `src/modules/time-types/` — /api/time-types, каталог типів компанії `TimeType` (enum `TimeTypeCategory` WORK/LEAVE, name, `eventType` у відповіді для LEAVE, незмінний `codeName` — `@@unique([companyId, codeName])`, isActive). Робочі налаштування — окрема 1:1 `WorkTimePolicy.defaultMultiplier` (лише пропозиція для проєкту); LEAVE-тип policy мати не може: складений FK `[timeTypeId, companyId, timeTypeCategory]` + CHECK WORK у міграції. Читання (GET /, /:id, разом із неактивними) — усі ролі; PATCH /:id (name, isActive, defaultMultiplier — хоча б одне; defaultMultiplier для LEAVE — 422) — OWNER/MANAGER з перевіркою Origin. Створення й видалення немає: типи лише з seed/міграції, вимкнення не чіпає повʼязаних записів. Назва унікальна в компанії без урахування регістру (`nameKey`), P2002 → 409. Кожен LEAVE-тип має 1:1 `LeavePolicy` (спільна для всіх працівників компанії): hasBalance, initialGrant, accrualAmount + accrualInterval + accrualUnit (`LeaveAccrualUnit` DAY/WEEK/MONTH/YEAR; CUSTOM з UI — дні з DAY; місяць і рік — календарні), allowNegativeBalance, isPaid, payMultiplier (оплачений день = 8 год × ставка × множник), yearlyLimit (лише без балансу — CHECK `leave_policies_yearly_limit_shape` у міграції `20261211120000_leave_yearly_limit`, наявним політикам ліміту не ставить; null — без ліміту; hasBalance=true скидає його). WORK-тип мати її не може (складений FK + CHECK LEAVE); узгодженість полів — CHECK у міграції `20261205140000_leave_policies` і та сама перевірка в service (422). Повертається в `leavePolicy` типу; PATCH /:id/leave-policy (OWNER/MANAGER, Origin) зливає передані поля з поточними (hasBalance=false, accrualAmount=0, isPaid=false скидають залежні поля) і міняє на місці — історію нарахувань не переписує; у тій самій транзакції баланси типу спершу нараховуються за старою policy, зміна розкладу (interval/unit) переносить якір на кінець останнього завершеного періоду (або сьогодні, якщо старої accrual не було), а новий чи збільшений initialGrant діє лише для балансів, відкритих після зміни (нові працівники): наявним незастосовані гранти закриваються (`closePendingGrants`). Версій policy немає. Вимкнення LEAVE-типу (PATCH /:id isActive=false) спершу нараховує зароблене й зупиняє accrual; повторне ввімкнення переносить якір на сьогодні, тож періоди вимкнення не нараховуються; баланси, гранти й погоджені відпустки лишаються. Кастомні типи — наступний етап.
- `src/modules/leave-balances/` — /api/leave-balances (GET ?employeeId=, без нього — свій) і /api/leave-balances/transactions (employeeId, timeTypeId, page/limit, hasNext, нові першими); лише читання для всіх ролей за правилом перегляду salary (OWNER/HR — уся компанія, прямий MANAGER — ще й підлеглі, кожен — свої; інакше 404). `EmployeeLeaveBalance` — один на працівника й LEAVE-тип (зокрема без балансу — там завжди 0): balance Decimal(8,2), accrualAnchor (Date, спершу `Employee.hireDate`), accruedPeriods, grantedAt; складені FK на Employee і `[timeTypeId, companyId, timeTypeCategory]` (CHECK LEAVE). Кожна зміна — рядок `EmployeeLeaveTransaction` (ACCRUAL > 0, USAGE < 0 — CHECK; UPDATE/DELETE блокує тригер; `@@unique([companyId, idempotencyKey])`: `grant:{employeeId}:{timeTypeId}`, `accrual:{employeeId}:{timeTypeId}:{anchor}:{n}`). Нарахування ліниве: кожне читання, створення працівника, зміна policy, seed і `npm run daily:process` (`src/scripts/daily-process.script.ts`, для cron) у Serializable-транзакції (3 спроби P2034/P2002) відкривають відсутні баланси поточним працівникам, застосовують initialGrant один раз (не звільненим) і нараховують кожен завершений період: кінець n-го = anchor + n × interval (календарно, `src/utils/leave-accrual.util.ts`, дати Europe/Kyiv), період зараховується в день завершення, неповний — ні, після звільнення (deletedAt) — ні; лічильник рухається умовним updateMany. Той самий settle споживає APPROVED-запити відпусток, чий день настав: кожен пн–пт день — USAGE −1 з `leaveRequestId` (лише для типів з балансом), `usedThrough`/`usedDays` рухаються умовним updateMany, після останнього дня (або дня звільнення) — COMPLETED. Міграція `20261205160000_leave_balances` дала наявним працівникам hireDate = дата міграції та баланси з initialGrant.
- `src/modules/leave-requests/` — /api/leave-requests: `EmployeeLeaveRequest` (цілі дні [startDate, endDate] включно, `days` — пн–пт без свят, ≤366 календарних днів, FK на баланс `[employeeId, timeTypeId, companyId]`, CHECK-и й partial EXCLUDE `employee_leave_request_no_overlap` для PENDING/APPROVED/COMPLETED у міграції `20261205180000_leave_requests`, не описані в Prisma). POST — будь-яка роль, лише для себе (Origin): активний LEAVE-тип (невідомий 404, WORK 422, вимкнений 409), без перетину з іншими запитами й без не REJECTED робочих днів із записами часу в будні дні періоду (409), для типу з балансом без allowNegativeBalance — balance − незаспоживані дні інших APPROVED ≥ days (409); для типу з yearlyLimit пн–пт дні PENDING/APPROVED/COMPLETED запитів кожного календарного року, якого торкається період (`workingDaysInYear`), разом із новими ≤ ліміту (409 з роком і залишком); статус PENDING. PATCH /:id/approve і /:id/reject — лише прямий керівник (Hierarchy), а працівника без керівника — OWNER; інші — 404, свій — 409; approve у Serializable-транзакції перевіряє активність типу, години, баланс і річний ліміт (лише APPROVED/COMPLETED) ще раз і одразу споживає дні, що вже настали. PATCH /:id/cancel — лише автор: PENDING або APPROVED до першого дня (Europe/Kyiv) → CANCELLED, використані дні не повертаються. Читання (GET /, /:id) — правило перегляду salary; без employeeId — усе видиме (status=PENDING — черга рецензента), from/to — перетин днів. Запис часу (POST /api/work-days/entries) на будній день під PENDING/APPROVED/COMPLETED відпусткою — 409. Для оплачуваного типу (`LeavePolicy.isPaid`) POST — 409, якщо будній день періоду в CLOSED/PAID пейролі; approve у тій самій транзакції рахує кожен пн–пт день у пейролі його місяця як `PayrollEntryLeave` (PK [leaveRequestId, leaveDate], 480 хв, знімки typeName і payMultiplier, hourlyRate дня, amount = 8 × payMultiplier × hourlyRate; місяць без пейролу врахує дні при відкритті; CLOSED/PAID — 409), а cancel APPROVED прибирає ці дні (CLOSED/PAID — 409); міграція `20261205230000_payroll_paid_leave`. Звільнення після approve дні не прибирає. Approve в тій самій транзакції створює подію-відсутність (`Event.leaveRequestId`, id події = id запиту, тип — `leaveEventType(codeName)` з `src/modules/time-types/time-type.constants.ts`, назва — назва типу, цілі дні Europe/Kyiv від першої півночі до півночі після останнього дня, власник — активний акаунт працівника (інакше рецензента), учасник — працівник; інші події не блокують), Google — останнім кроком із best-effort undo; cancel APPROVED видаляє її. Міграція `20261205200000_leave_request_events`.
- `src/modules/project-time-types/` — /api/projects/:projectId/time-types (змонтовано в `src/routes/api/index.ts` перед /projects, router з mergeParams): WORK-тип компанії, доданий до проєкту з множником, що там платиться (`ProjectTimeType.timeTypeId` → TimeType, власної назви немає — name/codeName з типу компанії; складений FK `[projectId, companyId]`, Cascade від проєкту). Проєкт і тип мають належати компанії з JWT, інакше 404. Читання для всіх ролей і лише `isActive: true` (з `timeTypeIsActive`); зміни — OWNER/MANAGER з перевіркою Origin. POST { timeTypeId, multiplier? } — лише активний WORK (LEAVE — 422, вимкнений — 409), без multiplier бере defaultMultiplier; новий проєкт у транзакції створення отримує копії всіх активних WORK-типів компанії з їхнім defaultMultiplier (`projectTimeTypeRepository.copyCompanyDefaults`, лише відсутні типи) — далі це окремі записи проєкту, зміна defaultMultiplier їх не чіпає; на сторінці проєкту блок Hour rates (`src/public/js/project-rates.js`): усі ролі бачать множник проєкту поруч із компанійним, OWNER/MANAGER — Edit, Reset до компанійного, Remove і додавання відсутнього активного типу; один активний запис на тип у проєкті: `activeTimeTypeId` (timeTypeId для активного, NULL для неактивного, CHECK у міграції) + `@@unique([projectId, activeTimeTypeId])`, P2002 → 409. PATCH /:id/multiplier деактивує поточний запис і створює новий (новий id), щоб записи часу зберігали свій множник; DELETE — лише isActive=false. Операції — у Serializable-транзакції з трьома спробами P2034. Записати години можна лише на активний тип проєкту, чий тип компанії увімкнений. Міграція `20261205120000_company_time_types` перенесла пресет у TimeType (id збережено, leave-подібні назви → LEAVE, Paid Public Holiday — неактивний LEAVE), привʼязала типи проєкту за назвою (відсутні назви стали новими WORK-типами) і деактивувала ті, що збіглися з LEAVE.
- `src/modules/work-days/` — /api/work-days, робочі дні працівника: `EmployeeWorkDay` (один на працівника й `workDate` — календарний день Europe/Kyiv, у відповіді YYYY-MM-DD) зі статусом DRAFT → PENDING → APPROVED/REJECTED на весь день і рядки `EmployeeTimeEntry` (один на день + проєкт + тип проєкту — unique, `minutes` 1–1440, CHECK; сума дня ≤ 1440). Читання (GET /, /:id) — правило перегляду salary; без employeeId — усе видиме (status=PENDING — черга рецензента), from/to — за workDate, page/limit, hasNext. POST /entries — будь-яка роль, лише для себе (Origin): день знаходиться або створюється в DRAFT, той самий проєкт + тип додає хвилини до наявного рядка (коментарі через новий рядок); проєкт — активний свій (власник або учасник), тип — активний тип саме цього проєкту з увімкненим типом компанії (інакше 404); `time` у форматі форми "02h 30m"/"2h"/"45m" (`src/utils/duration.util.ts`). PATCH/DELETE /entries/:id — лише автор, для DRAFT/REJECTED дня (REJECTED → DRAFT, review-поля очищуються); при зміні projectId typeId обов'язковий (422). DELETE /:id — свій DRAFT/REJECTED, а OWNER/HR/прямий керівник — лише REJECTED. PATCH /:id/submit (лише автор, день з рядками, не в майбутньому — 422), /:id/approve, /:id/reject (обов'язковий rejectionReason): рецензенти — OWNER/HR/прямий керівник; день менеджера погоджує він сам або його прямий керівник; свій день інший рецензент — 409. Переходи — умовний updateMany за статусом. Будній день під PENDING/APPROVED/COMPLETED відпусткою — 409. Будь-яка зміна дня в місяці CLOSED/PAID пейролу — 409. Approve в тій самій транзакції відкриває пейрол місяця (`payrollService.openMonth`) і рахує кожен рядок рівно один раз (`payrollEntryService.addApprovedDay`). Транзакції Serializable, 3 спроби на конфлікт серіалізації (`isTransactionConflict`) і на гонку створення дня/рядка (P2002).
- `src/modules/payrolls/` — /api/payrolls, щомісячні пейроли компанії (EmployeePayroll): один на компанію й календарний місяць Europe/Kyiv ([1-ше, 1-ше наступного) як @db.Date; unique `[companyId, periodStart]` і CHECK у міграції; `src/utils/payroll-month.util.ts`). `workingHours` = пн–пт × 8 у місяці без свят. Читання (GET /, /:id, нові місяці першими, без сум) — усі ролі; зміни — OWNER/HR з перевіркою Origin. Ручного створення, PATCH і DELETE немає: `payrollService.openMonth` відкриває місяць у транзакції, якій він уперше потрібен (approve робочого дня, adjustment, `npm run daily:process` → `openCurrentMonths`), майбутній місяць — 409. При відкритті створюються EmployeePayrollEntry для кожного працівника, не звільненого до periodStart, і підтягуються вже APPROVED дні, погоджені оплачувані відпустки й непривʼязані adjustments місяця. Статус `PayrollStatus`: OPEN → CLOSED (PATCH /:id/close: лише після кінця місяця, без PENDING/REJECTED робочих днів і без PENDING оплачуваних відпусток місяця; DRAFT-дні місяця видаляються, кількість — `deletedDraftDays`) → PAID автоматично: виплата, після якої сума PAID-виплат дорівнює totalAmount кожного entry (від'ємний total — 0), переводить пейрол у PAID у тій самій транзакції; CLOSED → OPEN (PATCH /:id/reopen) лише без виплат, крім REJECTED і CANCELLED. `assertMonthOpen` (FOR SHARE на рядок місяця) робить CLOSED/PAID місяць незмінним для робочих днів, відпусток, adjustments і нових версій salary (409); виплати створюються лише для CLOSED.
- `src/modules/payroll-entries/` — /api/payroll-entries (GET ?payrollId=, GET /:id з lines, leaveLines і adjustments), тільки читання для всіх ролей за правилом перегляду salary (OWNER/HR — уся компанія, прямий MANAGER — ще й підлеглі, кожен — свої). PayrollEntryService викликається всередині транзакцій payrolls/work-days/leave-requests/salaries/financial-adjustments. Ставка — на кожному врахованому рядку: `hourlyRate` = версія salary, чинна на день рядка, / workingHours місяця (6 знаків, ROUND_HALF_UP); без salary — 0. Валюта entry — валюта версії, чинної на кінець місяця (без salary — UAH). Нова версія salary переоцінює рядки OPEN пейролів від своєї дати (див. employees). `PayrollEntryTime` — один рядок на кожен запис часу APPROVED дня (PK timeEntryId, складені FK з companyId на запис часу, entry й тип проєкту): workDate, minutes, знімок typeName і multiplier, hourlyRate, amount = minutes / 60 × multiplier × hourlyRate з одним округленням до копійок (ROUND_HALF_UP; перераховується при зміні ставки); hours у відповіді — minutes / 60 до 2 знаків. Запис рахується рівно один раз; підтягування при створенні пейролу бере лише записи без PayrollEntryTime. Підсумки за типом (`lines` у GET /:id) групуються при читанні (`groupTimesByType`), тому не можуть розійтися з записами. `PayrollEntryLeave` — оплачені дні відпусток (див. leave-requests), групуються в `leaveLines` при читанні й перераховуються при зміні ставки разом із годинами; totalAmount = Σ PayrollEntryTime.amount + Σ PayrollEntryLeave.amount + BONUS − DEDUCTION активних привʼязаних adjustments; перераховується після кожної зміни врахованих годин/adjustments. Працівник без entry (найнятий пізніше) отримує його при першому використанні.
- `src/modules/payments/` — /api/payments, виплати за EmployeePayrollEntry (EmployeePayment). Читання (GET / з payrollEntryId/employeeId/status і page/limit/hasNext, GET /:id) — для всіх ролей за правилом перегляду salary: OWNER/HR — уся компанія, прямий MANAGER — ще й підлеглі, кожен — свої; GET /:id використовує employeePersonalDataService.mayAccess, список — salaryScopeWhere у запиті. Зміни — OWNER/HR (уся компанія) і MANAGER (лише прямі підлеглі за правилом зміни salary, свої — ні; інакше 404) з перевіркою Origin: POST / і окремі PATCH /:id/submit (DRAFT→PENDING), /:id/approve і /:id/reject (PENDING→APPROVED/REJECTED; reject з обов'язковим rejectReason, rejectedById/rejectedAt — міграція `20261219120000_payment_reject_reason`, старі REJECTED без причини), /:id/pay (APPROVED→PAID, paidAt з сервера), /:id/cancel (APPROVED→CANCELLED з обов'язковим cancelReason, cancelledById — Employee актора, cancelledAt з сервера; гонка pay/cancel — 409 тому, хто другий). Сповіщення в транзакції переходу (актору — ні, усі `generic`): submit і reject — `payment.submitted`/`payment.rejected` OWNER/HR і прямим керівникам працівника, pay — `payment.paid` працівнику. Список повертає employeeName/position, periodStart, payrollStatus, entryTotalAmount і фільтрує ще за payrollId; `countByStatus` — лічильники вкладок. PATCH /:id (лише amount) і DELETE /:id (hard) — тільки для DRAFT; для решти статусів і загального status-route немає. POST і зміна суми DRAFT — лише для entry CLOSED пейролу; сума всіх виплат entry, крім REJECTED і CANCELLED, ≤ totalAmount (інакше 409); reopen пейролу ці статуси теж не блокують. Операції в Serializable-транзакції (3 спроби P2034), переходи — умовний updateMany за очікуваним статусом; інший статус — 409, чужий запис — 404.
- `src/modules/payroll-ssr/` — робота з виплатами (OWNER/HR/MANAGER, іншим 404; у sidebar пункти Payroll і Payments): GET /payroll — місяці з кількістю працівників і сумами за валютами (`payrollEntryService.summarizeByPayroll`), Close/Reopen лише OWNER/HR; GET /payroll/:id — працівники місяця з нараховано/виплачено/в процесі/залишок (`listByPayroll` + `summarizePayments`), бічна панель деталей (/api/payroll-entries/:id + виплати), Create payment (за замовчуванням залишок) і масові чернетки на залишок для CLOSED місяця; GET /payments?status=&payrollId=&employeeId=&page= — черга за статусами з лічильниками, дії рядка й масові submit/approve/pay, reject/cancel з причиною. MANAGER бачить свої виплати, але дії на них не показуються. Суми форматує `money()` з payload. Логіка — `src/public/js/payroll.js`, стилі — `src/public/css/payroll.css`, спільні діалоги — `partials/payroll-dialogs.njk`. На /home картка Payments to approve (PENDING у межах видимості) замість заглушок у OWNER/HR/MANAGER.
- `src/modules/financial-adjustments/` — /api/financial-adjustments, бонуси/штрафи працівників (EmployeeFinancialAdjustment). Лише OWNER/HR для читання й змін; POST і DELETE перевіряють Origin. Оновлення немає: запис незмінний після створення. POST перевіряє, що працівник належить компанії з JWT (інакше 404); звільненому — лише з effectiveAt до дати звільнення (інакше 422). `effectiveAt` (необов'язковий, за замовчуванням now) визначає період: у тій самій Serializable-транзакції через payrollEntryService.linkAdjustment запис привʼязується до entry працівника в пейролі місяця effectiveAt (місяць відкривається, якщо його ще немає; майбутній лишається непривʼязаним до відкриття) і перераховує totalAmount; CLOSED/PAID — 409; валюта має збігатися з валютою entry (інакше 409). Відповідь містить payrollId або null. DELETE — лише isActive=false, видаляє PayrollEntryAdjustment і перераховує totalAmount; неактивні не повертаються (404). GET / фільтрує за employeeId і type.
- `src/modules/projects/` та `src/modules/projects-ssr/` — мультитенантний CRUD проєктів; проєкт має title, description, optional owner/budget/deadline, `currency` (enum Currency, за замовчуванням USD), `billingType` (`ProjectBillingType` HOURLY/MONTHLY/FIXED/NON_BILLABLE — що означає budget), `status` (`ProjectStatus` PLANNED/ACTIVE/ON_HOLD/COMPLETED/ARCHIVED), `isPrivate`, clientName/clientContact (порожній рядок → null), tenant-scoped links і команду через EmployeeProject. `isActive` лишився прапорцем для логування часу й читачів: true лише для ACTIVE (CHECK `projects_is_active_matches_status` у міграції `20261212120000_project_settings`, репозиторій ставить його зі статусу); PATCH з isActive (кнопка на сторінці) — це ACTIVE/ON_HOLD, разом зі status — 422. Приватний проєкт бачать лише OWNER, HR, власник і команда (`projectVisibility(viewer)` у repository; іншим — 404 у GET/PATCH/DELETE /api/projects і SSR-сторінках; той самий фільтр — у лічильнику й дедлайнах /home і списку проєктів форми інвойсу; без viewer — seed і внутрішні виклики — видно все; Timesheet бере всі проєкти, бо обмежений видимими людьми; вкладені /api/projects/:id/teams|estimates|time-types приватність поки не перевіряють). Сповіщення (`projects.notifications.ts`, у транзакції запису, автору зміни — ні): `project.member_added` новим учасникам, `project.owner_assigned` новому власнику, `project.status_changed` власнику й команді; `project.deadline_approaching` за 7, 1 і 0 днів — у `npm run daily:process` з ключем дедуплікації. Сторінка /projects/:id — на всю ширину: рядок плиток Status/Budget/Deadline/Team, далі колонки Overview, Hour rates, Links і бокові Client/Owner/Team; форми створення й редагування мають статус, тип оплати, валюту, клієнта й приватність; їхні select-и — спільні кастомні випадашки `src/public/js/custom-select.js` + `src/public/css/custom-select.css` (`<select data-custom-select>`; нативний select лишається значенням форми й надсилає change, розмір — змінними `--custom-select-*`). API атомарно зберігає links та team.
-
- `src/routes/api/index.ts` — /auth, /about-us, /docs, /employees, /estimates, /events, /files, /hierarchy, /notifications, /profile, /projects, /projects/:projectId/time-types, /teams, /time-types, /work-days, /payrolls, /payroll-entries, /payments, /financial-adjustments, /leave-balances, /leave-requests, /rooms (кімнати для ROOM_BOOKING: подія бронювання вимагає `roomId` без перетину, іншим типам він заборонений); `src/routes/ssr/index.ts` реєструє сторінки під /.

- `docs/openapi.yaml` — єдиний контракт API, Swagger UI /api/docs; `docs/auth-integration.md` — конфігурація, seed та dev-перевірка. JSON login/logout: success і message, без JWT/строку дії.
- `src/middlewares/validate.middleware.ts` — єдина strict Zod-валідація тіла; parsed data замінюють req.body; {} вирішує schema. Невідомі поля відхиляються.
- `src/middlewares/error.middleware.ts`, `src/utils/error.util.ts`, `src/constants/api-messages.constants.ts` — один ApiError/errorHandler та `{ success: false, message, details: [] }`. Валідація 422, malformed JSON 400, oversized 413, charset/encoding 415. API та SSR 404 не розкривають захищений ресурс; SSR рендерить safe error.njk без технічних деталей. Сирі exceptions/SQL/секрети не логувати.
- `src/config/prisma.config.ts` — один lazy PrismaClient, log: []; під час імпорту немає підключення чи логів.
- `prisma/schema.prisma` — Company, Employee profile fields (усі optional), EmployeeCompensation, UserAccount з унікальними employeeId/email, Prisma Role; SQL-міграції не переписувати. Міграція `20261110120000_add_companies_multi_tenancy` переносить наявні рядки в `Default company`, яку створює лише за наявних даних.
- Auth unit-тести: `tests/auth/auth.service.test.ts`, `tests/auth/auth-rate-limit.service.test.ts`. Попередні тести CRM-102.2/UserAccount/SSR збережені.
- `src/views/` — Nunjucks; шрифт Inter (400–700) підключається з Google Fonts у `base/base.njk`; спільні header/sidebar — `src/views/partials/`; спільні стилі та перемикач навігації — `src/public/css/app-shell.css`, `src/public/js/navigation.js`. `src/public/` — static. `dist/` і `node_modules/` не редагувати.
- `src/modules/events/` — спільні події для всіх авторизованих ролей; відсутності (ABSENCE_EVENT_TYPES) не створюються й тип на них не змінюється через /api/events (422) — це запити відпусток, подія з'являється після approve; подію з leaveRequestId не можна змінити, видалити чи змінити учасників (409), старі відсутності без неї лишаються редагованими; GET /api/events?scope=mine повертає лише події, де акаунт — автор або його Employee — учасник (календар використовує саме його, вкладка Leave в ієрархії — scope=all за замовчуванням); лише автор UserAccount може змінювати подію/учасників або видаляти з точною confirmationTitle. Автор не стає учасником автоматично. Шість EventType (зокрема ROOM_BOOKING); створити або перенести подію на дату раніше сьогоднішньої (у її часовому поясі) не можна; завершену подію (останній день раніше сьогодні) не можна змінити, видалити чи змінити учасників, подію, що триває, — можна, але не завершити вчорашнім днем; EventParticipant пов'язаний з Employee без вимоги акаунта.
- EventRepository керує Serializable-транзакцією з максимум трьома спробами P2034; EventService виконує всі перевірки й writes в одному tx. Інтервали [start,end), суміжні дозволені; Meeting/Room Booking — у межах одного локального дня, відсутності (ABSENCE_EVENT_TYPES) — до 366 днів; останнього учасника видалити не можна. `src/utils/event-time.util.ts` через Temporal polyfill обчислює локальні дні/місяці та DST; timestamptz(3) зберігає інстанти, IANA-зона — окремо.
- Google Calendar: `src/services/google-calendar.service.ts` (OAuth2 refresh token одного Google-акаунта CRM + fetch, без googleapis) і `src/config/google-calendar.config.ts` (GOOGLE_CALENDAR_ENABLED, default false; при true OAuth-змінні перевіряються до listen). Refresh token — `npm run google:auth` (`src/scripts/google-oauth.script.ts`, loopback для Desktop OAuth client). БД — джерело правди, читання лише з БД, напрям лише CRM → Google. Акаунт CRM — організатор; учасники з активним UserAccount запрошуються за email логіну (attendees, sendUpdates=all, RSVP зберігається при оновленні). EventService пише в Google останнім кроком транзакції (помилка → rollback і 502), при невдалому коміті best-effort відкочує Google. `Event.googleEventId` = UUID без дефісів, null — ще не синхронізовано. companyId/owner/type/усі учасники — у extendedProperties.private. Зміна email у профілі оновлює запрошення лише при наступній зміні події. Деталі — docs/google-calendar.md.
- `src/modules/calendar-ssr/` — GET /calendar рендерить `pages/calendar.njk` за Figma "Calendar" (лише місяць — Week/Day поки вимкнені кнопки без логіки, міні-календар, створення з кнопки або кліку по клітинці → вибір типу → форма; Leave/Sick Leave/Vacation/Time Off — форма запиту відпустки (тип з активних LEAVE з тим самим `eventType`; під ним — доступний баланс, залишок річного ліміту чи використані дні та пн–пт дні запиту; понад баланс без allowNegativeBalance чи понад річний ліміт кнопка надсилання вимкнена (сервер теж відповідає 409), дані — `leaveFormSummary` у JSON-скрипті `#calendar-leave-bootstrap` з екранованим `<`; дати, коментар → POST /api/leave-requests, подія з'явиться після погодження; у деталях такої події — лише Cancel leave до першого дня), для Meeting/Room Booking — учасники + Add yourself; діалоги members/delete, тости; селекти діалогу — кастомні списки `customSelect` поверх прихованого нативного `<select>`, який лишається значенням форми й джерелом change); логіка — `src/public/js/calendar.js`, ассети — `src/public/icons/calendar/`. All day у UI = 00:00–23:59 (бекенд не має allDay), Подієвий API /api/events захищено isAuth, зміни також перевіряють Origin. Контракт — docs/openapi.yaml.
- `src/modules/timesheet-ssr/` — захищений GET /timesheet?month=YYYY-MM&hide=reported,approved,billed&people=<id>,<id>&projects=<id> рендерить `pages/timesheet.njk` (у sidebar активний Calendar). Сітка рендериться на сервері: години з `workDayService.listPeriod` (весь місяць, правило перегляду salary), рядки працівник → проєкт (лише з годинами), Daily/Weekly/Monthly total (`timesheet-ssr.grid.ts`); DRAFT і PENDING — reported, APPROVED — approved, REJECTED — rejected, billed поки нічого не означає. Filters → Employee обирає людей із видимих (`workDayService.listViewableEmployees`, себе першим, кнопка Only me); без вибору — усі видимі, обраний без годин лишає порожній рядок; Filters → Project лишає години лише обраних проєктів, підсумки перераховуються (OWNER/HR бачать у списку всі проєкти; інші — лише ті, де видимі їм люди є власниками, учасниками чи мають години в цьому місяці, плюс уже обрані). Статус-чіпи, вибір людей і зміна місяця перезавантажують сторінку; Форма Log time пропонує лише самого себе, власні активні проєкти та їхні увімкнені типи годин; деталі дня й типи передаються JSON-скриптом `#timesheet-bootstrap` з екранованим `<`. Збереження, дії в Logged Hours, Overtime і групування з Filters ще не підключені. Логіка — `src/public/js/timesheet.js`, ассети — `src/public/icons/timesheet/`.
- `src/modules/salary-ssr/` — захищений GET /salary рендерить `pages/salary.njk` у трьох виглядах, вибір через шестірню в шапці (`?view=changes|history|yearly` зберігає HttpOnly cookie `salary_view` на Path=/salary і робить redirect на /salary; без cookie — changes). Дані — реальні власні місяці payroll через `payrollEntryService.getOwnHistory(actor)` (EmployeePayrollEntry: рядки часу й оплачуваної відпустки, активні бонуси/штрафи за effectiveAt, платежі PAID); рядки з multiplier > 1 — overtime, решта — база; місяць Paid, коли платежі PAID покривають totalAmount (дата виплати — останній платіж), інакше Upcoming без дати; норма = workingHours payroll. "Salary changes list": транзакції Salary (база + overtime, з годинами) / Bonus / Fine (− червоним), нові зверху; query `from`/`to` (YYYY-MM-DD, за замовчуванням поточний місяць, некоректні → дефолт, обернений діапазон міняється місцями); виділений верхній блок — діапазон і загальна сума (нарахування − штрафи). "Salary history": без верхнього блоку, по одній виплаті на місяць (дата виплати, сума, статус Paid / Upcoming), `<details>` розгортає ставку, години, базу, overtime, бонуси, штрафи; поточний місяць — нараховане на сьогодні. Обидва списки — `page` по 15, понад останню → остання. "Yearly table": `?year=` (немає даних/некоректний → останній рік), ‹ рік ›, рядок на місяць (години/норма, ставка, база, overtime, бонуси, штрафи, разом, статус), підсумковий рядок і «Paid so far», якщо є невиплачені місяці. Логіка — `src/public/js/salary.js`.
- `src/modules/settings-ssr/` — захищений GET /settings?tab=work|leave|invoices (лише OWNER/MANAGER, іншим 404; пункт у sidebar теж лише для них) рендерить `pages/settings.njk`: вкладка Work time — типи WORK (перейменування, defaultMultiplier, isActive), Leave — типи LEAVE з LeavePolicy (назва, isActive, policy через PATCH /api/time-types/:id/leave-policy), Invoices — дефолти нового інвойсу та реквізити продавця (/api/invoices/seller, зміна лише OWNER). Дані — `timeTypeService.getAll`; зміни йдуть у наявний /api/time-types. Логіка — `src/public/js/settings.js`.
- `npm run test:calendar:integration` — тільки development і явний запуск: міграції/HTTP/конкурентні запити в новій випадковій схемі dev-БД з очищенням лише цієї схеми; не входить до npm test/CI unit tests.
- `npm run test:finance:integration` (`tests/integration/finance.integration.ts`) — так само лише development і явний запуск у новій випадковій схемі dev-БД (`DROP SCHEMA` лише її): міграції двічі, конкурентне відкриття місяця, логування часу, подвійний approve, зміна salary проти close, pay проти cancel, одна версія salary на дату й DB-гарантії (тригер незмінності salary, CHECK-и). Серіалізаційні конфлікти raw-запитів приходять як P2010 з SQLSTATE 40001/40P01 — усі finance-репозиторії ретраять їх через `src/utils/transaction.util.ts` (`isTransactionConflict`) разом із P2034.

## Команди

Інвойси доступні OWNER та MANAGER через /invoices і /api/invoices. За замовчуванням продавець береться з налаштувань поточної компанії; OWNER зберігає їх із форми. Інвойс зберігає власну копію реквізитів. Новий інвойс завжди Draft (POST з іншим статусом — 422), статус не приймається в POST/PUT (422) і змінюється лише PATCH /:id/issue (Draft), /pay (Issued), /cancel (Draft або Issued) з перевіркою Origin (`invoice.constants.ts`); редагувати (PUT) можна лише Draft, інакше 409; переходи — умовний updateMany. Знижка у відсотках застосовується до кожної позиції перед податком. Для інвойсів `generateInvoicePdf` у `src/modules/invoices/invoice-pdf.service.ts` приймає готові дані та суми й повертає PDF як Buffer. Дефолти нового інвойсу — `Company.invoiceDefaults` (GET/PUT /api/invoices/defaults, OWNER/MANAGER; `defaultsSchema`: валюта, строк оплати в днях, податок, знижка, одиниця, тексти, префікс номера) і `Company.invoiceNextNumber`: без номера інвойс отримує префікс + лічильник (4 цифри), зайняті вручну номери пропускаються. `npm run invoice:pdf:demo` створює два приклади у `dist/invoice-demo/`.

Виконуй з кореня проєкту. Менеджер пакетів — npm; зберігай `package-lock.json`, не додавай lock-файли інших менеджерів.

| Команда                      | Призначення / передумови                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `npm ci`                     | Встановити залежності за lock-файлом; потрібна активна версія Node.js.                     |
| `npx prisma generate`        | Оновити Prisma Client після встановлення залежностей або зміни схеми.                      |
| `npm run start:dev`          | Nodemon + tsx, стеження за `.ts` у `src`; потрібні env та доступна БД.                     |
| `npx tsc --noEmit`           | Перевірити типи без створення `dist`.                                                      |
| `npm run build`              | Компілювати TypeScript у `dist`.                                                           |
| `npm start`                  | Виконати `node dist/app.js`; див. застереження щодо ESM нижче.                             |
| `npm run docker:dev`         | Зібрати й запустити dev app + PostgreSQL; працює у foreground.                             |
| `npm run docker:dev:down`    | Зупинити dev-оточення без видалення volume.                                                |
| `npm run docker:dev:migrate` | `prisma migrate dev` у запущеному dev-контейнері; створює/застосовує міграції, змінює БД.  |
| `npm run docker:prod`        | Зібрати й запустити production у background; старт застосовує `prisma migrate deploy`.     |
| `npm run docker:prod:down`   | Зупинити production-оточення без видалення volume.                                         |
| `npx prisma validate`        | Перевірити Prisma-схему; потрібен заданий `DATABASE_URL`.                                  |
| `npm run daily:process`      | Щоденний cron: місяць пейролу, нарахування відпусток, нагадування про дедлайни; змінює БД. |
| `npm run db:seed:demo`       | Обʼємні демо-дані після `db:seed`, лише development; триває кілька хвилин, змінює БД.      |

Юніт-тести використовують Vitest у `dependencies`. ESLint 9 перевіряє код через `npm run lint`; Prettier форматує через `npm run format`. Не звітуй про неіснуючі перевірки. Не запускай production, міграції чи зупинку сервісів як звичайну перевірку зміни коду.

## Межі шарів і нові модулі

Потік запиту: **router → validation → asyncCatch(controller) → service → repository → Prisma**.

| Файл `src/modules/<module-name>.*.ts` | Відповідальність                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `router`                              | Шляхи, HTTP-методи, порядок middleware, експорт router за замовчуванням.                                                 |
| `controller`                          | Прочитати валідований запит, викликати service, сформувати HTTP-відповідь. Без запитів до БД і бізнес-правил.            |
| `service`                             | Бізнес-правила, перевірки існування, виклики repository, доменні помилки через `ApiError`. Без Express Request/Response. |
| `repository`                          | Prisma-запити та операції з даними. Без HTTP-відповідей і статусів.                                                      |
| `schema`                              | Zod-схеми вхідних даних. Для PATCH використай `.partial()`, якщо це відповідає вимогам.                                  |
| `types`                               | DTO через `z.infer<typeof schema>`; не дублюй поля Zod-схем вручну.                                                      |
| `constants`                           | Повторювані повідомлення та константи цього домену.                                                                      |

- Новий CRUD-модуль будуй за прикладами `example` нижче в цьому документі. Не створюй порожні файли для невикористаних шарів.
- Класи називай `<Module>Controller`, `<Module>Service`, `<Module>Repository`; експортуй також екземпляри `<module>Controller`, `<module>Service`, `<module>Repository`.
- Залежності передавай через `constructor(private readonly ... = existingInstance)`, як у прикладах нижче. Використовуй спільний PrismaClient, не створюй клієнт на кожен запит.
- Методи controller, які передаєш у router, прив'язуй через `.bind(this)` у конструкторі за поточним шаблоном.
- Підключай API-router у `src/routes/api/index.ts`; SSR-router — у `src/routes/ssr/index.ts`. Не накопичуй доменні маршрути в `app.ts`.
- Усередині модуля використовуй відносні імпорти; спільні компоненти — через наявні `#config`, `#middlewares`, `#constants`, `#schemas`, `#types`, `#utils`, `#modules`, `#routes`.
- Для нового модуля достатньо `#modules/<module>/...`; не додавай окремий alias для кожного домену без потреби.

## Єдиний стиль коду

- У новому коді: 4 пробіли, подвійні лапки, крапки з комою, завершальні коми в багаторядкових об'єктах/списках, пробіл після коми та навколо операторів. Не переформатовуй сторонні ділянки заради стилю.
- Файли — `<module>.<role>.ts`; класи/типи — PascalCase, змінні/методи — camelCase, групи констант — UPPER_SNAKE_CASE. Зберігай наявні імена публічних експортів.
- Імпорти групуй: зовнішні залежності → внутрішні aliases → відносні → `import type`; групи відділяй порожнім рядком. Для типів використовуй `import type`.
- Для внутрішніх ESM-імпортів вказуй `.js`, навіть коли джерело — `.ts`. Це стосується також `import type`. Не додавай імпортів без розширення.
- Не додавай `any`, `@ts-ignore` чи необґрунтованих `!` і `as`. Для невідомих значень використовуй `unknown` і звуження типів; типізація не замінює runtime-валідацію.
- Ідентифікатори в коді — англійською. Повідомлення користувачу зберігай мовою відповідного модуля; зараз у проєкті є українські й англійські повідомлення, не перекладай існуючі без задачі.
- Коментарі пояснюють причину або обмеження, а не переказують код. Уникай очевидних коментарів, зайвих абстракцій і створення загального helper заради одного виклику.

## Валідація та контракт API

- POST/PATCH — validateBody(schema), /:id — validateParams(uuidSchema), далі asyncCatch(controller). Дані для service беруться після Zod parsing.
- Єдина валідація без режимів і auth-залежностей: не-об'єктне/відсутнє тіло — 400; поля/UUID — 422. Порожній {} валідний, якщо це дозволяє schema.
- Всі помилки передавати next/throw ApiError; тільки errorHandler формує JSON. API-помилки мають success=false, message, details завжди масив (field/message). Внутрішні SQL/exception.message/stack не повертати й не логувати.
- Статуси — HttpStatus. Загальні повідомлення — API_MESSAGES, auth-повідомлення — текстові рядки AUTH_MESSAGES.
- Успіх: success=true і message для create/update/delete та login/logout; читання може містити публічну entity/entities. Create — 201, решта — 200; не додавати data wrapper.
- Token, строк дії, passwordHash і credentials не включати до JSON. JWT доступний лише в HttpOnly cookie.
- express.json() працює стандартно; нестандартні parser, режими та окремі auth-error класи не додавати.

## База даних і конфігурація

- Зміни моделей починай з `prisma/schema.prisma`; зберігай SQL-міграції у `prisma/migrations`. Не переписуй уже застосовану історію міграцій.
- У документованому прикладі `Example.id` — String із UUID, створеним PostgreSQL через `gen_random_uuid()`; `createdAt` має `@default(now())` і `@map("created_at")`. Для нових аналогічних моделей дотримуйся цього підходу, якщо немає іншої вимоги.
- Для пов'язаних записів, що мають змінитися атомарно, використовуй Prisma-транзакцію в межах шару даних. Уникай небезпечного raw SQL із конкатенацією вхідних даних.
- Не використовуй `prisma db push` замість історії міграцій. Reset БД, видалення volume та руйнівні міграції потребують явного дозволу користувача.
- Назви env: `DATABASE_URL`, `PORT`, `NODE_ENV`, `JWT_SECRET`, `JWT_EXPIRES_IN`; Compose також використовує `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_DB`, `DATABASE_PORT`.
- `.env` ігнорується Git. Не друкуй його вміст, не додавай секрети в код, документацію чи логи. Для опису конфігурації достатньо назв змінних і безпечних placeholders.

## Відомі особливості — не витрачай час на повторне відкриття

- Стиль старих файлів змішаний; це не привід для масового форматування. Застосовуй стандарт вище до свого коду.
- `package.json#imports` спрямовані на `./src/`. Production Dockerfile замінює їх на `./dist/` у контейнері. Локальний `npm start` такої заміни не робить; успішна компіляція не гарантує успішний запуск.
- У старому коді є імпорти без `.js` (зокрема в `app.ts`) і прямі імпорти Prisma runtime. Якщо задача стосується production/ESM, перевір їх разом з aliases; для інших задач не розширюй scope автоматично.
- `import "dotenv/config"` виконується перед імпортами модулів у app/seed. Prisma підключається лише на першому запиті.
- Production Dockerfile копіює `src/views` і `src/public`; окремого етапу збірки assets немає. Порожні views/public не зберігаються Git. Перед задачею Docker-збірки перевір наявність цих каталогів.
- `errorHandler` повертає SSR-помилки через safe error.njk зі збереженням HTTP-статусу; API отримують JSON без stack чи внутрішнього повідомлення.
- JWT не використовує express-session. Trust proxy=false для прямого доступу; при reverse proxy довіру налаштувати явно для реальної інфраструктури.

## Як працювати швидко та перевіряти зміни

1. Визнач модуль/шар задачі за картою вище. Почни з `rg --files src prisma` або адресного `rg -n <symbol> src`; читай лише знайдені файли й прямі залежності. Не скануй `node_modules`, `dist`, `.git`, lock-файл чи весь репозиторій без потреби.
2. Перед редагуванням перевір `git status --short`; збережи сторонні зміни. Обери найменшу зміну, що повністю вирішує задачу; не додавай залежності, фреймворки чи нові архітектурні шари без потреби.
3. Для змін JavaScript/TypeScript виконай `npm run lint`; для TypeScript також `npx tsc --noEmit`. Для змін збірки — `npm run build`; для Prisma-схеми — `npx prisma validate` і `npx prisma generate`. Перевірки без змін коду не потребують запуску БД.
4. Для зміни поведінки API перевір релевантні сценарії: успіх, неправильне тіло/id, відсутній запис. Використовуй Vitest для юніт-тестів, а перевірку HTTP/БД виконуй окремо в dev-оточенні. Не вигадуй результатів і не встановлюй тестовий стек для дрібного рефакторингу.
5. Якщо перевірка заблокована середовищем, повідом точну причину; не встановлюй інструменти й не міняй конфігурацію лише заради документаційної задачі. Повідомлення Node shim про відсутність активної версії Node.js означає проблему середовища, а не діагностику помилки коду.
6. Перед завершенням перевір diff, випадкові файли й секрети. У відповіді коротко зазнач зміни, виконані перевірки та реальні обмеження. Не повторюй повний аналіз архітектури.
7. Якщо задача змінює структуру, scripts, контракт або описані особливості, онови відповідний пункт цього `AGENTS.md`. Зберігай його коротким: правила й карта, а не журнал кожної виконаної задачі.

## ESLint, Prettier і CI

- `npm run lint` — ESLint 9 із JS/TS recommended і eslint-config-prettier. Конфіг: `eslint.config.js`; `dist`, `node_modules`, `coverage` та кеш npm виключено.
- `npm run lint:openapi` — перевіряє `docs/openapi.yaml` за правилами `redocly.yaml`. Виконується локально після змін контракту та в CI. Перевіряє структуру, посилання, використання компонентів і відповідність прикладів схемам; не замінює перевірку бізнес-вимог та FE/BE review.
- `@typescript-eslint/no-explicit-any` і `@typescript-eslint/consistent-type-imports` — errors. Використовуй `unknown` зі звуженням типів та `import type`; не вимикай правила заради проходження CI. Невикористані обов'язкові аргументи middleware позначай префіксом `_`.
- `npm run format` — Prettier із `.prettierrc`: semi true, singleQuote false, tabWidth 4, trailingComma all, printWidth 100. Виключення — у `.prettierignore`. Для локальної зміни формату можна запускати Prettier тільки для змінених файлів; не переформатовуй сторонній код без потреби.
- TypeScript зафіксовано в сумісній гілці 6.0: поточний typescript-eslint не підтримує TypeScript 7. Не обходь peer dependencies через force/legacy-peer-deps.
- CI автоматично форматує PR із гілок цього репозиторію через npm run format; після успішних перевірок комітить зміни у гілку PR. Forks, Dependabot і push у master/staging проходять лише prettier --check. Не додавай pull_request_target чи force push для обходу обмежень. Після коміту бота синхронізуй локальну гілку.
- `.github/workflows/ci.yml` запускається для push і pull request у master/staging. Кроки: Node.js 24 → npm ci → генерація Prisma → lint → типи src → типи тестів. Юніт-тести запускаються через npm test.

## Юніт-тести (Vitest)

Vitest встановлено в `dependencies` за вимогою користувача. Середовище — Node.js; конфігурація шукає тільки `tests/**/*.test.ts`. Імпортуй `describe`, `it`, `expect`, `vi` явно з `vitest`; глобальні функції вимкнені. Моки очищуються й spies відновлюються після кожного тесту.

| Що тестуємо              | Шлях                                         |
| ------------------------ | -------------------------------------------- |
| Шар доменного модуля     | `tests/<module>/<module>.<layer>.test.ts`    |
| Middleware               | `tests/middleware/<name>.middleware.test.ts` |
| Script                   | `tests/script/<name>.script.test.ts`         |
| Utils                    | `tests/utils/<name>.utils.test.ts`           |
| Інший спільний компонент | `tests/<category>/<name>.<category>.test.ts` |

Наприклад: `tests/customer/customer.service.test.ts`, `tests/customer/customer.repository.test.ts`, `tests/middleware/validate.middleware.test.ts`, `tests/script/import.script.test.ts`, `tests/utils/error.utils.test.ts`. Не розміщуй тести у `src`, не використовуй `.spec.ts` і не відновлюй демонстраційний модуль заради тестів.

| Команда                                               | Призначення                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| `npm test`                                            | Одноразово запустити всі юніт-тести.                        |
| `npm run test:watch`                                  | Запустити тести у watch-режимі.                             |
| `npm test -- tests/customer/customer.service.test.ts` | Запустити конкретний файл.                                  |
| `npm run test:typecheck`                              | Перевірити типи тестів і конфігурації без генерації файлів. |

- Тестуй поведінку: успіх, граничні значення й очікувані помилки. Використовуй зрозумілі назви сценаріїв; дотримуйся порядку підготовка → дія → перевірка.
- Юніт-тести не запускають сервер, Docker, міграції та не підключаються до справжньої БД. Не імпортуй `src/app.ts`.
- Для service підміняй repository, для controller — service; для repository підміняй PrismaClient. Якщо імпорт запускає спільний PrismaClient, мокай його модуль через `vi.mock` до імпорту тестованого компонента.
- Для middleware підміняй `req`, `res`, `next`; перевіряй статус, тіло відповіді й передачу керування. Приведення типів допустимі для часткових Express/Prisma doubles у тестах; не перенось їх у production-код.
- Складні загальні fixtures/helpers додавай лише коли вони потрібні кільком тестам. Не додавай залежності coverage/UI без окремої потреби.
- Vitest виконує TypeScript без перевірки типів: після зміни тестів запускай відповідні тести та `npm run test:typecheck`; після зміни production-коду також `npx tsc --noEmit`.

## SSR Module Structure

An SSR module assembles page data from domain services and renders Nunjucks templates. It consists of four files:

```text
src/modules/ssr/
├── ssr.constants.ts
├── ssr.service.ts
├── ssr.controller.ts
└── ssr.routes.ts
```

Flow: **routes → asyncCatch(controller) → params/query validation → SSR service → domain services → render**. SSR does not need a separate repository: database access is already encapsulated in domain modules.

| File         | What to write                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `constants`  | `PAGE_PATH` with template paths and `PAGE_DATA` with `css`, `js`, `activePage` for each page.                                                                                             |
| `service`    | The `ssrService` object: one method per page, domain service calls, payload returns, and pagination calculations. No Express, render, or direct Prisma queries.                           |
| `controller` | The `ssrMainController` object: validates params/query, calls the corresponding SSR service method, renders `PAGE_PATH.KEY` with `{ ...PAGE_DATA.KEY, ...payload }`. No database queries. |
| `routes`     | Express Router, page URLs, each asynchronous controller wrapped with `asyncCatch`, and a default export.                                                                                  |

### Short Instructions for AI

- For each page, add the same key to `PAGE_PATH` and `PAGE_DATA`, a service/controller method, and a route in `ssr.routes.ts`. Check consistency across all five locations; do not accidentally copy another page's service call.
- Always write `.njk` paths as **`pages/<name>`**: `PAGE_PATH.HOME = "pages/home"` corresponds to `src/views/pages/home.njk`. In `res.render`, use the constant without `.njk`, without `src/views/`, and without a leading `/`. Page URLs and template paths are different values.
- `css` and `js` are resource names used by the template; `activePage` is the active navigation item key. A detail page may share its parent's activePage. Do not add an asset builder: resources live in `src/public`.
- Independent queries may use `Promise.all`. Pass only required public data to the template; do not log the full payload or pass tokens/passwords.
- Validate params and query using Zod schemas before the service call. Reuse domain schemas; for SSR pagination, validate positive integer page/limit and cap limit. Do not use `Number(req.query.page)` or `as string` instead of validation.
- `currentPage` must match the page used for offset. Preserve filters in paginationQuery through `URLSearchParams`; forward missing-record errors through asyncCatch to the shared errorHandler.
- Register the module in `src/routes/ssr/index.ts`: import `#modules/ssr/ssr.routes.js` and call `router.use("/", ssrRoutes)`. `app.ts` already mounts the SSR registry under `/`.
- For SSR, use service/controller objects as shown below, without `this`; this pattern does not require `.bind(this)`. The middleware alias in this project is **`#middlewares`**, not `#middleware`.
- Place tests in `tests/ssr/ssr.service.test.ts`, `tests/ssr/ssr.controller.test.ts`, `tests/ssr/ssr.routes.test.ts`: mock domain services and verify the render path, payload, validation, and pagination without a database.

Example short prompts for AI:

- "Create an SSR module with constants, service, controller, routes for pages [list]. Templates: pages/[names]; data comes from [domain services]."
- "Add page [name] to SSR: PAGE_PATH/PAGE_DATA, service/controller, GET [URL], template pages/[name]."
- "Add pagination to SSR page [name]: Zod page/limit validation, count/getPaginated, currentPage, pagesQuantity, and preserved filters in links."

### Examples of the Four SSR Files

In this example, IDs have type string after UUID validation at the HTTP boundary. The domain announcementsQuerySchema must return page/limit as positive integers (limit ≤ 100) and projectId as an array of UUID strings, defaulting to []; verify this when connecting the dependency.

This is a documentation example based on the provided sample: the listed domain modules and templates do not necessarily exist in CRM. Check actual exports and dependency signatures when implementing it. Do not automatically create these pages because the example exists.

### ssr.constants.ts

```ts
export const PAGE_PATH = {
    HOME: "pages/home",
    ABOUT_US: "pages/about-us",
    SERVICES: "pages/services",
    TEAM: "pages/team",
    DONATES: "pages/donates",
    DONATES_DETAILS: "pages/donate",
    ANNOUNCEMENTS: "pages/announcements",
    ANNOUNCEMENTS_ONE: "pages/announcements-one",
    USEFUL: "pages/useful",
    REG_VETERANS: "pages/reg-veterans",
    REG_VOLUNTEERS: "pages/reg-volunteers",
    REPORTS: "pages/reports",
    REPORTS_ONE: "pages/reports-one",
    SHOP: "pages/shop",
    SHOP_ONE: "pages/shop-one",
};

export const PAGE_DATA = {
    HOME: { css: "home", js: "home", activePage: "home" },
    ABOUT_US: { css: "about-us", js: "about-us", activePage: "about-us" },
    SERVICES: { css: "services", js: "services", activePage: "directions" },
    TEAM: { css: "team", js: "team", activePage: "team" },
    DONATES: { css: "donate", js: "donate", activePage: "donate" },
    DONATES_DETAILS: {
        css: "donates-details",
        js: "donates-details",
        activePage: "donate",
    },
    ANNOUNCEMENTS: {
        css: "announcements",
        js: "announcements",
        activePage: "announcements",
    },
    ANNOUNCEMENTS_ONE: {
        css: "announcements-one",
        js: "announcements-one",
        activePage: "announcements",
    },
    USEFUL: { css: "useful", js: "useful", activePage: "useful" },
    REG_VOLUNTEERS: {
        css: "reg-volunteers",
        js: "reg-volunteers",
        activePage: "registrations",
    },
    REG_VETERANS: {
        css: "reg-veterans",
        js: "reg-veterans",
        activePage: "registrations",
    },
    REPORTS: { css: "reports", js: "reports", activePage: "reports" },
    REPORTS_ONE: { css: "reports-one", js: "reports-one", activePage: "reports" },
    SHOP: { css: "shop", js: "shop", activePage: "shop" },
    SHOP_ONE: { css: "shop-one", js: "shop-one", activePage: "shop" },
};
```

### ssr.service.ts

```ts
import { contactsService } from "#modules/contacts/contacts.service.js";
import { aboutUsService } from "#modules/about-us/aboutUs.service.js";
import { valuesService } from "#modules/values/values.service.js";
import { faqService } from "#modules/faq/faq.service.js";
import { feedbackService } from "#modules/feedback/feedback.service.js";
import { partnersService } from "#modules/partners/partners.service.js";
import { servicesService } from "#modules/services/services.service.js";
import { teamService } from "#modules/team/team.service.js";
import { fundraisersService } from "#modules/fundraisers/fundraisers.service.js";
import { fundraisersDetailsService } from "#modules/fundraisers-details/fundraisers-details.service.js";
import { announcementsService } from "#modules/announcements/announcements.service.js";
import { usefulCategoriesService } from "#modules/useful-categories/useful-categories.service.js";
import { registrationsService } from "#modules/registrations/registrations.service.js";
import { reportsService } from "#modules/reports/reports.service.js";
import { projectsService } from "#modules/projects/projects.service.js";
import { productsService } from "#modules/products/products.service.js";

export const ssrService = {
    async home() {
        const contacts = await contactsService.getAll();
        const projects = await projectsService.getAll();

        return { contacts, projects };
    },

    async aboutUs() {
        const contacts = await contactsService.getAll();
        const aboutUs = await aboutUsService.get();
        const values = await valuesService.getAll();
        const faq = await faqService.getAll();
        const feedback = await feedbackService.getAll();
        const partners = await partnersService.getAll();
        const products = await productsService.getAll();

        return { contacts, aboutUs, values, faq, feedback, partners, products };
    },

    async services() {
        const services = await servicesService.getAll();
        const contacts = await contactsService.getAll();

        return { services, contacts };
    },

    async team() {
        const team = await teamService.getAll();
        const contacts = await contactsService.getAll();

        return { team, contacts };
    },

    async donates() {
        const donates = await fundraisersService.getAll();
        const contacts = await contactsService.getAll();

        return { donates, contacts };
    },

    async donatesDetails(fundraiseId: string) {
        const jar = await fundraisersDetailsService.getJar(fundraiseId);
        const requisites = await fundraisersDetailsService.getRequisites(fundraiseId);
        const contacts = await contactsService.getAll();

        return { jar, requisites, contacts };
    },

    async announcements(page = 1, limit = 4, projectIds: string[] = []) {
        const safeLimit = limit > 0 ? limit : 4;
        const safePage = page > 0 ? page : 1;

        const totalAnnouncements = await announcementsService.count(projectIds);
        const pagesQuantity = Math.ceil(totalAnnouncements / safeLimit);

        const offset = (safePage - 1) * safeLimit;

        const [announcements, contacts] = await Promise.all([
            announcementsService.getPaginated({ offset, limit: safeLimit, projectIds }),
            contactsService.getAll(),
        ]);

        const currentPage = safePage;
        const paginationParams = new URLSearchParams({ limit: String(safeLimit) });
        projectIds.forEach((id) => paginationParams.append("projectId", id));
        const paginationQuery = `&${paginationParams.toString()}`;

        return { pagesQuantity, currentPage, announcements, contacts, projectIds, paginationQuery };
    },

    async announcementsOne(id: string) {
        const announcement = await announcementsService.getById(id);
        const contacts = await contactsService.getAll();

        return { announcement, contacts };
    },

    async useful() {
        const useful = await usefulCategoriesService.getAll();
        const contacts = await contactsService.getAll();

        return { useful, contacts };
    },

    async regVolunteers() {
        const links = await registrationsService.get();
        const contacts = await contactsService.getAll();

        return { links, contacts };
    },

    async regVeterans() {
        const links = await registrationsService.get();
        const contacts = await contactsService.getAll();

        return { links, contacts };
    },

    async reports(page = 1, limit = 4) {
        const safeLimit = limit > 0 ? limit : 4;
        const safePage = page > 0 ? page : 1;

        const totalReports = await reportsService.count();
        const pagesQuantity = Math.ceil(totalReports / safeLimit);

        const offset = (safePage - 1) * safeLimit;

        const [reports, contacts] = await Promise.all([
            reportsService.getPaginated({ offset, limit: safeLimit }),
            contactsService.getAll(),
        ]);

        const currentPage = safePage;

        return { pagesQuantity, currentPage, reports, contacts };
    },

    async reportsOne(id: string) {
        const report = await reportsService.getById(id);
        const contacts = await contactsService.getAll();

        return { report, contacts };
    },

    async shop() {
        const products = await productsService.getAll();
        const contacts = await contactsService.getAll();

        return { products, contacts };
    },

    async shopOne(id: string) {
        const product = await productsService.getById(id);
        const contacts = await contactsService.getAll();

        return { product, contacts };
    },
};
```

### ssr.controller.ts

```ts
import { z } from "zod";

import { announcementsQuerySchema } from "#modules/announcements/announcements.schema.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { PAGE_PATH, PAGE_DATA } from "./ssr.constants.js";
import { ssrService } from "./ssr.service.js";

import type { Request, Response } from "express";

const reportsQuerySchema = z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(4),
});

const render = (path: string, payload: object, res: Response) => {
    res.render(path, payload);
};

export const ssrMainController = {
    async home(_req: Request, res: Response) {
        const payload = await ssrService.home();
        render(PAGE_PATH.HOME, { ...PAGE_DATA.HOME, ...payload }, res);
    },

    async aboutUs(_req: Request, res: Response) {
        const payload = await ssrService.aboutUs();
        render(PAGE_PATH.ABOUT_US, { ...PAGE_DATA.ABOUT_US, ...payload }, res);
    },

    async services(_req: Request, res: Response) {
        const payload = await ssrService.services();
        render(PAGE_PATH.SERVICES, { ...PAGE_DATA.SERVICES, ...payload }, res);
    },

    async team(_req: Request, res: Response) {
        const payload = await ssrService.team();
        render(PAGE_PATH.TEAM, { ...PAGE_DATA.TEAM, ...payload }, res);
    },

    async donates(_req: Request, res: Response) {
        const payload = await ssrService.donates();
        render(PAGE_PATH.DONATES, { ...PAGE_DATA.DONATES, ...payload }, res);
    },

    async donatesDetails(req: Request, res: Response) {
        const { id } = uuidSchema.parse(req.params);
        const payload = await ssrService.donatesDetails(id);
        render(PAGE_PATH.DONATES_DETAILS, { ...PAGE_DATA.DONATES_DETAILS, ...payload }, res);
    },

    async announcements(req: Request, res: Response) {
        const { projectId: projectIds, page, limit } = announcementsQuerySchema.parse(req.query);
        const payload = await ssrService.announcements(page, limit, projectIds);
        render(PAGE_PATH.ANNOUNCEMENTS, { ...PAGE_DATA.ANNOUNCEMENTS, ...payload }, res);
    },

    async announcementOne(req: Request, res: Response) {
        const { id } = uuidSchema.parse(req.params);
        const payload = await ssrService.announcementsOne(id);
        render(PAGE_PATH.ANNOUNCEMENTS_ONE, { ...PAGE_DATA.ANNOUNCEMENTS_ONE, ...payload }, res);
    },

    async useful(_req: Request, res: Response) {
        const payload = await ssrService.useful();
        render(PAGE_PATH.USEFUL, { ...PAGE_DATA.USEFUL, ...payload }, res);
    },

    async regVolunteers(_req: Request, res: Response) {
        const payload = await ssrService.regVolunteers();
        render(PAGE_PATH.REG_VOLUNTEERS, { ...PAGE_DATA.REG_VOLUNTEERS, ...payload }, res);
    },

    async regVeterans(_req: Request, res: Response) {
        const payload = await ssrService.regVeterans();
        render(PAGE_PATH.REG_VETERANS, { ...PAGE_DATA.REG_VETERANS, ...payload }, res);
    },

    async reports(req: Request, res: Response) {
        const { page, limit } = reportsQuerySchema.parse(req.query);
        const payload = await ssrService.reports(page, limit);
        render(PAGE_PATH.REPORTS, { ...PAGE_DATA.REPORTS, ...payload }, res);
    },

    async reportsOne(req: Request, res: Response) {
        const { id } = uuidSchema.parse(req.params);
        const payload = await ssrService.reportsOne(id);
        render(PAGE_PATH.REPORTS_ONE, { ...PAGE_DATA.REPORTS_ONE, ...payload }, res);
    },

    async shop(_req: Request, res: Response) {
        const payload = await ssrService.shop();
        render(PAGE_PATH.SHOP, { ...PAGE_DATA.SHOP, ...payload }, res);
    },

    async shopOne(req: Request, res: Response) {
        const { id } = uuidSchema.parse(req.params);
        const payload = await ssrService.shopOne(id);
        render(PAGE_PATH.SHOP_ONE, { ...PAGE_DATA.SHOP_ONE, ...payload }, res);
    },
};
```

### ssr.routes.ts

```ts
import { Router } from "express";

import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";

import { ssrMainController } from "./ssr.controller.js";

const router = Router();

router.get("/", asyncCatch(ssrMainController.home));
router.get("/about-us", asyncCatch(ssrMainController.aboutUs));
router.get("/services", asyncCatch(ssrMainController.services));
router.get("/team", asyncCatch(ssrMainController.team));
router.get("/donate", asyncCatch(ssrMainController.donates));
router.get("/donate/:id", asyncCatch(ssrMainController.donatesDetails));
router.get("/announcements", asyncCatch(ssrMainController.announcements));
router.get("/announcements/:id", asyncCatch(ssrMainController.announcementOne));
router.get("/useful", asyncCatch(ssrMainController.useful));
router.get("/registration/volunteers", asyncCatch(ssrMainController.regVolunteers));
router.get("/registration/veterans", asyncCatch(ssrMainController.regVeterans));
router.get("/reports", asyncCatch(ssrMainController.reports));
router.get("/reports/:id", asyncCatch(ssrMainController.reportsOne));
router.get("/shop", asyncCatch(ssrMainController.shop));
router.get("/shop/:id", asyncCatch(ssrMainController.shopOne));

export default router;
```

## Complete Code Examples of the example Module

The complete code for each layer is shown below. This is a learning snapshot of the removed module; do not create its files, routes , or model without an explicit user task. Follow the style rules above in new code, including .js extensions in internal imports.

### example.repository.ts

```ts
import prisma from "#config/prisma.config.js";

import type { PrismaClient } from "@prisma/client";
import type { UUID } from "node:crypto";
import type { ExampleCreateInput, ExampleUpdateInput } from "./example.types";

export class ExampleRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async create(data: ExampleCreateInput) {
        return await this.db.example.create({ data });
    }

    async update(id: UUID, data: ExampleUpdateInput) {
        return await this.db.example.update({
            where: { id },
            data,
        });
    }

    async delete(id: UUID) {
        return await this.db.example.delete({
            where: { id },
        });
    }

    async getAll() {
        return await this.db.example.findMany();
    }

    async getById(id: UUID) {
        return await this.db.example.findUnique({
            where: { id },
        });
    }
}

export const exampleRepository = new ExampleRepository();
```

### example.service.ts

```ts
import { exampleRepository, ExampleRepository } from "./example.repository.js";
import { ApiError } from "#utils/error.util.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { EXAMPLE_FAILURE_MESSAGES } from "./example.constants.js";

import type { UUID } from "node:crypto";
import type { ExampleCreateInput, ExampleUpdateInput } from "./example.types.js";

export class ExampleService {
    constructor(private readonly repository: ExampleRepository = exampleRepository) {}

    async create(data: ExampleCreateInput) {
        return await this.repository.create(data);
    }

    async getAll() {
        return await this.repository.getAll();
    }

    async getById(id: UUID) {
        const item = await this.repository.getById(id);
        if (!item) {
            throw new ApiError(HttpStatus.NOT_FOUND, EXAMPLE_FAILURE_MESSAGES.NOT_FOUND);
        }

        return item;
    }

    async update(id: UUID, data: ExampleUpdateInput) {
        const isExist = await this.repository.getById(id);
        if (!isExist) {
            throw new ApiError(HttpStatus.NOT_FOUND, EXAMPLE_FAILURE_MESSAGES.NOT_FOUND);
        }

        return await this.repository.update(id, data);
    }

    async delete(id: UUID) {
        const isExist = await this.repository.getById(id);
        if (!isExist) {
            throw new ApiError(HttpStatus.NOT_FOUND, EXAMPLE_FAILURE_MESSAGES.NOT_FOUND);
        }

        return await this.repository.delete(id);
    }
}

export const exampleService = new ExampleService();
```

### example.controller.ts

```ts
import { exampleService, ExampleService } from "./example.service.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { EXAMPLE_SUCCESSFUL_MESSAGES } from "./example.constants.js";

import type { Request, Response } from "express";
import type { UUID } from "node:crypto";

export class ExampleController {
    constructor(private readonly service: ExampleService = exampleService) {
        this.create = this.create.bind(this);
        this.getAll = this.getAll.bind(this);
        this.getById = this.getById.bind(this);
        this.update = this.update.bind(this);
        this.delete = this.delete.bind(this);
    }

    async create(req: Request, res: Response) {
        const example = await this.service.create(req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: EXAMPLE_SUCCESSFUL_MESSAGES.CREATED,
            example,
        });
    }

    async getAll(req: Request, res: Response) {
        const examples = await this.service.getAll();

        res.status(HttpStatus.OK).json({
            success: true,
            examples,
        });
    }

    async getById(req: Request, res: Response) {
        const { id } = req.params as { id: UUID };
        const example = await this.service.getById(id);

        res.status(HttpStatus.OK).json({
            success: true,
            example,
        });
    }

    async update(req: Request, res: Response) {
        const { id } = req.params as { id: UUID };
        const example = await this.service.update(id, req.body);

        res.status(HttpStatus.OK).json({
            success: true,
            message: EXAMPLE_SUCCESSFUL_MESSAGES.UPDATED,
            example,
        });
    }

    async delete(req: Request, res: Response) {
        const { id } = req.params as { id: UUID };
        await this.service.delete(id);

        res.status(HttpStatus.OK).json({
            success: true,
            message: EXAMPLE_SUCCESSFUL_MESSAGES.DELETED,
        });
    }
}

export const exampleController = new ExampleController();
```

### example.router.ts

```ts
import express from "express";
import { exampleController } from "./example.controller.js";
import { exampleCreateSchema, exampleUpdateSchema } from "./example.schema.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { validateBody, validateParams } from "../../middlewares/validate.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";

const router = express.Router();

router.get("/", asyncCatch(exampleController.getAll));
router.get("/:id", validateParams(uuidSchema), asyncCatch(exampleController.getById));

router.post("/", validateBody(exampleCreateSchema), asyncCatch(exampleController.create));

router.patch(
    "/:id",
    validateParams(uuidSchema),
    validateBody(exampleUpdateSchema),
    asyncCatch(exampleController.update),
);

router.delete("/:id", validateParams(uuidSchema), asyncCatch(exampleController.delete));

export default router;
```

### example.schema.ts

```ts
import { z } from "zod";

export const exampleCreateSchema = z.object({
    name: z.string().min(1, "Name must have at least 1 character"),
    description: z.string().min(1, "Description must have at least 1 character"),
});

export const exampleUpdateSchema = exampleCreateSchema.partial();
```

### example.types.ts

```ts
import { z } from "zod";
import { exampleCreateSchema, exampleUpdateSchema } from "./example.schema";

export type ExampleCreateInput = z.infer<typeof exampleCreateSchema>;
export type ExampleUpdateInput = z.infer<typeof exampleUpdateSchema>;
```

### example.constants.ts

```ts
export const EXAMPLE_FAILURE_MESSAGES = {
    NOT_FOUND: "Example not found",
};

export const EXAMPLE_SUCCESSFUL_MESSAGES = {
    CREATED: "Example was created",
    UPDATED: "Example was updated",
    DELETED: "Example was deleted",
};
```

- `src/modules/estimates/` та сторінка `/projects/:id/estimates` (стара `/estimates` перенаправляє на /projects) — керування оцінками з діапазонами часу й оплати, валютою та активним статусом; API-контракт — `docs/openapi.yaml`. Естімейт спільний для всіх проєктів компанії; `ProjectEstimate` (рядок = увімкнений у проєкті) задає статус у проєкті. GET/POST /api/projects/:id/estimates і PATCH /api/projects/:id/estimates/:estimateId (лише isActive) повертають isActive проєкту: доданий в одному проєкті естімейт в інших і в нових проєктах вимкнений. Глобальний `Estimate.isActive` використовує лише старий /api/estimates.
