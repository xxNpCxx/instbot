const { Telegraf } = require('telegraf');
const bot = new Telegraf(process.env.BOT_TOKEN);

// Хранилище для chat_id (лучше использовать базу данных в production)
const prizeUsers = new Set();

bot.start((ctx) => {
  prizeUsers.add(ctx.chat.id);
  ctx.reply('Поздравляем! Вот ваш приз!');
  console.log('Пользователь начал диалог для приза, chat_id:', ctx.chat.id);
});

// Функция для отправки сообщения призёру
async function sendPrize(chatId, text) {
  try {
    await bot.telegram.sendMessage(chatId, text);
  } catch (error) {
    console.error('Ошибка отправки сообщения в Telegram:', chatId, error);
  }
}

module.exports = { bot, sendPrize, prizeUsers }; 