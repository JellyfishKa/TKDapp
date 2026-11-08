# Матрица покрытия TKDapp 0.2.0 (риск-ориентированная)

Цель: вместо «прокликать всё» — знать для каждого критичного сценария, **что может сломаться, насколько это больно и
какой самый дешёвый тест это ловит**. Ручная проверка на устройстве нужна только для 8 E2E-сценариев в конце.

## Как читать

- **Роли**: A — администратор федерации, L — руководитель клуба, C — тренер. «out» — сотрудник без доступа к объекту.
- **Связь**: on — онлайн, off — офлайн, flaky — связь рвётся посреди синхронизации.
- **Отказы**: conflict (чужая правка), replay (повтор той же команды), reject (сервер отказал), lock (БД занята),
  kill (приложение убито посреди операции), scope (чужие данные).
- **Риск** = влияние (1–3) × вероятность (1–3): **H** ≥ 6, **M** 3–4, **L** ≤ 2.
- **Уровень**: U — юнит приложения (vitest), BU — юнит бэкенда (jest + mock pg), PG — интеграция с Postgres
  (`backend/integration/mobile-postgres.js`, база `tkd_e2e`), E2E — на устройстве.
- Ссылки на тесты: `файл › имя теста`. Пути приложения — от `TKDapp/`, бэкенда — от `TKDsite/backend/`.

## Команды

| Набор | Команда | Время (19.10.2026) |
|---|---|---|
| Приложение | `npx vitest run src` + `npx tsc --noEmit` | ~2,5 с тесты, ~5,5 с с запуском; tsc ~5,5 с |
| Бэкенд | `npx jest --runInBand` | ~11,5 с |
| Интеграция | `npm run test:mobile:integration` (только `tkd_e2e`) | минуты, запускать перед релизом |

Новые вспомогательные модули: `src/testing/sqliteFake.ts` (SQLCipher + блокировка `BEGIN IMMEDIATE`, снимок WAL,
«убийство» процесса), `src/testing/fakeServer.ts` (модель `/commands` с идемпотентностью и версиями).

## 1. Отметка посещения (T)

| ID | Сценарий | Роли × связь | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| T1 | Одна отметка | C,L,A × on | — | H | `src/sync.test.ts › keeps attendance commands for different athletes independent`; PG «attendance conflict» | U, PG | ✅ |
| T2 | Серия быстрых нажатий во время синхронизации (посреди отправки, перед загрузкой снимка, во время замены снимка) | C × on/flaky | lock, потеря нажатия | **H** | `src/attendanceBurst.test.ts › sends every tap exactly once although taps land mid-send, …`; `src/local.test.ts › serializes outbox inserts behind a running snapshot replacement` | U | ✅ новое |
| T3 | Нажатия во время замены снимка видны сразу (нет «мигания») | C × on | — | M | `attendanceBurst › keeps taps made during the snapshot replacement visible …` | U | ✅ новое |
| T4 | Переключение одного спортсмена 3 раза, пока первая отметка в полёте | C × flaky | conflict | **H** | `attendanceBurst › ends on the last tap when one athlete is toggled three times …`; `sync.test › rebases a second toggle …` | U | ✅ |
| T5 | Приложение убито после записи в outbox, до отправки | C × off→on | kill | **H** | `attendanceBurst › keeps a tap that was saved but not sent when the app is killed …` | U | ✅ новое |
| T6 | Ответ сервера потерян → повтор после перезапуска → одна строка | C × flaky | replay, kill | **H** | `attendanceBurst › resends a command whose response was lost …`, `› replays the lost-response command with its original version …`; `routes/mobile.scope.test.js › a replayed %s returns the stored result …` (все типы команд) | U, BU | ✅ новое |
| T6b | То же на настоящем Postgres для `attendance.upsert` | — | replay | M | `integration/mobile-postgres-gaps.js` › T6b: повтор → тот же ответ, версия и `mobile_changes` не растут; старая команда после новой отметки её не откатывает; 3 одновременных повтора → одна строка v1; тот же id с другим `baseVersion` → «Ключ команды уже используется» | PG | ✅ (PG `tkd_gaps`) |
| T7 | Убито посреди замены снимка | C × on | kill | M | `attendanceBurst › keeps the previous snapshot and the outbox when the app is killed …` | U | ✅ новое |
| T8 | Регрессия: запись в обход очереди при занятой БД | — | lock | M | `attendanceBurst › fails a write that bypasses the write queue with «database is locked» …` (мутационно проверено: без очереди T2 падает) | U | ✅ новое |
| T9 | Карточка спортсмена и отчёт за месяц считают одинаково, с учётом неотправленных | C,L | — | M | `src/attendanceConsistency.test.ts` (3 теста) | U | ✅ |
| T10 | Отметка на занятии, созданном офлайн | C × off | reject родителя | M | `sync.test › sends a newly created lesson before its coalesced attendance`, `› keeps attendance queued when lesson creation is rejected …` | U | ✅ |
| T11 | Чужая правка → «Требуют решения» → повтор/отмена | C,L × on | conflict | M | `sync.test › preserves conflicts caused by another employee`; UI — E2E-8 | U, E2E | ✅/E2E |
| T12 | Устаревший `loadData` перезаписывает свежий (App.tsx `add()` и `refresh()` делают `setData(await loadData())` без проверки очередности) | C × on | — | L | Только модель в `attendanceBurst` (на FIFO-соединении не воспроизводится; возможно при ссылках `local:` — у них лишний круг запросов) | — | ⚠ GAP (см. рекомендации) |

## 2. «Я провёл занятие» и замена (C)

| ID | Сценарий | Роли × связь | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| C1 | Тренер отмечает себя; подставной `conductedBy` игнорируется | C × on/off | scope | H | `routes/mobile.test.js › conducted lesson records authenticated coach identity …`, `› coaches can mark only themselves …`; PG «Coach marked another coach» | BU, PG | ✅ |
| C2 | Руководитель/админ отмечает замену, флаг замены | L,A | — | M | `mobile.test › administrators and club leaders may record the conducting coach …`; `src/offlineQueue.test.ts › pending trainer mark (6 тестов)`; PG «Granted coach counted as a substitute» | BU, U, PG | ✅ |
| C3 | Снять чужую отметку может только админ | C,L | reject | M | `mobile.test › coach can undo own mark; other staff cannot …` | BU | ✅ |
| C4 | Отметка тренера на офлайн-занятии | C × off | — | M | `sync.test › maps a queued trainer mark after lesson creation …` | U | ✅ |
| C5 | Версия/доступ к занятию | C × out | scope, conflict | M | `mobile.test › conducted lesson requires correct version and lesson scope`; scope-таблица `lesson.conducted` | BU | ✅ |

## 3. Спортсмены (P)

| ID | Сценарий | Роли × связь | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| P1 | Мастер: семья/ребёнок, зал и группа | L,A × on/off; C запрещено | scope | H | `mobile.test › new athletes get a hall and optional group …`, `› club leader adds a child only to a family already in their scope …`; `src/athletes/athleteForm.test.ts`; scope-таблица (`family.create`, `athlete.create`) | BU, U | ✅ |
| P2 | Назначить зал; снять зал — только админ | L,A | scope | M | `mobile.test › assigning a hall is versioned …`; `mobile.scope.test › only the federation administrator may take the hall away …` | BU | ✅ |
| P3 | Добавить/убрать из группы | L,A; C запрещено | scope | M | `mobile.test › membership management is read-only for coaches …`; `src/training.test.ts` | BU, U | ✅ |
| P4 | Прекратил занятия: причина обязательна, журнал | L,A | reject | H | `mobile.test › coaches cannot edit athletes; leaders update status …`, `› athlete edits and reactivation … are journaled …`; `athleteForm.test › requires a reason …`; PG | BU, U, PG | ✅ |
| P5 | Невозможная дата (месяц 13) в карточке | L,A | reject | M | `routes/mobile.dates.bug.test.js` (B1) — сервер отвечает «Invalid time value» | BU | ❌ BUG B1 |
| P6 | Офлайн-правки видны сразу | L × off | — | L | `offlineQueue.test › pending athlete edits` | U | ✅ |

## 4. Сотрудники (G)

| ID | Сценарий | Роли | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| G1 | Выдать группу/зал; руководитель — только своим тренерам | L,A | scope | H | `mobile.test › club leader cannot grant a group to a coach outside their staff scope`, `› granting a whole hall …`, `› hall grant is denied …`; scope-таблица | BU | ✅ |
| G2 | Отозвать доступ | L,A | scope | H | PG «Revoked access remained active on server»; `src/staff/staffApi.test.ts › grants and revokes a group` | PG, U | ✅ |
| G3 | Приглашение: руководитель — только тренера; пароль ≥ 10 | L,A | scope | M | scope-таблица `POST /invites`; `src/invitePassword.test.ts` | BU, U | ✅ |
| G3b | Принятие приглашения: истёкшее/повторное | — | replay | M | `integration/mobile-postgres-gaps.js` › G3b: повторное принятие → 400 «Приглашение истекло», `used_at` записан; двойное нажатие одновременно → ровно один пользователь; истёкшее → 400, пользователь не создан, `used_at` пуст; короткий пароль/неверный токен → 400; руководитель не приглашает администратора, тренер — никого, отозванный — 403 | PG | ✅ (PG, не BU) |
| G4 | Отключённый сотрудник получает 403 на любой запрос | все | scope | H | `mobile.test › revocation is checked for every authenticated request` | BU | ✅ |

## 5. Расписание → занятия (L)

| ID | Сценарий | Связь | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| L1 | Понедельник 18:30 МСК → 15:30Z; окно today−14…today+60 по Москве; идемпотентно | on | replay | H | `mobile.test › lesson generation creates scoped lessons in the federation timezone …`, `› … window is clamped …`; PG (15:30Z, «Repeated generation duplicated lessons»); `src/moneyDateInvariants.test.ts › places the Monday 18:30 Moscow lesson …`, `› asks the server for scheduled lessons around the local day …` | BU, PG, U | ✅ |
| L2 | Ручное занятие в то же время → то же занятие | on/off | replay | M | `mobile.test › manual group lesson at an existing generated time …`; PG | BU, PG | ✅ |
| L3 | Старый сервер без эндпоинта | on | reject | M | `src/schedule/scheduleSync.test.ts › returns 0 on an old server …` | U | ✅ |
| L4 | Невозможная дата в окне | on | crash | **H** | `mobile.dates.bug.test.js › B1: lesson generation answers 400 …` — запрос не получает ответа, необработанный RangeError роняет процесс Node 22 | BU | ❌ BUG B1 |

## 6. Просмотр оплат (V)

| ID | Сценарий | Роли | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| V1 | Начисления: долг = max(0, сумма − оплачено), целые копейки, без NaN | все | — | H | `moneyDateInvariants › due is max(0, amount − paid) …`, `› accepts kopecks as strings … flags fractional …`; `src/athletes/athleteStats.test.ts › groups charges …`, `› computes the balance …` | U | ✅ |
| V2 | Квитанции сайта не прибавляются к «оплачено» второй раз | все | — | H | `moneyDateInvariants › never adds website receipts to the paid sum of a charge …` | U | ✅ новое |
| V3 | Квитанции сайта видны только по своим спортсменам | C,L | scope | H | `mobile.test › snapshot includes website receipts scoped …`; `services/mobilePaymentReceipts.test.js`; `src/websitePayments.test.ts`; PG «Former member receipt still visible to coach» | BU, U, PG | ✅ |
| V4 | Скидка (оферта 1.6): 1–4+ детей × обычная/многодетная | все | — | H | `services/familyBilling.test.js` (таблицы); `routes/mobile.money.test.js › large family %p, %i active athletes …` (путь мобильного API), `› the discount never exceeds the price`; `src/ui/format.test.ts › shows base price, discount …` | BU, U | ✅ |
| V5 | Месяц по полю DATE не сдвигается в любом поясе; месяц занятия — по местному времени | все | — | M | `moneyDateInvariants › keeps a DATE field on its calendar day in every time zone`, `› counts a lesson at 00:30 Moscow time on 1 November in November …` | U | ✅ новое |
| V6 | Поступления наличными (`settlements`) в приложении: хранение, «отменено» в истории | все | — | H | Сервер отдаёт `settlements` в снимке; в приложении коллекция в работе у другого агента | U | ⚠ GAP (после фичи) |

## 7. Приём оплат (R) — в разработке

| ID | Сценарий | Роли × связь | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|---|
| R1 | `charge.settle`: целые копейки, ровно остаток, не больше, не для отменённых | C,L,A × on/off | reject | H | `mobile.money.test.js › rejects the amount %p …`, `› accepts exactly the remaining amount …`, `› refuses any receipt for a fully paid month`, `› refuses a cancelled charge`; PG «Overpayment was accepted» | BU, PG | ✅ новое |
| R2 | `monthly.payment`: учитывает несвязанные оплаты сайта; период — 1-е число; «год вперёд» по Москве | C,L,A × off | reject | H | `mobile.money.test › a website payment not linked … reduces what can still be taken`, `› a month already paid on the website …`, `› rejects the period %p …`, `› «a year ahead» is counted from the Moscow date …` | BU | ✅ новое |
| R2b | `monthly.payment` на Postgres: найти/создать начисление со скидкой, привязать строку сайта, гонка двух сотрудников | C,L × off | conflict, replay | **H** | `integration/mobile-postgres-gaps.js` › R2b: два тренера одновременно за полный месяц → одно начисление со скидкой 750 ₽, одно поступление, второму «Абонемент за … уже оплачен»; две частичные одновременно → обе на одном начислении; существующее начисление используется; месяц, оплаченный на сайте (строка без начисления) → наличные отклонены. **Находка:** привязка строки сайта откатывается вместе с отказом и не сохраняется; начисление, созданное позже через `POST /charges`, показывает долг при оплате на сайте | PG | ✅ (находка — см. текст) |
| R3 | `settlement.void`: только админ, причина ≥ 3 символов, один раз, журнал | A; C,L запрещено | scope | H | `mobile.money.test › the administrator voids with a reason …`, `› requires a reason`, `› a receipt is voided at most once`; `mobile.scope.test › settlement.void is rejected for an in-scope %s` | BU | ✅ новое |
| R4 | Оплачено = сайт + наличные − отменённые, во всех SUM | — | — | H | `mobile.money.test › every paid sum over manual_settlements in the backend excludes voided receipts` (статический обход routes/services: 6+ сумм) | BU | ✅ новое |
| R4b | То же на настоящих данных (отмена → долг вернулся в снимке) | — | — | M | `integration/mobile-postgres-gaps.js` › R4b: отмена одного из двух поступлений → в `bootstrap` у обоих тренеров, руководителя и администратора долг = отменённая сумма, запись `voided`, в `mobile_changes` есть начисление и поступление; переплата отклонена, остаток оплачивается | PG | ✅ (PG `tkd_gaps`) |
| R5 | Повтор офлайн-оплаты → одно поступление | C × flaky | replay | H | `mobile.scope.test › a replayed monthly.payment returns the stored result …`; PG «Repeated settlement created another receipt» (REST); `integration/mobile-postgres-gaps.js` › R5: 3 одновременных повтора `monthly.payment` → одинаковые ответы, одно поступление с `request_key`; тот же id с другой суммой или от другого сотрудника → «Ключ команды уже используется» | BU, PG | ✅ |

## 8. Доступ (S)

| ID | Сценарий | Роли | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|
| S1 | У каждого REST-маршрута (`routes/mobile.js`, `routes/events.js`) и каждого типа команды есть сценарий доступа; новый без сценария роняет мета-тест | — | H | `routes/mobile.scope.test.js › scope coverage is complete (meta)` | BU | ✅ новое |
| S2 | Чужой тренер/руководитель: отказ и ни одной записи/COMMIT (44 маршрута в таблице: 26 с отказом × роли = 51 случай, 7 только для админа, 6 со скоупом в SQL, 5 публичных; 17 команд × 2 роли) | C,L out | H | `mobile.scope.test › outsiders are refused …` (контроль: при выданном доступе 64 из 85 отказов исчезают, оставшиеся 21 — ролевые запреты) | BU | ✅ новое |
| S3 | Только для админа: отказ даже «своему» руководителю и тренеру | C,L | H | `mobile.scope.test › administrator-only REST routes refuse …`, `› role limits hold even inside …` | BU | ✅ новое |
| S4 | Тренер видит контакты/начисления/квитанции только активных; бывшие — по имени для истории | C | H | `mobile.test › coach snapshot exposes contacts, charges and receipts only for active members …`; `mobile.scope.test › SQL-scoped routes pass an empty scope for outsiders`; PG «Former member …» (4 проверки) | BU, PG | ✅ |
| S5 | Код привязки VK для семьи бывшего ученика | C | M | — (0.9.0: маршрут `vk-link-code` и коды привязки удалены миграцией 043, его тест тоже; родитель подключается в боте по телефону и дате рождения — `linking.test`, `dialog.test`) | — | ➖ снят в 0.9.0 |
| S6 | Отчёт за период (`eventsReports.periodWorkbook`) у тренера включает бывших учеников (нет `gm.active`) | C | L | — | — | ❓ вопрос владельцу |
| S7 | `priceItem.create`: только администратор федерации; название 2–120, раздел ≤ 60, примечание ≤ 200, цена — целые копейки 1…2147483647 (строка «3500» и 1,5 — отказ); позиция встаёт в конец, `priceItems` в журнале | A; C,L запрещено | M | `priceList.test › create …`, `› priceItemInput …`, `› only the administrator changes federation items …`; `mobile.scope.test › 0.8.11 … is rejected for an in-scope staff member` | BU | ✅ новое |
| S8 | `priceItem.update`: нужна базовая версия (устаревшая — конфликт без записи); отсутствующие поля остаются прежними | A; C,L запрещено | M | `priceList.test › update …`, `› update with a stale base version is a conflict and writes nothing` | BU | ✅ новое |
| S9 | `priceItem.delete`: позиция уходит вместе с ценами клубов (в журнале и `clubPrices`, прочитанные до DELETE); повтор — «применено» без записи | A; C,L запрещено | M | `priceList.test › delete removes the item and its club prices …` | BU | ✅ новое |
| S10 | `priceItem.reorder`: порядок 1…n; пустой список, больше 500, повтор или неположительный id — «Некорректный порядок», неизвестная позиция — отказ; пишутся только сдвинувшиеся строки | A; C,L запрещено | M | `priceList.test › reorder …` | BU | ✅ новое |
| S11 | `clubPrice.set`: руководитель своего клуба (или администратор) задаёт цену клуба или «не продаём» ровно одним из двух полей; чужой клуб, тренер, удалённая позиция, неизвестный клуб — отказ без записи; то же состояние повторно ничего не меняет | A,L; C запрещено | M | `priceList.test › clubPrice.set …` (4 теста); `mobile.scope.test › outsiders are refused …`, `› 0.8.11 control: an in-scope club leader sets and clears his club price` | BU | ✅ новое |
| S12 | `clubPrice.clear`: строка удаляется, `clubPrices` в журнале; без строки — «применено», `removed: false`; чужой клуб и тренер — отказ без записи | A,L; C запрещено | M | `priceList.test › clubPrice.clear …` (2 теста) | BU | ✅ новое |
| S13 | `parentReminder.send` (бот VK): тариф без «Работы с родителями» — отказ; пустой список, больше 200 получателей, плохой id, спортсмен чужой семьи или вне доступа, пустой или длиннее 1000 символов текст — отказ без единого сообщения; одно напоминание на семью в день (по дню федерации), кто бы ни отправил; ответ — сколько ушло, уже было сегодня, без родителя; напоминание только читает долги и не создаёт и не меняет начислений и оплат | A,L,C | M | `reminders.test › parentReminder.send …`, `› refusals queue nothing`, `› the parents feature off …`; `mobile.scope.test › outsiders are refused …`; `debtReminders.test` | BU | ✅ новое |
| S14 | Поездки в боте VK. `trip.inviteGroups`: тариф без «Работы с родителями» — отказ; мероприятие вне доступа или в архиве, группа вне доступа, группа чужого клуба для клубных сборов, тренер или руководитель после срока, 0 или больше 20 групп — отказ без записи (администратор после срока создаёт заявки с пометкой «после срока»); заявка `invited` создаётся каждому занимающемуся активному участнику групп без заявки на это мероприятие, остальные пропущены; лимит общей заявки тарифа; приглашение с одной кнопкой «Участвуем». `event.entry.create` — приглашение с «Подтверждаю» новому и снова заявленному снятому (не уже заявленному), заявка администратора после срока — «после срока». Подтверждение кнопкой или словом (одно открытое приглашение; несколько — просьба нажать кнопку): соревнование → `guardian_confirmed`, сборы → `confirmed` / лист ожидания; уже подтверждено, снят, срок прошёл, чужая семья — вежливый ответ без изменений; родитель, подключившийся позже, получает открытые приглашения | A,L,C | M | `trips.test › enqueueInvite …`, `› confirmEntry …`, `› trip.inviteGroups …`; `dialog.test › trip confirmations`; `events.v090.test`; `mobile.scope.test › outsiders are refused …`; `tripInvite.test` (приложение: выбор групп, предпросмотр, отказы, офлайн-показ); ежедневные напоминания и снятие по сроку — `tripsDaily.test`, `scheduler.test` | BU | ✅ новое |
| S15 | `lateEntry.request` («добавить после срока», бот VK): тренер или руководитель просит добавить своего спортсмена после срока; до срока, мероприятие без срока, администратор, чужой спортсмен, архив, прошедшее мероприятие, не занимается, уже в заявке (любой статус, кроме снятого), комментарий длиннее 200 символов, плохой id — отказ без записи; второй запрос при ожидающем — «применено» без записи и без новой записи в журнале. Приложение: те же отказы, список кандидатов без спортсменов с ожидающим запросом, запрос сразу виден как «ждёт решения» | A запрещено; C,L | M | `lateEntries.test › lateEntry.request …` (backend); `mobile.scope.test › outsiders are refused …`; `lateEntries.test › request after the deadline`, `› offline` (app) | BU | ✅ новое |
| S16 | `lateEntry.decide`: решает администратор или руководитель клуба спортсмена (тренер — «Недостаточно прав» первым, без чтения базы); запрос читается `FOR UPDATE`; одобрение — заявка `invited` с `late_entry = true` (снятая возвращается, место тарифа проверяется заново), приглашение родителю в той же транзакции, запрос `approved` с `entry_id`; отклонение — `declined`; повтор того же решения — «применено» без записи, другое — «Запрос уже рассмотрен»; устаревшая версия — конфликт; архив, прошедшее мероприятие, не занимается, уже в заявке — отказ без записи. Приложение: одобрение ставит в очередь заявку, кнопки «Одобрить» / «Отклонить» только у администратора и руководителя | C запрещено; L чужой клуб | H | `lateEntries.test › lateEntry.decide …` (backend); `mobile.scope.test › 0.9.0 lateEntry.decide is rejected for an in-scope coach`; `lateEntries.test › decisions`, `› offline` (app) | BU | ✅ новое |
| S17 | Сообщения родителей (бот VK): свободный текст подключённого родителя уходит тренерам ребёнка (команды «Начать», «Стоп», «Отписаться», попытка привязки и слово «Подтверждаю» — не сообщения; без подключения и при выключенной функции текст не сохраняется); у одного ребёнка — сразу с ним и семьёй, у нескольких — вопрос «О ком сообщение?» с кнопкой на каждого (не больше 10), прежний неотвеченный вопрос заменяется; повтор того же сообщения от VK — одна запись и один ответ; ответ про чужого ребёнка, чужую строку или удалённую — «Не удалось определить ребёнка…» без записи; текст не длиннее 2000 символов, хранится 90 дней и удаляется вместе с персональными данными ребёнка (`athlete.anonymize`). `parentMessage.read`: только сообщение о спортсмене из своих групп (руководитель — клуба, администратор — все), повторное «прочитано» без записи | C,L чужой спортсмен | H | `parentMessages.test` (backend); `dialog.test › messages of parents to the coaches`; `pdConsents.test › replaces personal fields …`; `scheduler.test › the daily tick …`; `mobile.scope.test › outsiders are refused …`; `parentMessages.test` (приложение: список, число непрочитанных, офлайн-«прочитано») | BU | ✅ новое |
| SM1 | `athleteDuplicate.dismiss`: пара видна и отклоняется только своим (тренер — свой спортсмен и его запись с сайта), чужой — отказ без записи; отклонённая пара снова видна после смены имени или даты рождения | A,L,C | M | `athleteDuplicates.test › snapshot …`, `› dismiss …`; `mobile.duplicates.test`; `mobile.scope.test › outsiders are refused …` | BU | ✅ новое |
| SM2 | объединение: тренер — только свой спортсмен и его запись с сайта; несовпадающая пара или спортсмен другого клуба — отказ без записи | A,L,C | M | `athleteMerge.test (routes) › a coach with two athletes that do not match …`, `› preview: full records of both …`; `mobile.scope.test › outsiders are refused …` | BU | ✅ новое |
| SM3 | объединение целиком в одной транзакции: сбой посередине — ничего не изменено; повтор — «объединено» | A,L,C | M | `athleteMerge.test (routes) › a failure in the middle rolls everything back …`, `› a repeated merge …`; `athleteMerge.test (services) › applyMerge: fixed order …`, `athleteMerge.references.test` | BU | ✅ новое |
| SM4 | команды из очереди телефона с id удалённой записи (спортсмен, счёт, заявка) применяются к оставшейся; повтор — сохранённый ответ; сбой 23503 при ожидании блокировки слияния — повтор через запись об объединении или понятный отказ | A,L,C | M | `mergeTombstones.test`, `mobile.mergeRemap.test › an attendance mark queued offline …`, `› the stored command keeps the original payload hash …`, `› a write that waited for the merge lock …`, `› a 23503 that no tombstone explains …`, `› a cash payment for a month already paid …` | BU | ✅ новое |
| SM5 | оплата за один месяц на обеих записях: тренер/руководитель — только на проверку администратору; решает и завершает только администратор (перенос на неоплаченный месяц или переплата) | A,L,C | M | `athleteMerge.test (routes) › a coach's merge with a double payment becomes a review …`, `› the administrator resolves the review …`, `› review routes refuse a coach and a club leader …`; `athleteMerge.test (services) › move: …`, `› overpayment: …`, `› refusals: …`, `› money is never lost …`; `mobile.scope.test › administrator-only REST routes …` | BU | ✅ новое |

## 9. Аккаунт, PIN, синхронизация, совместимость (A, Y, O)

| ID | Сценарий | Отказ | Риск | Тесты | Уровень | Статус |
|---|---|---|---|---|---|---|
| A1 | «Выйти из аккаунта» при неотправленных — отказ, ничего не потеряно | kill | H | `src/local.test.ts › signs out only with an empty outbox …`; `src/accountLifecycle.test.ts › «Выйти из аккаунта» refuses while taps wait …`, `› … keeps the server, the key and the federation theme` | U | ✅ |
| A2 | «Сменить федерацию» стирает БД, ключ, адрес, PIN; новый ключ | — | H | `accountLifecycle › «Сменить федерацию» deletes the database …` | U | ✅ новое |
| A3 | PIN 4–8 цифр; блокировка после 5-й ошибки 1→2→…→60 мин; сброс после верного; переживает перезапуск | — | H | `accountLifecycle › PIN` (4 теста) | U | ✅ новое |
| A4 | Выход во время идущей синхронизации (`settleSync`) | — | M | только App.tsx | E2E-7 | E2E |
| Y1 | 401 → обновление токена → повтор синхронизации | reject | H | `sync.test › keeps the 401 from changes visible …` (половина); App.tsx повтор — нет | U | ⚠ GAP (BU `/refresh`, U после выноса логики из App) |
| Y2 | Ограничение запросов расписания (раз в час, ручная — всегда) | — | L | `sync.test › scheduled lessons throttle` (5 тестов) | U | ✅ |
| Y3 | Отказ сервера → «Требуют решения»; зависимые команды ждут | reject | M | `sync.test › keeps a dependent entry queued until a rejected tournament is corrected`, `› persists the parent ID …` | U | ✅ |
| O1 | Приложение 0.1.3 шлёт только `groupId` | — | M | `mobile.test › … old clients may send only the group` | BU | ✅ |
| O2 | Приложение 0.1.3 получает новые коллекции (`settlements`, `staffGrants`) | — | M | `local.test › … leaves them untouched when a server omits the collection` (неизвестные коллекции игнорируются циклом по `COLLECTION_NAMES`) | U | ✅ частично |
| O3 | Новое приложение и старый сервер без `monthly.payment` | reject | M | отказ «Неизвестная команда» уходит в «Требуют решения»; текст — `src/errors.test.ts` | U | ⚠ частично |

## Итог по рискам

| Риск | Сценариев | Покрыто | из них новое | GAP | Дефект | Прочее |
|---|---|---|---|---|---|---|
| H | 32 | 27 | 13 | 4 (R2b, R5 на PG, V6, Y1) | 1 (L4 = B1) | — |
| M | 32 | 25 | 10 | 3 (T6b, G3b, R4b) | 1 (P5 = B1) | O3 частично, A4 → E2E-7, S5 снят (0.9.0) |
| L | 4 | 2 | 0 | 1 (T12) | — | S6 — вопрос владельцу |
| Всего | 68 | 54 | 23 | 8 | 2 | 4 |

## Найденные дефекты

- **B1 (H)** `TKDsite/backend/routes/mobile.js:19` — `day()` вызывает `toISOString()` у Invalid Date (месяц 13, день 32) и
  бросает `RangeError`. В командах — отказ с английским «Invalid time value». В `POST /lessons/from-schedule`
  (`mobile.js:400`) вызов стоит **до** `try`, поэтому в Express 4 это необработанный reject: ответа нет, а Node 22
  по умолчанию завершает процесс — любой вошедший сотрудник может уронить API одним запросом.
  Исправление: `const day = v => { if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) return NaN; const ms = Date.parse(`${v}T00:00:00Z`); return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === v ? ms : NaN; };`
  и перенести расчёт окна внутрь `try` (или обернуть обработчик). Тест: `routes/mobile.dates.bug.test.js`.
- **B2 (M) — снят в 0.9.0:** маршрут удалён вместе с кодами привязки (миграция 043), тест в `mobile.dates.bug.test.js` удалён с ним.
  Было: `TKDsite/backend/routes/events.js` (`POST /events/families/:familyId/vk-link-code`) — проверка тренера не
  требует `gm.active`: тренер может получить код привязки VK семьи, где ребёнок только бывший ученик, и привязать
  к ней свой VK. Исправление: `… WHERE a.family_id=$1 AND sg.staff_id=$2 AND gm.active`. Тест: тот же файл.

## Рекомендации

1. T12: в `App.tsx` применять результат `loadData`/`synchronize` только если он новее (счётчик запросов в `useRef`),
   либо вынести `add()/refresh()` в чистый модуль — тогда `attendanceBurst` будет тестировать сам код, а не модель.
2. R2b/R4b/T6b: добавить в `integration/mobile-postgres.js` (после того как другой агент закончит правки) блок:
   две офлайн-оплаты одного месяца разными сотрудниками, повтор той же команды, отмена поступления → долг в снимке.
3. Y1, G3b: юнит-тесты бэкенда на `/refresh` (неверный `kind` → 401, отключённый → 403) и `/invites/accept`.

## E2E на устройстве (не больше 8; потом — Maestro или аналог)

SQL выполнять на `tkd_e2e` после каждого шага. `$L` — id занятия, `$A` — спортсмен, `$C` — тренер.

1. **Серия отметок офлайн + убийство.** Режим полёта → «Сегодня» → занятие → отметить 15 детей за < 5 с, двоих
   переключить дважды → смахнуть приложение → открыть, PIN → выключить режим полёта → потянуть вниз.
   Проверка: `SELECT athlete_id,present FROM training_attendance WHERE lesson_id=$L` — 15 строк, у двоих последнее
   состояние; `SELECT count(*) FROM mobile_commands WHERE staff_id=$C AND type='attendance.upsert' AND created_at>now()-interval '10 min'` = 15;
   экран «Синхронизация» — 0 в очереди, «Требуют решения» пуст.
2. **Замена тренера.** Руководитель: занятие группы тренера А → «Провёл» → выбрать тренера Б (другая группа клуба).
   Проверка: `SELECT conducted_by,conducted_substitute FROM training_lessons WHERE id=$L` = (Б, true); у тренера А
   после синхронизации «(замена)», кнопка снятия недоступна.
3. **Мастер → зал → группа → прекратил занятия.** Руководитель: новая семья с ребёнком в зал без группы → назначить
   группу → «Не занимается» с причиной. Проверка: `athletes.status='inactive'`, `inactive_from` = сегодня по Москве;
   `SELECT action,reason FROM contract_events WHERE athlete_id=$A ORDER BY id` содержит `athlete.point_assigned`,
   `athlete.deactivated` с причиной; `group_memberships.active=false`.
4. **Оплата абонемента офлайн + повтор.** Тренер, режим полёта: принять 2 750 ₽ наличными за октябрь у ребёнка из
   многодетной семьи → убить приложение → открыть онлайн. Проверка: ровно одна строка
   `manual_settlements WHERE charge_id=… AND request_key=<id команды>`; у начисления `amount_kopecks=275000` и
   `price_snapshot->'family_discount'` заполнен. Второй приём за тот же месяц → «Требуют решения»: «уже оплачен».
5. **Отмена поступления админом.** Админ: карточка → поступление → «Отменить» с причиной. Проверка:
   `manual_settlements.voided_at IS NOT NULL`, `contract_events.action='settlement.voided'`; у тренера после
   синхронизации долг снова 2 750 ₽, поступление в истории «отменено».
6. **Приглашение → доступ → отзыв.** Руководитель приглашает тренера (QR) → тренер принимает (пароль ≥ 10) → выдать зал
   → тренер видит только группы зала → отозвать. Проверка: `staff_group_grants` до/после; после отзыва и синхронизации
   группы у тренера исчезли, контакты семей не видны.
7. **Выход с неотправленными → «Отправить и выйти» → смена федерации.** Офлайн отметка → «Выйти» (отказ с числом) →
   онлайн «Отправить и выйти» → войти → «Сменить федерацию». Проверка: команда дошла (`mobile_commands`), после смены
   экран адреса сервера, после повторного входа старых данных нет.
8. **Два телефона: 0.1.3 и 0.2.0.** Оба офлайн отмечают одного ребёнка по-разному → оба онлайн. Проверка: у второго
   конфликт в «Требуют решения»; «Повторить» → `training_attendance.version=2`, `present` как у повтора;
   у 0.1.3 снимок открывается без ошибок (новые коллекции игнорируются).
