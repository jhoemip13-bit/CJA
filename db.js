'use strict';
/* Base de datos de CJA (PostgreSQL).
   - En Vercel: Postgres en la nube (Neon), con la variable DATABASE_URL.
   - En tu computadora, sin DATABASE_URL: PGlite, el mismo Postgres guardado en data/pg. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const S = require('./public/shared.js');

/* Error con un mensaje que se puede mostrar a quien usa la app */
class SetupError extends Error { constructor(msg) { super(msg); this.public = true; } }

/* ---------- Conexión ---------- */
const toPg = sql => { let i = 0; return sql.replace(/\?/g, () => '$' + ++i); };
const als = new AsyncLocalStorage();

async function connect(dataDir) {
 const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
 if (url) {
  const pg = require('pg');
  pg.types.setTypeParser(20, Number);
  const pool = new pg.Pool({ connectionString: url, max: +process.env.PG_POOL_MAX || 5, idleTimeoutMillis: 10000 });
  if (process.env.VERCEL) require('@vercel/functions').attachDatabasePool(pool);
  return {
   kind: 'postgres',
   query: (sql, p) => pool.query(sql, p),
   exec: sql => pool.query(sql),
   async tx(fn) {
    const c = await pool.connect();
    const t = { query: (sql, p) => c.query(sql, p), exec: sql => c.query(sql) };
    try { await c.query('BEGIN'); const r = await fn(t); await c.query('COMMIT'); return r; }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { c.release(); }
   },
   close: () => pool.end()
  };
 }
 if (process.env.VERCEL) throw new SetupError('CJA aún no está conectado a su base de datos. En Vercel, abre el proyecto, ve a Storage y conecta una base de datos Postgres (Neon).');
 const mod = '@electric-sql/pglite';
 const { PGlite } = require(mod);
 fs.mkdirSync(dataDir, { recursive: true });
 const pg = new PGlite(path.join(dataDir, 'pg'), { parsers: { 20: Number } });
 await pg.waitReady;
 return {
  kind: 'pglite',
  query: (sql, p) => pg.query(sql, p),
  exec: sql => pg.exec(sql),
  tx: fn => pg.transaction(t => fn({ query: (sql, p) => t.query(sql, p), exec: sql => t.exec(sql) })),
  close: () => pg.close()
 };
}

/* Consultas con "?" como marcador. Dentro de db.tx() todas van a la misma transacción. */
function wrap(conn) {
 const cur = () => als.getStore() || conn;
 const query = (sql, p) => cur().query(toPg(sql), p);
 return {
  kind: conn.kind,
  all: async (sql, ...p) => (await query(sql, p)).rows,
  get: async (sql, ...p) => (await query(sql, p)).rows[0],
  run: async (sql, ...p) => { const r = await query(sql, p); return { changes: r.rowCount ?? r.affectedRows ?? 0 }; },
  ins: async (sql, ...p) => (await query(sql + ' RETURNING id', p)).rows[0].id,
  exec: sql => cur().exec(sql),
  tx: fn => als.getStore() ? fn() : conn.tx(t => als.run(t, fn)),
  close: () => conn.close()
 };
}

/* ---------- Estructura ---------- */
const NOW = `to_char(now() AT TIME ZONE 'America/Mexico_City', 'YYYY-MM-DD HH24:MI:SS')`;
const SCHEMA = `
CREATE TABLE clients(
 id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
 privacy_ok INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE users(
 id SERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE CHECK(username = lower(username)),
 email TEXT UNIQUE CHECK(email = lower(email)), name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('director','abogado','pasante','cliente')),
 client_id INTEGER REFERENCES clients(id), pass_hash TEXT NOT NULL,
 must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT ${NOW},
 CHECK((role = 'cliente') = (client_id IS NOT NULL)));
CREATE TABLE sessions(
 token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at BIGINT NOT NULL);
CREATE TABLE login_fails(k TEXT PRIMARY KEY, n INTEGER NOT NULL, until BIGINT NOT NULL);
CREATE TABLE cases(
 id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id),
 exp TEXT NOT NULL DEFAULT 'Por asignar', exp_numero INTEGER, exp_anio INTEGER,
 materia TEXT NOT NULL CHECK(materia IN ('Civil','Mercantil','Familiar')),
 via TEXT NOT NULL, juzgado TEXT NOT NULL DEFAULT 'Por turnar', contraparte TEXT NOT NULL DEFAULT '',
 rol_cliente TEXT NOT NULL DEFAULT 'actor', fecha_inicio TEXT NOT NULL,
 abogado_id INTEGER REFERENCES users(id), pasante_id INTEGER REFERENCES users(id),
 etapa INTEGER NOT NULL DEFAULT 0, ult_mov TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE case_stages(
 id SERIAL PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), etapa INTEGER NOT NULL, fecha TEXT NOT NULL,
 user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT ${NOW}, UNIQUE(case_id, etapa));
CREATE TABLE doc_requests(
 id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), case_id INTEGER REFERENCES cases(id),
 nombre TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','recibido')),
 nota TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE documents(
 id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), case_id INTEGER REFERENCES cases(id),
 request_id INTEGER REFERENCES doc_requests(id), nombre TEXT NOT NULL, carpeta TEXT NOT NULL, archivo TEXT NOT NULL,
 mime TEXT NOT NULL, size INTEGER NOT NULL, ancho INTEGER, alto INTEGER,
 estado TEXT NOT NULL DEFAULT 'en_revision' CHECK(estado IN ('en_revision','aceptado','ilegible')),
 motivo TEXT NOT NULL DEFAULT '', subido_por INTEGER REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE movements(
 id SERIAL PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), fecha TEXT NOT NULL, tipo TEXT NOT NULL,
 texto TEXT NOT NULL, autor_id INTEGER REFERENCES users(id), document_id INTEGER REFERENCES documents(id),
 created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE events(
 id SERIAL PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), fecha TEXT NOT NULL, hora TEXT NOT NULL DEFAULT '',
 kind TEXT NOT NULL, texto TEXT NOT NULL, hecho INTEGER NOT NULL DEFAULT 0, creado_por INTEGER REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE avisos(
 id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), case_id INTEGER REFERENCES cases(id),
 texto TEXT NOT NULL, comentario TEXT NOT NULL DEFAULT '',
 estado TEXT NOT NULL DEFAULT 'publicado' CHECK(estado IN ('pendiente','publicado')),
 autor_id INTEGER REFERENCES users(id), aprobado_por INTEGER REFERENCES users(id),
 whatsapp_abierto INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE TABLE settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE audit(
 id SERIAL PRIMARY KEY, user_id INTEGER, accion TEXT NOT NULL, detalle TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE INDEX ix_cases_client ON cases(client_id);
CREATE INDEX ix_stages_case ON case_stages(case_id);
CREATE INDEX ix_mov_case ON movements(case_id);
CREATE INDEX ix_ev_fecha ON events(fecha);
CREATE INDEX ix_ev_case ON events(case_id);
CREATE INDEX ix_docs_client ON documents(client_id);
CREATE INDEX ix_avisos_client ON avisos(client_id);
CREATE INDEX ix_sessions_user ON sessions(user_id);
`;

/* Migraciones numeradas: cada una corre una sola vez, en orden, dentro de una transacción.
   Para cambiar la estructura, agrega una función al final; nunca modifiques las anteriores. */
const MIGRATIONS = [
 /* 1: estructura completa (usuario y contraseña, datos mínimos del expediente, fechas por etapa) */
 db => db.exec(SCHEMA),
 /* 2: consentimiento por canal y cola de notificaciones (WhatsApp/correo) con reintentos */
 db => db.exec(`
ALTER TABLE clients ADD COLUMN whatsapp_ok INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clients ADD COLUMN email_ok INTEGER NOT NULL DEFAULT 0;
UPDATE clients SET whatsapp_ok=privacy_ok, email_ok=privacy_ok;
CREATE TABLE notifications(
 id SERIAL PRIMARY KEY, dedupe_key TEXT NOT NULL UNIQUE,
 tipo TEXT NOT NULL DEFAULT 'aviso' CHECK(tipo IN ('aviso','resumen')),
 canal TEXT NOT NULL CHECK(canal IN ('whatsapp','correo')),
 destinatario TEXT NOT NULL,
 client_id INTEGER REFERENCES clients(id), case_id INTEGER REFERENCES cases(id), aviso_id INTEGER REFERENCES avisos(id),
 texto TEXT NOT NULL,
 estado TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','enviando','enviada','error','sin_proveedor')),
 intentos INTEGER NOT NULL DEFAULT 0, ultimo_error TEXT NOT NULL DEFAULT '', proveedor_id TEXT NOT NULL DEFAULT '',
 programada_para TEXT NOT NULL DEFAULT ${NOW}, enviada_at TEXT,
 created_at TEXT NOT NULL DEFAULT ${NOW}, updated_at TEXT NOT NULL DEFAULT ${NOW});
CREATE INDEX ix_notif_estado ON notifications(estado, id);
CREATE INDEX ix_notif_aviso ON notifications(aviso_id);
CREATE INDEX ix_notif_created ON notifications(id DESC);
`)
];

/* Valores de partida: confirmar con el código aplicable antes de usar con asuntos reales. */
const DEFAULTS = { cad_civil: '180', cad_mercantil: '120', cad_familiar: '0', media: '30', alta: '60', urg: '30', min_lado: '800', inhabiles: '2026-12-25\n2027-01-01', whatsapp: '', resumen_para: '' };

const tempPass = () => crypto.randomBytes(9).toString('base64url');

async function open({ dataDir, demo, hash, check }) {
 const db = wrap(await connect(dataDir));
 const writable = !process.env.VERCEL;
 await db.tx(async () => {
  /* Solo una instancia a la vez revisa y actualiza la estructura */
  await db.get('SELECT pg_advisory_xact_lock(724001)');
  await db.exec('CREATE TABLE IF NOT EXISTS cja_version(v INTEGER NOT NULL)');
  let v = (await db.get('SELECT v FROM cja_version'))?.v;
  if (v === undefined) { await db.run('INSERT INTO cja_version(v) VALUES(0)'); v = 0; }
  for (let i = v; i < MIGRATIONS.length; i++) {
   await MIGRATIONS[i](db);
   console.log(`Base de datos en la versión ${i + 1}.`);
  }
  if (v < MIGRATIONS.length) await db.run('UPDATE cja_version SET v=?', MIGRATIONS.length);
  for (const [k, val] of Object.entries(DEFAULTS)) await db.run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO NOTHING', k, val);

  if (!await db.get("SELECT 1 FROM users WHERE role='director'")) {
   const username = S.userSugg(process.env.DIRECTOR_USER || 'director') || 'director';
   const email = (process.env.DIRECTOR_EMAIL || '').trim().toLowerCase() || null;
   let pass = process.env.DIRECTOR_PASSWORD || '';
   if (pass && pass.length < 10) throw new SetupError('La contraseña inicial del director (DIRECTOR_PASSWORD) debe tener al menos 10 caracteres.');
   if (!pass && !writable) throw new SetupError('Falta la contraseña inicial del director. En Vercel, agrega la variable DIRECTOR_PASSWORD en Settings → Environment Variables y vuelve a publicar.');
   if (!pass) pass = tempPass();
   await db.run("INSERT INTO users(username,email,name,role,pass_hash,must_change) VALUES(?,?,?,'director',?,1)", username, email, process.env.DIRECTOR_NAME || 'Director del despacho', hash(pass));
   if (process.env.DIRECTOR_PASSWORD) console.log(`Se creó la cuenta del director (usuario: ${username}). Al entrar se pedirá cambiar la contraseña.`);
   else {
    const f = path.join(dataDir, 'PRIMER-ACCESO.txt');
    fs.writeFileSync(f, `Acceso inicial del director de CJA\nUsuario: ${username}\nContraseña temporal: ${pass}\n\nAl entrar se pedirá cambiarla. Borra este archivo después.\n`);
    console.log(`\nSe creó la cuenta del director. Los datos de acceso están en: ${f}\n`);
   }
  } else if (process.env.DIRECTOR_PASSWORD && process.env.DIRECTOR_PASSWORD.length >= 10) {
   /* Mientras el director no haya cambiado su contraseña temporal, esta sigue a DIRECTOR_PASSWORD:
      si no puede entrar, basta corregir la variable en Vercel y volver a publicar. */
   const username = S.userSugg(process.env.DIRECTOR_USER || 'director') || 'director';
   const d = await db.get("SELECT id, pass_hash FROM users WHERE role='director' AND username=? AND must_change=1", username);
   if (d && !check(process.env.DIRECTOR_PASSWORD, d.pass_hash)) {
    await db.run('UPDATE users SET pass_hash=? WHERE id=?', hash(process.env.DIRECTOR_PASSWORD), d.id);
    await db.run('DELETE FROM login_fails');
    console.log(`Se actualizó la contraseña temporal del director (usuario: ${username}).`);
   }
  }
  if (demo && !await db.get('SELECT 1 FROM clients')) {
   const shared = process.env.DEMO_PASSWORD || '';
   if (shared && shared.length < 10) throw new SetupError('DEMO_PASSWORD debe tener al menos 10 caracteres.');
   if (!shared && !writable) console.log('No se cargaron datos de ejemplo: falta la variable DEMO_PASSWORD.');
   else await seedDemo(db, dataDir, hash, shared);
  }
 });
 return db;
}

/* Datos de ejemplo para probar la app (node server.js --demo, o CJA_DEMO=1 en Vercel) */
async function seedDemo(db, dataDir, hash, shared) {
 const T = S.hoy(), A = n => S.addD(T, n), B = n => S.addBiz(T, n, new Set());
 const creds = [];
 const user = async (username, name, role, client_id = null, email = null) => {
  const p = shared || tempPass(); creds.push(`${role.padEnd(9)} ${username.padEnd(12)} ${p}`);
  return db.ins('INSERT INTO users(username,email,name,role,client_id,pass_hash,must_change) VALUES(?,?,?,?,?,?,0)', username, email, name, role, client_id, hash(p));
 };
 const dr = await user('drios', 'Lic. Daniela Ríos', 'abogado');
 const mh = await user('mherrera', 'Lic. Miguel Herrera', 'abogado');
 const sn = await user('snavarro', 'Sofía Navarro', 'pasante');
 const dp = await user('dparedes', 'Diego Paredes', 'pasante');
 const cl = (name, phone, email) => db.ins('INSERT INTO clients(name,phone,email,privacy_ok,whatsapp_ok,email_ok) VALUES(?,?,?,1,1,1)', name, phone, email);
 const cs = async (client_id, exp, materia, via, juzgado, contraparte, abogado_id, pasante_id, etapa, ult, rol = 'actor') => {
  const [n, y] = exp.split('/').map(Number), inicio = S.addD(ult, -40 * (etapa + 1));
  const id = await db.ins('INSERT INTO cases(client_id,exp,exp_numero,exp_anio,materia,via,juzgado,contraparte,rol_cliente,fecha_inicio,abogado_id,pasante_id,etapa,ult_mov) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', client_id, exp, n, y, materia, via, juzgado, contraparte, rol, inicio, abogado_id, pasante_id, etapa, ult);
  for (let i = 0; i <= etapa; i++) await db.run('INSERT INTO case_stages(case_id,etapa,fecha) VALUES(?,?,?)', id, i, i === etapa ? ult : S.addD(inicio, 40 * i));
  return id;
 };
 const mv = (case_id, fecha, tipo, texto, autor) => db.run('INSERT INTO movements(case_id,fecha,tipo,texto,autor_id) VALUES(?,?,?,?,?)', case_id, fecha, tipo, texto, autor);
 const ev = (case_id, fecha, hora, kind, texto, by) => db.run('INSERT INTO events(case_id,fecha,hora,kind,texto,creado_por) VALUES(?,?,?,?,?,?)', case_id, fecha, hora, kind, texto, by);
 const av = (client_id, case_id, texto, comentario, autor, estado = 'publicado') => db.run('INSERT INTO avisos(client_id,case_id,texto,comentario,autor_id,estado) VALUES(?,?,?,?,?,?)', client_id, case_id, texto, comentario, autor, estado);
 const rq = (client_id, nombre) => db.run('INSERT INTO doc_requests(client_id,nombre) VALUES(?,?)', client_id, nombre);

 const lopez = await cl('María Fernanda López Ruiz', '33 5550 1234', 'mf.lopez@example.com');
 const mendez = await cl('Roberto Carlos Méndez Ávila', '33 5550 2210', 'rc.mendez@example.com');
 const gomez = await cl('Ana Patricia Gómez Torres', '33 5550 3378', 'ana.gomez@example.com');
 const ramirez = await cl('Jorge Luis Ramírez Ochoa', '33 5550 4412', 'jl.ramirez@example.com');
 const villa = await cl('Héctor Manuel Villa Cortés', '33 5550 7734', 'hector.villa@example.com');
 await user('mflopez', 'María Fernanda López Ruiz', 'cliente', lopez, 'mf.lopez@example.com');
 await user('agomez', 'Ana Patricia Gómez Torres', 'cliente', gomez);

 const c1 = await cs(lopez, '1245/2025', 'Civil', 'Juicio civil ordinario, rescisión de arrendamiento', 'Juzgado 3° de lo Civil, Guadalajara', 'Óscar Benítez Lara', dr, sn, 4, A(-2));
 const c2 = await cs(mendez, '876/2026', 'Mercantil', 'Juicio ejecutivo mercantil, cobro de pagaré', 'Juzgado 5° de lo Mercantil, Guadalajara', 'Raúl Esparza Quintero', mh, dp, 2, A(-8));
 const c3 = await cs(gomez, '2310/2025', 'Familiar', 'Divorcio con convenio en disputa', 'Juzgado 8° de lo Familiar, Guadalajara', 'Ricardo Javier Núñez Salas', dr, sn, 5, A(-14));
 const c4 = await cs(ramirez, '455/2024', 'Civil', 'Juicio civil sumario hipotecario', 'Juzgado 1° de lo Civil, Zapopan', 'Patricia Ibarra Montes', mh, dp, 4, A(-108));
 const c7 = await cs(villa, '302/2026', 'Mercantil', 'Juicio ejecutivo mercantil, cobro de pagarés', 'Juzgado 4° de lo Mercantil, Guadalajara', 'Martín Olvera Gallardo', mh, dp, 5, A(-102));

 await mv(c1, A(-2), 'Acuerdo escaneado', 'Se tienen por ofrecidas y admitidas las pruebas de la parte actora; se señala fecha para el desahogo de la testimonial.', dr);
 await mv(c1, A(-2), 'Nota de seguimiento de juzgado', 'Se turnó a oficios. Pasar a recoger con la Lic. María.', sn);
 await mv(c2, A(-8), 'Acuerdo escaneado', 'Se admite la demanda en la vía ejecutiva mercantil y se ordena requerir de pago al demandado.', dp);
 await mv(c3, A(-14), 'Promoción presentada', 'Escrito ofreciendo pruebas sobre guarda y custodia.', dr);
 await mv(c4, A(-108), 'Acuerdo escaneado', 'Se tiene a la demandada por no contestando la demanda y se abre el periodo de pruebas.', dp);
 await mv(c7, A(-102), 'Acuerdo escaneado', 'Se tiene al demandado oponiendo excepciones; se abre el juicio a prueba.', dp);

 await ev(c1, B(2), '', 'termino', 'Vence término de 3 días hábiles para objetar documentos', dr);
 await ev(c1, B(3), '12:00', 'oficio', 'Recoger oficios con la Lic. María', sn);
 await ev(c3, B(2), '', 'acuerdo', 'Expediente para acuerdo: fecha de salida', sn);
 await ev(c2, T, '10:00', 'diligencia', 'Requerimiento de pago y embargo con el actuario', mh);
 await ev(c4, B(1), '', 'tarea', 'Presentar promoción para impulsar el juicio y evitar la baja', mh);

 await av(lopez, c1, 'Hola María, te compartimos un avance de tu juicio civil (expediente 1245/2025): el juez aceptó las pruebas que presentamos. Te avisaremos la fecha para la declaración de tus testigos.', 'Le pediremos a sus dos testigos que confirmen asistencia.', dr);
 await av(gomez, c3, 'Hola Ana, te compartimos un avance de tu juicio familiar (expediente 2310/2025): presentamos una solicitud y el juez la está revisando.', '', sn, 'pendiente');

 await rq(lopez, 'Comprobante de domicilio reciente');
 await rq(lopez, 'Identificación oficial (INE)');
 await rq(gomez, 'CURP');

 if (shared) { console.log('Datos de ejemplo cargados. Todas las cuentas de ejemplo usan la contraseña de DEMO_PASSWORD.'); return; }
 const f = path.join(dataDir, 'credenciales-demo.txt');
 fs.writeFileSync(f, 'Cuentas de ejemplo de CJA (solo para pruebas en local)\n\n' + creds.join('\n') + '\n');
 console.log(`Datos de ejemplo cargados. Cuentas de prueba en: ${f}`);
}

module.exports = { open, tempPass, SetupError };
