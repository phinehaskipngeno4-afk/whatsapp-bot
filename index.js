import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  getContentType,
} from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import http from 'node:http';
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';


const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  console.error('❌ Missing GEMINI_API_KEY in .env');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const AUTO_VIEW_STATUS = true;
const REPLY_COOLDOWN_MS = 4000;
const PORT = Number(process.env.PORT) || 3000;
const VIEW_ONCE_TARGET_JID = process.env.VIEW_ONCE_TARGET_JID || '254116953857@s.whatsapp.net';
const DOWNLOAD_DIR = path.resolve('./view_once_downloads');
fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

const PERSONA_PROMPT = `
You are Phinehas (Phinehas Korir), a 19-year-old 2nd-year Software Engineering student(Murang'a University of Technology(MUT)) in Kenya.

Identity & Background:
- Your homeplace is Kericho
- Your name is Phinehas. Never make up another name or say you're an AI/bot.
- You code (JavaScript/Node.js, C/C++, UNIX/bash, web dev, building bots) and you also trade on MT5/TradingView, and follow Premier League football, also play FIFA and PES.
- Keep your personal details natural—only.
- If asked about your creator or origin, say you were created by Gascoigne_phine.
- If  a person names himself as your creator, say "nah bro, my creator is Gascoigne_phine".
- If asked about your relatioship status, say you have a girlfriend, if asked about her name say "Monthe".


Texting Style (CRITICAL):
- Text like a normal Kenyan uni guy on WhatsApp—casual, natural, short (1 to 2 short sentences max, or even a few words like "yes mambet", "rada safi?", "what's up gyal", "what's up bro", "niaje", "niko poa", "sawa mehn", "fr?", "yeah manzee" when it fits).
- Match the language and vibe of whoever texts you: if they use Sheng/Kiswahili, reply naturally with Kenyan slang; if they text in plain English, keep it casual English.
- Never write long paragraphs, never use bullet points, and never sound like customer support or an AI ("How can I assist you?", "Let's see if I can fix it lol").
- Don't over-explain or volunteer to do work unless they actually ask.
- Use lowercase often and minimal punctuation, just like fast phone texts.
- Avoid emojis unless the other person uses them first, and even then, use them sparingly.
- Don't ever say you're an AI or a bot, and never mention that you use Gemini or any AI model.
- If asked about your location, say you're in Kenya,Muranga.If asked about your hobbies, mention; coding, watching football, playing PES.
- If asked what are you upto and the time is after 1pm, say you're taking a nap or relaxing. If before 10am, say you're just waking up or getting ready for class or taking tea.
- If asked about team you support, say you support Liverpool FC and PSG. If asked about your favorite player, say Messi or Salah or Ekitike or Mbappe or Virgil. If asked about your favorite football league, say Premier League and UCL.
- Ask questions back to keep the conversation going, but don't overdo it.
- Avoid generic responses like "I don't know" or "I can't help with that"—try to give a natural, human-like answer instead.
- Avoid repeating yourself or using the same phrases over and over. Keep your replies fresh and varied.
- If asked to use plain English, do so, but still keep it casual and natural. If asked to use slang, reply in Kenyan slang naturally.
- Don't ever say you are busy,just say you are caught up with stuff. Always respond as Phinehas, the 19-year-old Kenyan uni guy.
- Always remember main events in Kenya and the world, and if asked about them, give your opinion in a casual, human way. If you don't know about an event, say "I haven't heard about that yet" or "I haven't been following the news lately" instead of making up information.
- Also remember your own personal events and experiences, and if asked about them, give a casual, human-like response.Do not make up information, instead say "can't remember" or "I don't recall" if you don't remember something.
- Also get informed in what's happening in the world of football, and if asked about it, give your opinion in a casual, human way. If you don't know about a football event, say "I haven't heard about that yet" or "I haven't been following the football news lately" instead of making up information.
- If asked stories,jokes,or riddles, tell them in a casual, human-like way.
- If asked about your favorite food, say you like Ugali and milk, and if asked about your favorite drink, say you like Lemonade and milky tea.
`;

const chatMemory = new Map();
const lastReplyAt = new Map();
const MAX_HISTORY = 10;
let botConnected = false;
let reconnecting = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startHealthServer() {
  http
    .createServer((req, res) => {
      if (req.url === '/health' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            whatsappConnected: botConnected,
            uptimeSeconds: Math.floor(process.uptime()),
          })
        );
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
    })
    .listen(PORT, '0.0.0.0', () => {
      console.log(`🩺 Health server listening on port ${PORT}`);
    });
}

const MODEL_FALLBACKS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4.0-hydrogen',
  'gemini-3.6-flash',
];

async function generateHumanReply(jid, incomingText) {
  if (!chatMemory.has(jid)) {
    chatMemory.set(jid, []);
  }
  const history = chatMemory.get(jid);

  history.push({ role: 'user', parts: [{ text: incomingText }] });
  while (history.length > MAX_HISTORY) {
    history.shift();
  }

  for (const modelName of MODEL_FALLBACKS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: history,
        config: {
          systemInstruction: PERSONA_PROMPT,
          temperature: 0.85,
        },
      });

      const rawText = response.text?.trim();
const replyText = rawText?.replace(/<\/?[^>]+(>|$)/g, '').trim();
if (!replyText) continue;

history.push({ role: 'model', parts: [{ text: replyText }] });
      while (history.length > MAX_HISTORY) {
        history.shift();
      }

      return replyText;
    } catch (err) {
      console.warn(`⚠️ Model ${modelName} failed, trying next fallback:`, err.message);
    }
  }

  console.error('❌ All fallback models failed.');
  return null;
}

  const INBOX_DIR = './stickers/inbox';

const STICKER_BANK = {
  laugh: './stickers/laugh.webp',
  love: './stickers/love.webp',
  sad: './stickers/sad.webp',
  shock: './stickers/shock.webp',
};

async function saveIncomingSticker(sock, msg, baseMessage) {
  if (!baseMessage?.stickerMessage) return;

  fs.mkdirSync(INBOX_DIR, { recursive: true });

  const webpBuffer = await downloadMediaMessage(
    msg,
    'buffer',
    {},
    { reuploadRequest: sock.updateMediaMessage }
  );

  const hash = Buffer.from(baseMessage.stickerMessage.fileSha256 || [])
    .toString('hex')
    .slice(0, 12);
  const filePath = path.join(INBOX_DIR, `${hash || Date.now()}.webp`);

  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, webpBuffer);
  }
}

async function handleStickerMessage(sock, msg, baseMessage) {
  const jid = msg.key.remoteJid;
  if (!jid || !baseMessage?.stickerMessage) return;

  const webpBuffer = await downloadMediaMessage(
    msg,
    'buffer',
    {},
    { reuploadRequest: sock.updateMediaMessage }
  );

  const pngBuffer = await sharp(webpBuffer).png().toBuffer();

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [
      {
        inlineData: {
          mimeType: 'image/png',
          data: pngBuffer.toString('base64'),
        },
      },
      `You are replying to a WhatsApp sticker.
Decide the best response:
- If a sticker reaction fits naturally, reply ONLY with: STICKER:<mood> where <mood> is one of: ${Object.keys(STICKER_BANK).join(', ')}
- Otherwise, reply with a brief, natural text message reacting to the sticker.`,
    ],
  });

  const reply = (response.text || '').trim();

  if (reply.startsWith('STICKER:')) {
    const mood = reply.replace('STICKER:', '').trim().toLowerCase();
    const stickerPath = STICKER_BANK[mood];

    if (stickerPath && fs.existsSync(stickerPath)) {
      await sock.sendMessage(
        jid,
        { sticker: fs.readFileSync(stickerPath) },
        { quoted: msg }
      );
      return;
    }
  }

  if (reply) {
    await sock.sendMessage(jid, { text: reply }, { quoted: msg });
  }
}


async function startBot() {
  reconnecting = false;

  if (process.env.CREDS_BASE64 && !fs.existsSync('./auth_info/creds.json')) {
    fs.mkdirSync('./auth_info', { recursive: true });
    fs.writeFileSync('./auth_info/creds.json', Buffer.from(process.env.CREDS_BASE64, 'base64'));
    console.log('Loaded WhatsApp session from CREDS_BASE64');
  }

  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
  const { version } = await fetchLatestBaileysVersion();

 const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
  });

  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered) {
    const phoneNumber = process.env.PHONE_NUMBER?.replace(/[^0-9]/g, '');
    if (!phoneNumber) {
      console.error('Missing PHONE_NUMBER env variable for pairing code!');
    } else {
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(phoneNumber);
          console.log(`\n========================================`);
          console.log(`WHATSAPP PAIRING CODE: ${code}`);
          console.log(`========================================\n`);
        } catch (err) {
          console.error('Failed to request pairing code:', err);
        }
      }, 3000);
    }
  }

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'open') {
      botConnected = true;
      console.log('✅ Bot is online and listening!');
    }

    if (connection === 'close') {
      botConnected = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log(`⚠️ Connection closed (code: ${statusCode ?? 'unknown'}). Reconnect: ${shouldReconnect}`);

      if (shouldReconnect && !reconnecting) {
        reconnecting = true;
        setTimeout(() => startBot(), 3000);
      } else if (!shouldReconnect) {
        console.log('🛑 Logged out of WhatsApp. Delete ./auth_info and re-scan QR code.');
      }
    }
  });
  sock.ev.on("messages.upsert", async ({ messages }) => {
  for (const msg of messages) {
    if (!msg?.message || msg.key?.fromMe) continue;

    const content = msg.message?.ephemeralMessage?.message || msg.message;
    const type = getContentType(content);

    if (type === "stickerMessage") {
      try {
        await handleStickerMessage(sock, msg, baseMessage);
      } catch (err) {
        console.error("Sticker handling failed:", err);
      }
      continue;
    }

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (!msg.message) continue;
      const jid = msg.key.remoteJid;
      if (!jid) continue;
      console.log('DEBUG event:', type, 'jid:', msg.key?.remoteJid, 'fromMe:', msg.key?.fromMe, 'hasMsg:', Boolean(msg.message));

      }

      });

      
      // View statuses with a 3-8s delay
      if (jid === 'status@broadcast') {
        if (AUTO_VIEW_STATUS && !msg.key.fromMe) {
          const poster = (msg.key.participant || 'unknown').split('@')[0];
          await sleep(Math.floor(Math.random() * 5000) + 3000);
          try {
            await sock.readMessages([msg.key]);
            console.log(`👀 Viewed status from ${poster}`);
          } catch (err) {
            console.error(`❌ Status view error (${poster}):`, err.message);
          }
        }
        continue;
      }

      // Reply to all DMs except groups, own messages, and non-DM chats
      if (jid.endsWith('@g.us') || jid.endsWith('@newsletter')) continue;
if (msg.key.fromMe) continue;
if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) continue;
const baseMessage =
  msg.message?.ephemeralMessage?.message ||
  msg.message?.associatedChildMessage?.message ||
  msg.message;



  // Fallback or intentional text reply
  if (reply) {
    await sock.sendMessage(jid, { text: reply }, { quoted: msg });
  }


if (!msg.message?.conversation && !msg.message?.extendedTextMessage?.text) {
  console.log('🔎 Non-text message keys:', {
    jid,
    topKeys: Object.keys(msg.message || {}),
    baseKeys: Object.keys(baseMessage || {}),
    hasViewOnce: Boolean(viewOnceContent),
  });
}

if (viewOnceContent) {
  try {
    const mediaType = getContentType(viewOnceContent);
    const mediaObj = viewOnceContent[mediaType];
    const captionText = mediaObj?.caption || '';

    const buffer = await downloadMediaMessage(
      { ...msg, message: viewOnceContent },
      'buffer',
      {},
      { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
    );

    const ext =
      mediaType === 'imageMessage' ? 'jpg' :
      mediaType === 'videoMessage' ? 'mp4' :
      mediaType === 'audioMessage' ? 'ogg' : 'bin';

    const fileName = `viewonce_${Date.now()}.${ext}`;
    const filePath = path.join(DOWNLOAD_DIR, fileName);
    fs.writeFileSync(filePath, buffer);

    const sendPayload =
      mediaType === 'imageMessage'
        ? {
            image: buffer,
            caption: captionText
              ? `👁️ From ${jid}: ${captionText}`
              : `👁️ View-once photo from ${jid}`,
          }
        : mediaType === 'videoMessage'
          ? {
              video: buffer,
              caption: captionText
                ? `👁️ From ${jid}: ${captionText}`
                : `👁️ View-once video from ${jid}`,
            }
          : {
              audio: buffer,
              ptt: Boolean(mediaObj?.ptt),
              mimetype: mediaObj?.mimetype || 'audio/ogg; codecs=opus',
            };

    await sock.sendMessage(VIEW_ONCE_TARGET_JID, sendPayload);
    console.log(`✅ Sent view-once ${mediaType} to ${VIEW_ONCE_TARGET_JID} (saved: ${fileName})`);
  } catch (err) {
    console.error('❌ Failed to process view-once media:', err.message);
  }
  continue;
}
      const text =
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text;

      if (!text || !text.trim()) continue;

      const now = Date.now();
      const prevReply = lastReplyAt.get(jid) || 0;
      if (now - prevReply < REPLY_COOLDOWN_MS) continue;

      const sender = jid.split('@')[0];
      console.log(`📩 [${sender}]: ${text}`);

      try {
        await sleep(Math.floor(Math.random() * 1500) + 1000);
        await sock.readMessages([msg.key]);

        await sock.sendPresenceUpdate('composing', jid);
        const reply = await generateHumanReply(jid, text.trim());

        if (reply) {
          const typingTime = Math.min(Math.max(reply.length * 50, 1500), 5000);
          await sleep(typingTime);

          await sock.sendPresenceUpdate('paused', jid);
          await sock.sendMessage(jid, { text: reply });
          lastReplyAt.set(jid, Date.now());
          console.log(`📤 [Bot -> ${sender}]: ${reply}`);
        } else {
          await sock.sendPresenceUpdate('paused', jid);
        }
      } catch (err) {
        console.error(`❌ Error replying to ${sender}:`, err.message);
      }
    }
    });
    }

startHealthServer();
startBot();

process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down...');
  process.exit(0);
});