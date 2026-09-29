    # База даних платформи

_Статус: **чернетка для обговорення** · 2026-09-29. Багато рішень ще відкриті — див. позначки «🔶 обговорити» і §9._
_Пов'язані: [`architecture.md`](./architecture.md)._

БД: **PostgreSQL (Neon)**, доступ через **Prisma**. Тут описано, що зберігаємо, навіщо, і правила цілісності. Конкретні імена полів остаточно фіксуються в `prisma/schema.prisma`.

## 1. Принципи

1. **Таймлайн у базі не моделюємо.** Проєкт = рядок у БД + JSON-блоб у R2. Секвенції, bins, папки, пресети живуть у блобі; пише його тільки редактор (див. `architecture.md` §4.1).
2. **Файли — в R2, у БД тільки ключі й метадані.** Жодних бінарних даних у Postgres.
3. **Гроші й кредити — цілі числа** (мікродолари або кредити як `BigInt`/`Int`), ніколи не `Float`.
4. **Журнал usage тільки дописується.** Рядки не змінюються й не видаляються; баланс — похідний від журналу і змінюється разом із ним в одній транзакції.
5. **М'яке видалення** (`deletedAt`) для проєктів і файлів. Окрема фонова задача пізніше видаляє об'єкти з R2 і рядки остаточно.
6. **Ідентифікатори** — `cuid` (рядок). Не автоінкремент: id видно в URL і не повинні розкривати кількість записів.
7. **Час** — `timestamptz`, завжди UTC. Усі таблиці мають `createdAt`, змінювані — `updatedAt`.
8. **Схема змінюється тільки міграціями** (`prisma migrate dev` локально → `prisma migrate deploy` у CI). `db push` не використовуємо.

## 2. Загальна схема зв'язків

```mermaid
erDiagram
    User ||--o{ Account : "OAuth-акаунти"
    User ||--o{ Session : "сесії входу"
    User ||--o{ Project : "власник"
    User ||--o{ Font : ""
    User ||--o| Subscription : ""
    User ||--|| CreditBalance : ""
    User ||--o{ UsageHold : ""
    User ||--o{ UsageEntry : ""

    Project ||--o{ Asset : "файли"
    Project ||--o{ EditSession : "хто редагує"
    Project ||--o{ ProcessingJob : ""
    Project ||--o{ ProjectVersion : "якщо версії в MVP"

    Asset ||--o{ ProcessingJob : "обробка"
    Asset ||--o| Upload : "поки вантажиться"

    UsageHold ||--o| UsageEntry : "завершується списанням"
```

## 3. Акаунти

Таблиці **Better Auth** (схему генерує його CLI для Prisma): `User`, `Session`, `Account` (OAuth-акаунти й хеш пароля, якщо буде вхід паролем), `Verification` (коди й посилання для входу/підтвердження email). Сесії зберігаються в БД, у браузері — httpOnly cookie з ідентифікатором сесії (+ короткий кеш у cookie, щоб не ходити в БД на кожен запит). Так можна миттєво розлогінити користувача («вийти з усіх пристроїв», блокування) і бачити активні сесії. Пари access/refresh-токенів не використовуємо: редактор і платформа на одному домені, cookie безпечніша (недоступна для JS). Якщо з'явиться десктоп / мобільний застосунок / публічне API — додаємо плагін API keys або Bearer/JWT.

Якщо замовник захоче команди (§9.1), плагін **Organization** дає таблиці `Organization`, `Member`, `Invitation` з ролями й запрошеннями — `Workspace` не пишемо з нуля.

Наші поля в `User`:

| Поле | Тип | Навіщо |
|---|---|---|
| `role` | enum `USER` / `ADMIN` | доступ до адмінки |
| `storageUsedBytes` | BigInt | кеш зайнятого місця; оновлюється при `upload complete` і видаленні файлу, щоб не рахувати суму щоразу |
| `blockedAt` | timestamptz? | блокування акаунта адміном |

🔶 **обговорити:** способи входу (email magic link, Google, пароль?).

## 4. Проєкти

### `Project`

| Поле | Тип | Навіщо |
|---|---|---|
| `id` | cuid | `/editor/?project=ID` |
| `ownerId` | → User | власник (див. §9.1 про команди) |
| `name` | text | |
| `thumbKey` | text? | мініатюра для списку проєктів |
| `dataKey` | text? | ключ поточного блобу в R2; `null` у нового проєкту |
| `dataRevision` | int | номер ревізії блобу, див. нижче |
| `dataSizeBytes` | int | розмір блобу |
| `lastOpenedAt` | timestamptz? | сортування «нещодавні» |
| `deletedAt` | timestamptz? | м'яке видалення |

**Захист від перезапису з двох вкладок.** Редактор при `data/complete` передає ревізію, від якої він стартував. Сервер оновлює вказівник тільки якщо `dataRevision` у БД збігається, і збільшує її на 1. Інакше — `409 Conflict`. Кожна ревізія пишеться під новим ключем (`…/data/<revision>.json`), тож попередня версія не губиться до прибирання.

🔶 **обговорити:** скільки старих ревізій блобу тримати (N останніх / X днів) — це дешевий «відкат» навіть без повноцінних версій.

### `EditSession`

Хто зараз відкрив проєкт (маршрут `POST/DELETE /api/editor/projects/:id/session`).

| Поле | Тип | Навіщо |
|---|---|---|
| `projectId`, `userId` | → | |
| `clientId` | text | ідентифікатор вкладки |
| `lastSeenAt` | timestamptz | heartbeat; сесії без heartbeat > N хв вважаються закритими |

Унікальність: (`projectId`, `clientId`).

### `ProjectVersion` / `ProjectBranch` — тільки якщо версії в MVP

Редактор уже має клієнт версій (`version:list/commit/read/restore/checkout/branchCreate/diff`). Граф: коміт (`id`, `projectId`, `parentId`, `message`, `dataKey`, `createdAt`), гілка (`projectId`, `name`, `headCommitId`). Сам знімок — блоб у R2.

🔶 **обговорити:** потрібні в MVP чи ні (`architecture.md` §9.5). Якщо ні — таблиць не створюємо, вистачає ревізій блобу.

## 5. Файли, завантаження, обробка

### `Asset`

| Поле | Тип | Навіщо |
|---|---|---|
| `id` | cuid | |
| `projectId` | → Project | |
| `ownerId` | → User | перевірка доступу й квоти одним запитом |
| `kind` | enum `VIDEO` / `AUDIO` / `IMAGE` | |
| `originalName` | text | як назвав користувач (тільки для показу) |
| `mimeType` | text | |
| `sizeBytes` | BigInt | |
| `sourceKey` | text | ключ оригіналу в R2 |
| `status` | enum `UPLOADING` / `PROCESSING` / `READY` / `FAILED` | |
| `durationMs`, `width`, `height`, `fps`, `hasAudio`, `videoCodec`, `audioCodec` | числа/текст? | результат `probe` |
| `proxyKey`, `thumbKey`, `waveformKey`, `audioProxyKey` | text? | похідні; заповнюються контейнером або браузером |
| `tags` | text[] | `PATCH …/assets/:id/meta` |
| `deletedAt` | timestamptz? | |

Індекс: (`projectId`, `deletedAt`) для `GET …/assets`.

🔶 **обговорити — вставка файлу з іншого проєкту** (`link-project-asset`): створюємо новий `Asset` з тим самим `sourceKey` (без копіювання в R2)? Тоді при видаленні треба перевіряти, чи на ключ ще хтось посилається, а квоту рахувати один раз. Альтернатива — копіювати об'єкт у R2 (простіше, але дорожче за місцем).

🔶 **обговорити:** результати `scenes` і транскрипт — окремі таблиці чи JSON у R2 з ключем у `Asset`. Пропозиція: у R2, бо редактор читає їх цілком і в базі по них не шукаємо.

### `Upload`

Незавершене завантаження (схема з Elevate 2.0).

| Поле | Тип | Навіщо |
|---|---|---|
| `id` | cuid | `uploadId`, який браузер передає в `complete` |
| `userId`, `assetId` | → | |
| `r2Key` | text | |
| `r2UploadId` | text? | для multipart |
| `sizeBytes`, `partCount` | | перевірка на `complete` |
| `status` | enum `PENDING` / `COMPLETED` / `ABORTED` / `EXPIRED` | |
| `expiresAt` | timestamptz | після цього фонова задача робить abort у R2 |

### `ProcessingJob`

| Поле | Тип | Навіщо |
|---|---|---|
| `id` | cuid | передається в контейнер і повертається в callback |
| `assetId`, `projectId`, `userId` | → | |
| `type` | enum `PROBE` / `THUMBNAIL` / `WAVEFORM` / `PROXY` / `SCENES` / `LOUDNESS` / `TRANSCRIBE` / `EXPORT_FINALIZE` | |
| `status` | enum `QUEUED` / `RUNNING` / `SUCCEEDED` / `FAILED` / `CANCELLED` | |
| `progress` | int 0–100 | для прогресу в редакторі |
| `attempts` | int | |
| `error` | text? | |
| `result` | jsonb? | невеликий результат (напр. `peakDbfs`); великі — в R2 |
| `startedAt`, `finishedAt` | timestamptz? | тривалість → собівартість |

Індекс: (`projectId`, `status`) для опитування активних задач. Унікальність (`assetId`, `type`) серед незавершених — щоб не ставити ту саму задачу двічі.

### `Font`

Шрифти користувача: `userId`, `family`, `style`, `weight`, `r2Key`, `sizeBytes`.

## 6. Usage

Облік усього платного: AI-чат, транскрипція, автомаски (Gemini), можливо сховище. Одиниці й ціни — у конфігурації (таблицю тарифів дасть замовник).

### `CreditBalance`

Один рядок на користувача: `userId`, `available` (int), `held` (int), `updatedAt`. Змінюється **тільки** разом із `UsageHold` / `UsageEntry` в одній транзакції з блокуванням рядка (`SELECT … FOR UPDATE`).

### `UsageHold` — резерв

| Поле | Тип | Навіщо |
|---|---|---|
| `id` | cuid | `leaseId` у відповіді `/api/editor-agent/turn` |
| `userId`, `projectId` | → | |
| `kind` | enum `CHAT` / `TRANSCRIBE` / `AUTOMASK` / … | |
| `amount` | int | скільки заблоковано |
| `status` | enum `RESERVED` / `SETTLED` / `RELEASED` / `EXPIRED` | |
| `expiresAt` | timestamptz | незавершений резерв знімається автоматично |

### `UsageEntry` — журнал (append-only)

| Поле | Тип | Навіщо |
|---|---|---|
| `id` | cuid | |
| `userId`, `projectId?`, `jobId?`, `holdId?` | → | звідки взялося списання |
| `type` | enum `DEBIT` / `GRANT` / `REFUND` / `ADJUSTMENT` | списання, нарахування за підпискою, повернення, ручна корекція адміном |
| `kind` | enum як у `UsageHold` | що саме використали |
| `amount` | int | зі знаком: мінус — списання, плюс — нарахування |
| `balanceAfter` | int | баланс після запису; спрощує аудит |
| `units` | jsonb | фактичні одиниці: токени in/out, модель, секунди аудіо тощо |
| `providerCostMicroUsd` | BigInt? | собівартість у провайдера — для нашої аналітики маржі |
| `createdAt` | timestamptz | |

Індекс: (`userId`, `createdAt`) — сторінка weekly usage.

Потік: резерв (`UsageHold RESERVED`, `held += amount`) → дія → списання (`UsageEntry DEBIT` на фактичну суму, hold → `SETTLED`, `held -= amount`) або відміна (hold → `RELEASED`). Фонова задача переводить прострочені резерви в `EXPIRED`.

🔶 **обговорити:** кредити як абстрактні одиниці (незалежно від валюти) чи долари. Пропозиція — кредити: ціни провайдерів змінюються, а тарифи для користувача лишаються стабільними.

## 7. Підписки й оплата

🔶 **Розділ відкритий.** Базова схема нижче — тільки відправна точка. Перед реалізацією звіряємо з уже зробленою оплатою в іншому проєкті й, можливо, беремо її підхід.

Що треба покрити в будь-якому варіанті:
- зв'язок користувача зі Stripe Customer (`stripeCustomerId`);
- поточна підписка: тариф (`stripePriceId` / внутрішній `planId`), статус (`active`, `trialing`, `past_due`, `canceled`, …), `currentPeriodStart/End`, `cancelAtPeriodEnd`;
- стан оновлюється тільки з webhooks;
- ідемпотентність webhooks: таблиця `StripeEvent` (`id` події Stripe як первинний ключ, `type`, `processedAt`) — повторна доставка ігнорується;
- нарахування кредитів на початку періоду (`UsageEntry GRANT`, прив'язаний до `invoice.paid`);
- ліміти тарифу (сховище, кредити, макс. розмір файлу) — у конфігурації тарифів, не в коді.

Питання до звірки з попереднім проєктом:
1. Тарифи в БД (`Plan`) чи в коді/конфігурації з прив'язкою до `stripePriceId`?
2. Як оброблявся `past_due` і grace period?
3. Чи зберігалися рахунки (invoices) локально, чи тільки через Customer Portal?
4. Разові покупки кредитів — чи були, як обліковувались?
5. Податки (Stripe Tax) і валюти.

## 8. Адмінка

Окремих таблиць поки не потрібно: адмін читає `User`, `Project`, `UsageEntry`, `Subscription`; ручні корекції балансу — через `UsageEntry ADJUSTMENT` з полем `units.reason` і `units.adminId`.

🔶 **обговорити:** чи потрібен журнал дій адмінів (`AdminAuditLog`).

## 9. Відкриті питання

1. **Команди.** Зараз власник проєкту — `User`. Якщо спільні проєкти з'являться пізніше (`architecture.md` §9.8), дешевше одразу ввести `Workspace` як власника проєктів і квот (у кожного користувача автоматично особистий workspace). Інакше буде міграція даних. Рішення потрібне до першої міграції.
2. **Версії в MVP** (§4) — від цього залежить, чи створюємо `ProjectVersion` / `ProjectBranch`.
3. **Вставка файлів між проєктами** (§5) — спільний ключ R2 чи копія.
4. **Кредити vs долари** (§6).
5. **Оплата** (§7) — звірка з попереднім проєктом.
6. **Скільки зберігати** старі ревізії блобу, видалені проєкти й файли, логи задач.
7. **Способи входу** (§3).
