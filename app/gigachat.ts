import GigaChat from 'gigachat';
import { Agent } from 'node:https';
import {
  getBoards,
  getSettings,
  getFeatures,
  type Board,
  type ContactInfo,
  type ShopFeature,
} from './api.js';
import { fmt } from './helpers.js';

const DEFAULT_MODEL = 'GigaChat';
const DEFAULT_SCOPE = 'GIGACHAT_API_PERS';
const DEFAULT_BASE_URL = 'https://gigachat.devices.sberbank.ru/api/v1';

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

function credentials(): string {
  const value = process.env.GIGACHAT_CREDENTIALS?.trim();
  if (!value) throw new Error('GIGACHAT_CREDENTIALS не задан');
  return value;
}

function modelName(): string {
  return process.env.GIGACHAT_MODEL?.trim() || DEFAULT_MODEL;
}

function createClient(): GigaChat {
  return new GigaChat({
    credentials: credentials(),
    scope: process.env.GIGACHAT_SCOPE?.trim() || DEFAULT_SCOPE,
    baseUrl: process.env.GIGACHAT_BASE_URL?.trim() || DEFAULT_BASE_URL,
    timeout: 90,
    httpsAgent: new Agent({ rejectUnauthorized: false }),
  });
}

function catalogText(boards: Board[]) {
  if (!boards.length) return 'Каталог пуст или недоступен.';

  return boards
    .map((b) => {
      const dims = `${b.dimensions.length}×${b.dimensions.width}×${b.dimensions.thickness}`;
      const price = b.oldPrice ? `${fmt(b.price)} (было ${fmt(b.oldPrice)})` : fmt(b.price);
      return [
        `• ${b.name} — ${b.subtitle}${b.categoryLabel ? ` [${b.categoryLabel}]` : ''}`,
        `  Цена: ${price} | ${b.inStock ? 'в наличии' : 'нет в наличии'}`,
        `  Размер: ${dims} | Вес: ${b.weight} кг | Объём: ${b.volume} л | До ${b.maxWeight} кг`,
        b.material ? `  Материал: ${b.material}` : '',
        `  ${b.tagline}`,
        b.description ? `  Описание: ${b.description}` : '',
        b.features.length ? `  Особенности: ${b.features.join('; ')}` : '',
        b.includes.length ? `  В комплекте: ${b.includes.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}

function contactsText(info: ContactInfo[], socials: string[]) {
  const lines = info.map((c) => `• ${c.label}: ${c.value} (${c.sub})`);
  if (socials.length) lines.push(`• Соцсети: ${socials.join(', ')}`);
  return lines.join('\n') || 'Контакты недоступны.';
}

function featuresText(features: ShopFeature[]) {
  if (!features.length) return 'Нет данных.';
  return features.map((f) => `• ${f.title}: ${f.description}`).join('\n');
}

async function shopContext() {
  const [boards, settings, features] = await Promise.all([
    getBoards().catch(() => [] as Board[]),
    getSettings().catch(() => ({ contactInfo: [] as ContactInfo[], socials: [] as string[] })),
    getFeatures().catch(() => [] as ShopFeature[]),
  ]);

  return [
    'Каталог товаров:',
    catalogText(boards),
    '',
    'Контакты и режим работы:',
    contactsText(settings.contactInfo ?? [], settings.socials ?? []),
    '',
    'Преимущества магазина:',
    featuresText(features),
    '',
    'Доставка и заказ:',
    '• Способы: курьер или самовывоз',
    '• Доставка курьером: 1 500 ₽',
    '• Бесплатная доставка при заказе от 30 000 ₽',
    '• Заказ можно оформить в боте (Корзина) или на сайте',
    '• Обратная связь: раздел Контакты в боте',
  ].join('\n');
}

async function chatComplete(messages: ChatMessage[], attempt = 1): Promise<string> {
  const maxAttempts = 3;
  const model = modelName();

  try {
    const client = createClient();
    const completion = await client.chat({
      model,
      temperature: 0.3,
      messages,
    });

    const content = completion.choices[0]?.message.content?.trim();
    if (!content) throw new Error('GigaChat вернула пустой ответ');
    return content.slice(0, 4000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const retryable =
      /429|5\d\d|timeout|ECONNRESET|fetch failed|socket|network/i.test(msg) ||
      msg.includes('401');

    if (retryable && attempt < maxAttempts) {
      console.warn(`[gigachat] retry ${attempt}/${maxAttempts} (${model}):`, msg);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      return chatComplete(messages, attempt + 1);
    }

    throw err instanceof Error ? err : new Error(msg);
  }
}

export async function askAboutBoards(question: string) {
  const context = await shopContext();
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: [
        'Ты помощник магазина Prostor (сап-борды / SUP).',
        'Отвечай на вопросы о магазине, товарах, ценах, доставке, гарантии и контактах.',
        'Если вопрос не связан с магазином или сап-бордами — вежливо откажи.',
        'Используй только данные ниже. Не выдумывай цены, модели и контакты.',
        'Отвечай кратко на русском. Markdown: **жирный**, *курсив*, списки через - .',
        '',
        context,
      ].join('\n'),
    },
    { role: 'user', content: question },
  ];

  return chatComplete(messages);
}
