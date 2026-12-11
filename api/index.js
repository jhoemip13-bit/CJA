'use strict';
/* CJA en Vercel: todas las rutas /api/* llegan a esta función (ver vercel.json).
   Las páginas y archivos de public/ los sirve directamente la red de Vercel. */
module.exports = require('../cja.js').handler;
