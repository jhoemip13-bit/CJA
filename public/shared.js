/* Reglas y textos compartidos entre el servidor y el navegador. */
(function (root) {
'use strict';
const pad = n => String(n).padStart(2, '0');
const MES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const DIA = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const D = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hoy = () => iso(new Date());
const addD = (s, n) => { const x = D(s); x.setDate(x.getDate() + n); return iso(x); };
const dd = (a, b) => Math.round((D(b) - D(a)) / 864e5);
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && iso(D(s)) === s;
const inhSet = txt => new Set(String(txt || '').split(/\s+/).filter(validDate));
const habil = (s, inh) => { const d = D(s).getDay(); return d % 6 !== 0 && !(inh && inh.has(s)); };
const addBiz = (s, n, inh) => { let x = s; while (n > 0) { x = addD(x, 1); if (habil(x, inh)) n--; } return x; };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const fL = s => { const d = D(s); return `${DIA[d.getDay()]} ${d.getDate()} de ${MES[d.getMonth()]} de ${d.getFullYear()}`; };
const fM = (s, ref) => { const d = D(s), y = (ref ? D(ref) : new Date()).getFullYear(); return `${DIA[d.getDay()]} ${d.getDate()} de ${MES[d.getMonth()]}${d.getFullYear() !== y ? ' de ' + d.getFullYear() : ''}`; };
const fS = s => { const d = D(s); return `${d.getDate()} ${MES[d.getMonth()].slice(0, 3)}`; };
/* Fecha con números: día/mes/año, como se escribe en México */
const fN = s => { const [y, m, d] = String(s).split('-'); return d ? `${d}/${m}/${y}` : ''; };
/* Nombre de usuario sugerido: inicial del nombre + primer apellido, sin acentos */
const userSugg = name => {
 const w = norm(name).replace(/^(lic\.?|licenciad[oa]|ing\.?|dr\.?|dra\.?)\s+/, '').replace(/[^a-z0-9.\s_-]/g, '').trim().split(/\s+/).filter(Boolean);
 const u = w.length >= 3 ? w[0][0] + w[w.length - 2] : w.length === 2 ? w[0][0] + w[1] : (w[0] || '');
 return u.replace(/[^a-z0-9._-]/g, '').slice(0, 30);
};
const validUser = u => /^[a-z0-9][a-z0-9._-]{2,39}$/i.test(String(u));
const ROLC = { actor: 'Actor o demandante', demandado: 'Demandado', promovente: 'Promovente (sin contraparte en juicio)', tercero: 'Tercero interesado' };
const h12 = h => { if (!h) return ''; const [H, M] = h.split(':').map(Number); return `${H % 12 || 12}:${pad(M)} ${H < 12 ? 'a. m.' : 'p. m.'}`; };

const ETAPAS = {
 Civil: [['Demanda presentada','Presentamos tu demanda'],['Admisión','El juzgado aceptó tu demanda'],['Emplazamiento','Se avisó oficialmente a la otra parte'],['Contestación','La otra parte respondió'],['Pruebas','Presentamos y desahogamos pruebas'],['Alegatos','Últimos argumentos ante el juez'],['Sentencia','El juez decide'],['Ejecución','Se cumple lo que decidió el juez']],
 Mercantil: [['Demanda presentada','Presentamos tu demanda'],['Auto de exequendo','El juzgado ordenó cobrar'],['Requerimiento y embargo','Se pidió el pago y se aseguraron bienes'],['Emplazamiento','Se avisó oficialmente a la otra parte'],['Excepciones','La otra parte respondió'],['Pruebas','Presentamos pruebas'],['Alegatos','Últimos argumentos'],['Sentencia','El juez decide'],['Remate o cobro','Recuperamos el dinero']],
 Familiar: [['Solicitud presentada','Presentamos tu solicitud'],['Admisión','El juzgado la aceptó'],['Notificación','Se avisó oficialmente a la otra parte'],['Contestación','La otra parte respondió'],['Audiencia','Reunión con el juez'],['Pruebas','Presentamos pruebas'],['Sentencia','El juez decide'],['Ejecutoria','La decisión queda firme']]
};
const TS = { Civil: 'juicio civil', Mercantil: 'juicio mercantil', Familiar: 'juicio familiar' };
const NV = ['Al día', 'Media', 'Alta', 'Urgente'];
const KIND = { termino: ['Término', 'var(--red)'], caducidad: ['Caducidad', 'var(--red)'], oficio: ['Oficios', 'var(--cy)'], acuerdo: ['Acuerdo', 'var(--vio)'], audiencia: ['Audiencia', 'var(--acc)'], diligencia: ['Diligencia', 'var(--yel)'], baja: ['Baja de expediente', 'var(--org)'], tarea: ['Tarea', 'var(--grn)'], promocion: ['Promoción', 'var(--grn)'], nota: ['Seguimiento', 'var(--mut)'] };
const INTERNOS = ['tarea', 'caducidad'];
const TIPOS_GESTION = ['Acuerdo escaneado', 'Nota de seguimiento de juzgado', 'Promoción presentada', 'Oficio o turno', 'Audiencia o diligencia'];
const REINICIA = ['Acuerdo escaneado', 'Promoción presentada'];
const TIPOS = [['Civil','Juicio civil ordinario'],['Civil','Arrendamiento'],['Civil','Sumario hipotecario'],['Mercantil','Juicio ejecutivo mercantil'],['Mercantil','Juicio oral mercantil'],['Familiar','Divorcio'],['Familiar','Pensión alimenticia'],['Familiar','Guarda y custodia']];
const DOCS = {
 'Juicio civil ordinario': ['Identificación oficial (INE)','Comprobante de domicilio','Documento base de la acción','Pruebas documentales con que cuente','Poder notarial, si actúa un representante'],
 'Arrendamiento': ['Identificación oficial (INE)','Contrato de arrendamiento','Recibos de renta','Comprobante de propiedad del inmueble','Poder notarial, si actúa un representante'],
 'Sumario hipotecario': ['Identificación oficial (INE)','Escritura o contrato de crédito con garantía hipotecaria','Estado de cuenta certificado','Certificado de libertad o existencia de gravámenes'],
 'Juicio ejecutivo mercantil': ['Identificación oficial (INE)','Pagaré o título de crédito original','Domicilio del deudor','Constancia de situación fiscal'],
 'Juicio oral mercantil': ['Identificación oficial (INE)','Contrato','Facturas o comprobantes del adeudo','Correos o mensajes con la contraparte'],
 'Divorcio': ['Identificación oficial (INE)','CURP','Acta de matrimonio','Actas de nacimiento de los hijos','Comprobante de domicilio','Propuesta de convenio (bienes, custodia y alimentos)'],
 'Pensión alimenticia': ['Identificación oficial (INE)','Actas de nacimiento de los hijos','Comprobantes de gastos (escuela, salud, alimentos)','Datos del trabajo o ingresos del deudor','Comprobante de domicilio'],
 'Guarda y custodia': ['Identificación oficial (INE)','Actas de nacimiento de los hijos','Comprobante de domicilio','Constancias escolares y médicas de los hijos']
};

/* Prioridad de seguimiento y caducidad. cfg: cad_civil, cad_mercantil, cad_familiar, media, alta, urg */
function niv(c, cfg, today) {
 const rule = +cfg['cad_' + norm(c.materia)] || 0, sm = dd(c.ult_mov, today), rest = rule ? rule - sm : null;
 let lv = 0;
 if (sm >= cfg.media) lv = 1;
 if (sm >= cfg.alta) lv = 2;
 if (rest !== null && rest <= cfg.urg) lv = 3;
 return { lv, sm, rest, rule, limite: rule ? addD(c.ult_mov, rule) : null };
}

/* Lectura de fechas, horas y tipo de fecha en una nota o acuerdo */
function anal0(t, today, inh) {
 const r = { dates: [], warn: [], k: null, h: '', calc: null }, s = norm(t), y0 = D(today).getFullYear();
 const re = /(?:(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\s+)?(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?:\s+(?:de|del)\s+(\d{4}))?/gi;
 let m;
 while ((m = re.exec(t))) {
  const mi = MES.indexOf(m[3].toLowerCase());
  let y = m[4] ? +m[4] : y0, d = new Date(y, mi, +m[2]);
  if (!m[4] && iso(d) < today) d = new Date(y + 1, mi, +m[2]);
  if (d.getMonth() !== mi) { r.warn.push(`La fecha “${m[0]}” no existe en el calendario.`); continue; }
  const f = iso(d); r.dates.push(f); let bad = false;
  if (m[1] && norm(m[1]) !== norm(DIA[d.getDay()])) { bad = true; r.warn.push(`El texto dice “${m[1]}”, pero el ${d.getDate()} de ${MES[mi]} de ${d.getFullYear()} cae en ${DIA[d.getDay()]}. Verifica la fecha antes de guardar.`); }
  if (f < today) r.warn.push(`El ${d.getDate()} de ${MES[mi]} de ${d.getFullYear()} ya pasó.`);
  else if (!bad && !habil(f, inh)) r.warn.push(`El ${fL(f)} es día inhábil.`);
 }
 /* Fechas escritas con números: 05/12/2026, 5-12-26, 05.12.2026 (día, mes, año) o 2026-12-05 (año, mes, día) */
 const rn = /(?:(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\s+)?\b(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2}))\b/gi;
 while ((m = rn.exec(t))) {
  const y = m[2] ? +m[2] : (m[7].length === 2 ? 2000 + +m[7] : +m[7]), mo = +(m[3] || m[6]), da = +(m[4] || m[5]);
  const f = `${y}-${pad(mo)}-${pad(da)}`;
  if (!validDate(f)) { r.warn.push(`La fecha “${m[0].trim()}” no existe en el calendario.`); continue; }
  if (r.dates.includes(f)) continue;
  r.dates.push(f); const d = D(f); let bad = false;
  if (m[1] && norm(m[1]) !== norm(DIA[d.getDay()])) { bad = true; r.warn.push(`El texto dice “${m[1]}”, pero el ${fN(f)} cae en ${DIA[d.getDay()]}. Verifica la fecha antes de guardar.`); }
  if (f < today) r.warn.push(`El ${fN(f)} ya pasó.`);
  else if (!bad && !habil(f, inh)) r.warn.push(`El ${fN(f)} (${fL(f)}) es día inhábil.`);
 }
 const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|hrs\.?|horas)/i);
 if (tm) { let H = +tm[1]; const M = tm[2] ? +tm[2] : 0, ap = tm[3].toLowerCase().replace(/[\s.]/g, ''); if (ap === 'pm' && H < 12) H += 12; if (ap === 'am' && H === 12) H = 0; if (H < 24 && M < 60) r.h = `${pad(H)}:${pad(M)}`; }
 const K = [[/oficio/, 'oficio'], [/para acuerdo|fecha de salida/, 'acuerdo'], [/audiencia/, 'audiencia'], [/diligencia|actuario|embargo/, 'diligencia'], [/\bbaja\b|archivo/, 'baja'], [/termino|vence|plazo|dias habiles/, 'termino'], [/promocion|escrito|se presento|presentamos/, 'promocion']];
 r.k = (K.find(([x]) => x.test(s)) || [])[1] || null;
 const dh = s.match(/(\d+)\s*dias\s+habiles/);
 if (dh) { const n = +dh[1], se = addBiz(today, 1, inh), ve = addBiz(se, n, inh); r.calc = { n, pub: today, se, ve }; if (!r.dates.length) r.dates.push(ve); r.k = 'termino'; }
 return r;
}
function evTitle(k, r, t) {
 const con = t.match(/con ((?:la|el) lic(?:enciad[oa])?\.?\s+[a-záéíóúñ]+)/i);
 return ({ oficio: 'Recoger oficios' + (con ? ' con ' + con[1] : ''), acuerdo: 'Expediente para acuerdo: fecha de salida', termino: r.calc ? `Vence término de ${r.calc.n} días hábiles` : 'Vence término', audiencia: 'Audiencia', diligencia: 'Diligencia con el actuario', baja: 'Baja de expediente', promocion: 'Promoción presentada' })[k] || 'Seguimiento';
}
/* Aviso al cliente en palabras sencillas */
function msgFor(k, f, h, nombre, materia, exp, tipo, today) {
 const w = k === 'oficio' ? 'a partir de las' : 'a las', cuando = f ? `el ${fM(f, today)}${h ? ` ${w} ${h12(h)}` : ''}` : 'en los próximos días';
 if (!k) k = tipo === 'Acuerdo escaneado' ? 'nuevo' : tipo === 'Promoción presentada' ? 'promocion' : 'nota';
 const T = {
  oficio: `el juzgado está preparando documentos oficiales (oficios) de tu asunto. Nuestro equipo pasará a recogerlos ${cuando} para seguir avanzando. No necesitas hacer nada.`,
  acuerdo: `presentamos una solicitud y el juez la está revisando. Esperamos su respuesta ${cuando}. En cuanto salga te contamos qué decidió.`,
  termino: `el juzgado nos dio un plazo para responder dentro de tu juicio. Vence ${cuando} y ya lo estamos preparando. No necesitas hacer nada.`,
  audiencia: `tu audiencia con el juez será ${cuando}. Te llamaremos antes para prepararla juntos.`,
  diligencia: `un funcionario del juzgado hará una visita oficial ${cuando} como parte de tu juicio. Nuestro abogado estará presente.`,
  baja: `el juzgado marcó ${cuando} como fecha límite de tu expediente. Ya estamos presentando lo necesario para que siga activo.`,
  promocion: 'hoy presentamos un escrito ante el juzgado para que tu asunto siga avanzando. Te avisaremos cuando el juez responda.',
  nuevo: 'el juez emitió una nueva resolución en tu asunto. Ya la revisamos y te avisaremos si necesitas hacer algo.',
  nota: 'revisamos tu expediente en el juzgado y está al día. Te avisaremos del siguiente paso.'
 };
 return `Hola ${String(nombre).split(' ')[0]}, te compartimos un avance de tu ${TS[materia] || 'asunto'} (expediente ${exp}): ${T[k] || T.nota}`;
}
const SIMPLE = { termino: 'vence un plazo que ya estamos atendiendo', oficio: 'recogeremos documentos oficiales en el juzgado', acuerdo: 'esperamos la respuesta del juez', audiencia: 'tienes audiencia con el juez', diligencia: 'un funcionario del juzgado hará una visita oficial', baja: 'fecha límite del juzgado; ya estamos actuando', promocion: 'presentaremos un escrito para avanzar', nota: 'revisaremos tu expediente' };

const S = { pad, MES, DIA, D, iso, hoy, addD, dd, validDate, inhSet, habil, addBiz, cap, norm, fL, fM, fS, fN, userSugg, validUser, ROLC, h12, ETAPAS, TS, NV, KIND, INTERNOS, TIPOS_GESTION, REINICIA, TIPOS, DOCS, niv, anal0, evTitle, msgFor, SIMPLE };
if (typeof module !== 'undefined' && module.exports) module.exports = S; else root.CJA_S = S;
})(typeof window !== 'undefined' ? window : globalThis);
