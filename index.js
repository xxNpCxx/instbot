// index.js
// Основной сервер Express для обработки webhook Instagram/Facebook

require('dotenv').config();
const express = require('express');
const morgan = require('morgan');
const axios = require('axios');
const winston = require('winston');
const { sendPrize, prizeUsers, bot: telegramBot } = require('./telegram');

// Настройка логирования
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});

const app = express();
app.use(express.json());
app.use(morgan('combined'));

// Раздача статических файлов (например, privacy.html)
app.use(express.static(__dirname));

// Middleware для обработки async ошибок
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// Middleware для timeout
const timeout = (ms) => (req, res, next) => {
  const timer = setTimeout(() => {
    logger.warn('Request timeout', { url: req.url, method: req.method });
    res.status(408).json({ error: 'Request timeout' });
  }, ms);
  
  res.on('finish', () => clearTimeout(timer));
  next();
};

// Функция для timeout промисов
const withTimeout = (promise, ms) => {
  return Promise.race([
    promise,
    new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Operation timeout')), ms)
    )
  ]);
};

// Переменные окружения
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const INSTAGRAM_PROFILE_URL = process.env.INSTAGRAM_PROFILE_URL;
const TELEGRAM_BOT_URL = process.env.TELEGRAM_BOT_URL;

// --- OAuth Facebook ---
const FB_APP_ID = process.env.FB_APP_ID;
const FB_APP_SECRET = process.env.FB_APP_SECRET;
const FB_REDIRECT_URI = process.env.FB_REDIRECT_URI;

// --- Функция для ответа на комментарий в Instagram ---
async function replyToComment(commentId, message) {
  try {
    const url = `https://graph.facebook.com/v23.0/${commentId}/replies`;
    const params = {
      message: message,
      access_token: PAGE_ACCESS_TOKEN
    };
    const response = await axios.post(url, params);
    logger.info('Ответ на комментарий отправлен', { commentId, message });
    return response.data;
  } catch (error) {
    logger.error('Ошибка при ответе на комментарий', { commentId, error: error.response?.data || error.message });
    throw error;
  }
}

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
  logger.error('Отсутствуют обязательные переменные окружения', { missing: missingVars });
  logger.error('Убедитесь, что все переменные заданы в .env файле или в переменных окружения Render');
  process.exit(1);
}

// Проверка наличия переменных для OAuth
if (!FB_APP_ID || !FB_APP_SECRET || !FB_REDIRECT_URI) {
  logger.warn('Для OAuth Facebook не заданы FB_APP_ID, FB_APP_SECRET или FB_REDIRECT_URI');
}

// Инициализация Telegram бота
async function initializeTelegramBot() {
  try {
    if (!process.env.BOT_TOKEN) {
      logger.warn('BOT_TOKEN не задан, Telegram бот не инициализирован');
      return;
    }
    
    // Проверяем токен
    await withTimeout(telegramBot.telegram.getMe(), 5000);
    logger.info('Telegram бот инициализирован успешно');
    
  } catch (error) {
    logger.error('Ошибка инициализации Telegram бота', { error: error.message });
    throw error;
  }
}

// Верификация webhook (GET)
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token && mode === 'subscribe' && token === VERIFY_TOKEN) {
    logger.info('Вебхук подтверждён', { mode, challenge });
    res.status(200).send(challenge);
  } else {
    logger.warn('Верификация вебхука не удалась', { mode, token });
    res.sendStatus(403);
  }
});

// Подробное логирование всех входящих webhook
app.use('/webhook', (req, res, next) => {
  logger.info('Входящий webhook', {
    method: req.method,
    url: req.originalUrl,
    headers: req.headers,
    body: req.body
  });
  next();
});

// Обработка событий webhook (POST) с улучшенной обработкой ошибок
app.post('/webhook', timeout(30000), asyncHandler(async (req, res) => {
  logger.info('Входящий webhook', { 
    body: req.body,
    timestamp: new Date().toISOString()
  });
  
  try {
    const body = req.body;
    
    // Проверяем, что это событие Instagram
    if (body.object === 'instagram') {
      for (const entry of body.entry) {
        for (const change of entry.changes) {
          // Внутри цикла обработки changes для mentions и comments
          if ((change.field === 'mentions' || change.field === 'comments') && change.value && change.value.comment_id) {
            logger.info('Webhook change.value', { value: change.value });
            const commentId = change.value.comment_id;
            await replyToComment(commentId, 'Чтобы получить подарок, напиши мне в Direct!');
          }
        }
      }
      res.status(200).send('EVENT_RECEIVED');
    } else if (body.object === 'page') {
      for (const entry of body.entry) {
        if (Array.isArray(entry.messaging)) {
          for (const messagingEvent of entry.messaging) {
            if (messagingEvent.message && messagingEvent.message.quick_reply) {
              await withTimeout(
                handleQuickReply(messagingEvent.sender.id, messagingEvent.message.quick_reply.payload),
                10000
              );
            }
          }
        } else if (Array.isArray(entry.changes)) {
          logger.info('Обработка entry.changes для object:page', { changes: entry.changes });
          for (const change of entry.changes) {
            if (change.field === 'mention') {
              logger.info('Обнаружено упоминание в посте', { value: change.value });
            }
          }
        } else {
          logger.warn('entry.messaging не является массивом и нет changes', { entry });
        }
      }
      res.status(200).send('EVENT_RECEIVED');
    } else {
      logger.warn('Неизвестный объект webhook', { object: body.object });
      res.sendStatus(404);
    }
    
    logger.info('Webhook обработан успешно');
    
  } catch (error) {
    logger.error('Ошибка обработки webhook', {
      error: error.message,
      stack: error.stack,
      body: req.body
    });
    throw error; // Передаём в middleware обработки ошибок
  }
}));

// Получение PSID пользователя по его Instagram user id через Graph API
async function getPSID(igUserId) {
  try {
    const url = `https://graph.facebook.com/v19.0/${igUserId}`;
    const params = {
      fields: 'id',
      access_token: PAGE_ACCESS_TOKEN
    };
    
    const response = await withTimeout(axios.get(url, { params }), 10000);
    
    if (response.data && response.data.id) {
      logger.info('PSID получен успешно', { igUserId, psid: response.data.id });
      return response.data.id;
    } else {
      logger.warn('Не удалось получить PSID через Graph API', { response: response.data });
      return null;
    }
  } catch (error) {
    logger.error('Ошибка получения PSID через Graph API', {
      igUserId,
      error: error.response?.data || error.message
    });
    return null;
  }
}

// Получение деталей комментария по comment_id
async function getCommentDetails(commentId) {
  try {
    const url = `https://graph.facebook.com/v23.0/${commentId}`;
    const params = {
      fields: 'from,id,text',
      access_token: PAGE_ACCESS_TOKEN
    };
    const response = await axios.get(url, { params });
    return response.data;
  } catch (error) {
    logger.error('Ошибка получения деталей комментария', { commentId, error: error.response?.data || error.message });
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
  logger.info('Сообщение с упоминанием отправлено', { psid });
}

// Обработка quick replies
async function handleQuickReply(psid, payload) {
  logger.info('Обработка quick reply', { psid, payload });
  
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
    logger.info('Сообщение с призом отправлено', { psid });
  } else if (payload === 'GET_PRIZE') {
    // Кнопка "Забрать приз" — открывает Telegram-бота
    return;
  }
}

// Вызов Send API Facebook/Instagram
async function callSendAPI(messageData) {
  try {
    const response = await withTimeout(
      axios.post(
        `https://graph.facebook.com/v19.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`,
        messageData
      ),
      15000
    );
    
    logger.info('Сообщение отправлено через Facebook API', {
      recipient: messageData.recipient.id,
      response: response.data
    });
  } catch (error) {
    logger.error('Ошибка отправки сообщения через Facebook API', {
      error: error.response?.data || error.message,
      messageData
    });
    throw error;
  }
}

/**
 * GET /auth/facebook
 * Перенаправляет пользователя на страницу авторизации Facebook/Instagram
 */
app.get('/auth/facebook', (req, res) => {
  if (!FB_APP_ID || !FB_REDIRECT_URI) {
    logger.error('FB_APP_ID или FB_REDIRECT_URI не заданы');
    return res.status(500).send('OAuth переменные окружения не заданы');
  }
  const authUrl = `https://www.facebook.com/v18.0/dialog/oauth?client_id=${FB_APP_ID}` +
    `&redirect_uri=${encodeURIComponent(FB_REDIRECT_URI)}` +
    `&scope=pages_show_list,pages_read_engagement,pages_manage_metadata,pages_read_user_content,instagram_basic,instagram_manage_comments,instagram_manage_insights` +
    `&response_type=code`;
  res.redirect(authUrl);
});

/**
 * GET /auth/facebook/callback
 * Обрабатывает callback Facebook OAuth, меняет code на access token
 */
app.get('/auth/facebook/callback', timeout(15000), asyncHandler(async (req, res) => {
  const { code } = req.query;
  
  if (!code) {
    logger.warn('Не передан параметр code в Facebook callback');
    return res.status(400).json({ success: false, error: 'Не передан параметр code.' });
  }
  
  if (!FB_APP_ID || !FB_APP_SECRET || !FB_REDIRECT_URI) {
    logger.error('OAuth переменные окружения не заданы');
    return res.status(500).json({ success: false, error: 'OAuth переменные окружения не заданы.' });
  }
  
  try {
    logger.info('Обработка Facebook OAuth callback', { code });
    
    // Формируем запрос к Facebook для обмена code на access token
    const tokenUrl = 'https://graph.facebook.com/v18.0/oauth/access_token';
    const params = {
      client_id: FB_APP_ID,
      client_secret: FB_APP_SECRET,
      redirect_uri: FB_REDIRECT_URI,
      code
    };
    
    const fbRes = await withTimeout(axios.get(tokenUrl, { params }), 15000);
    const { access_token, token_type, expires_in } = fbRes.data;
    
    logger.info('Успешная авторизация Facebook', { token_type, expires_in });
    return res.json({ success: true, access_token, token_type, expires_in });
    
  } catch (error) {
    logger.error('Ошибка обмена code на access token', {
      error: error.response?.data || error.message,
      code
    });
    return res.status(500).json({ 
      success: false, 
      error: 'Ошибка авторизации Facebook', 
      details: error.response?.data || error.message 
    });
  }
}));

/**
 * GET /health
 * Проверка состояния сервиса
 */
app.get('/health', (req, res) => {
  logger.info('Health check запрос');
  res.json({ 
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

/**
 * GET /
 * Главная страница с meta facebook-domain-verification
 */
app.get('/', (req, res) => {
  logger.info('Запрос главной страницы');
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
    Russia, Moscow, Ul Ural'skaya, 4, 79<br>
    <a href="/privacy.html" target="_blank">Privacy Policy</a>
  </footer>
</body>
</html>`);
});

// Middleware для обработки ошибок (добавить в конец)
app.use((error, req, res, next) => {
  logger.error('Unhandled error', {
    error: error.message,
    stack: error.stack,
    url: req.url,
    method: req.method,
    body: req.body
  });
  
  res.status(500).json({ error: 'Internal server error' });
});

// Функция инициализации приложения
async function initializeApp() {
  try {
    logger.info('Начало инициализации приложения');
    
    // Инициализация зависимостей
    await initializeTelegramBot();
    
    logger.info('Все зависимости инициализированы');
    
    // Запуск сервера только после инициализации
    const PORT = process.env.PORT || 3000;
    const server = app.listen(PORT, () => {
      logger.info(`Сервер запущен на порту ${PORT}`);
    });
    
    // Graceful shutdown
    process.on('SIGTERM', async () => {
      logger.info('Получен SIGTERM, завершаю работу...');
      
      try {
        server.close(() => {
          logger.info('HTTP server closed');
        });
        
        // Закрываем Telegram бота если он запущен
        if (telegramBot) {
          telegramBot.stop('SIGTERM');
          logger.info('Telegram bot stopped');
        }
        
        logger.info('Graceful shutdown completed');
        process.exit(0);
      } catch (error) {
        logger.error('Error during shutdown', { error: error.message });
        process.exit(1);
      }
    });
    
  } catch (error) {
    logger.error('Ошибка инициализации приложения', { error: error.message });
    process.exit(1);
  }
}

// Production: обработка необработанных ошибок
process.on('uncaughtException', (err) => {
  logger.error('Необработанная ошибка', { error: err.message, stack: err.stack });
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Необработанное отклонение промиса', { reason, promise });
  process.exit(1);
});

// Запуск приложения
initializeApp(); 