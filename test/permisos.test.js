'use strict';
/* Pruebas de accesos de CJA: arranca un servidor con datos de ejemplo en una carpeta temporal.
   Ejecutar con:  node --test  */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib'), crypto = require('node:crypto');

const PORT = 3900 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`;
let dir, srv;
const cred = {};

before(async () => {
 dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cja-prueba-'));
 srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--demo'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
 await new Promise((ok, bad) => {
  const t = setTimeout(() => bad(new Error('El servidor de prueba no arrancó')), 20000);
  srv.stdout.on('data', d => { if (String(d).includes('funcionando')) { clearTimeout(t); ok(); } });
  srv.on('exit', c => { clearTimeout(t); bad(new Error('El servidor de prueba se cerró con código ' + c)); });
 });
 for (const l of fs.readFileSync(path.join(dir, 'credenciales-demo.txt'), 'utf8').split('\n')) {
  const p = l.trim().split(/\s+/);
  if (p.length === 3 && ['abogado', 'pasante', 'cliente'].includes(p[0])) cred[p[1]] = p[2];
 }
});
after(async () => {
 if (srv && srv.exitCode === null) await new Promise(r => { srv.once('exit', r); srv.kill(); });
 if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function login(usuario, password = cred[usuario]) {
 const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'X-CJA': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, password }) });
 assert.equal(r.status, 200, `entrar como ${usuario}`);
 const ck = r.headers.get('set-cookie').split(';')[0];
 const call = (p, o = {}) => fetch(BASE + p, { ...o, headers: { 'X-CJA': '1', Cookie: ck, ...(typeof o.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...o.headers } });
 call.json = async (p, o) => { const x = await call(p, o); return [x.status, await x.json().catch(() => null)]; };
 return call;
}
const body = o => ({ method: 'POST', body: JSON.stringify(o) });

/* PNG de ruido (legible para la validación: 1000 × 1000 píxeles) */
function png(w, h) {
 const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]); };
 const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
 const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) crypto.randomFillSync(raw, y * (w * 3 + 1) + 1, w * 3);
 return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('se entra con usuario y contraseña; una contraseña incorrecta se rechaza', async () => {
 const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'X-CJA': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'drios', password: 'incorrecta' }) });
 assert.equal(r.status, 401);
 const yo = await (await login('drios')).json('/api/me');
 assert.equal(yo[1].username, 'drios'); assert.equal(yo[1].role, 'abogado');
 await login('mf.lopez@example.com', cred.mflopez);
});

test('un cliente no puede ver los datos de otro cliente', async () => {
 const maria = await login('mflopez'), ana = await login('agomez');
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

 const fd = new FormData(); fd.append('confirm', '1'); fd.append('nombre', 'Acta de matrimonio'); fd.append('file', new Blob([png(1000, 1000)], { type: 'image/png' }), 'acta.png');
 const [st, up] = await ana.json('/api/documents', { method: 'POST', body: fd });
 assert.equal(st, 200, JSON.stringify(up));
 assert.equal((await ana('/api/documents/' + up.id + '/file')).status, 200);
 assert.equal((await maria('/api/documents/' + up.id + '/file')).status, 404, 'documento de otro cliente');

 const fd2 = new FormData(); fd2.append('confirm', '1'); fd2.append('nombre', 'Intento'); fd2.append('client_id', String(pa.client.id)); fd2.append('file', new Blob([png(1000, 1000)], { type: 'image/png' }), 'x.png');
 await maria('/api/documents', { method: 'POST', body: fd2 });
 const [, pa2] = await ana.json('/api/portal');
 assert.ok(!pa2.documents.some(d => d.nombre === 'Intento'), 'no se puede subir a la carpeta de otro cliente');
});

test('el pasante solo ve los expedientes que tiene asignados', async () => {
 const pas = await login('snavarro'), abo = await login('drios');
 const [, mios] = await pas.json('/api/cases'), [, todos] = await abo.json('/api/cases');
 assert.ok(mios.length > 0 && mios.length < todos.length);
 const ajeno = todos.find(c => !mios.some(m => m.id === c.id));
 assert.equal((await pas('/api/clients/' + ajeno.client_id)).status, 404);
 const fd = new FormData(); fd.append('tipo', 'Nota de seguimiento de juzgado'); fd.append('texto', 'Prueba');
 assert.equal((await pas(`/api/cases/${ajeno.id}/gestiones`, { method: 'POST', body: fd })).status, 404);
 assert.equal((await pas('/api/users')).status, 403);
});

test('el expediente exige sus datos mínimos', async () => {
 const abo = await login('drios'), [, team] = await abo.json('/api/team'), yo = team.find(t => t.name.includes('Daniela'));
 const base = { name: 'Laura Elena Prueba Soto', phone: '33 5550 9999', via: 'Divorcio', rol_cliente: 'actor', contraparte: 'Mario Prueba Díaz', fecha_inicio: '2026-11-03', abogado_id: yo.id, radicado: true, exp_numero: 15, exp_anio: 2026, juzgado: 'Juzgado 2° de lo Familiar, Guadalajara' };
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
 const [, cl] = await abo.json('/api/clients/' + ok.id);
 assert.equal(cl.cases[0].exp, '15/2026'); assert.equal(cl.cases[0].exp_numero, 15); assert.equal(cl.cases[0].exp_anio, 2026);
 const [s2] = await abo.json('/api/clients', body({ ...base, name: 'Otra Persona Prueba' }));
 assert.equal(s2, 409, 'expediente duplicado en el mismo juzgado');
});

test('la cronología reúne las fechas con año, mes y día en números', async () => {
 const abo = await login('drios'), [, cs] = await abo.json('/api/cases'), c = cs.find(x => x.exp === '1245/2025');
 const [, cl] = await abo.json('/api/clients/' + c.client_id), x = cl.cases.find(k => k.id === c.id);
 assert.ok(x.crono.length >= 3);
 for (const r of x.crono) { assert.equal(typeof r.anio, 'number'); assert.ok(r.mes >= 1 && r.mes <= 12); assert.ok(r.dia >= 1 && r.dia <= 31); }
 assert.deepEqual(x.crono.map(r => r.fecha), [...x.crono.map(r => r.fecha)].sort());
 const buf = Buffer.from(await (await abo(`/api/cases/${c.id}/cronologia.csv`)).arrayBuffer());
 assert.deepEqual([...buf.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'marca UTF-8 para que Excel lea los acentos');
 assert.match(buf.toString('utf8', 3), /^Año,Mes,Día,Hora,Tipo,Descripción\r\n\d{4},\d{1,2},\d{1,2},/);
});
