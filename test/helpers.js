'use strict';
/* Utilidades de prueba: servidores de CJA y de Postgres temporales. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const zlib = require('node:zlib'), crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

/* Postgres de prueba: PGlite en memoria detrás de un puerto, para usar el mismo conector (pg) que en Vercel */
async function pgServer() {
 const { PGlite } = require('@electric-sql/pglite'), { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
 const db = await PGlite.create(), port = await freePort(), srv = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
 await srv.start();
 return { url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`, stop: async () => { await srv.stop(); await db.close(); } };
}

/* Arranca CJA en una carpeta temporal. entry: 'server' (como en tu computadora) o 'vercel' (api/index.js) */
async function startCJA({ env = {}, demo = true, entry = 'server' } = {}) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cja-prueba-')), port = await freePort();
 const args = entry === 'vercel'
  ? ['-e', `require('node:http').createServer(require(${JSON.stringify(path.join(ROOT, 'api', 'index.js'))})).listen(${port}, '127.0.0.1', () => console.log('funcionando'))`]
  : [path.join(ROOT, 'server.js'), ...(demo ? ['--demo'] : [])];
 const clean = { ...process.env }; for (const k of ['VERCEL', 'DATABASE_URL', 'POSTGRES_URL', 'BLOB_READ_WRITE_TOKEN', 'BLOB_STORE_ID', 'DIRECTOR_PASSWORD', 'DEMO_PASSWORD', 'CJA_DEMO', 'CRON_SECRET', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE_AVISO', 'WHATSAPP_TEMPLATE_RESUMEN', 'WHATSAPP_TEMPLATE_LANG', 'WHATSAPP_API_URL', 'WHATSAPP_API_VERSION', 'RESEND_API_KEY', 'EMAIL_FROM', 'RESEND_API_URL', 'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'OPENROUTER_API_URL', 'APP_URL']) delete clean[k];
 const proc = spawn(process.execPath, args, { env: { ...clean, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
 let log = '';
 proc.stderr.on('data', d => { log += d; });
 await new Promise((ok, bad) => {
  const t = setTimeout(() => bad(new Error('CJA no arrancó a tiempo.\n' + log)), 60000);
  proc.stdout.on('data', d => { log += d; if (String(d).includes('funcionando')) { clearTimeout(t); ok(); } });
  proc.on('exit', c => { clearTimeout(t); bad(new Error(`CJA se cerró con código ${c}.\n${log}`)); });
 });
 const cred = {};
 const cf = path.join(dir, 'credenciales-demo.txt');
 if (fs.existsSync(cf)) for (const l of fs.readFileSync(cf, 'utf8').split('\n')) { const p = l.trim().split(/\s+/); if (p.length === 3) cred[p[1]] = p[2]; }
 const base = `http://127.0.0.1:${port}`;
 return {
  base, dir, cred, log: () => log,
  login: (usuario, password = cred[usuario]) => login(base, usuario, password),
  stop: async () => {
   if (proc.exitCode === null) await new Promise(r => { proc.once('exit', r); proc.kill(); });
   fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
 };
}

async function login(base, usuario, password, expect = 200) {
 const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'X-CJA': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, password }) });
 assert.equal(r.status, expect, `entrar como ${usuario}`);
 const setCookie = r.headers.get('set-cookie') || '', ck = setCookie.split(';')[0];
 const call = (p, o = {}) => fetch(base + p, { ...o, headers: { 'X-CJA': '1', Cookie: ck, ...(typeof o.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...o.headers } });
 call.json = async (p, o) => { const x = await call(p, o); return [x.status, await x.json().catch(() => null)]; };
 call.setCookie = setCookie;
 call.me = await r.json().catch(() => null);
 return call;
}
const body = o => ({ method: 'POST', body: JSON.stringify(o) });

/* PNG de ruido, legible para la validación */
function png(w, h) {
 const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]); };
 const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
 const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) crypto.randomFillSync(raw, y * (w * 3 + 1) + 1, w * 3);
 return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function upload(fields, buf, name = 'foto.png', type = 'image/png') {
 const fd = new FormData();
 for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
 if (buf) fd.append('file', new Blob([buf], { type }), name);
 return { method: 'POST', body: fd };
}

module.exports = { pgServer, startCJA, login, body, png, upload };
