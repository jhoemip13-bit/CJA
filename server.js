'use strict';
/* CJA en tu computadora:  npm start   (o  npm run demo  para cargar datos de ejemplo).
   En Vercel no se usa este archivo: allá corre api/index.js. */
const http = require('node:http');
const { handler, ready } = require('./cja.js');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';

ready().then(() => {
 http.createServer(handler).listen(PORT, HOST, () => console.log(`CJA está funcionando en http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
}, e => { console.error(e.public ? e.message : e); process.exit(1); });
