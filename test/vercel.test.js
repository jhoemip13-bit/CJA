'use strict';
/* Pruebas del arranque en Vercel: la función api/index.js con variables como las de Vercel. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { pgServer, startCJA, login, png, upload } = require('./helpers.js');

test('en Vercel sin base de datos, la app explica qué falta conectar', async () => {
 const app = await startCJA({ entry: 'vercel', env: { VERCEL: '1' } });
 try {
  const r = await fetch(app.base + '/api/me'), b = await r.json();
  assert.equal(r.status, 503); assert.match(b.error, /Storage/); assert.match(b.error, /Postgres/);
 } finally { await app.stop(); }
});

test('en Vercel sin contraseña inicial del director, la app lo indica', async () => {
 const pg = await pgServer(), app = await startCJA({ entry: 'vercel', env: { VERCEL: '1', DATABASE_URL: pg.url, PG_POOL_MAX: '1' } });
 try {
  const r = await fetch(app.base + '/api/login', { method: 'POST', headers: { 'X-CJA': '1', 'Content-Type': 'application/json' }, body: '{}' }), b = await r.json();
  assert.equal(r.status, 503); assert.match(b.error, /DIRECTOR_PASSWORD/);
 } finally { await app.stop(); await pg.stop(); }
});

test('en Vercel: si el director no puede entrar, se corrige cambiando DIRECTOR_PASSWORD y volviendo a publicar', async () => {
 const p1 = crypto.randomBytes(12).toString('base64url'), p2 = crypto.randomBytes(12).toString('base64url'), nueva = crypto.randomBytes(12).toString('base64url');
 const pg = await pgServer(), env = { VERCEL: '1', DATABASE_URL: pg.url, PG_POOL_MAX: '1' };
 try {
  let app = await startCJA({ entry: 'vercel', env: { ...env, DIRECTOR_PASSWORD: p1 } });
  for (let i = 0; i < 5; i++) await login(app.base, 'director', 'equivocada', 401);
  await login(app.base, 'director', p1, 429);
  await app.stop();
  /* Nueva publicación con otra contraseña: la temporal se actualiza y el bloqueo se quita */
  app = await startCJA({ entry: 'vercel', env: { ...env, DIRECTOR_PASSWORD: p2 } });
  await login(app.base, 'director', p1, 401);
  const d = await login(app.base, 'director', p2);
  const [s] = await d.json('/api/password', { method: 'POST', body: JSON.stringify({ actual: p2, nueva }) });
  assert.equal(s, 200);
  await app.stop();
  /* Ya cambiada por el director, la variable deja de tener efecto */
  app = await startCJA({ entry: 'vercel', env: { ...env, DIRECTOR_PASSWORD: p1 } });
  await login(app.base, 'director', p1, 401);
  await login(app.base, 'director', nueva);
  await app.stop();
 } finally { await pg.stop(); }
});

test('en Vercel: el director entra con la contraseña inicial, debe cambiarla y la cookie es segura', async () => {
 const pass = crypto.randomBytes(12).toString('base64url'), nueva = crypto.randomBytes(12).toString('base64url');
 const pg = await pgServer(), app = await startCJA({ entry: 'vercel', env: { VERCEL: '1', DATABASE_URL: pg.url, PG_POOL_MAX: '1', DIRECTOR_PASSWORD: pass } });
 try {
  const dir = await login(app.base, 'director', pass);
  assert.match(dir.setCookie, /;\s*Secure/i); assert.match(dir.setCookie, /HttpOnly/i);
  assert.equal(dir.me.must_change, true);
  assert.equal((await dir('/api/clients')).status, 403, 'primero debe cambiar la contraseña');
  const [s] = await dir.json('/api/password', { method: 'POST', body: JSON.stringify({ actual: pass, nueva }) });
  assert.equal(s, 200);
  const dir2 = await login(app.base, 'director', nueva);
  assert.equal((await dir2('/api/clients')).status, 200);
  const [, salud] = await dir2.json('/api/salud');
  assert.equal(salud.base, 'postgres'); assert.equal(salud.documentos, 'ninguno');
  /* Sin almacenamiento de documentos conectado, subir un archivo da un mensaje claro */
  const [, team] = await dir2.json('/api/team');
  const [sc, cl] = await dir2.json('/api/clients', { method: 'POST', body: JSON.stringify({ name: 'Cliente Prueba Vercel', phone: '3300000000', via: 'Divorcio', rol_cliente: 'promovente', fecha_inicio: '2026-12-01', abogado_id: team[0].id }) });
  assert.equal(sc, 200, JSON.stringify(cl));
  const [su, up] = await dir2.json('/api/documents', upload({ client_id: cl.id, nombre: 'INE' }, png(1000, 1000)));
  assert.equal(su, 503); assert.match(up.error, /Blob/);
 } finally { await app.stop(); await pg.stop(); }
});
