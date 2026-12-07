# Готовые промпты для ИИ — подключи TKDapp без программиста

Если вы не айтишник и хотите, чтобы нейросеть (**ChatGPT, Claude, DeepSeek, Cursor, Antigravity** и др.) сама шаг за шагом помогла всё установить, подключить или починить — просто **скопируйте нужный текст ниже** и вставьте в чат с ИИ.

---

## 1. «Помоги мне запустить TKDapp на моём компьютере»

```text
Я тренер / руководитель клуба, я не программист.
Мне нужно запустить бесплатную веб-версию приложения TKDapp на моём компьютере (Windows / Mac).
Репозиторий проекта: https://github.com/JellyfishKa/TKDapp
Последний релиз (там лежит TKDapp-1.0.1-web.zip): https://github.com/JellyfishKa/TKDapp/releases/latest
Инструкция: https://github.com/JellyfishKa/TKDapp/blob/main/docs/LOCAL-PC-AND-IPHONE.md

Объясняй максимально простым языком, без сложных терминов, по ОДНОМУ маленькому шагу за раз.
Не пиши длинную простыню: скажи мне шаг 1 и жди, пока я отвечу, что сделал.
У меня система: [напишите Windows или Mac].
Адрес сайта моей федерации: [напишите адрес, например itftkdrm.ru].
```

---

## 2. «Выложи веб-версию TKDapp на наш сайт, чтобы работало на ПК и iPhone»

```text
Помоги выложить веб-версию TKDapp (TKDapp-1.0.1-web.zip) на наш сервер, чтобы тренеры могли открывать её на компьютере и на iPhone по адресу https://[ВАШ-ДОМЕН]/app/.

Технические требования и готовый конфиг nginx описаны здесь:
https://github.com/JellyfishKa/TKDapp/blob/main/docs/web-deploy.md
Архив сборки: https://github.com/JellyfishKa/TKDapp/releases/download/v1.0.1/TKDapp-1.0.1-web.zip

Обязательно проверь:
1. Файлы распакованы в /var/www/tkdapp/app/ (внутри лежит index.html и sw.js).
2. В nginx прописаны заголовки Cross-Origin-Opener-Policy, Cross-Origin-Embedder-Policy, Content-Security-Policy и Cache-Control.
3. Файлы .wasm отдаются как application/wasm.
4. Домен разрешён в FRONTEND_URL на бэкенде.
Веди меня по шагам, проверяй вывод каждой команды.
```

---

## 3. «Помоги подключить бесплатного бота VK для родителей»

```text
Я хочу включить бесплатного бота VK для родителей в TKDapp (напоминания об оплате, сообщения родителей, подтверждение участия в турнирах и сборах).
Я не программист, объясняй простыми словами, куда нажимать в интерфейсе ВКонтакте.

Полная инструкция по настройке:
https://github.com/JellyfishKa/TKDapp/blob/main/docs/FREE-FEATURES-SETUP.md

Веди меня по одному шагу:
1. Включить сообщения сообщества и возможности ботов.
2. Создать ключ доступа (VK_GROUP_TOKEN) и найти номер сообщества (VK_GROUP_ID).
3. Настроить Callback API (https://[ВАШ-ДОМЕН]/api/vk/callback), получить VK_CALLBACK_CONFIRMATION и задать VK_CALLBACK_SECRET.
4. Добавить эти 4 строки в .env на сервере и перезапустить бэкенд.
5. Проверить, что бот отвечает родителю на слово «Старт».
```

---

## 4. «Помоги подключить онлайн-оплаты (ЮKassa) и сверку»

```text
Помоги подключить онлайн-оплаты через ЮKassa к нашему сайту и приложению TKDapp, чтобы оплаты автоматически появлялись во вкладке «Оплаты → Сайт».

Инструкция: https://github.com/JellyfishKa/TKDapp/blob/main/docs/FREE-FEATURES-SETUP.md (раздел 3).
Домен нашего сайта: https://[ВАШ-ДОМЕН].

Объясни по шагам:
1. Где в личном кабинете ЮKassa взять shopId и секретный ключ.
2. Как прописать HTTP-уведомление (webhook) на https://[ВАШ-ДОМЕН]/api/payments/yookassa/webhook для событий payment.succeeded и payment.canceled.
3. Какие переменные добавить в .env бэкенда и как проверить тестовый платёж.
```

---

## 5. «Запусти TKDapp для новой федерации с нуля (всё бесплатно)»

```text
Мы новая спортивная федерация / клуб и хотим бесплатно развернуть у себя TKDapp для Android, iPhone и ПК.
Репозиторий приложения: https://github.com/JellyfishKa/TKDapp
Инструкции:
- https://github.com/JellyfishKa/TKDapp/blob/main/docs/federation-onboarding.md
- https://github.com/JellyfishKa/TKDapp/blob/main/docs/FREE-FEATURES-SETUP.md
- https://github.com/JellyfishKa/TKDapp/blob/main/docs/web-deploy.md

Важно:
- В приложении 1.0.1 все функции бесплатны; на бэкенде нужно обязательно поставить LICENSE_PLAN=individual, чтобы не было старых лимитов.
- Помоги составить пошаговый чек-лист от аренды VPS до первого входа тренера на телефоне и ПК, и веди меня по шагам.
```

---

## 6. «У меня что-то не работает — помоги разобраться»

```text
Я пользуюсь приложением TKDapp 1.0.1 (https://github.com/JellyfishKa/TKDapp).
У меня возникла проблема:
- Устройство: [Android / iPhone / Windows / Mac]
- Что я делал(а): [опишите в 1–2 предложениях]
- Что произошло / текст ошибки: [вставьте текст ошибки или прикрепите скриншот]
- Включён ли VPN: [да / нет]

Объясни простым языком, почему это случилось, и дай 2–3 простых шага, как исправить.
```
