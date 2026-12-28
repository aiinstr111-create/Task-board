# TASK BOARD v1.8.2 — GitHub + Supabase

## Вже налаштовано у вашому Supabase
- Робочий простір «Спільна дошка».
- Адміністратор `Klon`.
- `workspace_members.joined_at`.
- Таблиця `member_profiles` та індекс позивних.
- Базові таблиці, RLS і функція `bootstrap_first_admin`.

**Важливо:** оскільки база вже налаштована вручну, не запускайте `supabase-schema.sql` повторно без окремої перевірки. Цей файл залишено як довідковий сценарій для чистого проєкту.

## 1. Завантаження сайту на GitHub Pages
1. Створіть приватний репозиторій `TASK-BOARD`.
2. Розпакуйте ZIP.
3. Завантажте в корінь репозиторію всі файли й папки з архіву, включно з прихованою папкою `.github`.
4. У GitHub відкрийте Settings → Pages.
5. У Build and deployment виберіть Deploy from a branch, гілку `main`, папку `/ (root)`, натисніть Save.
6. Дочекайтеся публікації GitHub Pages.

## 2. Автоматичне розгортання Edge Functions через GitHub Actions
У репозиторії відкрийте Settings → Secrets and variables → Actions → New repository secret. Додайте два секрети:
- `SUPABASE_ACCESS_TOKEN` — персональний access token, створений у Supabase Dashboard → Account → Access Tokens.
- `SUPABASE_PROJECT_REF` — `hqsdphvaybnfxokqyvnz`.

Не додавайте `service_role` key до GitHub Pages, `config.js` або вихідного коду. Edge Functions використовують серверні змінні Supabase. Не публікуйте їх значення.

Після додавання секретів відкрий Actions → Deploy Supabase Edge Functions → Run workflow. Також workflow запускається автоматично, коли змінюються файли у `supabase/functions/` або `supabase/config.toml` у гілці `main`.

## 3. Перевірка
1. Відкрийте адресу GitHub Pages.
2. Увійдіть позивним `Klon` і паролем, який створили для Auth-користувача.
3. Переконайтеся, що відкривається спільна дошка.
4. Перевірте створення тестового завдання.
5. Після успішного входу перевіримо створення учасника та синхронізацію на іншому пристрої.

## Вміст
- `index.html`, `style.css`, `app.js` — інтерфейс.
- `db.js` — локальне IndexedDB сховище.
- `sync.js` — Supabase Auth, RPC, синхронізація та Realtime.
- `config.js` — публічний Supabase URL і publishable key.
- `supabase/functions/` — три Edge Functions.
- `.github/workflows/deploy-supabase-functions.yml` — автоматичне розгортання Edge Functions.

## Безпека та обмеження
- Publishable key у `config.js` є публічним і захищається політиками RLS.
- `service_role` / Secret key ніколи не має потрапляти у браузер або репозиторій.
- GitHub Pages публікує статичний фронтенд; Edge Functions розгортаються окремим GitHub Actions workflow.
- Відкликання доступу блокує подальші хмарні запити, але не стирає копії, які вже були завантажені на пристрій.
- Одночасне редагування одного запису використовує правило останнього `updated_at`; це не польове спільне редагування.


## Авторизація через Supabase Auth (без Edge Functions)

- Користувачі створюються вручну в Supabase Dashboard → Authentication → Users.
- Вхід у TASK BOARD виконується через email і пароль методом Supabase Auth.
- Для приєднання нового користувача адміністратор створює одноразове запрошення в адміністративній панелі.
- Новий користувач входить за email/паролем і вводить код запрошення на екрані входу.
- Ролі та доступ до даних контролюються таблицями workspace_members і RLS.
- Edge Functions для цього сценарію не потрібні. Не додавайте service_role key до config.js або браузерного коду.
