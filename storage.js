'use strict';
/* Dónde se guardan los documentos.
   - En Vercel: almacenamiento privado de Vercel Blob. Ningún archivo tiene enlace público: solo se leen
     a través de CJA, con la sesión iniciada y el permiso correspondiente.
   - En tu computadora: la carpeta data/documentos, con una subcarpeta por cliente. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

const USE_BLOB = !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const NO_BLOB = 'Falta conectar el almacenamiento de documentos. En Vercel, abre el proyecto, ve a Storage y crea un Blob con acceso privado (Private).';

function local(dataDir) {
 const DOCS = path.join(dataDir, 'documentos');
 const inside = p => p.startsWith(DOCS + path.sep);
 return {
  kind: 'disco',
  async put(rel, buf) {
   const full = path.resolve(DOCS, rel), dir = path.dirname(full);
   if (!inside(full)) throw new Error('Ruta de documento inválida.');
   fs.mkdirSync(dir, { recursive: true });
   const ext = path.extname(full), base = full.slice(0, -ext.length);
   let f = full, n = 2;
   while (fs.existsSync(f)) f = `${base} (${n++})${ext}`;
   fs.writeFileSync(f, buf, { flag: 'wx' });
   return path.relative(DOCS, f).split(path.sep).join('/');
  },
  async open(key) {
   const p = path.resolve(DOCS, key);
   if (!inside(p) || !fs.existsSync(p)) return null;
   return { name: path.basename(p), size: fs.statSync(p).size, stream: fs.createReadStream(p) };
  }
 };
}

function blob() {
 const sdk = () => require('@vercel/blob');
 return {
  kind: 'blob',
  async put(rel, buf, mime) {
   /* Una carpeta aleatoria evita choques de nombre y deja el nombre del archivo tal cual */
   const dir = path.posix.dirname(rel), name = path.posix.basename(rel);
   const r = await sdk().put(`documentos/${dir}/${crypto.randomBytes(6).toString('hex')}/${name}`, new Blob([buf], { type: mime }), { access: 'private', contentType: mime, addRandomSuffix: false });
   return 'blob:' + r.pathname;
  },
  async open(key) {
   if (!key.startsWith('blob:')) return null;
   const r = await sdk().get(key.slice(5), { access: 'private' });
   if (!r || r.statusCode !== 200 || !r.stream) return null;
   return { name: path.posix.basename(key), size: r.blob.size, stream: Readable.fromWeb(r.stream) };
  }
 };
}

function storage(dataDir) {
 if (USE_BLOB) return blob();
 if (process.env.VERCEL) { const fail = async () => { const e = new Error(NO_BLOB); e.public = true; throw e; }; return { kind: 'ninguno', put: fail, open: fail }; }
 return local(dataDir);
}

module.exports = { storage };
