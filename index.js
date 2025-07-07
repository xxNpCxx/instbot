// index.js
// Основной сервер Express для обработки webhook Instagram/Facebook

require('dotenv').config();
const express = require('express');
const morgan = require('morgan');
const axios = require('axios');
const { sendPrize, prizeUsers, bot: telegramBot } = require('./telegram');

const app = express();
app.use(express.json());
app.use(morgan('dev'));

// Раздача статических файлов (например, privacy.html)
app.use(express.static(__dirname));

// Переменные окружения
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const INSTAGRAM_PROFILE_URL = process.env.INSTAGRAM_PROFILE_URL;
const TELEGRAM_BOT_URL = process.env.TELEGRAM_BOT_URL;

// --- OAuth Facebook ---
const FB_APP_ID = process.env.FB_APP_ID;
const FB_APP_SECRET = process.env.FB_APP_SECRET;
const FB_REDIRECT_URI = process.env.FB_REDIRECT_URI;

// Проверка наличия всех переменных окружения
const requiredEnvVars = {
  VERIFY_TOKEN,
  PAGE_ACCESS_TOKEN,
  INSTAGRAM_PROFILE_URL,
  TELEGRAM_BOT_URL,
  BOT_TOKEN: process.env.BOT_TOKEN
};

const missingVars = Object.entries(requiredEnvVars)
  .filter(([key, value]) => !value)
  .map(([key]) => key);

if (missingVars.length > 0) {
  console.error('❌ Отсутствуют обязательные переменные окружения:', missingVars.join(', '));
  console.error('💡 Убедитесь, что все переменные заданы в .env файле или в переменных окружения Render');
  process.exit(1);
}

// Проверка наличия переменных для OAuth
if (!FB_APP_ID || !FB_APP_SECRET || !FB_REDIRECT_URI) {
  console.warn('⚠️  Для OAuth Facebook не заданы FB_APP_ID, FB_APP_SECRET или FB_REDIRECT_URI.');
}

// Верификация webhook (GET)
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token && mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ Вебхук подтверждён.');
    res.status(200).send(challenge);
  } else {
    console.warn('❌ Верификация вебхука не удалась.');
    res.sendStatus(403);
  }
});

// Обработка событий webhook (POST)
app.post('/webhook', async (req, res) => {
  console.log('Входящий webhook:', JSON.stringify(req.body, null, 2));
  try {
    const body = req.body;
    // Проверяем, что это событие Instagram
    if (body.object === 'instagram') {
      for (const entry of body.entry) {
        for (const change of entry.changes) {
          // Проверяем, что это упоминание в комментарии
          if (change.field === 'mentions' && change.value && change.value.comment_id) {
            const igUserId = change.value.mentioned_id; // ID упомянутого пользователя
            const commentId = change.value.comment_id;
            const senderId = change.value.sender_id; // ID отправителя комментария
            // Получаем PSID пользователя для отправки сообщения
            const psid = await getPSID(igUserId);
            if (psid) {
              await sendMentionReply(psid);
            } else {
              console.warn('Не удалось получить PSID для пользователя:', senderId);
            }
          }
        }
      }
      res.status(200).send('EVENT_RECEIVED');
    } else if (body.object === 'page') {
      for (const entry of body.entry) {
        if (Array.isArray(entry.messaging)) {
          for (const messagingEvent of entry.messaging) {
            if (messagingEvent.message && messagingEvent.message.quick_reply) {
              await handleQuickReply(messagingEvent.sender.id, messagingEvent.message.quick_reply.payload);
            }
          }
        } else if (Array.isArray(entry.changes)) {
          // Логируем и (опционально) обрабатываем события changes
          console.log('entry.changes для object:page:', JSON.stringify(entry.changes, null, 2));
          for (const change of entry.changes) {
            if (change.field === 'mention') {
              // Здесь можно реализовать бизнес-логику для упоминаний в постах
              console.log('Обнаружено упоминание в посте:', change.value);
            }
          }
        } else {
          console.warn('entry.messaging не является массивом и нет changes:', entry);
        }
      }
      res.status(200).send('EVENT_RECEIVED');
    } else {
      res.sendStatus(404);
    }
  } catch (error) {
    console.error('Ошибка обработки webhook:', error);
    res.sendStatus(500);
  }
});

// Получение PSID пользователя по его Instagram user id через Graph API
async function getPSID(igUserId) {
  try {
    const url = `https://graph.facebook.com/v19.0/${igUserId}`;
    const params = {
      fields: 'id',
      access_token: PAGE_ACCESS_TOKEN
    };
    const response = await axios.get(url, { params });
    if (response.data && response.data.id) {
      return response.data.id;
    } else {
      console.warn('Не удалось получить PSID через Graph API:', response.data);
      return null;
    }
  } catch (error) {
    console.error('Ошибка получения PSID через Graph API:', error.response?.data || error.message);
    return null;
  }
}

// Отправка первого сообщения с quick replies
async function sendMentionReply(psid) {
  const messageData = {
    recipient: { id: psid },
    messaging_type: 'RESPONSE',
    message: {
      text: 'Спасибо за упоминание! Вот твой подарок.',
      quick_replies: [
        {
          content_type: 'text',
          title: 'Подписаться',
          payload: 'SUBSCRIBE',
          url: INSTAGRAM_PROFILE_URL
        },
        {
          content_type: 'text',
          title: 'Уже подписан',
          payload: 'ALREADY_SUBSCRIBED'
        }
      ]
    }
  };
  await callSendAPI(messageData);
}

// Обработка quick replies
async function handleQuickReply(psid, payload) {
  if (payload === 'SUBSCRIBE') {
    // Кнопка "Подписаться" — ничего не делаем, т.к. открывается URL
    return;
  } else if (payload === 'ALREADY_SUBSCRIBED') {
    // Отправляем второе сообщение с кнопкой "Забрать приз"
    const messageData = {
      recipient: { id: psid },
      messaging_type: 'RESPONSE',
      message: {
        text: 'Отлично! Забирай свой приз:',
        quick_replies: [
          {
            content_type: 'text',
            title: 'Забрать приз',
            payload: 'GET_PRIZE',
            url: TELEGRAM_BOT_URL
          }
        ]
      }
    };
    await callSendAPI(messageData);
  } else if (payload === 'GET_PRIZE') {
    // Кнопка "Забрать приз" — открывает Telegram-бота, дополнительных действий не требуется
    return;
  }
}

// Вызов Send API Facebook/Instagram
async function callSendAPI(messageData) {
  try {
    await axios.post(
      `https://graph.facebook.com/v19.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`,
      messageData
    );
    console.log('Сообщение отправлено:', messageData);
  } catch (error) {
    console.error('Ошибка отправки сообщения:', error.response?.data || error.message);
  }
}

/**
 * GET /auth/facebook/callback
 * Обрабатывает callback Facebook OAuth, меняет code на access token
 */
app.get('/auth/facebook/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) {
    return res.status(400).json({ success: false, error: 'Не передан параметр code.' });
  }
  if (!FB_APP_ID || !FB_APP_SECRET || !FB_REDIRECT_URI) {
    return res.status(500).json({ success: false, error: 'OAuth переменные окружения не заданы.' });
  }
  try {
    // Формируем запрос к Facebook для обмена code на access token
    const tokenUrl = 'https://graph.facebook.com/v18.0/oauth/access_token';
    const params = {
      client_id: FB_APP_ID,
      client_secret: FB_APP_SECRET,
      redirect_uri: FB_REDIRECT_URI,
      code
    };
    const fbRes = await axios.get(tokenUrl, { params });
    const { access_token, token_type, expires_in } = fbRes.data;
    console.log('✅ Успешная авторизация Facebook:', { access_token, token_type, expires_in });
    return res.json({ success: true, access_token, token_type, expires_in });
  } catch (error) {
    console.error('Ошибка обмена code на access token:', error.response?.data || error.message);
    return res.status(500).json({ success: false, error: 'Ошибка авторизации Facebook', details: error.response?.data || error.message });
  }
});

/**
 * GET /health
 * Проверка состояния сервиса
 */
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

/**
 * GET /
 * Главная страница с meta facebook-domain-verification
 */
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="facebook-domain-verification" content="5sxjxiaglb8uv6g1oed0anvbcsp269" />
  <title>PE IGNATOV VASILIY EFENDIEVICH</title>
</head>
<body>
  <footer style="margin-top:40px; padding:20px 0; border-top:1px solid #eee; color:#555; font-size:14px; text-align:center;">
    PE IGNATOV VASILIY EFENDIEVICH<br>
    Russia, Moscow, Ul Ural'skaya, 4, 79
  </footer>
</body>
</html>`);
});

// Запуск сервера
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Сервер запущен на порту ${PORT}`);
});

// Запуск Telegram-бота
telegramBot.launch().then(() => {
  console.log('Telegram-бот запущен');
}).catch((error) => {
  console.warn('⚠️ Telegram-бот не запущен:', error.message);
  console.log('💡 Убедитесь, что TELEGRAM_BOT_TOKEN задан в переменных окружения');
});

// Production: обработка необработанных ошибок и graceful shutdown
process.on('uncaughtException', (err) => {
  console.error('Необработанная ошибка:', err);
  process.exit(1);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('Необработанное отклонение промиса:', reason);
  process.exit(1);
});
process.on('SIGTERM', () => {
  console.log('Получен SIGTERM, завершаю работу...');
  process.exit(0);
}); 