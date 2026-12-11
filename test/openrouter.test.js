'use strict';
/* Pruebas de la redacción con IA vía OpenRouter. Sin red real:
   sin clave, o con OpenRouter simulado en 127.0.0.1. */
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startCJA, body } = require('./helpers.js');

const hace30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
async function director(app) {
 const dir = await app.login('director', 'director-prueba-123');
 const [s] = await dir.json('/api/password', body({ actual: 'director-prueba-123', nueva: 'director-nueva-456' }));
 assert.equal(s, 200, 'cambiar la contraseña temporal del director');
 return dir;
}
const NOTA = 'Se turnó para oficios, pasar a recoger con la Lic. María el miércoles 16 de diciembre de 2026 a partir de las 12 pm';

describe('Redactar con IA sin OPENROUTER_API_KEY', () => {
 let app, dir;
 before(async () => {
  app = await startCJA({ env: { DIRECTOR_PASSWORD: 'director-prueba-123' } });
  dir = await director(app);
 });
 after(async () => { await app?.stop(); });

 test('responde 503 con un mensaje claro', async () => {
  const [, cases] = await dir.json('/api/cases');
  const [s, r] = await dir.json(`/api/cases/${cases[0].id}/redactar-aviso`, body({ nota: NOTA, tipo: 'Oficio o turno' }));
  assert.equal(s, 503, JSON.stringify(r));
  assert.match(r.error, /OPENROUTER_API_KEY/);
 });
});

describe('Redactar con IA con OpenRouter simulado', () => {
 let app, dir, srv, recibido, caseId;
 before(async () => {
  srv = http.createServer((req, res) => {
   let b = ''; req.on('data', d => { b += d; });
   req.on('end', () => {
    recibido = { url: req.url, auth: req.headers.authorization, referer: req.headers['http-referer'], title: req.headers['x-title'], body: JSON.parse(b || '{}') };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Hola Persona, te avisamos que ya podemos recoger unos documentos de tu asunto con la Lic. María el miércoles 16 de diciembre de 2026 a partir de las 12 pm. Te confirmamos en cuanto los tengamos.' } }] }));
   });
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  app = await startCJA({ env: {
   DIRECTOR_PASSWORD: 'director-prueba-123',
   OPENROUTER_API_KEY: 'clave-openrouter-prueba',
   OPENROUTER_API_URL: `http://127.0.0.1:${srv.address().port}/chat/completions`
  } });
  dir = await director(app);
  const [, team] = await dir.json('/api/team'), abo = team.find(t => t.name.includes('Daniela'));
  const [s, ok] = await dir.json('/api/clients', body({
   name: 'Persona Prueba IA', phone: '33 5550 8888', email: 'persona.ia@example.com',
   via: 'Divorcio', rol_cliente: 'actor', contraparte: 'Contraparte Secreta', fecha_inicio: hace30,
   abogado_id: abo.id, privacy_ok: true
  }));
  assert.equal(s, 200, JSON.stringify(ok));
  caseId = ok.case_id;
 });
 after(async () => { await app?.stop(); srv?.close(); });

 test('devuelve el borrador y manda solo lo necesario, sin datos de contacto', async () => {
  const [s, r] = await dir.json(`/api/cases/${caseId}/redactar-aviso`, body({ nota: NOTA, tipo: 'Oficio o turno' }));
  assert.equal(s, 200, JSON.stringify(r));
  assert.match(r.texto, /Hola Persona/);
  assert.match(r.texto, /16 de diciembre de 2026/);
  assert.equal(recibido.auth, 'Bearer clave-openrouter-prueba');
  assert.equal(recibido.title, 'CJA');
  assert.ok(recibido.referer, 'manda HTTP-Referer');
  assert.equal(recibido.body.model, 'openrouter/free', 'modelo gratuito por defecto, sin tarjeta ni saldo');
  const [sistema, usuario] = recibido.body.messages;
  assert.match(sistema.content, /palabras sencillas/);
  assert.match(sistema.content, /No inventes hechos/);
  assert.match(sistema.content, /120 palabras/);
  assert.match(usuario.content, /Primer nombre del cliente: Persona/);
  assert.match(usuario.content, /Tipo de gestión: Oficio o turno/);
  assert.match(usuario.content, /Lic\. María el miércoles 16 de diciembre de 2026/);
  const todo = JSON.stringify(recibido.body);
  for (const prohibido of ['5550 8888', 'persona.ia@example.com', 'Contraparte Secreta', 'Prueba IA'])
   assert.ok(!todo.includes(prohibido), `no se manda a OpenRouter: ${prohibido}`);
 });

 test('un pasante no puede redactar sobre un expediente no asignado', async () => {
  const pas = await app.login('snavarro');
  const [s, r] = await pas.json(`/api/cases/${caseId}/redactar-aviso`, body({ nota: NOTA, tipo: 'Oficio o turno' }));
  assert.equal(s, 404, JSON.stringify(r));
 });
});
