'use strict';
/* Pruebas de resumen de expediente y estatus automático con IA.
   Sin red real: OpenRouter simulado en 127.0.0.1. */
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
async function nuevoCaso(dir, nombre, extra = {}) {
 const [, team] = await dir.json('/api/team');
 const abo = team.find(t => t.name.includes('Daniela')), pas = team.find(t => t.username === 'snavarro' || t.name.includes('Navarro'));
 const [s, ok] = await dir.json('/api/clients', body({
  name: nombre, phone: '33 5550 7777', email: 'ia.resumen@example.com',
  via: 'Divorcio', rol_cliente: 'actor', contraparte: 'Contraparte Reservada', fecha_inicio: hace30,
  abogado_id: abo.id, pasante_id: pas?.id, privacy_ok: true, ...extra
 }));
 assert.equal(s, 200, JSON.stringify(ok));
 return ok.case_id;
}
const etapaDe = async (dir, id) => (await dir.json('/api/cases'))[1].find(c => c.id === id)?.etapa;

describe('Resumen IA sin OPENROUTER_API_KEY', () => {
 let app, dir;
 before(async () => {
  app = await startCJA({ env: { DIRECTOR_PASSWORD: 'director-prueba-123' } });
  dir = await director(app);
 });
 after(async () => { await app?.stop(); });

 test('resumen responde 503 claro y la gestión se guarda sin IA', async () => {
  const [, cases] = await dir.json('/api/cases');
  const [s, r] = await dir.json(`/api/cases/${cases[0].id}/resumen-ia`, body({}));
  assert.equal(s, 503, JSON.stringify(r));
  assert.match(r.error, /OPENROUTER_API_KEY/);
  const [s2, r2] = await dir.json(`/api/cases/${cases[0].id}/gestiones`,
   upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'Se revisó el expediente en juzgado.' }));
  assert.equal(s2, 200, JSON.stringify(r2));
  assert.equal(r2.ia_estatus, undefined);
 });
});

describe('Resumen y estatus IA con OpenRouter simulado', () => {
 let app, dir, srv, recibido, caseId, otroCaseId, pasCaseId;
 before(async () => {
  srv = http.createServer((req, res) => {
   let b = ''; req.on('data', d => { b += d; });
   req.on('end', () => {
    recibido = JSON.parse(b || '{}');
    const usuario = recibido.messages?.[1]?.content || '';
    const json = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: o } }] })); };
    if (usuario.includes('FALLA_IA')) { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'fallo simulado' } })); }
    if (usuario.includes('Movimientos registrados'))
     return json('```json\n' + JSON.stringify({
      resumen: 'Divorcio en etapa de audiencia; se registró la admisión.',
      estatus: 'En audiencia, a la espera de la fecha señalada.',
      riesgos: ['Falta fecha de audiencia en el calendario'],
      proximos_pasos: ['Confirmar fecha en juzgado'],
      fechas_clave: [{ fecha: hace30, descripcion: 'Inicio del asunto' }]
     }) + '\n```');
    if (usuario.includes('ALTA_CONFIANZA')) return json(JSON.stringify({ etapa: 4, confianza: 0.92, motivo: 'Se señaló audiencia.' }));
    if (usuario.includes('BAJA_CONFIANZA')) return json(JSON.stringify({ etapa: 5, confianza: 0.5, motivo: 'Podría abrirse a pruebas.' }));
    if (usuario.includes('RETROCESO')) return json(JSON.stringify({ etapa: 0, confianza: 0.99, motivo: 'Parece inicio.' }));
    return json(JSON.stringify({ etapa: null, confianza: 0.2, motivo: 'No se puede saber.' }));
   });
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  app = await startCJA({ env: {
   DIRECTOR_PASSWORD: 'director-prueba-123',
   OPENROUTER_API_KEY: 'clave-de-prueba',
   OPENROUTER_API_URL: `http://127.0.0.1:${srv.address().port}/chat/completions`
  } });
  dir = await director(app);
  caseId = await nuevoCaso(dir, 'Persona Resumen IA');
  otroCaseId = await nuevoCaso(dir, 'Persona Sin Asignar IA', { pasante_id: undefined });
  pasCaseId = await nuevoCaso(dir, 'Persona Pasante IA');
 });
 after(async () => { await app?.stop(); srv?.close(); });

 test('resumen devuelve secciones y no manda contacto ni contraparte', async () => {
  await dir.json(`/api/cases/${caseId}/gestiones`,
   upload({ tipo: 'Acuerdo escaneado', texto: 'Se admitió la solicitud y se ordenó notificar.' }));
  const [s, r] = await dir.json(`/api/cases/${caseId}/resumen-ia`, body({}));
  assert.equal(s, 200, JSON.stringify(r));
  assert.match(r.resumen, /Divorcio en etapa de audiencia/);
  assert.match(r.estatus, /En audiencia/);
  assert.deepEqual(r.riesgos, ['Falta fecha de audiencia en el calendario']);
  assert.equal(r.fechas_clave[0].fecha, hace30);
  const todo = JSON.stringify(recibido);
  for (const prohibido of ['5550 7777', 'ia.resumen@example.com', 'Contraparte Reservada', 'Resumen IA'])
   assert.ok(!todo.includes(prohibido), `no se manda a OpenRouter: ${prohibido}`);
 });

 test('un pasante no puede resumir un expediente no asignado', async () => {
  const pas = await app.login('snavarro');
  const [s, r] = await pas.json(`/api/cases/${otroCaseId}/resumen-ia`, body({}));
  assert.equal(s, 404, JSON.stringify(r));
 });

 test('confianza alta avanza la etapa y lo reporta', async () => {
  assert.equal(await etapaDe(dir, caseId), 0);
  const [s, r] = await dir.json(`/api/cases/${caseId}/gestiones`,
   upload({ tipo: 'Acuerdo escaneado', texto: 'ALTA_CONFIANZA: se señaló fecha de audiencia.' }));
  assert.equal(s, 200, JSON.stringify(r));
  assert.equal(r.ia_estatus.aplicado, true);
  assert.equal(r.ia_estatus.de, 0);
  assert.equal(r.ia_estatus.a, 4);
  assert.equal(r.ia_estatus.nombre, 'Audiencia');
  assert.equal(await etapaDe(dir, caseId), 4);
 });

 test('confianza baja no cambia la etapa, solo propone', async () => {
  const [s, r] = await dir.json(`/api/cases/${caseId}/gestiones`,
   upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'BAJA_CONFIANZA: quizá se abra a pruebas.' }));
  assert.equal(s, 200, JSON.stringify(r));
  assert.equal(r.ia_estatus.aplicado, false);
  assert.equal(r.ia_estatus.propuesta.etapa, 5);
  assert.equal(await etapaDe(dir, caseId), 4);
 });

 test('nunca retrocede la etapa', async () => {
  const [s, r] = await dir.json(`/api/cases/${caseId}/gestiones`,
   upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'RETROCESO: nota confusa.' }));
  assert.equal(s, 200, JSON.stringify(r));
  assert.equal(r.ia_estatus.aplicado, false);
  assert.equal(await etapaDe(dir, caseId), 4);
 });

 test('un pasante nunca aplica el cambio automático', async () => {
  const pas = await app.login('snavarro');
  const [s, r] = await pas.json(`/api/cases/${pasCaseId}/gestiones`,
   upload({ tipo: 'Acuerdo escaneado', texto: 'ALTA_CONFIANZA: se señaló fecha de audiencia.' }));
  assert.equal(s, 200, JSON.stringify(r));
  assert.equal(r.ia_estatus.aplicado, false);
  assert.equal(r.ia_estatus.propuesta.etapa, 4);
  assert.equal(await etapaDe(dir, pasCaseId), 0);
 });

 test('si la IA falla, la gestión queda guardada', async () => {
  const [s, r] = await dir.json(`/api/cases/${caseId}/gestiones`,
   upload({ tipo: 'Nota de seguimiento de juzgado', texto: 'FALLA_IA: revisión en juzgado.' }));
  assert.equal(s, 200, JSON.stringify(r));
  assert.equal(r.ok, true);
  assert.deepEqual(r.ia_estatus, { aplicado: false, error: true });
  assert.equal(await etapaDe(dir, caseId), 4);
 });
});
