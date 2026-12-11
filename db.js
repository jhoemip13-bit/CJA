'use strict';
/* Esquema de la base de datos SQLite de CJA y datos iniciales. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const S = require('./public/shared.js');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
 privacy_ok INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('director','abogado','pasante','cliente')),
 client_id INTEGER REFERENCES clients(id), pass_hash TEXT NOT NULL,
 must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS sessions(
 token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cases(
 id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id),
 exp TEXT NOT NULL DEFAULT 'Por asignar', materia TEXT NOT NULL CHECK(materia IN ('Civil','Mercantil','Familiar')),
 via TEXT NOT NULL, juzgado TEXT NOT NULL DEFAULT 'Por turnar', contraparte TEXT NOT NULL DEFAULT '',
 abogado_id INTEGER REFERENCES users(id), pasante_id INTEGER REFERENCES users(id),
 etapa INTEGER NOT NULL DEFAULT 0, ult_mov TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS doc_requests(
 id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), case_id INTEGER REFERENCES cases(id),
 nombre TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','recibido')),
 nota TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS documents(
 id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), case_id INTEGER REFERENCES cases(id),
 request_id INTEGER REFERENCES doc_requests(id), nombre TEXT NOT NULL, carpeta TEXT NOT NULL, archivo TEXT NOT NULL,
 mime TEXT NOT NULL, size INTEGER NOT NULL, ancho INTEGER, alto INTEGER,
 estado TEXT NOT NULL DEFAULT 'en_revision' CHECK(estado IN ('en_revision','aceptado','ilegible')),
 motivo TEXT NOT NULL DEFAULT '', subido_por INTEGER REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS movements(
 id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), fecha TEXT NOT NULL, tipo TEXT NOT NULL,
 texto TEXT NOT NULL, autor_id INTEGER REFERENCES users(id), document_id INTEGER REFERENCES documents(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS events(
 id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), fecha TEXT NOT NULL, hora TEXT NOT NULL DEFAULT '',
 kind TEXT NOT NULL, texto TEXT NOT NULL, hecho INTEGER NOT NULL DEFAULT 0, creado_por INTEGER REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS avisos(
 id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), case_id INTEGER REFERENCES cases(id),
 texto TEXT NOT NULL, comentario TEXT NOT NULL DEFAULT '',
 estado TEXT NOT NULL DEFAULT 'publicado' CHECK(estado IN ('pendiente','publicado')),
 autor_id INTEGER REFERENCES users(id), aprobado_por INTEGER REFERENCES users(id),
 whatsapp_abierto INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(
 id INTEGER PRIMARY KEY, user_id INTEGER, accion TEXT NOT NULL, detalle TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE INDEX IF NOT EXISTS ix_cases_client ON cases(client_id);
CREATE INDEX IF NOT EXISTS ix_mov_case ON movements(case_id);
CREATE INDEX IF NOT EXISTS ix_ev_fecha ON events(fecha);
CREATE INDEX IF NOT EXISTS ix_docs_client ON documents(client_id);
CREATE INDEX IF NOT EXISTS ix_avisos_client ON avisos(client_id);
`;

/* Valores de partida: confirmar con el código aplicable antes de usar con asuntos reales. */
const DEFAULTS = { cad_civil: '180', cad_mercantil: '120', cad_familiar: '0', media: '30', alta: '60', urg: '30', min_lado: '800', inhabiles: '2026-12-25\n2027-01-01', whatsapp: '' };

const tempPass = () => crypto.randomBytes(9).toString('base64url');

/* Migraciones numeradas: cada una corre una sola vez y en orden (PRAGMA user_version). */
const MIGRATIONS = [
 /* 1: estructura inicial del MVP */
 db => db.exec(SCHEMA),
 /* 2: acceso con nombre de usuario, correo opcional; datos mínimos del expediente; fechas de cada etapa */
 db => {
  db.exec(`CREATE TABLE users_new(
   id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, email TEXT UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
   role TEXT NOT NULL CHECK(role IN ('director','abogado','pasante','cliente')),
   client_id INTEGER REFERENCES clients(id), pass_hash TEXT NOT NULL,
   must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
   created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
   CHECK((role = 'cliente') = (client_id IS NOT NULL)))`);
  const taken = new Set(), ins = db.prepare('INSERT INTO users_new(id,username,email,name,role,client_id,pass_hash,must_change,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
  for (const u of db.prepare('SELECT * FROM users ORDER BY id').all()) {
   let base = S.userSugg(String(u.email).split('@')[0]) || 'usuario', name = base, n = 2;
   while (taken.has(name)) name = base + n++;
   taken.add(name);
   ins.run(u.id, name, u.email, u.name, u.role, u.client_id, u.pass_hash, u.must_change, u.active, u.created_at);
  }
  db.exec(`DROP TABLE users; ALTER TABLE users_new RENAME TO users;
   ALTER TABLE cases ADD COLUMN exp_numero INTEGER;
   ALTER TABLE cases ADD COLUMN exp_anio INTEGER;
   ALTER TABLE cases ADD COLUMN fecha_inicio TEXT;
   ALTER TABLE cases ADD COLUMN rol_cliente TEXT NOT NULL DEFAULT 'actor';
   UPDATE cases SET exp_numero = CAST(substr(exp, 1, instr(exp, '/') - 1) AS INTEGER), exp_anio = CAST(substr(exp, instr(exp, '/') + 1) AS INTEGER)
    WHERE exp GLOB '[0-9]*/[0-9][0-9][0-9][0-9]';
   UPDATE cases SET fecha_inicio = substr(created_at, 1, 10) WHERE fecha_inicio IS NULL;
   CREATE TABLE case_stages(
    id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), etapa INTEGER NOT NULL, fecha TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(case_id, etapa));
   CREATE INDEX IF NOT EXISTS ix_stages_case ON case_stages(case_id);`);
 }
];
function migrate(db, dataDir) {
 const v = db.prepare('PRAGMA user_version').get().user_version;
 if (v >= MIGRATIONS.length) return;
 /* Una base con tablas pero sin versión es la del MVP original: también se respalda antes de tocarla */
 const existing = v > 0 || !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get();
 if (existing) {
  let bk = path.join(dataDir, `respaldo-antes-de-version-${v + 1}.db`), n = 2;
  while (fs.existsSync(bk)) bk = path.join(dataDir, `respaldo-antes-de-version-${v + 1} (${n++}).db`);
  db.exec(`VACUUM INTO '${bk.replace(/'/g, "''")}'`); console.log(`Respaldo previo a la actualización: ${bk}`);
 }
 db.exec('PRAGMA foreign_keys=OFF');
 try {
  for (let i = v; i < MIGRATIONS.length; i++) {
   db.exec('BEGIN');
   try {
    MIGRATIONS[i](db);
    const bad = db.prepare('PRAGMA foreign_key_check').all();
    if (bad.length) throw new Error('La migración dejó referencias rotas: ' + JSON.stringify(bad.slice(0, 3)));
    db.exec(`PRAGMA user_version=${i + 1}`);
    db.exec('COMMIT');
   } catch (e) { db.exec('ROLLBACK'); throw e; }
   if (existing) console.log(`Base de datos actualizada a la versión ${i + 1}.`);
  }
 } finally { db.exec('PRAGMA foreign_keys=ON'); }
}

function init(db, { demo, dataDir, hash }) {
 migrate(db, dataDir);
 const setS = db.prepare('INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)');
 for (const [k, v] of Object.entries(DEFAULTS)) setS.run(k, v);

 if (!db.prepare("SELECT 1 FROM users WHERE role='director'").get()) {
  const username = S.userSugg(process.env.DIRECTOR_USER || 'director'), email = process.env.DIRECTOR_EMAIL || null;
  const pass = tempPass();
  db.prepare("INSERT INTO users(username,email,name,role,pass_hash,must_change) VALUES(?,?,?,?,?,1)").run(username, email, process.env.DIRECTOR_NAME || 'Director del despacho', 'director', hash(pass));
  const f = path.join(dataDir, 'PRIMER-ACCESO.txt');
  fs.writeFileSync(f, `Acceso inicial del director de CJA\nUsuario: ${username}\nContraseña temporal: ${pass}\n\nAl entrar se pedirá cambiarla. Borra este archivo después.\n`);
  console.log(`\nSe creó la cuenta del director. Los datos de acceso están en: ${f}\n`);
 }
 if (demo && !db.prepare('SELECT 1 FROM clients').get()) seedDemo(db, dataDir, hash);
}

/* Datos de ejemplo para probar la app en local (node server.js --demo) */
function seedDemo(db, dataDir, hash) {
 const T = S.hoy(), A = n => S.addD(T, n), B = n => S.addBiz(T, n, new Set());
 const creds = [];
 const user = (username, name, role, client_id = null, email = null) => {
  const p = tempPass(); creds.push(`${role.padEnd(9)} ${username.padEnd(12)} ${p}`);
  return Number(db.prepare('INSERT INTO users(username,email,name,role,client_id,pass_hash,must_change) VALUES(?,?,?,?,?,?,0)').run(username, email, name, role, client_id, hash(p)).lastInsertRowid);
 };
 const dr = user('drios', 'Lic. Daniela Ríos', 'abogado');
 const mh = user('mherrera', 'Lic. Miguel Herrera', 'abogado');
 const sn = user('snavarro', 'Sofía Navarro', 'pasante');
 const dp = user('dparedes', 'Diego Paredes', 'pasante');
 const cl = (name, phone, email) => Number(db.prepare('INSERT INTO clients(name,phone,email,privacy_ok) VALUES(?,?,?,1)').run(name, phone, email).lastInsertRowid);
 const st = db.prepare('INSERT INTO case_stages(case_id,etapa,fecha) VALUES(?,?,?)');
 const cs = (client_id, exp, materia, via, juzgado, contraparte, abogado_id, pasante_id, etapa, ult, rol = 'actor') => {
  const [n, y] = exp.split('/').map(Number), inicio = S.addD(ult, -40 * (etapa + 1));
  const id = Number(db.prepare('INSERT INTO cases(client_id,exp,exp_numero,exp_anio,materia,via,juzgado,contraparte,rol_cliente,fecha_inicio,abogado_id,pasante_id,etapa,ult_mov) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(client_id, exp, n, y, materia, via, juzgado, contraparte, rol, inicio, abogado_id, pasante_id, etapa, ult).lastInsertRowid);
  for (let i = 0; i <= etapa; i++) st.run(id, i, i === etapa ? ult : S.addD(inicio, 40 * i));
  return id;
 };
 const mv = (case_id, fecha, tipo, texto, autor) => db.prepare('INSERT INTO movements(case_id,fecha,tipo,texto,autor_id) VALUES(?,?,?,?,?)').run(case_id, fecha, tipo, texto, autor);
 const ev = (case_id, fecha, hora, kind, texto, by) => db.prepare('INSERT INTO events(case_id,fecha,hora,kind,texto,creado_por) VALUES(?,?,?,?,?,?)').run(case_id, fecha, hora, kind, texto, by);
 const av = (client_id, case_id, texto, comentario, autor, estado = 'publicado') => db.prepare('INSERT INTO avisos(client_id,case_id,texto,comentario,autor_id,estado) VALUES(?,?,?,?,?,?)').run(client_id, case_id, texto, comentario, autor, estado);
 const rq = (client_id, nombre) => db.prepare('INSERT INTO doc_requests(client_id,nombre) VALUES(?,?)').run(client_id, nombre);

 const lopez = cl('María Fernanda López Ruiz', '33 5550 1234', 'mf.lopez@example.com');
 const mendez = cl('Roberto Carlos Méndez Ávila', '33 5550 2210', 'rc.mendez@example.com');
 const gomez = cl('Ana Patricia Gómez Torres', '33 5550 3378', 'ana.gomez@example.com');
 const ramirez = cl('Jorge Luis Ramírez Ochoa', '33 5550 4412', 'jl.ramirez@example.com');
 const villa = cl('Héctor Manuel Villa Cortés', '33 5550 7734', 'hector.villa@example.com');
 user('mflopez', 'María Fernanda López Ruiz', 'cliente', lopez, 'mf.lopez@example.com');
 user('agomez', 'Ana Patricia Gómez Torres', 'cliente', gomez);

 const c1 = cs(lopez, '1245/2025', 'Civil', 'Juicio civil ordinario, rescisión de arrendamiento', 'Juzgado 3° de lo Civil, Guadalajara', 'Óscar Benítez Lara', dr, sn, 4, A(-2));
 const c2 = cs(mendez, '876/2026', 'Mercantil', 'Juicio ejecutivo mercantil, cobro de pagaré', 'Juzgado 5° de lo Mercantil, Guadalajara', 'Raúl Esparza Quintero', mh, dp, 2, A(-8));
 const c3 = cs(gomez, '2310/2025', 'Familiar', 'Divorcio con convenio en disputa', 'Juzgado 8° de lo Familiar, Guadalajara', 'Ricardo Javier Núñez Salas', dr, sn, 5, A(-14));
 const c4 = cs(ramirez, '455/2024', 'Civil', 'Juicio civil sumario hipotecario', 'Juzgado 1° de lo Civil, Zapopan', 'Patricia Ibarra Montes', mh, dp, 4, A(-108));
 const c7 = cs(villa, '302/2026', 'Mercantil', 'Juicio ejecutivo mercantil, cobro de pagarés', 'Juzgado 4° de lo Mercantil, Guadalajara', 'Martín Olvera Gallardo', mh, dp, 5, A(-102));

 mv(c1, A(-2), 'Acuerdo escaneado', 'Se tienen por ofrecidas y admitidas las pruebas de la parte actora; se señala fecha para el desahogo de la testimonial.', dr);
 mv(c1, A(-2), 'Nota de seguimiento de juzgado', 'Se turnó a oficios. Pasar a recoger con la Lic. María.', sn);
 mv(c2, A(-8), 'Acuerdo escaneado', 'Se admite la demanda en la vía ejecutiva mercantil y se ordena requerir de pago al demandado.', dp);
 mv(c3, A(-14), 'Promoción presentada', 'Escrito ofreciendo pruebas sobre guarda y custodia.', dr);
 mv(c4, A(-108), 'Acuerdo escaneado', 'Se tiene a la demandada por no contestando la demanda y se abre el periodo de pruebas.', dp);
 mv(c7, A(-102), 'Acuerdo escaneado', 'Se tiene al demandado oponiendo excepciones; se abre el juicio a prueba.', dp);

 ev(c1, B(2), '', 'termino', 'Vence término de 3 días hábiles para objetar documentos', dr);
 ev(c1, B(3), '12:00', 'oficio', 'Recoger oficios con la Lic. María', sn);
 ev(c3, B(2), '', 'acuerdo', 'Expediente para acuerdo: fecha de salida', sn);
 ev(c2, T, '10:00', 'diligencia', 'Requerimiento de pago y embargo con el actuario', mh);
 ev(c4, B(1), '', 'tarea', 'Presentar promoción para impulsar el juicio y evitar la baja', mh);

 av(lopez, c1, 'Hola María, te compartimos un avance de tu juicio civil (expediente 1245/2025): el juez aceptó las pruebas que presentamos. Te avisaremos la fecha para la declaración de tus testigos.', 'Le pediremos a sus dos testigos que confirmen asistencia.', dr);
 av(gomez, c3, 'Hola Ana, te compartimos un avance de tu juicio familiar (expediente 2310/2025): presentamos una solicitud y el juez la está revisando.', '', sn, 'pendiente');

 rq(lopez, 'Comprobante de domicilio reciente');
 rq(lopez, 'Identificación oficial (INE)');
 rq(gomez, 'CURP');

 const f = path.join(dataDir, 'credenciales-demo.txt');
 fs.writeFileSync(f, 'Cuentas de ejemplo de CJA (solo para pruebas en local)\n\n' + creds.join('\n') + '\n');
 console.log(`Datos de ejemplo cargados. Cuentas de prueba en: ${f}`);
}

module.exports = { init, tempPass };
