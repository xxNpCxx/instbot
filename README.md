# instBot-server

Node.js сервер на Express для обработки webhook Instagram/Facebook и отправки сообщений в Direct с quick replies.

## Быстрый старт

1. Клонируйте репозиторий и перейдите в папку проекта.
2. Установите зависимости:
   ```bash
   npm install
   ```
3. Создайте файл `.env` и заполните переменные:
   ```env
   PAGE_ACCESS_TOKEN=your_facebook_page_access_token
   VERIFY_TOKEN=your_webhook_verify_token
   INSTAGRAM_PROFILE_URL=https://instagram.com/your_profile
   TELEGRAM_BOT_URL=https://t.me/your_telegram_bot
   ```
4. Запустите сервер:
   ```bash
   npm start
   ```

Сервер будет слушать порт 3000 (или порт из переменной окружения `PORT`).

## Деплой на Render.com

- Укажите команду запуска: `npm start`
- Добавьте переменные окружения, как в примере выше.
- Убедитесь, что порт выставлен в 3000 или используйте переменную `PORT` от Render.

## Структура
- `index.js` — основной сервер Express
- `package.json` — зависимости и скрипты

## Вебхук
- GET `/webhook` — верификация
- POST `/webhook` — обработка событий Instagram и quick replies

## Лицензия
MIT # instbot
