// קורא וואטסאפ — מכשיר מקושר נפרד, לקריאה בלבד. רץ ברציפות על השרת החינמי (Oracle Always Free).
// לא שולח הודעות, לא מסמן "נקרא", לא מופיע "מחובר". לא נוגע בחיבור של המזכירות (מפתחות משלו, בתיקייה ./auth).
// כל הודעה פרטית שמגיעה (לא קבוצות) עוברת ל"ביקורת" — שמחליטה לבד אם יש ביקורת פנימית פתוחה; אם לא, ההודעה לא נשמרת.
//   קישור (פעם אחת):  node wa-reader.mjs pair 05XXXXXXXX   ← מקלידים את הקוד בטלפון
//   ריצה:             node wa-reader.mjs                  (השירות wa-reader עושה את זה לבד)
import { mkdirSync } from 'fs';

const B = await import('baileys');
const makeWASocket = B.makeWASocket || B.default;
const logger = (await import('pino')).default({ level: 'silent' });
const AUTH = new URL('./auth/', import.meta.url).pathname;
mkdirSync(AUTH, { recursive: true, mode: 0o700 });
const INBOUND = process.env.BIKORET_INBOUND_URL || '';
const pairPhone = process.argv[2] === 'pair' ? String(process.argv[3] || '').replace(/\D/g, '').replace(/^0/, '972') : '';
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);   // בלי תוכן ובלי מספרים
if (!pairPhone && !/^https:\/\/.+\/api\/inbound\/sms\?k=.+/.test(INBOUND)) { log('חסרה הכתובת מ"ביקורת" (BIKORET_INBOUND_URL)'); process.exit(2); }

// ------------------------------------------------------------------ מסירה ל"ביקורת" (עם ניסיונות חוזרים אם אין רשת)
const queue = [];
async function deliver(item) {
  const r = await fetch(INBOUND, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(item), signal: AbortSignal.timeout(15000) });
  if (r.status >= 500) throw new Error('http ' + r.status);
  const j = await r.json().catch(() => ({}));
  return j.result || r.status;
}
async function push(item) {
  try { log('→ ביקורת:', await deliver(item)); }
  catch (e) { if (queue.length < 500) queue.push(item); log('ממתין לשליחה חוזרת:', e.message); }
}
setInterval(async () => {
  while (queue.length) {
    const item = queue[0];
    if (Date.now() - item.at > 6 * 3600e3) { queue.shift(); continue; }
    try { await deliver(item); queue.shift(); } catch { return; }
  }
}, 30000);

const textOf = (m) => {
  const x = m?.ephemeralMessage?.message || m?.viewOnceMessage?.message || m;
  return x?.conversation || x?.extendedTextMessage?.text || x?.imageMessage?.caption || x?.videoMessage?.caption || '';
};
const digits = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

// ------------------------------------------------------------------ החיבור (אחד, רציף, מתחבר מחדש לבד)
let tries = 0;
async function start() {
  const { state, saveCreds } = await B.useMultiFileAuthState(AUTH);
  let version;
  try { const v = await B.fetchLatestWaWebVersion({}); if (v?.isLatest) version = v.version; } catch {}
  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    browser: ['ביקורת – קריאה בלבד', 'Chrome', '22.04.4'],   // בטלפון: "Chrome (ביקורת – קריאה בלבד)"
    markOnlineOnConnect: false,          // לא "מחובר" — הטלפון ממשיך לקבל התראות כרגיל
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    getMessage: async () => undefined,
    // קבוצות, סטטוסים וערוצים — לא נפתחים בכלל (רק שיחות פרטיות)
    shouldIgnoreJid: (jid) => !!jid && (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')),
  });
  sock.ev.on('creds.update', saveCreds);

  if (pairPhone && !state.creds.registered) {
    sock.ev.on('connection.update', async (u) => {
      if (u.qr && !sock._asked) {
        sock._asked = true;
        const code = await sock.requestPairingCode(pairPhone);
        console.log('\n  הקוד לטלפון:  ' + String(code).replace(/(.{4})(?=.)/, '$1-') +
          '\n  וואטסאפ ← מכשירים מקושרים ← קישור מכשיר ← "קישור עם מספר טלפון במקום" ← מקלידים את הקוד\n');
      }
    });
  }

  sock.ev.on('connection.update', (u) => {
    if (u.connection === 'open') {
      tries = 0; log('מחובר (קריאה בלבד)');
      if (pairPhone) { log('הקישור הצליח. אפשר לסגור (Ctrl+C) ולהפעיל את השירות.'); setTimeout(() => process.exit(0), 20000); }
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      if (code === B.DisconnectReason.loggedOut) { log('המכשיר נותק מהטלפון — צריך לקשר מחדש (pair). עוצר.'); process.exit(3); }
      const wait = Math.min(300, 5 * 2 ** Math.min(tries++, 6));      // 5 שניות … עד 5 דקות — בלי הצפה
      log('החיבור נסגר', code ?? '', '— מתחבר שוב בעוד', wait, 'שניות');
      setTimeout(() => start().catch((e) => { log('שגיאה:', e.message); process.exit(1); }), wait * 1000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const m of messages) {
      const k = m.key || {};
      if (k.fromMe || !k.remoteJid) continue;
      const jid = k.remoteJid;
      if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) continue;
      const text = textOf(m.message).trim();
      if (!text) continue;
      const at = Number(m.messageTimestamp || 0) * 1000 || Date.now();
      if (Date.now() - at > 6 * 3600e3) continue;
      // מספר הטלפון: מהמזהה; בחשבונות שמסתירים מספר (@lid) — מהשדות החלופיים, ואם אין — לפי השם
      const pn = jid.endsWith('@s.whatsapp.net') ? jid : (k.senderPn || k.remoteJidAlt || k.participantPn || '');
      const from = digits(pn);
      push({ from: from ? '+' + from : '', name: m.pushName || '', text, channel: 'whatsapp', at });
    }
  });
}

start().catch((e) => { log('שגיאה:', e.message); process.exit(1); });
