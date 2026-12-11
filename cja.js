'use strict';
/* CJA: API y reglas del despacho. La usan server.js (en tu computadora) y api/index.js (en Vercel). */
process.env.TZ = process.env.CJA_TZ || 'America/Mexico_City';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const S = require('./public/shared.js');
const { open, tempPass } = require('./db.js');
const { storage } = require('./storage.js');

const VERCEL = !!process.env.VERCEL;
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUB = path.join(__dirname, 'public');
const SECURE = VERCEL || process.env.COOKIE_SECURE === '1';
/* Vercel acepta hasta 4.5 MB por envío: los archivos pueden pesar hasta 4 MB */
const MAX_UPLOAD = 4 * 1024 * 1024;
const SESSION_H = 12;
const files = storage(DATA);

/* ---------- Contraseñas y sesiones ---------- */
const SC = { N: 16384, r: 8, p: 1 };
function hashPass(p) { const salt = crypto.randomBytes(16); return 'scrypt$' + salt.toString('hex') + '$' + crypto.scryptSync(p, salt, 64, SC).toString('hex'); }
function checkPass(p, stored) {
 const [, s, h] = String(stored).split('$'); if (!s || !h) return false;
 const x = crypto.scryptSync(String(p), Buffer.from(s, 'hex'), 64, SC), y = Buffer.from(h, 'hex');
 return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const DUMMY = hashPass(crypto.randomBytes(12).toString('hex'));
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

/* La base de datos se abre una vez por instancia, en la primera solicitud */
let db, opening;
function ready() {
 if (db) return Promise.resolve(db);
 return opening ??= open({ dataDir: DATA, demo: process.argv.includes('--demo') || process.env.CJA_DEMO === '1', hash: hashPass, check: checkPass })
  .then(d => (db = d), e => { opening = null; throw e; });
}
const q = (sql, ...p) => db.all(sql, ...p);
const q1 = (sql, ...p) => db.get(sql, ...p);
const run = (sql, ...p) => db.run(sql, ...p);
const ins = (sql, ...p) => db.ins(sql, ...p);
const tx = fn => db.tx(fn);

const cookie = (v, max) => `cja=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${max}${SECURE ? '; Secure' : ''}`;
async function newSession(res, uid) {
 const t = crypto.randomBytes(32).toString('base64url');
 await run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', sha(t), uid, Date.now() + SESSION_H * 3600e3);
 res.setHeader('Set-Cookie', cookie(t, SESSION_H * 3600));
}
async function getUser(req) {
 const m = /(?:^|;\s*)cja=([^;]+)/.exec(req.headers.cookie || ''); if (!m) return null;
 const tok = sha(m[1]), s = await q1('SELECT * FROM sessions WHERE token_hash=?', tok);
 if (!s || s.expires_at < Date.now()) { if (s) await run('DELETE FROM sessions WHERE token_hash=?', tok); return null; }
 const u = await q1('SELECT id,username,email,name,role,client_id,must_change,active FROM users WHERE id=?', s.user_id);
 if (!u || !u.active) return null;
 u.tok = tok; return u;
}
const audit = (uid, accion, detalle, ip) => run('INSERT INTO audit(user_id,accion,detalle,ip) VALUES(?,?,?,?)', uid ?? null, accion, String(detalle || '').slice(0, 500), ip || '');

/* ---------- Utilidades HTTP ---------- */
class E extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const STAFF = ['director', 'abogado', 'pasante'], ALL = [...STAFF, 'cliente'], DIRABO = ['director', 'abogado'];
function readBody(req, limit) {
 return new Promise((ok, bad) => {
  const chunks = []; let n = 0, over = false;
  req.on('data', c => { if (over) return; n += c.length; if (n > limit) { over = true; bad(new E(413, 'El archivo es demasiado grande. El máximo es 4 MB.')); } else chunks.push(c); });
  req.on('end', () => { if (!over) ok(Buffer.concat(chunks)); }); req.on('error', bad);
 });
}
async function json(req) { const b = await readBody(req, 1e6); if (!b.length) return {}; try { return JSON.parse(b.toString('utf8')); } catch { throw new E(400, 'Datos inválidos.'); } }
async function multipart(req) {
 const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(req.headers['content-type'] || ''); if (!m) throw new E(400, 'Formulario inválido.');
 const buf = await readBody(req, MAX_UPLOAD + 256 * 1024), sep = Buffer.from('--' + (m[1] || m[2])), fields = {}, out = {};
 let pos = buf.indexOf(sep);
 while (pos !== -1) {
  const start = pos + sep.length; if (buf.slice(start, start + 2).toString() === '--') break;
  const he = buf.indexOf('\r\n\r\n', start); if (he === -1) break;
  const head = buf.slice(start + 2, he).toString('utf8'), next = buf.indexOf(sep, he + 4); if (next === -1) break;
  const data = buf.slice(he + 4, next - 2), name = /name="([^"]*)"/i.exec(head)?.[1], fn = /filename="([^"]*)"/i.exec(head)?.[1];
  if (name) { if (fn !== undefined) { if (data.length) out[name] = { filename: fn, data }; } else fields[name] = data.toString('utf8'); }
  pos = next;
 }
 return { fields, files: out };
}
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const int = v => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

/* ---------- Configuración y reglas ---------- */
async function cfg() {
 const o = {}; for (const r of await q('SELECT k,v FROM settings')) o[r.k] = r.v;
 return { cad_civil: +o.cad_civil, cad_mercantil: +o.cad_mercantil, cad_familiar: +o.cad_familiar, media: +o.media, alta: +o.alta, urg: +o.urg, min_lado: +o.min_lado, inhabiles: o.inhabiles || '', whatsapp: o.whatsapp || '', resumen_para: o.resumen_para || '' };
}
const CASE_SQL = `SELECT c.*, cl.name AS client, cl.phone AS client_phone, a.name AS abogado, p.name AS pasante FROM cases c
 JOIN clients cl ON cl.id=c.client_id LEFT JOIN users a ON a.id=c.abogado_id LEFT JOIN users p ON p.id=c.pasante_id`;
function scope(u, alias = 'c') { return u.role === 'pasante' ? [` AND (${alias}.abogado_id=? OR ${alias}.pasante_id=?)`, [u.id, u.id]] : u.role === 'cliente' ? [` AND ${alias}.client_id=?`, [u.client_id]] : ['', []]; }
const byName = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' });
async function casesFor(u, extra = '', params = []) {
 const [w, p] = scope(u), C = await cfg(), T = S.hoy();
 const rows = await q(`${CASE_SQL} WHERE c.activo=1${w}${extra} ORDER BY cl.name, c.id`, ...p, ...params);
 return rows.sort((a, b) => byName(a.client, b.client)).map(c => ({ ...c, ...S.niv(c, C, T) }));
}
async function caseFor(u, id) { const c = (await casesFor(u, ' AND c.id=?', [id]))[0]; if (!c) throw new E(404, 'Expediente no encontrado.'); return c; }
async function clientVisible(u, id) {
 if (!id) return false;
 if (u.role === 'cliente') return u.client_id === id;
 if (u.role === 'pasante') return !!await q1('SELECT 1 FROM cases WHERE client_id=? AND (abogado_id=? OR pasante_id=?)', id, u.id, u.id);
 return !!await q1('SELECT 1 FROM clients WHERE id=?', id);
}
async function eventsFor(u, from, to) {
 const [w, p] = scope(u);
 const rows = await q(`SELECT e.*, c.client_id, c.exp, cl.name AS client FROM events e JOIN cases c ON c.id=e.case_id JOIN clients cl ON cl.id=c.client_id
  WHERE c.activo=1 AND e.fecha BETWEEN ? AND ?${w} ORDER BY e.fecha, e.hora`, from, to, ...p);
 const auto = (await casesFor(u)).filter(c => c.limite && c.limite >= from && c.limite <= to).map(c => ({ id: null, case_id: c.id, client_id: c.client_id, exp: c.exp, client: c.client, fecha: c.limite, hora: '', kind: 'caducidad', texto: 'Límite de caducidad si no hay promoción', auto: 1, hecho: 0 }));
 return rows.concat(auto).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
}

/* ---------- Notificaciones (cola WhatsApp/correo) ---------- */
const ahora = () => { const d = new Date(); return `${S.iso(d)} ${S.pad(d.getHours())}:${S.pad(d.getMinutes())}:${S.pad(d.getSeconds())}`; };
const telIntl = v => { let d = String(v || '').replace(/\D/g, ''); if (d.length === 10) d = '52' + d; return d.length >= 11 && d.length <= 15 ? d : ''; };
const maskDest = (canal, d) => canal === 'correo' ? String(d).replace(/^(.{1,2})[^@]*(@.*)$/, '$1***$2') : '***' + String(d).slice(-4);
async function encolar({ dedupe, tipo = 'aviso', canal, destinatario, client_id = null, case_id = null, aviso_id = null, texto, programada_para = null }) {
 const r = await q1(`INSERT INTO notifications(dedupe_key,tipo,canal,destinatario,client_id,case_id,aviso_id,texto,programada_para)
  VALUES(?,?,?,?,?,?,?,?,COALESCE(?, to_char(now() AT TIME ZONE 'America/Mexico_City', 'YYYY-MM-DD HH24:MI:SS')))
  ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`, dedupe, tipo, canal, destinatario, client_id, case_id, aviso_id, texto, programada_para);
 if (r) return { id: r.id, nueva: true };
 const ya = await q1('SELECT id FROM notifications WHERE dedupe_key=?', dedupe);
 return { id: ya?.id, nueva: false };
}
/* Al publicarse un aviso se encola por cada canal con contacto y consentimiento. Idempotente por aviso+canal. */
const EMAIL_OK = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
async function encolarAviso(avisoId) {
 const a = await q1(`SELECT a.*, cl.phone, cl.email, cl.whatsapp_ok, cl.email_ok FROM avisos a JOIN clients cl ON cl.id=a.client_id WHERE a.id=?`, avisoId);
 if (!a || a.estado !== 'publicado') return [];
 const texto = a.texto + (a.comentario ? `\n\nComentario de tu abogado: ${a.comentario}` : ''), ids = [];
 const tel = telIntl(a.phone);
 if (tel && a.whatsapp_ok) ids.push((await encolar({ dedupe: `aviso:${a.id}:whatsapp`, canal: 'whatsapp', destinatario: tel, client_id: a.client_id, case_id: a.case_id, aviso_id: a.id, texto })).id);
 const email = String(a.email || '').trim().toLowerCase();
 if (email && EMAIL_OK(email) && a.email_ok) ids.push((await encolar({ dedupe: `aviso:${a.id}:correo`, canal: 'correo', destinatario: email, client_id: a.client_id, case_id: a.case_id, aviso_id: a.id, texto })).id);
 return ids.filter(Boolean);
}
function proveedor(canal) {
 if (canal === 'whatsapp') return process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID ? 'whatsapp' : null;
 return process.env.RESEND_API_KEY && process.env.EMAIL_FROM ? 'resend' : null;
}
const sinProveedorMsg = canal => canal === 'whatsapp'
 ? 'Falta configurar WhatsApp: define WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID en Vercel.'
 : 'Falta configurar el correo: define RESEND_API_KEY y EMAIL_FROM en Vercel.';
function errorSeguro(e) {
 let m = String(e?.message || e || 'Error desconocido');
 for (const k of ['WHATSAPP_TOKEN', 'RESEND_API_KEY', 'CRON_SECRET', 'OPENROUTER_API_KEY']) if (process.env[k]) m = m.split(process.env[k]).join('[oculto]');
 return m.slice(0, 500);
}
async function enviarWhatsApp(n) {
 const plantilla = n.tipo === 'resumen' ? process.env.WHATSAPP_TEMPLATE_RESUMEN : process.env.WHATSAPP_TEMPLATE_AVISO;
 const url = process.env.WHATSAPP_API_URL || `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v21.0'}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
 const body = plantilla
  ? { messaging_product: 'whatsapp', recipient_type: 'individual', to: n.destinatario, type: 'template', template: { name: plantilla, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'es_MX' }, components: [{ type: 'body', parameters: [{ type: 'text', text: n.texto.replace(/\s+/g, ' ').slice(0, 1000) }] }] } }
  : { messaging_product: 'whatsapp', recipient_type: 'individual', to: n.destinatario, type: 'text', text: { preview_url: false, body: n.texto.slice(0, 4096) } };
 const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
 const d = await r.json().catch(() => ({}));
 if (!r.ok) throw new Error(`WhatsApp respondió ${r.status}: ${d.error?.message || 'error sin detalle'}`);
 return d.messages?.[0]?.id || '';
}
async function enviarCorreo(n) {
 const r = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
  method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [n.destinatario], subject: n.tipo === 'resumen' ? 'CJA · Resumen del día' : 'CJA · Avance de tu asunto', text: n.texto }),
  signal: AbortSignal.timeout(10000) });
 const d = await r.json().catch(() => ({}));
 if (!r.ok) throw new Error(`Resend respondió ${r.status}: ${d.message || d.name || 'error sin detalle'}`);
 return d.id || '';
}
/* Procesa la cola: sin proveedor queda registrada como sin_proveedor (reintentable); con proveedor registra intento, error e id. */
async function procesarNotificaciones(ids = null, limite = 50) {
 const filtro = ids?.length ? ` AND id IN (${ids.map(() => '?').join(',')})` : '';
 const corte = (() => { const d = new Date(Date.now() - 15 * 60e3); return `${S.iso(d)} ${S.pad(d.getHours())}:${S.pad(d.getMinutes())}:${S.pad(d.getSeconds())}`; })();
 const rows = await q(`SELECT * FROM notifications WHERE (estado IN ('pendiente','error','sin_proveedor') OR (estado='enviando' AND updated_at<?)) AND intentos < 5${filtro} ORDER BY id LIMIT ${+limite || 50}`, corte, ...(ids || []));
 const out = { revisadas: rows.length, enviadas: 0, errores: 0, sin_proveedor: 0 };
 for (const n of rows) {
  if (!proveedor(n.canal)) {
   await run("UPDATE notifications SET estado='sin_proveedor', ultimo_error=?, updated_at=? WHERE id=? AND estado<>'enviada'", sinProveedorMsg(n.canal), ahora(), n.id);
   out.sin_proveedor++; continue;
  }
  const claim = await run("UPDATE notifications SET estado='enviando', intentos=intentos+1, updated_at=? WHERE id=? AND (estado IN ('pendiente','error','sin_proveedor') OR (estado='enviando' AND updated_at<?)) AND intentos<5", ahora(), n.id, corte);
  if (!claim.changes) continue;
  try {
   const pid = n.canal === 'whatsapp' ? await enviarWhatsApp(n) : await enviarCorreo(n);
   await run("UPDATE notifications SET estado='enviada', proveedor_id=?, ultimo_error='', enviada_at=?, updated_at=? WHERE id=?", String(pid || ''), ahora(), ahora(), n.id);
   out.enviadas++;
  } catch (e) {
   await run("UPDATE notifications SET estado='error', ultimo_error=?, updated_at=? WHERE id=?", errorSeguro(e), ahora(), n.id);
   out.errores++;
  }
 }
 return out;
}
/* Nunca debe romperse el flujo del aviso por un fallo de envío */
async function procesarSeguro(ids) { try { if (ids?.length) await procesarNotificaciones(ids); } catch (e) { console.error('Notificaciones:', errorSeguro(e)); } }
async function publicarAviso(id) { await procesarSeguro(await encolarAviso(id)); }

/* ---------- IA con OpenRouter (helper común) ---------- */
async function iaOpenRouter({ sistema, usuario, maxTokens = 500, timeout = 20000, temperature = 0.3 }) {
 if (!process.env.OPENROUTER_API_KEY) throw new E(503, 'Falta configurar OpenRouter: define OPENROUTER_API_KEY en Vercel para usar la IA.');
 const modelo = process.env.OPENROUTER_MODEL || 'openrouter/free';
 let r;
 try {
  r = await fetch(process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions', {
   method: 'POST',
   headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json', 'HTTP-Referer': process.env.APP_URL || 'https://cja-olive.vercel.app', 'X-Title': 'CJA' },
   body: JSON.stringify({ model: modelo, temperature, max_tokens: maxTokens, messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] }),
   signal: AbortSignal.timeout(timeout) });
 } catch (e) {
  throw new E(502, e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'OpenRouter tardó demasiado en responder. Inténtalo otra vez.' : `No se pudo usar la IA: ${errorSeguro(e)}`);
 }
 const d = await r.json().catch(() => ({}));
 if (!r.ok) throw new E(502, `OpenRouter respondió ${r.status}: ${errorSeguro(d.error?.message || 'error sin detalle')}`);
 const texto = String(d.choices?.[0]?.message?.content || '').trim();
 if (!texto) throw new E(502, 'OpenRouter no devolvió texto. Inténtalo otra vez.');
 return { texto, modelo };
}
/* JSON tolerante: quita fences y recorta al primer objeto {...} */
function iaJson(texto) {
 const limpio = String(texto || '').replace(/```(?:json)?/gi, '').trim();
 const i = limpio.indexOf('{'), j = limpio.lastIndexOf('}');
 if (i < 0 || j <= i) return null;
 try { const o = JSON.parse(limpio.slice(i, j + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
}
const iaLista = v => (Array.isArray(v) ? v.map(x => str(x, 300)).filter(Boolean).slice(0, 10) : []);

/* Clasifica la etapa procesal de una gestión. Nunca rompe el guardado:
   solo avanza, con confianza >= 0.8 y autor director/abogado. */
async function iaEstatus(c, x, tipo, nota) {
 if (!process.env.OPENROUTER_API_KEY) return null;
 const etapas = S.ETAPAS[x.materia];
 try {
  const { texto } = await iaOpenRouter({
   timeout: 8000, maxTokens: 200, temperature: 0,
   sistema: [
    'Eres el asistente interno de un despacho jurídico en Jalisco, México.',
    'Clasifica en qué etapa procesal queda el expediente según la nota de la gestión más reciente.',
    'Responde solo JSON estricto, sin explicaciones ni fences: {"etapa": índice o null, "confianza": número entre 0 y 1, "motivo": "frase breve"}.',
    'Usa null si la nota no permite saber la etapa. No inventes hechos que la nota no diga.'
   ].join(' '),
   usuario: `Materia: ${x.materia}
Vía: ${x.via}
Etapa actual: ${x.etapa} (${etapas[x.etapa][0]})
Etapas posibles:
${etapas.map((e, i) => `${i}: ${e[0]}`).join('\n')}
Tipo de gestión: ${tipo}
Nota:
${nota}` });
  const o = iaJson(texto);
  const etapa = o && Number.isInteger(o.etapa) ? o.etapa : null;
  const confianza = o && Number.isFinite(+o.confianza) ? Math.min(1, Math.max(0, +o.confianza)) : 0;
  const motivo = str(o?.motivo, 300);
  if (etapa === null || etapa < 0 || etapa >= etapas.length)
   return { aplicado: false, propuesta: null, confianza, motivo };
  const propuesta = { etapa, nombre: etapas[etapa][0], confianza, motivo };
  const puedeAplicar = DIRABO.includes(c.u.role) && etapa > x.etapa && confianza >= 0.8;
  if (!puedeAplicar) return { aplicado: false, propuesta, confianza, motivo };
  const T = S.hoy();
  await tx(async () => {
   await run('UPDATE cases SET etapa=? WHERE id=?', etapa, x.id);
   await run('INSERT INTO case_stages(case_id,etapa,fecha,user_id) VALUES(?,?,?,?) ON CONFLICT(case_id,etapa) DO UPDATE SET fecha=excluded.fecha, user_id=excluded.user_id', x.id, etapa, T, c.u.id);
  });
  await audit(c.u.id, 'estatus_ia', `${x.exp}: ${x.etapa} (${etapas[x.etapa][0]}) -> ${etapa} (${etapas[etapa][0]}), confianza ${confianza.toFixed(2)}: ${motivo}`.slice(0, 500), c.ip);
  return { aplicado: true, de: x.etapa, a: etapa, nombre: etapas[etapa][0], confianza, motivo };
 } catch (e) {
  console.error('IA estatus:', errorSeguro(e));
  return { aplicado: false, error: true };
 }
}

/* Resumen interno del día, con la misma lógica del calendario */
async function resumenDelDia(fecha = S.hoy()) {
 const C = await cfg(), inh = S.inhSet(C.inhabiles), dir = { role: 'director' };
 const evs = await eventsFor(dir, fecha, S.addBiz(fecha, 5, inh)), cs = await casesFor(dir);
 const hoy = evs.filter(e => e.fecha === fecha && !e.hecho);
 const prox = evs.filter(e => e.fecha > fecha && ['termino', 'caducidad', 'baja', 'audiencia'].includes(e.kind) && !e.hecho);
 const urg = cs.filter(c => c.lv === 3);
 const line = e => `• ${e.hora ? S.h12(e.hora) + ' · ' : ''}${(S.KIND[e.kind] || S.KIND.nota)[0]} · ${e.client} (Exp. ${e.exp}): ${e.texto}`;
 return `*CJA · Agenda del ${S.fL(fecha)}*\n\nHoy:\n${hoy.length ? hoy.map(line).join('\n') : '• Sin pendientes agendados.'}\n\nPróximos términos y audiencias (5 días hábiles):\n${prox.length ? prox.map(e => `• ${S.fN(e.fecha)} · ${(S.KIND[e.kind] || S.KIND.nota)[0]} · ${e.client} (Exp. ${e.exp}): ${e.texto}`).join('\n') : '• Ninguno.'}\n\nExpedientes urgentes por falta de movimiento: ${urg.length}${urg.length ? '\n' + urg.map(c => `• ${c.client} (Exp. ${c.exp}): ${c.sm} días sin movimiento${c.rest !== null ? `; caducidad en ${c.rest} días (${S.fN(c.limite)})` : ''}`).join('\n') : ''}`;
}
const destinatariosResumen = txt => [...new Set(String(txt || '').split(/[,;\n]+/).map(telIntl).filter(Boolean))];

/* ---------- Archivos ---------- */
const clean = s => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 90) || 'Documento';
function sniff(b) {
 if (b.slice(0, 5).toString('latin1') === '%PDF-') return ['application/pdf', '.pdf'];
 if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return ['image/jpeg', '.jpg'];
 if (b.length > 24 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return ['image/png', '.png'];
 return null;
}
function dims(b, mime) {
 try {
  if (mime === 'image/png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (mime === 'image/jpeg') {
   let i = 2;
   while (i < b.length - 9) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xD8 || m === 0x01 || m === 0xFF || (m >= 0xD0 && m <= 0xD7)) { i += m === 0xFF ? 1 : 2; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
   }
  }
 } catch { /* archivo dañado */ }
 return [null, null];
}
async function checkFile(f, legible) {
 if (!f) throw new E(400, 'Elige un archivo.');
 if (f.data.length > MAX_UPLOAD) throw new E(413, 'El archivo pesa más de 4 MB. Reduce su tamaño o divídelo en partes.');
 const t = sniff(f.data);
 if (!t) throw new E(415, 'Solo se aceptan archivos PDF, JPG o PNG. Si tu teléfono guarda las fotos en otro formato, súbela como captura o en PDF.');
 const [w, h] = t[0] === 'application/pdf' ? [null, null] : dims(f.data, t[0]);
 if (legible && t[0] !== 'application/pdf') {
  const min = (await cfg()).min_lado || 800;
  if (!w || !h) throw new E(422, 'No pudimos leer la imagen. Vuelve a tomar la foto o súbela en PDF.');
  if (Math.min(w, h) < min) throw new E(422, `La foto es muy pequeña (${w} × ${h} píxeles) y no se alcanzaría a leer. Tómala de nuevo más de cerca, con buena luz, o súbela en PDF.`);
  if (f.data.length < 15000) throw new E(422, 'La foto pesa muy poco y probablemente no se lea. Tómala de nuevo con buena luz o súbela en PDF.');
 }
 return { mime: t[0], ext: t[1], w, h };
}
/* Guarda el archivo como "<Documento> - <Cliente> - <fecha>" dentro de la carpeta del cliente */
function store(clientName, carpeta, nombre, ext, buf, mime) {
 const rel = [clean(clientName), ...carpeta.split('/').map(clean), `${clean(nombre)} - ${clean(clientName)} - ${S.hoy()}${ext}`].join('/');
 return files.put(rel, buf, mime);
}
const expFolder = c => `Expediente ${String(c.exp).replace(/\//g, '-')} (${c.materia})`;
const folderFor = tipo => tipo === 'Acuerdo escaneado' ? 'Acuerdos' : tipo === 'Promoción presentada' ? 'Promociones' : 'Notas y oficios';

/* ---------- Rutas ---------- */
const R = [];
const route = (m, p, roles, fn) => R.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>\\d+)') + '$'), roles, fn });
const pub = u => ({ id: u.id, username: u.username, email: u.email, name: u.name, role: u.role, client_id: u.client_id, must_change: !!u.must_change });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function uniqUser(base) {
 let b = S.validUser(base) ? base.toLowerCase() : (S.validUser('u' + base) ? 'u' + base.toLowerCase() : 'usuario'), u = b, n = 2;
 while (await q1('SELECT 1 FROM users WHERE username=?', u)) u = b + n++;
 return u;
}
async function checkUserFields(username, email) {
 if (!S.validUser(username)) throw new E(400, 'El usuario debe tener de 3 a 40 letras sin acentos, números, punto, guion o guion bajo, sin espacios.');
 if (await q1('SELECT 1 FROM users WHERE username=?', username)) throw new E(409, `El usuario “${username}” ya existe. Elige otro.`);
 if (email && !EMAIL.test(email)) throw new E(400, 'El correo no es válido.');
 if (email && await q1('SELECT 1 FROM users WHERE email=?', email)) throw new E(409, 'Ya existe una cuenta con ese correo.');
}

route('POST', '/api/login', null, async c => {
 const b = await json(c.req), ident = str(b.usuario ?? b.email, 120).toLowerCase(), key = sha(ident + '|' + c.ip), now = Date.now();
 const f = await q1('SELECT n,until FROM login_fails WHERE k=?', key);
 if (f && f.until > now) throw new E(429, 'Demasiados intentos. Espera 15 minutos y vuelve a intentar.');
 const u = ident ? await q1('SELECT * FROM users WHERE (username=? OR email=?) AND active=1', ident, ident) : null;
 const ok = u ? checkPass(String(b.password || ''), u.pass_hash) : (checkPass('x', DUMMY), false);
 if (!ok) {
  const n = (f && f.until && f.until <= now ? 0 : f?.n || 0) + 1;
  await run('INSERT INTO login_fails(k,n,until) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET n=excluded.n, until=excluded.until', key, n, n >= 5 ? now + 15 * 60e3 : 0);
  await audit(u?.id, 'login_fallido', ident, c.ip);
  throw new E(401, 'Usuario o contraseña incorrectos.');
 }
 await run('DELETE FROM login_fails WHERE k=? OR (until>0 AND until<?)', key, now);
 await run('DELETE FROM sessions WHERE expires_at<?', now);
 await newSession(c.res, u.id); await audit(u.id, 'login', '', c.ip);
 return pub(u);
});
route('POST', '/api/logout', ALL, async c => { await run('DELETE FROM sessions WHERE token_hash=?', c.u.tok); c.res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true }; });
route('GET', '/api/me', ALL, async c => ({ ...pub(c.u), client: c.u.client_id ? (await q1('SELECT name FROM clients WHERE id=?', c.u.client_id))?.name : null }));
route('POST', '/api/password', ALL, async c => {
 const b = await json(c.req), u = await q1('SELECT * FROM users WHERE id=?', c.u.id), nueva = String(b.nueva || '');
 if (!checkPass(String(b.actual || ''), u.pass_hash)) throw new E(400, 'La contraseña actual no es correcta.');
 if (nueva.length < 10) throw new E(400, 'La nueva contraseña debe tener al menos 10 caracteres.');
 if (nueva === b.actual) throw new E(400, 'La nueva contraseña debe ser distinta de la actual.');
 await run('UPDATE users SET pass_hash=?, must_change=0 WHERE id=?', hashPass(nueva), u.id);
 await run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', u.id, c.u.tok);
 await audit(u.id, 'cambio_contraseña', '', c.ip);
 return { ok: true };
});

/* Usuarios: el director administra todo; el abogado puede dar acceso a clientes. */
route('GET', '/api/team', STAFF, () => q("SELECT id,name,role FROM users WHERE active=1 AND role<>'cliente' ORDER BY role,name"));
route('GET', '/api/users', ['director'], () => q('SELECT u.id,u.username,u.email,u.name,u.role,u.client_id,u.active,u.must_change,u.created_at,cl.name AS client FROM users u LEFT JOIN clients cl ON cl.id=u.client_id ORDER BY u.role,u.name'));
route('POST', '/api/users', DIRABO, async c => {
 const b = await json(c.req), role = str(b.role, 20), username = str(b.username, 40).toLowerCase(), email = str(b.email, 120).toLowerCase() || null, name = str(b.name, 120);
 if (!ALL.includes(role)) throw new E(400, 'Rol inválido.');
 if (c.u.role !== 'director' && role !== 'cliente') throw new E(403, 'Solo el director puede crear cuentas del equipo.');
 if (!name) throw new E(400, 'Escribe el nombre.');
 await checkUserFields(username, email);
 const client_id = role === 'cliente' ? int(b.client_id) : null;
 if (role === 'cliente' && !await q1('SELECT 1 FROM clients WHERE id=?', client_id)) throw new E(400, 'Elige el cliente.');
 const temp = tempPass();
 const id = await ins('INSERT INTO users(username,email,name,role,client_id,pass_hash,must_change) VALUES(?,?,?,?,?,?,1)', username, email, name, role, client_id, hashPass(temp));
 await audit(c.u.id, 'crear_usuario', `${role} ${username}`, c.ip);
 return { id, username, temp };
});
route('POST', '/api/users/:id/reset', ['director'], async c => {
 const id = +c.params.id, u = await q1('SELECT * FROM users WHERE id=?', id); if (!u) throw new E(404, 'Usuario no encontrado.');
 const temp = tempPass();
 await run('UPDATE users SET pass_hash=?, must_change=1 WHERE id=?', hashPass(temp), id); await run('DELETE FROM sessions WHERE user_id=?', id);
 await audit(c.u.id, 'restablecer_contraseña', u.username, c.ip);
 return { username: u.username, temp };
});
route('POST', '/api/users/:id/active', ['director'], async c => {
 const id = +c.params.id, b = await json(c.req);
 if (id === c.u.id) throw new E(400, 'No puedes desactivar tu propia cuenta.');
 await run('UPDATE users SET active=? WHERE id=?', b.active ? 1 : 0, id); if (!b.active) await run('DELETE FROM sessions WHERE user_id=?', id);
 await audit(c.u.id, b.active ? 'activar_usuario' : 'desactivar_usuario', String(id), c.ip);
 return { ok: true };
});

/* Clientes */
route('GET', '/api/clients', STAFF, async c => {
 const cs = await casesFor(c.u), ids = [...new Set(cs.map(x => x.client_id))];
 const all = (c.u.role === 'pasante' ? await q(`SELECT * FROM clients WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`, ...ids) : await q('SELECT * FROM clients')).sort((a, b) => byName(a.name, b.name));
 const pend = Object.fromEntries((await q("SELECT client_id, COUNT(*) AS n FROM doc_requests WHERE estado='pendiente' GROUP BY client_id")).map(r => [r.client_id, r.n]));
 const rev = Object.fromEntries((await q("SELECT client_id, COUNT(*) AS n FROM documents WHERE estado='en_revision' GROUP BY client_id")).map(r => [r.client_id, r.n]));
 return all.map(cl => ({ ...cl, pendientes: pend[cl.id] || 0, revision: rev[cl.id] || 0, cases: cs.filter(x => x.client_id === cl.id).map(x => ({ id: x.id, exp: x.exp, materia: x.materia, etapa: x.etapa, lv: x.lv })) }));
});
route('GET', '/api/conflicts', DIRABO, async c => {
 const u = new URL(c.req.url, 'http://x'), v = str(u.searchParams.get('contraparte'), 120), n = str(u.searchParams.get('nombre'), 120), out = [];
 const m = (a, b) => { const w = S.norm(a).split(/\s+/).filter(x => x.length > 2); return w.length >= 2 && w.every(x => S.norm(b).includes(x)); };
 const cls = await q('SELECT id,name FROM clients'), cs = await q('SELECT c.exp,c.contraparte,cl.name AS client FROM cases c JOIN clients cl ON cl.id=c.client_id');
 if (v) { cls.forEach(x => { if (m(v, x.name)) out.push({ grave: 1, texto: `Posible conflicto de intereses: ${x.name} es cliente del despacho.` }); }); cs.forEach(x => { if (m(v, x.contraparte)) out.push({ grave: 0, texto: `Ya litigamos contra esta persona en el Exp. ${x.exp} (cliente ${x.client}).` }); }); }
 if (n) cs.forEach(x => { if (m(n, x.contraparte)) out.push({ grave: 1, texto: `Posible conflicto de intereses: esta persona es contraparte de ${x.client} en el Exp. ${x.exp}.` }); });
 return out;
});
/* Datos mínimos de un expediente. Sin radicar: basta tipo, rol del cliente, contraparte, fecha de inicio y abogado.
   Radicado: además número y año del expediente y juzgado. */
async function caseData(b, cur) {
 const v = k => b[k] === undefined ? (cur ? cur[k] : undefined) : b[k], T = S.hoy(), out = {};
 const radicado = b.radicado === undefined ? !!(cur && cur.exp_numero) : !!b.radicado;
 out.rol_cliente = String(v('rol_cliente') || 'actor');
 if (!S.ROLC[out.rol_cliente]) throw new E(400, 'Indica si el cliente es actor, demandado, promovente o tercero.');
 out.contraparte = str(v('contraparte'), 160);
 if (out.rol_cliente !== 'promovente' && !out.contraparte) throw new E(400, 'Escribe el nombre completo de la contraparte.');
 out.fecha_inicio = str(v('fecha_inicio'), 10);
 if (!S.validDate(out.fecha_inicio)) throw new E(400, 'Escribe la fecha de inicio del asunto con día, mes y año.');
 if (out.fecha_inicio > T) throw new E(400, 'La fecha de inicio no puede ser posterior a hoy.');
 out.abogado_id = int(v('abogado_id'));
 if (!out.abogado_id || !await q1("SELECT 1 FROM users WHERE id=? AND role IN ('director','abogado') AND active=1", out.abogado_id)) throw new E(400, 'Elige el abogado responsable.');
 out.pasante_id = int(v('pasante_id'));
 if (out.pasante_id && !await q1("SELECT 1 FROM users WHERE id=? AND role='pasante' AND active=1", out.pasante_id)) throw new E(400, 'El pasante elegido no es válido.');
 if (radicado) {
  const y = +T.slice(0, 4);
  out.exp_numero = int(v('exp_numero')); out.exp_anio = int(v('exp_anio'));
  if (!out.exp_numero || out.exp_numero < 1 || out.exp_numero > 999999) throw new E(400, 'Escribe el número del expediente (solo números).');
  if (!out.exp_anio || out.exp_anio < 1990 || out.exp_anio > y) throw new E(400, `El año del expediente debe estar entre 1990 y ${y}.`);
  out.juzgado = str(v('juzgado'), 160);
  if (!out.juzgado || out.juzgado === 'Por turnar') throw new E(400, 'Escribe el juzgado donde está radicado.');
  out.exp = `${out.exp_numero}/${out.exp_anio}`;
  const dup = await q1('SELECT 1 FROM cases WHERE exp_numero=? AND exp_anio=? AND juzgado=? AND activo=1 AND id<>?', out.exp_numero, out.exp_anio, out.juzgado, cur?.id ?? 0);
  if (dup) throw new E(409, `Ya existe el expediente ${out.exp} en ${out.juzgado}.`);
 } else { out.exp_numero = null; out.exp_anio = null; out.exp = 'Por asignar'; out.juzgado = 'Por turnar'; }
 return out;
}
async function insertCase(client_id, tipo, d, uid) {
 const cid = await ins('INSERT INTO cases(client_id,materia,via,exp,exp_numero,exp_anio,juzgado,contraparte,rol_cliente,fecha_inicio,abogado_id,pasante_id,etapa,ult_mov) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,?)',
  client_id, tipo[0], tipo[1], d.exp, d.exp_numero, d.exp_anio, d.juzgado, d.contraparte, d.rol_cliente, d.fecha_inicio, d.abogado_id, d.pasante_id, d.fecha_inicio);
 await run('INSERT INTO case_stages(case_id,etapa,fecha,user_id) VALUES(?,0,?,?)', cid, d.fecha_inicio, uid);
 return cid;
}
route('POST', '/api/clients', DIRABO, async c => {
 const b = await json(c.req), name = str(b.name, 120), tipo = S.TIPOS.find(t => t[1] === b.via);
 if (name.split(/\s+/).length < 2) throw new E(400, 'Escribe el nombre completo del cliente.');
 if (!tipo) throw new E(400, 'Elige el tipo de juicio.');
 const email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 40);
 if (email && !EMAIL.test(email)) throw new E(400, 'El correo del cliente no es válido.');
 if (!phone && !email) throw new E(400, 'Escribe al menos un medio de contacto: WhatsApp o correo.');
 const d = await caseData(b, null);
 let username = null;
 if (b.crear_acceso) { username = str(b.username, 40).toLowerCase() || await uniqUser(S.userSugg(name)); await checkUserFields(username, null); }
 const priv = b.privacy_ok ? 1 : 0;
 const waOk = b.whatsapp_ok === undefined ? priv : b.whatsapp_ok ? 1 : 0;
 const emOk = b.email_ok === undefined ? priv : b.email_ok ? 1 : 0;
 let bienvenida = null;
 const out = await tx(async () => {
  const id = await ins('INSERT INTO clients(name,phone,email,privacy_ok,whatsapp_ok,email_ok) VALUES(?,?,?,?,?,?)', name, phone, email, priv, waOk, emOk);
  const cid = await insertCase(id, tipo, d, c.u.id);
  const docs = Array.isArray(b.docs) ? b.docs : [];
  for (const x of docs) if (!x.entregado && str(x.nombre)) await run('INSERT INTO doc_requests(client_id,case_id,nombre) VALUES(?,?,?)', id, cid, str(x.nombre, 120));
  await run('INSERT INTO movements(case_id,fecha,tipo,texto,autor_id) VALUES(?,?,?,?,?)', cid, S.hoy(), 'Alta de cliente', `Alta para ${tipo[1].toLowerCase()}. Documentos pendientes: ${docs.filter(x => !x.entregado).length}.`, c.u.id);
  let acceso = null;
  if (username) { const temp = tempPass(); await run("INSERT INTO users(username,email,name,role,client_id,pass_hash,must_change) VALUES(?,?,?,'cliente',?,?,1)", username, null, name, id, hashPass(temp)); acceso = { username, temp }; }
  if (b.privacy_ok) bienvenida = await ins('INSERT INTO avisos(client_id,case_id,texto,autor_id) VALUES(?,?,?,?)', id, cid, `Hola ${name.split(' ')[0]}, te damos la bienvenida a CJA. Aquí verás cada avance de tu asunto, en palabras sencillas.`, c.u.id);
  await audit(c.u.id, 'alta_cliente', name, c.ip);
  return { id, case_id: cid, acceso };
 });
 if (bienvenida) await publicarAviso(bienvenida);
 return out;
});
route('GET', '/api/clients/:id', STAFF, async c => {
 const id = +c.params.id; if (!await clientVisible(c.u, id)) throw new E(404, 'Cliente no encontrado.');
 const client = await q1('SELECT * FROM clients WHERE id=?', id), cases = await casesFor(c.u, ' AND c.client_id=?', [id]);
 for (const x of cases) {
  x.movs = await q('SELECT m.*, u.name AS autor, d.nombre AS doc_nombre FROM movements m LEFT JOIN users u ON u.id=m.autor_id LEFT JOIN documents d ON d.id=m.document_id WHERE m.case_id=? ORDER BY m.fecha DESC, m.id DESC LIMIT 60', x.id);
  x.events = await q('SELECT * FROM events WHERE case_id=? AND fecha>=? ORDER BY fecha,hora', x.id, S.addD(S.hoy(), -30));
  x.avisos = await q('SELECT a.*, u.name AS autor FROM avisos a LEFT JOIN users u ON u.id=a.autor_id WHERE a.case_id=? ORDER BY a.id DESC LIMIT 30', x.id);
  x.stages = await q('SELECT etapa,fecha FROM case_stages WHERE case_id=? ORDER BY etapa', x.id);
  x.crono = await crono(x);
 }
 return {
  client, cases,
  documents: await q('SELECT d.id,d.nombre,d.carpeta,d.mime,d.size,d.estado,d.motivo,d.created_at,d.case_id,u.name AS subido_por,u.role AS subido_rol FROM documents d LEFT JOIN users u ON u.id=d.subido_por WHERE d.client_id=? ORDER BY d.carpeta,d.created_at DESC', id),
  requests: await q("SELECT * FROM doc_requests WHERE client_id=? AND estado='pendiente' ORDER BY id", id),
  accesos: await q("SELECT id,username,email,active,must_change FROM users WHERE client_id=? AND role='cliente'", id)
 };
});
/* Cronología: todas las fechas del expediente en un solo listado, con año, mes y día como números */
async function crono(x) {
 const E2 = S.ETAPAS[x.materia] || [], rows = [];
 const add = (fecha, tipo, texto, hora = '') => { if (S.validDate(fecha)) { const [anio, mes, dia] = fecha.split('-').map(Number); rows.push({ fecha, anio, mes, dia, hora, tipo, texto }); } };
 add(x.fecha_inicio, 'Inicio', `Inicio del asunto (${S.ROLC[x.rol_cliente] || x.rol_cliente})`);
 for (const s of await q('SELECT etapa,fecha FROM case_stages WHERE case_id=?', x.id)) if (E2[s.etapa] && s.etapa > 0) add(s.fecha, 'Etapa', `Inicia etapa ${s.etapa + 1}: ${E2[s.etapa][0]}`);
 for (const m of await q('SELECT fecha,tipo,texto FROM movements WHERE case_id=? ORDER BY id', x.id)) add(m.fecha, m.tipo, m.texto);
 for (const e of await q('SELECT fecha,hora,kind,texto,hecho FROM events WHERE case_id=? ORDER BY id', x.id)) add(e.fecha, (S.KIND[e.kind] || S.KIND.nota)[0], e.texto + (e.hecho ? ' (hecho)' : ''), e.hora);
 if (x.limite) add(x.limite, 'Caducidad', 'Límite de caducidad si no hay promoción');
 return rows.sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
}
route('GET', '/api/cases/:id/cronologia.csv', STAFF, async c => {
 const x = await caseFor(c.u, +c.params.id), cell = v => { const s = String(v ?? ''); return /[",\n;]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
 const csv = '﻿Año,Mes,Día,Hora,Tipo,Descripción\r\n' + (await crono(x)).map(r => [r.anio, r.mes, r.dia, r.hora, r.tipo, r.texto].map(cell).join(',')).join('\r\n') + '\r\n';
 const name = `Cronologia ${x.client} Exp ${String(x.exp).replace(/\//g, '-')}.csv`;
 await audit(c.u.id, 'exportar_cronologia', x.exp, c.ip);
 c.res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
 c.res.end(csv);
 return undefined;
});
route('POST', '/api/clients/:id/cases', DIRABO, async c => {
 const id = +c.params.id, b = await json(c.req); if (!await q1('SELECT 1 FROM clients WHERE id=?', id)) throw new E(404, 'Cliente no encontrado.');
 const tipo = S.TIPOS.find(t => t[1] === b.via); if (!tipo) throw new E(400, 'Elige el tipo de juicio.');
 const d = await caseData(b, null);
 const cid = await tx(async () => { const cid = await insertCase(id, tipo, d, c.u.id); await run('INSERT INTO movements(case_id,fecha,tipo,texto,autor_id) VALUES(?,?,?,?,?)', cid, S.hoy(), 'Alta de expediente', `Nuevo asunto: ${tipo[1].toLowerCase()}.`, c.u.id); return cid; });
 await audit(c.u.id, 'alta_expediente', `${d.exp} (${tipo[1]})`, c.ip);
 return { id: cid };
});
route('PATCH', '/api/clients/:id', DIRABO, async c => {
 const id = +c.params.id, b = await json(c.req), cl = await q1('SELECT * FROM clients WHERE id=?', id); if (!cl) throw new E(404, 'Cliente no encontrado.');
 const priv = b.privacy_ok === undefined ? cl.privacy_ok : b.privacy_ok ? 1 : 0;
 const waOk = b.whatsapp_ok === undefined ? (b.privacy_ok === false ? 0 : cl.whatsapp_ok) : b.whatsapp_ok ? 1 : 0;
 const emOk = b.email_ok === undefined ? (b.privacy_ok === false ? 0 : cl.email_ok) : b.email_ok ? 1 : 0;
 const email = str(b.email ?? cl.email, 120).toLowerCase();
 if (email && !EMAIL.test(email)) throw new E(400, 'El correo del cliente no es válido.');
 await run('UPDATE clients SET name=?, phone=?, email=?, privacy_ok=?, whatsapp_ok=?, email_ok=? WHERE id=?', str(b.name ?? cl.name, 120) || cl.name, str(b.phone ?? cl.phone, 40), email, priv, waOk, emOk, id);
 await audit(c.u.id, 'editar_cliente', cl.name, c.ip); return { ok: true };
});
route('POST', '/api/clients/:id/requests', STAFF, async c => {
 const id = +c.params.id, b = await json(c.req); if (!await clientVisible(c.u, id)) throw new E(404, 'Cliente no encontrado.');
 const nombre = str(b.nombre, 120); if (!nombre) throw new E(400, 'Escribe qué documento se necesita.');
 const case_id = int(b.case_id) && await q1('SELECT 1 FROM cases WHERE id=? AND client_id=?', int(b.case_id), id) ? int(b.case_id) : null;
 await run('INSERT INTO doc_requests(client_id,case_id,nombre,nota) VALUES(?,?,?,?)', id, case_id, nombre, str(b.nota, 300));
 const cl = await q1('SELECT name FROM clients WHERE id=?', id);
 const avisoId = await ins('INSERT INTO avisos(client_id,case_id,texto,autor_id) VALUES(?,?,?,?)', id, case_id, `Hola ${cl.name.split(' ')[0]}, para avanzar con tu asunto necesitamos este documento: ${nombre}. Puedes subirlo desde tu portal de CJA.`, c.u.id);
 await publicarAviso(avisoId);
 return { ok: true };
});

/* Expedientes */
route('GET', '/api/cases', STAFF, c => casesFor(c.u));
route('PATCH', '/api/cases/:id', DIRABO, async c => {
 const x = await caseFor(c.u, +c.params.id), b = await json(c.req), et = b.etapa === undefined ? x.etapa : int(b.etapa), T = S.hoy();
 if (et === null || et < 0 || et >= S.ETAPAS[x.materia].length) throw new E(400, 'Etapa inválida.');
 const d = await caseData(b, x);
 let ef = null;
 if (et !== x.etapa) {
  ef = str(b.etapa_fecha, 10) || T;
  if (!S.validDate(ef) || ef > T) throw new E(400, 'La fecha en que inició la etapa debe ser una fecha válida, no posterior a hoy.');
  if (ef < d.fecha_inicio) throw new E(400, 'La etapa no puede iniciar antes que el asunto.');
 }
 await tx(async () => {
  await run('UPDATE cases SET exp=?, exp_numero=?, exp_anio=?, juzgado=?, contraparte=?, rol_cliente=?, fecha_inicio=?, via=?, etapa=?, abogado_id=?, pasante_id=?, activo=? WHERE id=?',
   d.exp, d.exp_numero, d.exp_anio, d.juzgado, d.contraparte, d.rol_cliente, d.fecha_inicio, str(b.via ?? x.via, 160) || x.via, et, d.abogado_id, d.pasante_id, b.activo === false ? 0 : 1, x.id);
  if (ef) await run('INSERT INTO case_stages(case_id,etapa,fecha,user_id) VALUES(?,?,?,?) ON CONFLICT(case_id,etapa) DO UPDATE SET fecha=excluded.fecha, user_id=excluded.user_id', x.id, et, ef, c.u.id);
  await run('INSERT INTO case_stages(case_id,etapa,fecha,user_id) VALUES(?,0,?,?) ON CONFLICT(case_id,etapa) DO UPDATE SET fecha=excluded.fecha', x.id, d.fecha_inicio, c.u.id);
 });
 await audit(c.u.id, 'editar_expediente', d.exp, c.ip); return { ok: true };
});
route('POST', '/api/cases/:id/gestiones', STAFF, async c => {
 const x = await caseFor(c.u, +c.params.id), { fields: f, files: fl } = await multipart(c.req), T = S.hoy();
 const tipo = S.TIPOS_GESTION.includes(f.tipo) ? f.tipo : null, texto = str(f.texto, 4000);
 if (!tipo) throw new E(400, 'Elige el tipo de gestión.');
 if (!texto) throw new E(400, 'Escribe la nota o el texto del acuerdo.');
 const file = fl.file ? await checkFile(fl.file, false) : null;
 const evOk = f.ev_agendar === '1' && S.validDate(f.ev_fecha) && S.KIND[f.ev_kind] && f.ev_kind !== 'caducidad';
 if (f.ev_agendar === '1' && !evOk) throw new E(400, 'Revisa la fecha que se va a agendar.');
 const aviso = str(f.aviso_texto, 2000), carpeta = `${expFolder(x)}/${folderFor(tipo)}`;
 const rel = file ? await store(x.client, carpeta, `${tipo} - Exp ${String(x.exp).replace(/\//g, '-')}`, file.ext, fl.file.data, file.mime) : null;
 const out = await tx(async () => {
  let docId = null;
  if (file) docId = await ins("INSERT INTO documents(client_id,case_id,nombre,carpeta,archivo,mime,size,ancho,alto,estado,subido_por) VALUES(?,?,?,?,?,?,?,?,?,'aceptado',?)", x.client_id, x.id, `${tipo} ${S.fN(T)}`, carpeta, rel, file.mime, fl.file.data.length, file.w, file.h, c.u.id);
  await run('INSERT INTO movements(case_id,fecha,tipo,texto,autor_id,document_id) VALUES(?,?,?,?,?,?)', x.id, T, tipo, texto, c.u.id, docId);
  if (S.REINICIA.includes(tipo)) await run('UPDATE cases SET ult_mov=? WHERE id=?', T, x.id);
  if (evOk) await run('INSERT INTO events(case_id,fecha,hora,kind,texto,creado_por) VALUES(?,?,?,?,?,?)', x.id, f.ev_fecha, /^\d{2}:\d{2}$/.test(f.ev_hora || '') ? f.ev_hora : '', f.ev_kind, str(f.ev_texto, 200) || 'Seguimiento', c.u.id);
  let estado = null, aviso_id = null;
  if (aviso) { estado = c.u.role === 'pasante' ? 'pendiente' : 'publicado'; aviso_id = await ins('INSERT INTO avisos(client_id,case_id,texto,comentario,estado,autor_id) VALUES(?,?,?,?,?,?)', x.client_id, x.id, aviso, str(f.aviso_comentario, 1000), estado, c.u.id); }
  await audit(c.u.id, 'gestion', `${x.exp}: ${tipo}`, c.ip);
  return { ok: true, agendado: evOk ? f.ev_fecha : null, aviso: estado, aviso_id };
 });
 if (out.aviso === 'publicado' && out.aviso_id) await publicarAviso(out.aviso_id);
 const ia = await iaEstatus(c, x, tipo, texto);
 if (ia) out.ia_estatus = ia;
 return out;
});

/* Redacción con IA (OpenRouter): convierte la nota interna en un borrador de aviso sencillo.
   Solo devuelve texto para revisión humana; nunca publica ni envía. A OpenRouter va lo mínimo:
   primer nombre, materia, tipo de gestión y la nota. Nada de contacto, documentos ni contraparte. */
route('POST', '/api/cases/:id/redactar-aviso', STAFF, async c => {
 const x = await caseFor(c.u, +c.params.id), b = await json(c.req);
 const nota = str(b.nota, 4000), tipo = S.TIPOS_GESTION.includes(b.tipo) ? b.tipo : null;
 if (!tipo) throw new E(400, 'Elige el tipo de gestión.');
 if (!nota) throw new E(400, 'Escribe primero la nota o el texto del acuerdo.');
 if (!process.env.OPENROUTER_API_KEY) throw new E(503, 'Falta configurar OpenRouter: define OPENROUTER_API_KEY en Vercel para redactar con IA.');
 const nombre = String(x.client || '').trim().split(/\s+/)[0] || 'cliente';
 const sistema = [
  'Eres el asistente de redacción de un despacho jurídico en Jalisco, México.',
  'Convierte la nota interna del juzgado en un aviso breve para el cliente, en español mexicano y palabras sencillas, sin tecnicismos legales.',
  `Saluda al cliente por su primer nombre (${nombre}).`,
  'Conserva exactas las fechas, horas y nombres que aparezcan en la nota.',
  'No inventes hechos, no prometas resultados y no menciones a la contraparte ni datos internos del despacho.',
  'Máximo 120 palabras. Responde solo con el texto del aviso, sin comillas ni explicaciones.'
 ].join(' ');
 const usuario = `Primer nombre del cliente: ${nombre}\nMateria: ${x.materia}\nTipo de gestión: ${tipo}\nNota interna:\n${nota}`;
 const { texto: crudo, modelo } = await iaOpenRouter({ sistema, usuario, maxTokens: 300 });
 const texto = crudo.replace(/^["“]|["”]$/g, '').trim();
 if (!texto) throw new E(502, 'OpenRouter no devolvió texto. Inténtalo otra vez o escribe el aviso manualmente.');
 await audit(c.u.id, 'redactar_ia', `${x.exp}: ${tipo}`, c.ip);
 return { ok: true, texto: texto.slice(0, 2000), modelo };
});

/* Resumen de expediente con IA: solo para el equipo, a partir de lo registrado.
   No se publica ni se manda al cliente. Sin contacto ni contraparte. */
route('POST', '/api/cases/:id/resumen-ia', STAFF, async c => {
 const x = await caseFor(c.u, +c.params.id), T = S.hoy();
 if (!process.env.OPENROUTER_API_KEY) throw new E(503, 'Falta configurar OpenRouter: define OPENROUTER_API_KEY en Vercel para resumir con IA.');
 const movs = await q('SELECT fecha,tipo,texto FROM movements WHERE case_id=? ORDER BY fecha DESC, id DESC LIMIT 30', x.id);
 const evs = await q('SELECT fecha,hora,kind,texto FROM events WHERE case_id=? AND hecho=0 AND fecha>=? ORDER BY fecha, hora LIMIT 15', x.id, T);
 const avisos = await q("SELECT texto,estado,created_at FROM avisos WHERE case_id=? ORDER BY id DESC LIMIT 10", x.id);
 const etapaNombre = S.ETAPAS[x.materia][x.etapa][0];
 const cad = x.rule ? `Caducidad: faltan ${x.rest} días (límite ${x.limite}).` : 'Sin cómputo de caducidad en esta materia.';
 const datos = [
  `Expediente: ${x.exp} · Materia: ${x.materia} · Vía: ${x.via} · Juzgado: ${x.juzgado}`,
  `Etapa actual registrada: ${x.etapa + 1} de ${S.ETAPAS[x.materia].length}: ${etapaNombre}`,
  `Último movimiento: ${x.ult_mov} (${x.sm} días sin movimiento). ${cad}`,
  `Movimientos registrados (del más reciente al más antiguo):\n${movs.length ? movs.map(m => `- ${m.fecha} · ${m.tipo}: ${str(m.texto, 500)}`).join('\n') : '- Ninguno registrado.'}`,
  `Próximas fechas agendadas:\n${evs.length ? evs.map(e => `- ${e.fecha}${e.hora ? ' ' + e.hora : ''} · ${(S.KIND[e.kind] || S.KIND.nota)[0]}: ${e.texto}`).join('\n') : '- Ninguna agendada.'}`,
  `Avisos recientes al cliente:\n${avisos.length ? avisos.map(a => `- (${a.estado}) ${str(a.texto, 300)}`).join('\n') : '- Ninguno.'}`
 ].join('\n\n');
 const sistema = [
  'Eres el asistente interno de un despacho jurídico en Jalisco, México.',
  'Resume el expediente para el equipo del despacho, en español jurídico claro y breve, usando solo la información registrada que se te da.',
  'No inventes hechos, fechas ni resoluciones. Si falta información para algo, dilo expresamente.',
  'Responde solo JSON estricto, sin explicaciones ni fences, con esta forma exacta:',
  '{"resumen":"...","estatus":"...","riesgos":["..."],"proximos_pasos":["..."],"fechas_clave":[{"fecha":"YYYY-MM-DD","descripcion":"..."}]}'
 ].join(' ');
 const { texto, modelo } = await iaOpenRouter({ sistema, usuario: datos, maxTokens: 900, timeout: 30000, temperature: 0.2 });
 const o = iaJson(texto);
 const fechas = Array.isArray(o?.fechas_clave) ? o.fechas_clave
  .map(f => ({ fecha: str(f?.fecha, 20), descripcion: str(f?.descripcion, 300) }))
  .filter(f => f.fecha || f.descripcion).slice(0, 10) : [];
 const resumen = o && str(o.resumen, 4000) ? {
  resumen: str(o.resumen, 4000), estatus: str(o.estatus, 1000),
  riesgos: iaLista(o.riesgos), proximos_pasos: iaLista(o.proximos_pasos), fechas_clave: fechas
 } : { resumen: texto.slice(0, 4000), estatus: '', riesgos: [], proximos_pasos: [], fechas_clave: [] };
 await audit(c.u.id, 'resumen_ia', x.exp, c.ip);
 return { ok: true, modelo, ...resumen };
});

/* Calendario */
route('GET', '/api/events', STAFF, c => {
 const u = new URL(c.req.url, 'http://x'), from = u.searchParams.get('from'), to = u.searchParams.get('to');
 if (!S.validDate(from) || !S.validDate(to)) throw new E(400, 'Rango de fechas inválido.');
 return eventsFor(c.u, from, to);
});
route('POST', '/api/events', STAFF, async c => {
 const b = await json(c.req), x = await caseFor(c.u, int(b.case_id));
 if (!S.validDate(b.fecha) || !S.KIND[b.kind] || b.kind === 'caducidad') throw new E(400, 'Revisa la fecha y el tipo.');
 const texto = str(b.texto, 200); if (!texto) throw new E(400, 'Escribe la descripción.');
 await run('INSERT INTO events(case_id,fecha,hora,kind,texto,creado_por) VALUES(?,?,?,?,?,?)', x.id, b.fecha, /^\d{2}:\d{2}$/.test(b.hora || '') ? b.hora : '', b.kind, texto, c.u.id);
 return { ok: true };
});
route('POST', '/api/events/:id/hecho', STAFF, async c => {
 const e = await q1('SELECT * FROM events WHERE id=?', +c.params.id); if (!e) throw new E(404, 'Fecha no encontrada.'); await caseFor(c.u, e.case_id);
 const b = await json(c.req); await run('UPDATE events SET hecho=? WHERE id=?', b.hecho === false ? 0 : 1, e.id); return { ok: true };
});

/* Avisos a clientes */
route('GET', '/api/avisos', STAFF, c => {
 const [w, p] = scope(c.u);
 return q(`SELECT a.*, cl.name AS client, cl.phone, c.exp, u.name AS autor, v.name AS aprobo FROM avisos a JOIN clients cl ON cl.id=a.client_id
  LEFT JOIN cases c ON c.id=a.case_id LEFT JOIN users u ON u.id=a.autor_id LEFT JOIN users v ON v.id=a.aprobado_por
  WHERE 1=1${w} ORDER BY a.estado='pendiente' DESC, a.id DESC LIMIT 200`, ...p);
});
/* Solo sobre avisos de expedientes que la persona puede ver */
async function avisoFor(u, id) {
 const [w, p] = scope(u);
 const a = await q1(`SELECT a.id FROM avisos a LEFT JOIN cases c ON c.id=a.case_id WHERE a.id=?${w}`, id, ...p);
 if (!a) throw new E(404, 'Aviso no encontrado.');
 return a;
}
route('POST', '/api/avisos/:id/aprobar', DIRABO, async c => {
 const a = await avisoFor(c.u, +c.params.id);
 await run("UPDATE avisos SET estado='publicado', aprobado_por=COALESCE(aprobado_por,?) WHERE id=?", c.u.id, a.id);
 await audit(c.u.id, 'aprobar_aviso', String(a.id), c.ip);
 await publicarAviso(a.id);
 return { ok: true };
});
route('POST', '/api/avisos/:id/whatsapp', STAFF, async c => { const a = await avisoFor(c.u, +c.params.id); await run('UPDATE avisos SET whatsapp_abierto=1 WHERE id=?', a.id); return { ok: true }; });

/* Documentos */
route('POST', '/api/documents', ALL, async c => {
 const { fields: f, files: fl } = await multipart(c.req), cli = c.u.role === 'cliente';
 const client_id = cli ? c.u.client_id : int(f.client_id);
 if (!await clientVisible(c.u, client_id)) throw new E(404, 'Cliente no encontrado.');
 if (cli && f.confirm !== '1') throw new E(400, 'Confirma que revisaste que el documento se lee completo y claro.');
 const req = int(f.request_id) ? await q1('SELECT * FROM doc_requests WHERE id=? AND client_id=?', int(f.request_id), client_id) : null;
 const nombre = req ? req.nombre : str(f.nombre, 120);
 if (!nombre) throw new E(400, 'Escribe qué documento es.');
 const case_id = req?.case_id || int(f.case_id), x = case_id ? await q1('SELECT * FROM cases WHERE id=? AND client_id=?', case_id, client_id) : null;
 const info = await checkFile(fl.file, true), client = (await q1('SELECT name FROM clients WHERE id=?', client_id)).name;
 const carpeta = x && !cli && f.carpeta === 'expediente' ? `${expFolder(x)}/Documentos del cliente` : 'Documentación personal';
 const rel = await store(client, carpeta, nombre, info.ext, fl.file.data, info.mime);
 const id = await tx(async () => {
  const id = await ins('INSERT INTO documents(client_id,case_id,request_id,nombre,carpeta,archivo,mime,size,ancho,alto,estado,subido_por) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', client_id, x?.id ?? null, req?.id ?? null, nombre, carpeta, rel, info.mime, fl.file.data.length, info.w, info.h, cli ? 'en_revision' : 'aceptado', c.u.id);
  if (req) await run("UPDATE doc_requests SET estado='recibido' WHERE id=?", req.id);
  return id;
 });
 await audit(c.u.id, 'subir_documento', `${client}: ${nombre}`, c.ip);
 return { id, estado: cli ? 'en_revision' : 'aceptado' };
});
route('GET', '/api/documents/:id/file', ALL, async c => {
 const d = await q1('SELECT * FROM documents WHERE id=?', +c.params.id); if (!d || !await clientVisible(c.u, d.client_id)) throw new E(404, 'Documento no encontrado.');
 if (c.u.role === 'cliente' && d.carpeta !== 'Documentación personal') throw new E(404, 'Documento no encontrado.');
 const f = await files.open(d.archivo); if (!f) throw new E(404, 'El archivo no está disponible.');
 await audit(c.u.id, 'ver_documento', d.nombre, c.ip);
 const h = { 'Content-Type': d.mime, 'Cache-Control': 'private, no-store', 'Content-Disposition': `inline; filename="${f.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; plugin-types application/pdf" };
 if (f.size) h['Content-Length'] = f.size;
 c.res.writeHead(200, h);
 await new Promise((ok, bad) => { f.stream.on('error', bad); c.res.on('finish', ok); c.res.on('close', ok); f.stream.pipe(c.res); });
 return undefined;
});
route('POST', '/api/documents/:id/revisar', STAFF, async c => {
 const d = await q1('SELECT * FROM documents WHERE id=?', +c.params.id); if (!d || !await clientVisible(c.u, d.client_id)) throw new E(404, 'Documento no encontrado.');
 const b = await json(c.req), estado = b.estado === 'aceptado' ? 'aceptado' : b.estado === 'ilegible' ? 'ilegible' : null, motivo = str(b.motivo, 300);
 if (!estado) throw new E(400, 'Estado inválido.');
 if (estado === 'ilegible' && !motivo) throw new E(400, 'Explica por qué no se lee, para que el cliente sepa qué corregir.');
 let avisoIlegible = null;
 await tx(async () => {
  await run('UPDATE documents SET estado=?, motivo=? WHERE id=?', estado, estado === 'ilegible' ? motivo : '', d.id);
  if (estado === 'ilegible') {
   if (d.request_id) await run("UPDATE doc_requests SET estado='pendiente', nota=? WHERE id=?", motivo, d.request_id);
   else await run('INSERT INTO doc_requests(client_id,case_id,nombre,nota) VALUES(?,?,?,?)', d.client_id, d.case_id, d.nombre, motivo);
   const cl = await q1('SELECT name FROM clients WHERE id=?', d.client_id);
   avisoIlegible = await ins('INSERT INTO avisos(client_id,case_id,texto,autor_id) VALUES(?,?,?,?)', d.client_id, d.case_id, `Hola ${cl.name.split(' ')[0]}, el documento “${d.nombre}” que nos enviaste no se alcanza a leer bien (${motivo.toLowerCase()}). Por favor vuelve a subirlo desde tu portal.`, c.u.id);
  }
 });
 if (avisoIlegible) await publicarAviso(avisoIlegible);
 await audit(c.u.id, 'revisar_documento', `${d.nombre}: ${estado}`, c.ip);
 return { ok: true };
});

/* Portal del cliente */
route('GET', '/api/portal', ['cliente'], async c => {
 const id = c.u.client_id, T = S.hoy(), cases = await casesFor(c.u), C = await cfg();
 for (const x of cases) {
  x.proximo = (await q('SELECT fecha,hora,kind FROM events WHERE case_id=? AND fecha>=? AND hecho=0 ORDER BY fecha,hora', x.id, T)).filter(e => !S.INTERNOS.includes(e.kind))[0] || null;
  x.avisos = await q("SELECT a.id,a.texto,a.comentario,a.created_at,u.name AS autor FROM avisos a LEFT JOIN users u ON u.id=a.autor_id WHERE a.case_id=? AND a.estado='publicado' ORDER BY a.id DESC LIMIT 50", x.id);
  x.stages = await q('SELECT etapa,fecha FROM case_stages WHERE case_id=? ORDER BY etapa', x.id);
  /* Al cliente solo se le envía lo mínimo necesario para entender su asunto */
  for (const k of ['contraparte', 'pasante_id', 'abogado_id', 'pasante', 'client_phone', 'limite', 'rest', 'rule', 'sm', 'lv', 'ult_mov', 'activo', 'created_at', 'exp_numero', 'exp_anio']) delete x[k];
 }
 return {
  client: await q1('SELECT id,name FROM clients WHERE id=?', id), cases,
  generales: await q("SELECT id,texto,created_at FROM avisos WHERE client_id=? AND case_id IS NULL AND estado='publicado' ORDER BY id DESC LIMIT 20", id),
  documents: await q("SELECT id,nombre,estado,motivo,created_at,mime FROM documents WHERE client_id=? AND carpeta='Documentación personal' ORDER BY id DESC", id),
  requests: await q("SELECT id,nombre,nota FROM doc_requests WHERE client_id=? AND estado='pendiente' ORDER BY id", id),
  whatsapp: C.whatsapp, min_lado: C.min_lado, max_mb: MAX_UPLOAD / 1048576
 };
});

/* Panel */
route('GET', '/api/panel', STAFF, async c => {
 const T = S.hoy(), cs = await casesFor(c.u), ev = (await eventsFor(c.u, T, S.addD(T, 7))).filter(e => !e.hecho), [w, p] = scope(c.u);
 return {
  hoy: T, activos: cs.length, altas: cs.filter(x => x.lv >= 2).length,
  terminos: ev.filter(e => ['termino', 'caducidad', 'baja'].includes(e.kind)).length,
  prioridades: cs.sort((a, b) => b.lv - a.lv || b.sm - a.sm).slice(0, 8),
  eventos: ev,
  revision: await q(`SELECT d.id,d.nombre,d.created_at,d.mime,d.client_id,cl.name AS client FROM documents d JOIN clients cl ON cl.id=d.client_id WHERE d.estado='en_revision'${c.u.role === 'pasante' ? ' AND d.client_id IN (SELECT client_id FROM cases c WHERE 1=1' + w + ')' : ''} ORDER BY d.id`, ...(c.u.role === 'pasante' ? p : [])),
  avisosPend: (await q1(`SELECT COUNT(*) AS n FROM avisos a LEFT JOIN cases c ON c.id=a.case_id WHERE a.estado='pendiente'${w}`, ...p)).n,
  actividad: await q(`SELECT m.fecha,m.tipo,m.texto,u.name AS autor,c.exp,c.client_id,cl.name AS client FROM movements m JOIN cases c ON c.id=m.case_id JOIN clients cl ON cl.id=c.client_id LEFT JOIN users u ON u.id=m.autor_id WHERE c.activo=1${w} ORDER BY m.id DESC LIMIT 8`, ...p)
 };
});

function resumenParaValido(v) {
 const partes = String(v || '').split(/[,;\n]+/).filter(Boolean), nums = partes.map(telIntl);
 if (nums.some(n => !n)) throw new E(400, 'Revisa los números del resumen: escribe números de WhatsApp de 10 dígitos separados por coma.');
 return [...new Set(nums)].join(',').slice(0, 500);
}

/* Ajustes y bitácora */
route('GET', '/api/settings', STAFF, async () => ({ ...await cfg(), max_mb: MAX_UPLOAD / 1048576 }));
route('PUT', '/api/settings', ['director'], async c => {
 const b = await json(c.req), set = (v, k) => run('UPDATE settings SET v=? WHERE k=?', v, k);
 const nums = ['cad_civil', 'cad_mercantil', 'cad_familiar', 'media', 'alta', 'urg', 'min_lado'];
 for (const k of nums) if (b[k] !== undefined) { const n = int(b[k]); if (n === null || n < 0 || n > 3650) throw new E(400, 'Revisa los números.'); }
 await tx(async () => {
  for (const k of nums) if (b[k] !== undefined) await set(String(int(b[k])), k);
  if (b.inhabiles !== undefined) await set([...S.inhSet(b.inhabiles)].sort().join('\n'), 'inhabiles');
  if (b.whatsapp !== undefined) await set(str(b.whatsapp, 30), 'whatsapp');
  if (b.resumen_para !== undefined) await set(resumenParaValido(b.resumen_para), 'resumen_para');
 });
 await audit(c.u.id, 'ajustes', '', c.ip); return { ...await cfg(), max_mb: MAX_UPLOAD / 1048576 };
});
route('GET', '/api/audit', ['director'], () => q('SELECT a.*, u.name FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300'));
/* Cola de notificaciones: personal, con destinatario enmascarado. El pasante solo ve las de sus expedientes. */
route('GET', '/api/notificaciones', STAFF, async c => {
 const [w, p] = scope(c.u);
 const rows = await q(`SELECT n.id,n.tipo,n.canal,n.destinatario,n.client_id,n.case_id,n.aviso_id,n.estado,n.intentos,n.ultimo_error,n.proveedor_id,n.programada_para,n.enviada_at,n.created_at,
  cl.name AS client, cs.exp FROM notifications n LEFT JOIN clients cl ON cl.id=n.client_id LEFT JOIN cases cs ON cs.id=n.case_id
  WHERE 1=1${c.u.role === 'pasante' ? w.replaceAll('c.', 'cs.') : ''} ORDER BY n.id DESC LIMIT 100`, ...(c.u.role === 'pasante' ? p : []));
 return rows.map(n => ({ ...n, destinatario: maskDest(n.canal, n.destinatario) }));
});

/* Cron del resumen interno (Vercel Cron, lun–vie 9:00 de Guadalajara = 15:00 UTC).
   WhatsApp Business API no envía a grupos: se manda a cada número individual de Ajustes → resumen_para. */
route('GET', '/api/cron/resumen', null, async c => {
 const secreto = process.env.CRON_SECRET || '';
 if (!secreto) throw new E(503, 'Falta configurar CRON_SECRET en Vercel para activar el resumen programado.');
 const dado = String(c.req.headers.authorization || '').replace(/^Bearer\s+/i, '');
 const ok = crypto.timingSafeEqual(crypto.createHash('sha256').update(dado).digest(), crypto.createHash('sha256').update(secreto).digest());
 if (!ok) throw new E(401, 'No autorizado.');
 const fecha = S.hoy(), C = await cfg(), dest = destinatariosResumen(C.resumen_para);
 let encolados = 0;
 if (dest.length) {
  const texto = await resumenDelDia(fecha);
  for (const d of dest) {
   const r = await encolar({ dedupe: `resumen:${fecha}:whatsapp:${d}`, tipo: 'resumen', canal: 'whatsapp', destinatario: d, texto, programada_para: `${fecha} 09:00:00` });
   if (r.nueva) encolados++;
  }
 }
 const proceso = await procesarNotificaciones();
 const cola = Object.fromEntries((await q('SELECT estado, COUNT(*) AS n FROM notifications GROUP BY estado')).map(r => [r.estado, r.n]));
 await audit(null, 'cron_resumen', `${fecha}: ${encolados} encolados`, c.ip);
 return { ok: true, fecha, destinatarios: dest.length, resumen_encolados: encolados, proceso, cola };
});
route('GET', '/api/salud', null, async () => ({ ok: true, base: db.kind, documentos: files.kind }));

/* ---------- Atención de solicitudes ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
function headers(res) {
 res.setHeader('X-Content-Type-Options', 'nosniff');
 res.setHeader('Referrer-Policy', 'same-origin');
 res.setHeader('X-Frame-Options', 'DENY');
 res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
 if (SECURE) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
/* En Vercel los archivos de public/ los sirve su red; esto solo se usa en tu computadora */
function serveStatic(req, res) {
 let p;
 try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { p = '/'; }
 if (p === '/' || !path.extname(p)) p = '/index.html';
 const f = path.resolve(PUB, '.' + p);
 if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('No encontrado'); }
 res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP });
 fs.createReadStream(f).pipe(res);
}
const clientIp = req => (VERCEL && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket?.remoteAddress || '';

async function handler(req, res) {
 headers(res);
 const url = new URL(req.url, 'http://x'), ip = clientIp(req);
 if (!url.pathname.startsWith('/api/')) return req.method === 'GET' ? serveStatic(req, res) : send(res, 405, { error: 'Método no permitido.' });
 try {
  if (req.method !== 'GET' && req.headers['x-cja'] !== '1') throw new E(403, 'Solicitud no permitida.');
  const o = req.headers.origin, host = req.headers['x-forwarded-host'] || req.headers.host;
  if (o && req.method !== 'GET' && new URL(o).host !== host) throw new E(403, 'Origen no permitido.');
  const r = R.find(x => x.m === req.method && x.re.test(url.pathname)); if (!r) throw new E(404, 'Ruta no encontrada.');
  await ready();
  const c = { req, res, ip, params: r.re.exec(url.pathname).groups || {} };
  if (r.roles) {
   c.u = await getUser(req); if (!c.u) throw new E(401, 'Inicia sesión para continuar.');
   if (c.u.must_change && !['/api/me', '/api/password', '/api/logout'].includes(url.pathname)) throw new E(403, 'Primero cambia tu contraseña temporal.');
   if (!r.roles.includes(c.u.role)) throw new E(403, 'No tienes permiso para esta acción.');
  }
  const out = await r.fn(c);
  if (out !== undefined && !res.headersSent) send(res, 200, out);
 } catch (e) {
  if (!(e instanceof E)) console.error(e);
  const code = e instanceof E ? e.code : e.public ? 503 : 500;
  if (!res.headersSent) send(res, code, { error: e instanceof E || e.public ? e.message : 'Ocurrió un error en el servidor.' });
  else res.destroy();
 }
}

module.exports = { handler, ready };
