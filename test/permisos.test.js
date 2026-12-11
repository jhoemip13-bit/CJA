'use strict';
/* Pruebas de accesos de CJA. Corren dos veces: con la base local (PGlite) y con el conector de Postgres que usa Vercel.
   Ejecutar con:  npm test  */
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pgServer, startCJA, body, png, upload } = require('./helpers.js');

for (const backend of ['local', 'postgres']) describe(`Base de datos ${backend === 'local' ? 'local (PGlite)' : 'Postgres, como en Vercel'}`, () => {
 let app, pg;
 before(async () => {
  pg = backend === 'postgres' ? await pgServer() : null;
  app = await startCJA({ env: pg ? { DATABASE_URL: pg.url, PG_POOL_MAX: '1' } : {} });
 });
 after(async () => { await app?.stop(); await pg?.stop(); });

 test('se entra con usuario y contraseña; una contraseña incorrecta se rechaza', async () => {
  const r = await fetch(app.base + '/api/login', { method: 'POST', headers: { 'X-CJA': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'drios', password: 'incorrecta' }) });
  assert.equal(r.status, 401);
  const [, yo] = await (await app.login('drios')).json('/api/me');
  assert.equal(yo.username, 'drios'); assert.equal(yo.role, 'abogado');
  await app.login('mf.lopez@example.com', app.cred.mflopez);
  await app.login('DRIOS', app.cred.drios);
 });

 test('después de 5 intentos fallidos se bloquea el acceso 15 minutos', async () => {
  const intento = password => fetch(app.base + '/api/login', { method: 'POST', headers: { 'X-CJA': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'mherrera', password }) });
  for (let i = 0; i < 5; i++) assert.equal((await intento('mal')).status, 401);
  assert.equal((await intento('mal')).status, 429);
  assert.equal((await intento(app.cred.mherrera)).status, 429, 'aunque la contraseña sea correcta');
 });

 test('un cliente no puede ver los datos de otro cliente', async () => {
  const maria = await app.login('mflopez'), ana = await app.login('agomez');
  const [, pm] = await maria.json('/api/portal'), [, pa] = await ana.json('/api/portal');
  assert.match(pm.client.name, /María/); assert.match(pa.client.name, /Ana/);
  assert.ok(pm.cases.every(c => c.client_id === pm.client.id));
  assert.ok(pa.cases.every(c => c.client_id === pa.client.id));
  assert.ok(!('contraparte' in pm.cases[0]), 'el portal no envía la contraparte');

  assert.equal((await maria('/api/clients/' + pa.client.id)).status, 403, 'datos de otro cliente');
  assert.equal((await maria('/api/clients')).status, 403);
  assert.equal((await maria('/api/cases')).status, 403);
  assert.equal((await maria('/api/avisos')).status, 403);
  assert.equal((await maria('/api/users', body({ role: 'director', username: 'intruso', name: 'X' }))).status, 403);

  const [st, up] = await ana.json('/api/documents', upload({ confirm: 1, nombre: 'Acta de matrimonio' }, png(1000, 1000), 'acta.png'));
  assert.equal(st, 200, JSON.stringify(up));
  const mio = await ana('/api/documents/' + up.id + '/file');
  assert.equal(mio.status, 200); assert.equal(mio.headers.get('content-type'), 'image/png');
  assert.ok((await mio.arrayBuffer()).byteLength > 15000);
  assert.equal((await maria('/api/documents/' + up.id + '/file')).status, 404, 'documento de otro cliente');

  await maria('/api/documents', upload({ confirm: 1, nombre: 'Intento', client_id: pa.client.id }, png(1000, 1000)));
  const [, pa2] = await ana.json('/api/portal');
  assert.ok(!pa2.documents.some(d => d.nombre === 'Intento'), 'no se puede subir a la carpeta de otro cliente');
 });

 test('los archivos de más de 4 MB y las fotos ilegibles se rechazan', async () => {
  const ana = await app.login('agomez');
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(4 * 1024 * 1024 + 10, 32)]);
  const [s1, r1] = await ana.json('/api/documents', upload({ confirm: 1, nombre: 'Muy grande' }, big, 'grande.pdf', 'application/pdf'));
  assert.equal(s1, 413); assert.match(r1.error, /4 MB/);
  const [s2] = await ana.json('/api/documents', upload({ confirm: 1, nombre: 'Pequeña' }, png(300, 300)));
  assert.equal(s2, 422);
 });

 test('el pasante solo ve los expedientes que tiene asignados', async () => {
  const pas = await app.login('snavarro'), abo = await app.login('drios');
  const [, mios] = await pas.json('/api/cases'), [, todos] = await abo.json('/api/cases');
  assert.ok(mios.length > 0 && mios.length < todos.length);
  const ajeno = todos.find(c => !mios.some(m => m.id === c.id));
  assert.equal((await pas('/api/clients/' + ajeno.client_id)).status, 404);
  assert.equal((await pas(`/api/cases/${ajeno.id}/gestiones`, upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'Prueba' }))).status, 404);
  assert.equal((await pas('/api/users')).status, 403);
 });

 test('el aviso que escribe un pasante espera aprobación; no se aprueban avisos inexistentes', async () => {
  const pas = await app.login('snavarro'), [, mios] = await pas.json('/api/cases');
  const [s, g] = await pas.json(`/api/cases/${mios[0].id}/gestiones`, upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'Se revisó el expediente.', aviso_texto: 'Hola, revisamos tu expediente.' }));
  assert.equal(s, 200, JSON.stringify(g)); assert.equal(g.aviso, 'pendiente');
  const abo = await app.login('drios');
  assert.equal((await abo(`/api/avisos/${g.aviso_id}/aprobar`, { method: 'POST' })).status, 200);
  assert.equal((await abo('/api/avisos/999999/aprobar', { method: 'POST' })).status, 404);
 });

 test('el expediente exige sus datos mínimos', async () => {
  const abo = await app.login('drios'), [, team] = await abo.json('/api/team'), yo = team.find(t => t.name.includes('Daniela'));
  const base = { name: 'Laura Elena Prueba Soto', phone: '33 5550 9999', via: 'Divorcio', rol_cliente: 'actor', contraparte: 'Mario Prueba Díaz', fecha_inicio: '2026-11-03', abogado_id: yo.id, radicado: true, exp_numero: 15, exp_anio: 2026, juzgado: 'Juzgado 2° de lo Familiar, Guadalajara', crear_acceso: true };
  const err = async (o, re) => { const [s, b] = await abo.json('/api/clients', body({ ...base, ...o })); assert.ok(s >= 400, JSON.stringify(o)); assert.match(b.error, re); };
  await err({ contraparte: '' }, /contraparte/);
  await err({ fecha_inicio: '2026-02-30' }, /fecha de inicio/);
  await err({ fecha_inicio: '2099-01-01' }, /posterior/);
  await err({ exp_numero: '' }, /número del expediente/);
  await err({ exp_anio: 1980 }, /año del expediente/);
  await err({ juzgado: '' }, /juzgado/);
  await err({ abogado_id: '' }, /abogado/);
  await err({ phone: '', email: '' }, /medio de contacto/);
  const [s, ok] = await abo.json('/api/clients', body(base));
  assert.equal(s, 200, JSON.stringify(ok));
  assert.ok(ok.acceso?.username, 'se creó el acceso del cliente');
  const [, cl] = await abo.json('/api/clients/' + ok.id);
  assert.equal(cl.cases[0].exp, '15/2026'); assert.equal(cl.cases[0].exp_numero, 15); assert.equal(cl.cases[0].exp_anio, 2026);
  assert.equal(cl.accesos[0].username, ok.acceso.username);
  const [s2] = await abo.json('/api/clients', body({ ...base, name: 'Otra Persona Prueba', crear_acceso: false }));
  assert.equal(s2, 409, 'expediente duplicado en el mismo juzgado');
  const [, todos] = await abo.json('/api/clients');
  assert.ok(!todos.some(c => c.name === 'Otra Persona Prueba'), 'un alta rechazada no deja datos a medias');
 });

 test('la cronología reúne las fechas con año, mes y día en números', async () => {
  const abo = await app.login('drios'), [, cs] = await abo.json('/api/cases'), c = cs.find(x => x.exp === '1245/2025');
  const [, cl] = await abo.json('/api/clients/' + c.client_id), x = cl.cases.find(k => k.id === c.id);
  assert.ok(x.crono.length >= 3);
  for (const r of x.crono) { assert.equal(typeof r.anio, 'number'); assert.ok(r.mes >= 1 && r.mes <= 12); assert.ok(r.dia >= 1 && r.dia <= 31); }
  assert.deepEqual(x.crono.map(r => r.fecha), [...x.crono.map(r => r.fecha)].sort());
  const buf = Buffer.from(await (await abo(`/api/cases/${c.id}/cronologia.csv`)).arrayBuffer());
  assert.deepEqual([...buf.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'marca UTF-8 para que Excel lea los acentos');
  assert.match(buf.toString('utf8', 3), /^Año,Mes,Día,Hora,Tipo,Descripción\r\n\d{4},\d{1,2},\d{1,2},/);
 });
});
