'use strict';
/* Pruebas de la cola de notificaciones y el cron del resumen. Sin red real:
   sin proveedor configurado, o con proveedores simulados en 127.0.0.1. */
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startCJA, body, upload } = require('./helpers.js');

const hace30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
async function director(app) {
 const dir = await app.login('director', 'director-prueba-123');
 const [s] = await dir.json('/api/password', body({ actual: 'director-prueba-123', nueva: 'director-nueva-456' }));
 assert.equal(s, 200, 'cambiar la contraseña temporal del director');
 return dir;
}
async function altaCliente(dir, extra = {}) {
 const [, team] = await dir.json('/api/team'), abo = team.find(t => t.name.includes('Daniela'));
 const [s, ok] = await dir.json('/api/clients', body({
  name: 'Persona Prueba Notificaciones', phone: '33 5550 7777', email: 'persona.prueba@example.com',
  via: 'Divorcio', rol_cliente: 'actor', contraparte: 'Contraparte Prueba', fecha_inicio: hace30,
  abogado_id: abo.id, privacy_ok: true, ...extra
 }));
 assert.equal(s, 200, JSON.stringify(ok));
 return ok;
}

describe('Notificaciones sin proveedor y cron protegido', () => {
 let app, dir;
 before(async () => {
  app = await startCJA({ env: { DIRECTOR_PASSWORD: 'director-prueba-123', CRON_SECRET: 'secreto-cron-prueba' } });
  dir = await director(app);
 });
 after(async () => { await app?.stop(); });

 test('el cron exige el secreto correcto', async () => {
  assert.equal((await fetch(app.base + '/api/cron/resumen')).status, 401, 'sin Authorization');
  assert.equal((await fetch(app.base + '/api/cron/resumen', { headers: { Authorization: 'Bearer incorrecto' } })).status, 401, 'secreto incorrecto');
 });

 test('el cron encola el resumen una sola vez por destinatario', async () => {
  const [s, cfg] = await dir.json('/api/settings', { method: 'PUT', body: JSON.stringify({ resumen_para: '33 5550 1111, 33 5550 2222' }) });
  assert.equal(s, 200, JSON.stringify(cfg));
  assert.equal(cfg.resumen_para, '523355501111,523355502222');
  const cron = () => fetch(app.base + '/api/cron/resumen', { headers: { Authorization: 'Bearer secreto-cron-prueba' } });
  const r1 = await (await cron()).json();
  assert.equal(r1.ok, true); assert.equal(r1.destinatarios, 2); assert.equal(r1.resumen_encolados, 2, JSON.stringify(r1));
  const r2 = await (await cron()).json();
  assert.equal(r2.resumen_encolados, 0, 'la segunda llamada del día no duplica');
  const [, notif] = await dir.json('/api/notificaciones');
  const resumenes = notif.filter(n => n.tipo === 'resumen');
  assert.equal(resumenes.length, 2);
  assert.ok(resumenes.every(n => n.estado === 'sin_proveedor' && /WHATSAPP_TOKEN/.test(n.ultimo_error)), 'sin proveedor queda registrado y reintentable');
  assert.ok(resumenes.every(n => n.destinatario.startsWith('***')), 'destinatario enmascarado');
 });

 test('un aviso publicado encola solo los canales con consentimiento, sin romper sin proveedor', async () => {
  const ok = await altaCliente(dir, { whatsapp_ok: true, email_ok: false });
  const abo = await app.login('drios');
  const [s, g] = await abo.json(`/api/cases/${ok.case_id}/gestiones`, upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'Se revisó el expediente.', aviso_texto: 'Hola, revisamos tu expediente y va al día.', aviso_comentario: 'Te llamamos mañana.' }));
  assert.equal(s, 200, JSON.stringify(g)); assert.equal(g.aviso, 'publicado');
  const [, notif] = await dir.json('/api/notificaciones');
  const delAviso = notif.filter(n => n.aviso_id === g.aviso_id);
  assert.equal(delAviso.length, 1, 'solo WhatsApp: el correo no tiene consentimiento');
  assert.equal(delAviso[0].canal, 'whatsapp');
  assert.equal(delAviso[0].estado, 'sin_proveedor');
  assert.equal(delAviso[0].intentos, 0, 'sin proveedor no cuenta como intento de envío');
 });

 test('el aviso de un pasante no encola hasta que se aprueba', async () => {
  const pas = await app.login('snavarro'), [, mios] = await pas.json('/api/cases');
  const [s, g] = await pas.json(`/api/cases/${mios[0].id}/gestiones`, upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'Seguimiento.', aviso_texto: 'Hola, tu asunto sigue avanzando.' }));
  assert.equal(s, 200, JSON.stringify(g)); assert.equal(g.aviso, 'pendiente');
  const [, antes] = await dir.json('/api/notificaciones');
  assert.equal(antes.filter(n => n.aviso_id === g.aviso_id).length, 0, 'pendiente no encola');
  const abo = await app.login('drios');
  assert.equal((await abo(`/api/avisos/${g.aviso_id}/aprobar`, { method: 'POST' })).status, 200);
  const [, despues] = await dir.json('/api/notificaciones');
  const delAviso = despues.filter(n => n.aviso_id === g.aviso_id);
  assert.equal(delAviso.length, 2, 'al aprobar encola WhatsApp y correo del cliente de ejemplo');
  assert.ok(delAviso.every(n => n.estado === 'sin_proveedor'));
  /* Aprobar otra vez no duplica */
  assert.equal((await abo(`/api/avisos/${g.aviso_id}/aprobar`, { method: 'POST' })).status, 200);
  const [, otra] = await dir.json('/api/notificaciones');
  assert.equal(otra.filter(n => n.aviso_id === g.aviso_id).length, 2);
 });
});

describe('Cron sin CRON_SECRET configurado', () => {
 let app;
 before(async () => { app = await startCJA({}); });
 after(async () => { await app?.stop(); });
 test('se niega con un mensaje claro', async () => {
  const r = await fetch(app.base + '/api/cron/resumen', { headers: { Authorization: 'Bearer lo-que-sea' } });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /CRON_SECRET/);
 });
});

describe('Envío con proveedores simulados', () => {
 let app, dir, srv, recibidos;
 before(async () => {
  recibidos = [];
  srv = http.createServer((req, res) => {
   let b = ''; req.on('data', d => { b += d; });
   req.on('end', () => {
    recibidos.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b || '{}') });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url === '/whatsapp' ? { messages: [{ id: 'wamid.prueba' }] } : { id: 'correo-prueba' }));
   });
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const puerto = srv.address().port;
  app = await startCJA({ env: {
   DIRECTOR_PASSWORD: 'director-prueba-123', CRON_SECRET: 'secreto-cron-prueba',
   WHATSAPP_TOKEN: 'token-prueba', WHATSAPP_PHONE_NUMBER_ID: '123456',
   WHATSAPP_API_URL: `http://127.0.0.1:${puerto}/whatsapp`,
   RESEND_API_KEY: 'resend-prueba', EMAIL_FROM: 'CJA <avisos@example.com>',
   RESEND_API_URL: `http://127.0.0.1:${puerto}/resend`
  } });
  dir = await director(app);
 });
 after(async () => { await app?.stop(); srv?.close(); });

 test('el aviso publicado se envía por WhatsApp y correo y registra el id del proveedor', async () => {
  const ok = await altaCliente(dir, { whatsapp_ok: true, email_ok: true });
  const abo = await app.login('drios');
  const [s, g] = await abo.json(`/api/cases/${ok.case_id}/gestiones`, upload({ tipo: 'Promoción presentada', texto: 'Se presentó escrito.', aviso_texto: 'Hola, hoy presentamos un escrito en tu asunto.' }));
  assert.equal(s, 200, JSON.stringify(g));
  const [, notif] = await dir.json('/api/notificaciones');
  const delAviso = notif.filter(n => n.aviso_id === g.aviso_id);
  assert.equal(delAviso.length, 2);
  assert.ok(delAviso.every(n => n.estado === 'enviada' && n.intentos === 1 && n.enviada_at), JSON.stringify(delAviso));
  assert.equal(delAviso.find(n => n.canal === 'whatsapp').proveedor_id, 'wamid.prueba');
  assert.equal(delAviso.find(n => n.canal === 'correo').proveedor_id, 'correo-prueba');
  const wa = recibidos.find(r => r.url === '/whatsapp' && r.body.to === '523355507777' && /presentamos un escrito/.test(r.body.text?.body || ''));
  assert.ok(wa, 'llegó el WhatsApp al proveedor simulado');
  assert.equal(wa.auth, 'Bearer token-prueba');
  assert.match(wa.body.text.body, /presentamos un escrito/);
  const mail = recibidos.find(r => r.url === '/resend');
  assert.ok(mail && mail.body.to[0] === 'persona.prueba@example.com');
 });

 test('el cron envía el resumen y no lo repite el mismo día', async () => {
  await dir.json('/api/settings', { method: 'PUT', body: JSON.stringify({ resumen_para: '33 5550 3333' }) });
  const cron = () => fetch(app.base + '/api/cron/resumen', { headers: { Authorization: 'Bearer secreto-cron-prueba' } });
  const r1 = await (await cron()).json();
  assert.equal(r1.resumen_encolados, 1, JSON.stringify(r1));
  const r2 = await (await cron()).json();
  assert.equal(r2.resumen_encolados, 0);
  const [, notif] = await dir.json('/api/notificaciones');
  const resumenes = notif.filter(n => n.tipo === 'resumen');
  assert.equal(resumenes.length, 1);
  assert.equal(resumenes[0].estado, 'enviada');
  const wa = recibidos.filter(r => r.url === '/whatsapp' && r.body.to === '523355503333');
  assert.equal(wa.length, 1, 'un solo envío al destinatario del resumen');
  assert.match(wa[0].body.text.body, /CJA · Agenda del/);
 });
});
