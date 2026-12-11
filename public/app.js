'use strict';
/* CJA: interfaz del despacho y portal del cliente. Habla con el servidor por /api. */
const S = window.CJA_S;
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROL = { director: 'Director', abogado: 'Abogado', pasante: 'Pasante', cliente: 'Cliente' };
const STAFF = ['director', 'abogado', 'pasante'], DIRABO = ['director', 'abogado'];
let ME = null, CFG = null, CASES = [], TEAM = [], MINL = 800, calM = null, calSel = null, ctlF = 'all', gTouched = new Set(), UP = null, ALTA = null;
const can = (...r) => !!ME && r.includes(ME.role);
const first = n => String(n || '').replace(/^(lic\.?|licenciad[oa])\s+/i, '').split(' ')[0];

const IC = {
 home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
 users: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M16 4a4 4 0 010 8M22 21c0-3-2-5-4-5.5"/>',
 cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
 alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
 msg: '<path d="M4 4h16v12H8l-4 4z"/>',
 lock: '<rect x="3" y="11" width="18" height="10" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
 gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
 folder: '<path d="M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
 doc: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/>',
 plus: '<path d="M12 5v14M5 12h14"/>',
 search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
 up: '<path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>'
};
const ic = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;
const NAV = [
 ['panel', 'Panel', 'home', STAFF], ['clientes', 'Clientes', 'users', STAFF], ['calendario', 'Calendario', 'cal', STAFF],
 ['control', 'Control y caducidad', 'alert', STAFF], ['mensajes', 'Avisos a clientes', 'msg', STAFF],
 ['equipo', 'Equipo y accesos', 'lock', ['director']], ['ajustes', 'Ajustes', 'gear', ['director']], ['portal', 'Mi asunto', 'home', ['cliente']]
];

const PERM = [
 ['Ver clientes y expedientes', 1, 1, 'Solo asignados', 'Solo el suyo'],
 ['Registrar gestiones y subir acuerdos', 1, 1, 'Solo asignados', 0],
 ['Publicar avisos a clientes', 1, 1, 'Con aprobación', 0],
 ['Dar de alta clientes y expedientes', 1, 1, 0, 0],
 ['Editar expedientes y etapas', 1, 1, 0, 0],
 ['Revisar documentos de clientes', 1, 1, 'Solo asignados', 0],
 ['Subir sus documentos', 1, 1, 1, 'Solo los suyos'],
 ['Dar acceso al portal a un cliente', 1, 1, 0, 0],
 ['Crear cuentas del equipo y restablecer contraseñas', 1, 0, 0, 0],
 ['Cambiar ajustes y ver la bitácora', 1, 0, 0, 0]
];

/* ---------- Servidor ---------- */
async function api(url, { method = 'GET', body, form } = {}) {
 const o = { method, headers: { 'X-CJA': '1' }, credentials: 'same-origin' };
 if (form) o.body = form; else if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
 let r;
 try { r = await fetch(url, o); } catch { throw new Error('No hay conexión con el servidor de CJA.'); }
 let d = null; try { d = await r.json(); } catch { /* sin cuerpo */ }
 if (r.status === 401 && url !== '/api/login') { ME = null; close(); loginView(); throw new Error('Tu sesión terminó. Vuelve a entrar.'); }
 if (!r.ok) throw new Error(d?.error || 'Ocurrió un error.');
 return d;
}

/* ---------- Utilidades de interfaz ---------- */
function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => { e.style.display = 'none'; }, 4200); }
function modal(html, wide) { const m = $('#m'); m.className = 'modal' + (wide ? ' wide' : ''); m.innerHTML = html; $('#ov').classList.add('on'); const f = m.querySelector('input:not([type=checkbox]):not([type=file]),select,textarea'); if (f) f.focus(); }
function close() { $('#ov').classList.remove('on'); $('#m').innerHTML = ''; }
const head = t => `<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">${t}</h2><button class="btn sm" data-act="close">Cerrar</button></div>`;
const pill = lv => `<span class="pill p${lv}">${S.NV[lv]}</span>`;
const barC = lv => ['var(--grn)', 'var(--yel)', 'var(--org)', 'var(--red)'][lv];
const initials = n => String(n).split(' ').filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase();
const val = id => ($('#' + id)?.value ?? '').trim();
const chk = id => !!$('#' + id)?.checked;
const opts = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
const fDT = s => { const [d, h] = String(s).split(' '); return `${S.fN(d)}${h ? ' · ' + S.h12(h.slice(0, 5)) : ''}`; };
const stageMap = st => Object.fromEntries((st || []).map(s => [s.etapa, s.fecha]));
const radFields = (c = {}) => `<div class="row"><div class="f"><label for="xN">Número de expediente</label><input id="xN" type="number" inputmode="numeric" min="1" max="999999" value="${esc(c.exp_numero ?? '')}" placeholder="1245"></div><div class="f"><label for="xY">Año del expediente</label><input id="xY" type="number" inputmode="numeric" min="1990" max="${S.hoy().slice(0, 4)}" value="${esc(c.exp_anio ?? '')}" placeholder="${S.hoy().slice(0, 4)}"></div></div><label for="xJ">Juzgado</label><input id="xJ" type="text" value="${esc(c.juzgado && c.juzgado !== 'Por turnar' ? c.juzgado : '')}" placeholder="Juzgado 3° de lo Civil, Guadalajara">`;
const caseMin = (c = {}) => `<label for="xR">El cliente es</label><select id="xR">${opts(Object.entries(S.ROLC), c.rol_cliente || 'actor')}</select>
 <label for="xC">Contraparte (nombre completo)</label><input id="xC" type="text" autocomplete="off" value="${esc(c.contraparte || '')}"><div id="aK"></div>
 <label for="xI">Fecha de inicio (presentación de la demanda o contratación)</label><input id="xI" type="date" max="${S.hoy()}" value="${esc(c.fecha_inicio || S.hoy())}">
 <label class="chk"><input type="checkbox" id="xRad"${c.exp_numero ? ' checked' : ''}> Ya está radicado en un juzgado (tiene número de expediente)</label><div id="xRw"${c.exp_numero ? '' : ' hidden'}>${radFields(c)}</div>`;
const caseBody = () => ({ rol_cliente: val('xR'), contraparte: val('xC'), fecha_inicio: val('xI'), radicado: chk('xRad'), exp_numero: val('xN'), exp_anio: val('xY'), juzgado: val('xJ') });
function waLink(phone, text) { let d = String(phone || '').replace(/\D/g, ''); if (d.length === 10) d = '52' + d; return d.length >= 11 ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : null; }
const avisoFull = a => a.texto + (a.comentario ? `\n\nComentario de tu abogado: ${a.comentario}` : '');
function cadTxt(c) {
 if (!c.rule) return 'Sin cómputo de caducidad en esta materia.';
 return c.rest > 0 ? `Caducidad: faltan ${c.rest} días (límite ${S.fM(c.limite)}).` : `Caducidad: el plazo se cumplió el ${S.fM(c.limite)}. Revisar de inmediato.`;
}
function tl(materia, et, simple, big, stages) {
 const E = S.ETAPAS[materia] || [], f = stageMap(stages);
 return `<div class="tl${big ? ' big' : ''}" role="list">${E.map((x, i) => `<div role="listitem" class="st ${i < et ? 'done' : i === et ? 'cur' : ''}"><span class="dot">${i < et ? '✓' : i + 1}</span>${esc(simple ? x[1] : x[0])}${f[i] && i <= et ? `<span class="sd">${S.fN(f[i])}</span>` : ''}</div>`).join('')}</div>`;
}
function evItem(e, withBtn = true) {
 const k = S.KIND[e.kind] || S.KIND.nota, d = S.D(e.fecha);
 const btn = !withBtn ? '' : e.id && !e.hecho ? `<button class="btn sm" data-act="evHecho" data-id="${e.id}">Hecho</button>` : e.hecho ? '<span class="pill p0">Hecho</span>' : '';
 return `<div class="item"><div class="date"><b>${d.getDate()}</b><span>${S.MES[d.getMonth()].slice(0, 3)}</span></div><div><a href="#cliente-${e.client_id}"><b>${esc(e.texto)}</b></a><div class="muted sm"><span style="color:${k[1]}">●</span> ${k[0]} · ${esc(e.client)} · Exp. ${esc(e.exp)}${e.hora ? ' · ' + S.h12(e.hora) : ''}</div></div>${btn}</div>`;
}
const prioItem = c => `<a class="prio" href="#cliente-${c.client_id}"><div><b>${esc(c.client)}</b><div class="muted sm">Exp. ${esc(c.exp)} · ${c.materia} · ${c.sm} días sin movimiento</div></div>${pill(c.lv)}${c.rule ? `<div class="bar"><i style="width:${Math.min(100, c.sm / c.rule * 100)}%;background:${barC(c.lv)}"></i></div>` : ''}<div class="muted sm" style="grid-column:1/-1">${cadTxt(c)}</div></a>`;
const docState = d => d.estado === 'aceptado' ? '<span class="pill p0">Aceptado</span>' : d.estado === 'ilegible' ? '<span class="pill p3">No se lee</span>' : '<span class="pill p1">En revisión</span>';
async function loadTeam() { if (!TEAM.length) TEAM = await api('/api/team'); return TEAM; }
async function loadCfg() { if (!CFG) CFG = await api('/api/settings'); MINL = CFG.min_lado || 800; return CFG; }

/* ---------- Acceso ---------- */
function loginView(msg) {
 $('#root').innerHTML = `<div class="login"><form class="lbox" id="loginF" novalidate>
 <div class="logo"><img src="/logo.svg" alt="Corporación Jurídica Activa"><span class="tag">CJA · Control jurídico del despacho</span></div>
 <h1>Inicia sesión</h1><p class="muted sm" style="margin:0">Para el equipo del despacho y para clientes.</p>
 <label for="le">Usuario o correo</label><input id="le" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required>
 <label for="lp">Contraseña</label><input id="lp" type="password" autocomplete="current-password" required>
 <p class="err" id="lerr">${esc(msg || '')}</p><button class="btn pri" type="submit">Entrar</button>
 <p class="muted sm" style="margin:14px 0 0">¿Olvidaste tu contraseña? Pídele al despacho que la restablezca.</p></form></div>`;
 $('#le').focus();
}
function changeView() {
 $('#root').innerHTML = `<div class="login"><form class="lbox" id="pwF" novalidate>
 <div class="logo"><img src="/logo.svg" alt="Corporación Jurídica Activa"><span class="tag">Hola, ${esc(first(ME.name))}</span></div>
 <h1>Crea tu contraseña</h1><p class="muted sm" style="margin:0">Entraste con una contraseña temporal. Elige una propia de al menos 10 caracteres.</p>
 <label for="pa">Contraseña temporal</label><input id="pa" type="password" autocomplete="current-password">
 <label for="pn">Nueva contraseña</label><input id="pn" type="password" autocomplete="new-password" minlength="10">
 <label for="pr">Repite la nueva contraseña</label><input id="pr" type="password" autocomplete="new-password">
 <p class="err" id="perr"></p><button class="btn pri" type="submit">Guardar y entrar</button>
 <button class="btn" type="button" data-act="salir">Salir</button></form></div>`;
 $('#pa').focus();
}
async function changePass(a, n, r, errEl) {
 if (n.length < 10) { errEl.textContent = 'La nueva contraseña debe tener al menos 10 caracteres.'; return false; }
 if (n !== r) { errEl.textContent = 'Las contraseñas nuevas no coinciden.'; return false; }
 await api('/api/password', { method: 'POST', body: { actual: a, nueva: n } });
 return true;
}
function shell() {
 const nav = NAV.filter(n => n[3].includes(ME.role)).map(([k, t, i]) => `<a href="#${k}" data-v="${k}">${ic(i)}<span>${t}</span></a>`).join('');
 $('#root').innerHTML = `<div class="app"><aside><div class="logo"><img src="/logo.svg" alt="Corporación Jurídica Activa"><span class="tag">CJA · Control jurídico del despacho</span></div><nav aria-label="Secciones">${nav}</nav>
 <div class="who"><div class="nm"><b>${esc(ME.name)}</b><br><span>${ROL[ME.role]}${ME.client ? '' : ''}</span></div><div class="row" style="margin-top:10px"><button class="btn sm" data-act="cuenta">Contraseña</button><button class="btn sm" data-act="salir">Salir</button></div></div></aside><main id="main"></main></div>`;
}
async function boot() {
 try { ME = await api('/api/me'); } catch { ME = null; }
 if (!ME) return loginView();
 if (ME.must_change) return changeView();
 if (STAFF.includes(ME.role)) { await loadCfg(); TEAM = []; }
 shell(); go();
}

/* ---------- Vistas del despacho ---------- */
async function vPanel() {
 const d = await api('/api/panel'), T = d.hoy;
 const tareas = d.eventos.filter(e => e.fecha === T);
 return `<h1>Buenos días, ${esc(first(ME.name))}</h1><p class="sub">${S.cap(S.fL(T))}. ${tareas.length ? `Hoy hay ${tareas.length} pendiente${tareas.length > 1 ? 's' : ''} en agenda.` : 'No hay pendientes agendados para hoy.'}</p>
 <div class="kpis">
  <a class="kpi" href="#control"><b>${d.activos}</b><span>Expedientes activos</span></a>
  <a class="kpi${d.terminos ? ' hot' : ''}" href="#calendario"><b>${d.terminos}</b><span>Términos y límites en 7 días</span></a>
  <a class="kpi${d.altas ? ' hot' : ''}" href="#control"><b>${d.altas}</b><span>Prioridad alta o urgente</span></a>
  <a class="kpi" href="#panel"><b>${d.revision.length}</b><span>Documentos de clientes por revisar</span></a>
  <a class="kpi" href="#mensajes"><b>${d.avisosPend}</b><span>Avisos por aprobar</span></a>
 </div>
 <div class="grid g2"><div class="card"><div class="row sp"><h2>Prioridades de seguimiento</h2><a class="lnk" href="#control">Ver todo</a></div>${d.prioridades.length ? d.prioridades.map(prioItem).join('') : '<p class="muted">Aún no hay expedientes.</p>'}</div>
 <div class="card"><div class="row sp"><h2>Próximos 7 días</h2><a class="lnk" href="#calendario">Calendario</a></div><div class="list">${d.eventos.length ? d.eventos.map(e => evItem(e)).join('') : '<p class="muted">Sin fechas próximas.</p>'}</div></div></div>
 <div class="grid g2" style="margin-top:18px"><div class="card"><h2>Documentos de clientes por revisar</h2><div class="list">${d.revision.length ? d.revision.map(x => `<div class="item"><div><a href="/api/documents/${x.id}/file" target="_blank" rel="noopener"><b>${esc(x.nombre)}</b></a><div class="muted sm">${esc(x.client)} · ${fDT(x.created_at)}</div></div><a class="btn sm" href="#cliente-${x.client_id}">Revisar</a></div>`).join('') : '<p class="muted">No hay documentos pendientes de revisión.</p>'}</div></div>
 <div class="card"><h2>Actividad reciente</h2><div class="list">${d.actividad.length ? d.actividad.map(a => `<div class="item"><div><a href="#cliente-${a.client_id}"><b>${esc(a.tipo)}</b> · ${esc(a.client)}</a><div class="muted sm">Exp. ${esc(a.exp)} · ${S.fN(a.fecha)} · ${esc(a.autor || '')}</div><div class="sm">${esc(a.texto.slice(0, 160))}${a.texto.length > 160 ? '…' : ''}</div></div></div>`).join('') : '<p class="muted">Sin actividad.</p>'}</div></div></div>`;
}

async function vClientes() {
 const cl = await api('/api/clients');
 return `<div class="row sp"><div><h1>Clientes</h1><p class="sub">${cl.length} cliente${cl.length === 1 ? '' : 's'}. Cada uno tiene su carpeta con expedientes y documentos.</p></div>
 ${can(...DIRABO) ? `<button class="btn pri" data-act="altaNew">${ic('plus', 18)} Nuevo cliente</button>` : ''}</div>
 <label class="srch" style="max-width:420px;margin-bottom:18px">${ic('search', 18)}<input id="cq" type="search" placeholder="Buscar por nombre o expediente" aria-label="Buscar cliente"></label>
 <div class="grid g3" id="cl">${cl.map(c => {
  const lv = Math.max(0, ...c.cases.map(x => x.lv));
  return `<a class="card" href="#cliente-${c.id}" data-n="${esc(S.norm(c.name + ' ' + c.cases.map(x => x.exp).join(' ')))}" style="text-decoration:none"><div class="row"><span class="av">${esc(initials(c.name))}</span><div class="f"><b>${esc(c.name)}</b><div class="muted sm">${c.cases.map(x => `Exp. ${esc(x.exp)} · ${x.materia}`).join('<br>') || 'Sin expediente'}</div></div></div>
  <div class="row" style="margin-top:12px">${c.cases.length ? pill(lv) : ''}${c.pendientes ? `<span class="pill p1">${c.pendientes} doc. pendiente${c.pendientes > 1 ? 's' : ''}</span>` : ''}${c.revision ? `<span class="pill">${c.revision} por revisar</span>` : ''}</div></a>`;
 }).join('') || '<p class="muted">Aún no hay clientes. Da de alta el primero.</p>'}</div>`;
}

async function vCliente(id) {
 const d = await api('/api/clients/' + id), cl = d.client;
 CASES = await api('/api/cases');
 const folders = {};
 d.documents.forEach(x => { (folders[x.carpeta] = folders[x.carpeta] || []).push(x); });
 const acc = d.accesos.length ? d.accesos.map(a => `<span class="pill ${a.active ? 'p0' : 'p3'}">Portal: usuario ${esc(a.username)}${a.must_change ? ' (sin estrenar)' : ''}</span>`).join(' ') : '<span class="pill">Sin acceso al portal</span>';
 return `<a class="lnk" href="#clientes">← Clientes</a>
 <div class="row sp" style="margin-top:10px"><div><h1>${esc(cl.name)}</h1><p class="sub" style="margin-bottom:10px">${esc(cl.phone || 'Sin teléfono')} · ${esc(cl.email || 'Sin correo')} · ${cl.privacy_ok ? 'Aviso de privacidad firmado' : '<span style="color:var(--yel)">Falta aviso de privacidad</span>'}</p><div class="row">${acc}</div></div>
 <div class="row">${d.cases.length ? `<button class="btn pri" data-act="gNew" data-id="${d.cases[0].id}">${ic('plus', 18)} Registrar gestión</button>` : ''}
 <button class="btn" data-act="upStaff" data-id="${cl.id}">${ic('up', 18)} Subir documento</button>
 <button class="btn" data-act="reqNew" data-id="${cl.id}">Pedir documento</button>
 ${can(...DIRABO) ? `<button class="btn" data-act="caseNew" data-id="${cl.id}">${ic('plus', 18)} Otro expediente</button><button class="btn" data-act="cliEdit" data-id="${cl.id}">Editar datos</button>${d.accesos.length ? '' : `<button class="btn" data-act="accNew" data-id="${cl.id}">Dar acceso al portal</button>`}` : ''}</div></div>
 ${d.cases.map(c => caseBlock(c, cl)).join('')}
 <div class="card" style="margin-top:18px"><h2>Documentos</h2>
 ${d.requests.length ? `<div class="warn">Pendientes de que el cliente los suba: ${d.requests.map(r => `<b>${esc(r.nombre)}</b>${r.nota ? ` (${esc(r.nota)})` : ''}`).join(', ')}.</div>` : ''}
 ${Object.keys(folders).length ? Object.entries(folders).map(([f, docs]) => `<details class="fd" open><summary>${ic('folder')} ${esc(f)} <span class="muted sm">(${docs.length})</span></summary><div class="files">${docs.map(x => `<div class="file">${ic('doc', 18)}<a href="/api/documents/${x.id}/file" target="_blank" rel="noopener">${esc(x.nombre)}</a><span class="muted sm">${fDT(x.created_at)} · ${esc(x.subido_por || '')}</span>${docState(x)}${x.estado === 'ilegible' ? `<span class="muted sm">${esc(x.motivo)}</span>` : ''}${x.estado === 'en_revision' ? `<button class="btn sm" data-act="docOk" data-id="${x.id}">Se lee bien</button><button class="btn sm bad" data-act="docBad" data-id="${x.id}">No se lee</button>` : ''}</div>`).join('')}</div></details>`).join('') : '<p class="muted" style="margin-top:12px">Aún no hay documentos.</p>'}</div>`;
}
function caseBlock(c, cl) {
 const E = S.ETAPAS[c.materia], T = S.hoy();
 const prox = c.events.filter(e => e.fecha >= T && !e.hecho);
 const faltan = [!c.exp_numero && 'número y año de expediente', (!c.juzgado || c.juzgado === 'Por turnar') && 'juzgado', !c.contraparte && c.rol_cliente !== 'promovente' && 'contraparte', !c.abogado_id && 'abogado responsable', !c.fecha_inicio && 'fecha de inicio'].filter(Boolean);
 return `<div class="card" style="margin-top:18px"><div class="row sp"><div><h2 style="margin-bottom:4px">Exp. ${esc(c.exp)} · ${c.materia}</h2><div class="muted sm">${esc(c.via)} · ${esc(c.juzgado)}</div><div class="muted sm">Cliente: ${esc(S.ROLC[c.rol_cliente] || c.rol_cliente)} · Contraparte: ${esc(c.contraparte || 'Sin registrar')} · Inicio: ${c.fecha_inicio ? S.fN(c.fecha_inicio) : 'Sin fecha'}</div><div class="muted sm">Abogado: ${esc(c.abogado || 'Sin asignar')} · Pasante: ${esc(c.pasante || 'Sin asignar')}</div></div>
 <div class="row">${pill(c.lv)}<button class="btn sm" data-act="resIA" data-id="${c.id}">Resumir con IA</button>${can(...DIRABO) ? `<button class="btn sm" data-act="caseEdit" data-id="${c.id}">Editar expediente</button>` : ''}<button class="btn sm" data-act="evNew" data-id="${c.id}">Agendar fecha</button></div></div>
 ${faltan.length ? `<div class="warn">Faltan datos mínimos del expediente: ${faltan.join(', ')}.</div>` : ''}
 ${tl(c.materia, c.etapa, false, false, c.stages)}
 <p class="muted sm" style="margin:4px 0 0">Etapa ${c.etapa + 1} de ${E.length}: ${esc(E[c.etapa][0])}. Último movimiento: ${S.fN(c.ult_mov)} (${c.sm} días). ${cadTxt(c)}</p>
 <details class="fd" style="margin-top:12px"><summary>${ic('cal')} Cronología del expediente <span class="muted sm">(${c.crono.length} fechas)</span></summary>
 <div class="scroll" style="margin-top:6px"><table class="tbl stack"><thead><tr><th>Año</th><th>Mes</th><th>Día</th><th>Tipo</th><th>Qué pasó</th></tr></thead><tbody>${c.crono.map(r => `<tr${r.fecha > T ? ' class="fut"' : ''}><td data-l="Año">${r.anio}</td><td data-l="Mes">${S.pad(r.mes)}</td><td data-l="Día">${S.pad(r.dia)}${r.hora ? ` <span class="muted">${S.h12(r.hora)}</span>` : ''}</td><td data-l="Tipo">${esc(r.tipo)}</td><td data-l="Qué pasó">${esc(r.texto.length > 180 ? r.texto.slice(0, 180) + '…' : r.texto)}</td></tr>`).join('')}</tbody></table></div>
 <a class="btn sm" style="margin-top:10px" href="/api/cases/${c.id}/cronologia.csv">Descargar cronología (Excel, CSV)</a></details>
 <div class="grid g2" style="margin-top:14px"><div><h3>Movimientos</h3><div class="list">${c.movs.length ? c.movs.map(m => `<div class="item"><div><b>${esc(m.tipo)}</b> <span class="muted sm">· ${S.fN(m.fecha)} · ${esc(m.autor || '')}</span><div class="sm" style="white-space:pre-wrap">${esc(m.texto)}</div>${m.document_id ? `<a class="lnk" href="/api/documents/${m.document_id}/file" target="_blank" rel="noopener">${ic('doc', 16)} ${esc(m.doc_nombre || 'Ver documento')}</a>` : ''}</div></div>`).join('') : '<p class="muted">Sin movimientos.</p>'}</div></div>
 <div><h3>Próximas fechas</h3><div class="list">${prox.length ? prox.map(e => evItem({ ...e, client: cl.name, client_id: cl.id, exp: c.exp })).join('') : '<p class="muted sm">Nada agendado.</p>'}</div>
 <h3>Avisos al cliente</h3><div class="list">${c.avisos.length ? c.avisos.slice(0, 5).map(a => `<div class="item"><div><span class="muted sm">${fDT(a.created_at)} · ${esc(a.autor || '')} · ${a.estado === 'pendiente' ? '<span style="color:var(--yel)">por aprobar</span>' : 'publicado'}</span><div class="bub">${esc(a.texto)}</div>${a.comentario ? `<div class="com">${esc(a.comentario)}</div>` : ''}</div></div>`).join('') : '<p class="muted sm">Sin avisos.</p>'}</div></div></div></div>`;
}

async function vCal() {
 const T = S.hoy(); calM = calM || T.slice(0, 7); calSel = calSel || T;
 const f1 = calM + '-01', start = S.addD(f1, -((S.D(f1).getDay() + 6) % 7)), end = S.addD(start, 41);
 const [evs, cs] = await Promise.all([api(`/api/events?from=${start}&to=${S.addD(end, 14)}`), api('/api/cases')]);
 CASES = cs;
 const inh = S.inhSet(CFG.inhabiles), md = S.D(f1), by = {};
 evs.forEach(e => { (by[e.fecha] = by[e.fecha] || []).push(e); });
 let cells = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(x => `<div class="h">${x}</div>`).join('');
 for (let i = 0; i < 42; i++) {
  const d = S.addD(start, i), e = by[d] || [], x = S.D(d);
  cells += `<button class="d${x.getMonth() !== md.getMonth() ? ' out' : ''}${!S.habil(d, inh) ? ' inh' : ''}${d === T ? ' today' : ''}${d === calSel ? ' sel' : ''}" data-act="calDay" data-d="${d}" aria-label="${S.fL(d)}, ${e.length} fechas"><span class="n">${x.getDate()}</span>${e.slice(0, 3).map(v => { const k = S.KIND[v.kind] || S.KIND.nota; return `<span class="ev" style="border-color:${k[1]};color:${k[1]}"><span style="color:var(--ink)">${esc(v.texto)}</span></span>`; }).join('')}${e.length > 3 ? `<span class="muted sm">+${e.length - 3} más</span>` : ''}</button>`;
 }
 const day = by[calSel] || [];
 return `<div class="row sp"><div><h1>Calendario</h1><p class="sub">Términos, oficios, acuerdos, audiencias y límites de caducidad. Lo que registran los litigantes se agenda aquí.</p></div>
 <div class="row"><button class="btn" data-act="calMov" data-n="-1" aria-label="Mes anterior">‹</button><b style="min-width:150px;text-align:center">${S.cap(S.MES[md.getMonth()])} ${md.getFullYear()}</b><button class="btn" data-act="calMov" data-n="1" aria-label="Mes siguiente">›</button><button class="btn" data-act="calHoy">Hoy</button><button class="btn pri" data-act="evNew">${ic('plus', 18)} Agendar</button></div></div>
 <div class="grid calg"><div class="scroll"><div class="cal">${cells}</div></div>
 <div class="grid" style="align-content:start"><div class="card"><h2>${S.cap(S.fL(calSel))}</h2><div class="list">${day.length ? day.map(e => evItem(e)).join('') : `<p class="muted">${S.habil(calSel, inh) ? 'Sin fechas.' : 'Día inhábil.'}</p>`}</div></div>
 <div class="card"><h2>Resumen de las 9 a. m.</h2><p class="muted sm" style="margin-top:-6px">Agenda del día seleccionado para el equipo del despacho.</p><div class="bub" id="res">${esc(resumen(calSel, evs, cs, inh))}</div>
 <div class="row" style="margin-top:12px"><button class="btn sm" data-act="copyRes">Copiar</button>${CFG.whatsapp ? `<a class="btn sm pri" target="_blank" rel="noopener" href="${esc(waLink(CFG.whatsapp, resumen(calSel, evs, cs, inh)) || '#')}">Abrir en WhatsApp</a>` : `<span class="muted sm">${can('director') ? 'Agrega el WhatsApp del despacho en Ajustes.' : 'El director debe registrar el WhatsApp del despacho.'}</span>`}</div>
 <p class="muted sm">El envío automático de lunes a viernes a las 9 a. m. va a los números individuales de Ajustes (WhatsApp Business no envía a grupos) y requiere la API oficial configurada en Vercel.</p></div></div></div>`;
}
function resumen(d, evs, cs, inh) {
 const hoy = evs.filter(e => e.fecha === d && !e.hecho), lim = S.addBiz(d, 5, inh);
 const prox = evs.filter(e => e.fecha > d && e.fecha <= lim && ['termino', 'caducidad', 'baja', 'audiencia'].includes(e.kind) && !e.hecho);
 const urg = cs.filter(c => c.lv === 3), line = e => `• ${e.hora ? S.h12(e.hora) + ' · ' : ''}${(S.KIND[e.kind] || S.KIND.nota)[0]} · ${e.client} (Exp. ${e.exp}): ${e.texto}`;
 return `*CJA · Agenda del ${S.fL(d)}*\n\nHoy:\n${hoy.length ? hoy.map(line).join('\n') : '• Sin pendientes agendados.'}\n\nPróximos términos y audiencias (5 días hábiles):\n${prox.length ? prox.map(e => `• ${S.fN(e.fecha)} · ${(S.KIND[e.kind] || S.KIND.nota)[0]} · ${e.client} (Exp. ${e.exp}): ${e.texto}`).join('\n') : '• Ninguno.'}\n\nExpedientes urgentes por falta de movimiento: ${urg.length}${urg.length ? '\n' + urg.map(c => `• ${c.client} (Exp. ${c.exp}): ${c.sm} días sin movimiento`).join('\n') : ''}`;
}

async function vControl() {
 const cs = await api('/api/cases'); CASES = cs;
 const n = lv => cs.filter(c => c.lv === lv).length;
 const list = cs.filter(c => ctlF === 'all' || c.lv === +ctlF).sort((a, b) => b.lv - a.lv || b.sm - a.sm);
 const chip = (k, t) => `<button class="chip${ctlF === k ? ' on' : ''}" data-act="ctlF" data-k="${k}">${t}</button>`;
 return `<h1>Control y caducidad</h1><p class="sub">Días sin movimiento procesal y cómputo de caducidad. Media desde ${CFG.media} días, alta desde ${CFG.alta}, urgente cuando faltan ${CFG.urg} días o menos para la caducidad.</p>
 <div class="row" style="margin-bottom:16px">${chip('all', `Todos (${cs.length})`)}${chip('3', `Urgente (${n(3)})`)}${chip('2', `Alta (${n(2)})`)}${chip('1', `Media (${n(1)})`)}${chip('0', `Al día (${n(0)})`)}</div>
 <div class="card scroll"><table class="tbl stack"><thead><tr><th>Cliente</th><th>Expediente</th><th>Etapa</th><th>Sin movimiento</th><th>Caducidad</th><th>Prioridad</th></tr></thead><tbody>
 ${list.map(c => `<tr class="click" data-act="goCli" data-id="${c.client_id}"><td data-l="Cliente"><b>${esc(c.client)}</b><br><span class="muted">${esc(c.abogado || 'Sin abogado')}</span></td><td data-l="Expediente">${esc(c.exp)}<br><span class="muted">${c.materia}</span></td><td data-l="Etapa">${esc(S.ETAPAS[c.materia][c.etapa][0])}</td><td data-l="Sin movimiento"><div class="mb"><i style="width:${c.rule ? Math.min(100, c.sm / c.rule * 100) : Math.min(100, c.sm / CFG.alta * 100)}%;background:${barC(c.lv)}"></i></div>${c.sm} días</td><td data-l="Caducidad">${c.rule ? (c.rest > 0 ? `${c.rest} días<br><span class="muted">${S.fN(c.limite)}</span>` : '<b style="color:var(--red)">Vencida</b>') : '<span class="muted">No aplica</span>'}</td><td data-l="Prioridad">${pill(c.lv)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nada en este filtro.</td></tr>'}
 </tbody></table></div>`;
}

async function vMens() {
 const [av, notif] = await Promise.all([api('/api/avisos'), api('/api/notificaciones').catch(() => [])]), pend = av.filter(a => a.estado === 'pendiente');
 const EST = { pendiente: 'En cola', enviando: 'Enviando', enviada: 'Enviada', error: 'Error, se reintentará', sin_proveedor: 'Sin proveedor configurado' };
 const cola = notif.length ? `<h2 style="margin-top:24px">Envíos automáticos recientes</h2><div class="card scroll"><table class="tbl stack"><thead><tr><th>Fecha</th><th>Canal</th><th>Destinatario</th><th>Cliente</th><th>Estado</th></tr></thead><tbody>${notif.slice(0, 30).map(n => `<tr><td data-l="Fecha">${fDT(n.created_at)}</td><td data-l="Canal">${n.tipo === 'resumen' ? 'Resumen · ' : ''}${n.canal === 'whatsapp' ? 'WhatsApp' : 'Correo'}</td><td data-l="Destinatario">${esc(n.destinatario)}</td><td data-l="Cliente">${esc(n.client || 'Equipo del despacho')}${n.exp ? ` · Exp. ${esc(n.exp)}` : ''}</td><td data-l="Estado">${EST[n.estado] || n.estado}${n.intentos ? ` · ${n.intentos} intento${n.intentos > 1 ? 's' : ''}` : ''}${n.ultimo_error ? `<br><span class="muted sm">${esc(n.ultimo_error)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '';
 const item = a => {
  const wa = a.estado === 'publicado' ? waLink(a.phone, avisoFull(a)) : null;
  return `<div class="card"><div class="row sp"><div><b>${esc(a.client)}</b>${a.exp ? ` · Exp. ${esc(a.exp)}` : ''}<div class="muted sm">${fDT(a.created_at)} · Escribió ${esc(a.autor || 'CJA')}${a.aprobo ? ` · Aprobó ${esc(a.aprobo)}` : ''}</div></div>${a.estado === 'pendiente' ? '<span class="pill p1">Por aprobar</span>' : a.whatsapp_abierto ? '<span class="pill p0">WhatsApp abierto manualmente</span>' : '<span class="pill">Publicado en portal</span>'}</div>
  <div class="bub" style="margin-top:12px">${esc(a.texto)}</div>${a.comentario ? `<div class="com"><b>Comentario del abogado:</b> ${esc(a.comentario)}</div>` : ''}
  <div class="row" style="margin-top:12px">${a.estado === 'pendiente' && can(...DIRABO) ? `<button class="btn sm pri" data-act="avOk" data-id="${a.id}">Aprobar y publicar</button>` : ''}${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener" data-act="waMark" data-id="${a.id}">Enviar por WhatsApp</a>` : a.estado === 'publicado' ? '<span class="muted sm">Sin WhatsApp registrado</span>' : ''}</div></div>`;
 };
 return `<h1>Avisos a clientes</h1><p class="sub">Cada aviso aparece en el portal del cliente. Los avisos que escriben los pasantes esperan la aprobación de un abogado o del director.</p>
 ${pend.length ? `<h2>Por aprobar (${pend.length})</h2><div class="grid" style="margin-bottom:24px">${pend.map(item).join('')}</div>` : ''}
 <h2>Publicados</h2><div class="grid">${av.filter(a => a.estado === 'publicado').map(item).join('') || '<p class="muted">Aún no hay avisos.</p>'}</div>${cola}`;
}

async function vEquipo() {
 const [us, log] = await Promise.all([api('/api/users'), api('/api/audit')]);
 return `<div class="row sp"><div><h1>Equipo y accesos</h1><p class="sub">Cada persona entra con su correo y contraseña. Lo que ve depende de su rol: el director ve todo; el abogado sus asuntos y los del despacho; el pasante solo los expedientes asignados; el cliente solo su asunto.</p></div><button class="btn pri" data-act="userNew">${ic('plus', 18)} Nueva cuenta</button></div>
 <div class="card scroll"><table class="tbl stack"><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Estado</th><th></th></tr></thead><tbody>
 ${us.map(u => `<tr><td data-l="Nombre"><b>${esc(u.name)}</b>${u.client ? `<br><span class="muted">${esc(u.client)}</span>` : ''}</td><td data-l="Usuario"><b>${esc(u.username)}</b>${u.email ? `<br><span class="muted">${esc(u.email)}</span>` : ''}</td><td data-l="Rol">${ROL[u.role]}</td><td data-l="Estado">${u.active ? (u.must_change ? '<span class="pill p1">Contraseña temporal</span>' : '<span class="pill p0">Activa</span>') : '<span class="pill p3">Desactivada</span>'}</td>
 <td data-l=""><div class="row"><button class="btn sm" data-act="userReset" data-id="${u.id}">Restablecer contraseña</button>${u.id !== ME.id ? `<button class="btn sm${u.active ? ' bad' : ''}" data-act="userAct" data-id="${u.id}" data-on="${u.active ? 0 : 1}">${u.active ? 'Desactivar' : 'Activar'}</button>` : ''}</div></td></tr>`).join('')}
 </tbody></table></div>
 <div class="card" style="margin-top:18px"><h2>Qué puede hacer cada rol</h2><div class="scroll"><table class="tbl stack"><thead><tr><th>Permiso</th><th>Director</th><th>Abogado</th><th>Pasante</th><th>Cliente</th></tr></thead><tbody>${PERM.map(([p, ...v]) => `<tr><td data-l="Permiso">${p}</td>${v.map((x, i) => `<td data-l="${['Director', 'Abogado', 'Pasante', 'Cliente'][i]}">${x === 1 ? '<span class="pill p0">Sí</span>' : x === 0 ? '<span class="muted">No</span>' : `<span class="pill p1">${x}</span>`}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="muted sm">El servidor revisa estos permisos en cada solicitud. Un cliente solo puede ver su propio asunto y sus documentos; nunca los de otro cliente.</p></div>
 <div class="card" style="margin-top:18px"><h2>Bitácora de accesos y cambios</h2><div class="scroll"><table class="tbl"><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>${log.slice(0, 60).map(a => `<tr><td>${fDT(a.created_at)}</td><td>${esc(a.name || '—')}</td><td>${esc(a.accion.replace(/_/g, ' '))}</td><td class="muted">${esc(a.detalle)}</td></tr>`).join('')}</tbody></table></div></div>`;
}

async function vAjustes() {
 CFG = await api('/api/settings');
 const n = (id, t, v, help) => `<div class="f"><label for="${id}">${t}</label><input id="${id}" type="number" min="0" max="3650" value="${v}">${help ? `<div class="muted sm" style="margin-top:4px">${help}</div>` : ''}</div>`;
 return `<h1>Ajustes</h1><p class="sub">Reglas de cómputo del despacho. Confirma estos valores con el código procesal aplicable y el calendario oficial del Poder Judicial de Jalisco antes de usarlos con asuntos reales.</p>
 <div class="grid g2"><div class="card"><h2>Caducidad (días naturales sin promoción)</h2><div class="row">${n('sCc', 'Civil', CFG.cad_civil)}${n('sCm', 'Mercantil', CFG.cad_mercantil, 'Art. 1076 Código de Comercio')}${n('sCf', 'Familiar', CFG.cad_familiar, '0 = no se computa')}</div>
 <h2 style="margin-top:22px">Prioridad de seguimiento</h2><div class="row">${n('sMe', 'Media desde (días sin movimiento)', CFG.media)}${n('sAl', 'Alta desde', CFG.alta)}${n('sUr', 'Urgente si faltan para caducar', CFG.urg)}</div></div>
 <div class="card"><h2>Días inhábiles</h2><p class="muted sm" style="margin-top:-6px">Una fecha por línea (AAAA-MM-DD). Los sábados y domingos ya se descuentan.</p><textarea id="sIn" rows="7">${esc(CFG.inhabiles)}</textarea>
 <h2 style="margin-top:22px">Documentos y WhatsApp</h2><div class="row">${n('sMl', 'Tamaño mínimo de fotos (píxeles del lado corto)', CFG.min_lado)}<div class="f"><label for="sWa">WhatsApp del despacho (10 dígitos)</label><input id="sWa" type="text" inputmode="tel" value="${esc(CFG.whatsapp)}"></div></div>
 <div class="f" style="margin-top:14px"><label for="sRes">Resumen de las 9 a. m. para (WhatsApp individuales, separados por coma)</label><input id="sRes" type="text" inputmode="tel" placeholder="33 1234 5678, 33 8765 4321" value="${esc(CFG.resumen_para || '')}"><div class="muted sm" style="margin-top:4px">De lunes a viernes. WhatsApp Business no envía a grupos: escribe el número de cada persona del equipo.</div></div></div></div>
 <div class="row end"><button class="btn pri" data-act="cfgSave">Guardar ajustes</button></div>`;
}

/* ---------- Portal del cliente ---------- */
async function vPortal() {
 const d = await api('/api/portal'); MINL = d.min_lado || 800;
 const reqs = d.requests.map(r => `<div class="item"><div>${ic('doc')} <b>${esc(r.nombre)}</b>${r.nota ? `<div class="sm" style="color:var(--red)">El que nos enviaste no se leía: ${esc(r.nota)}</div>` : ''}</div><button class="btn sm pri" data-act="upCli" data-id="${r.id}" data-n="${esc(r.nombre)}" data-nota="${esc(r.nota)}">${ic('up', 16)} Subir</button></div>`).join('');
 return `<h1>Hola, ${esc(first(d.client.name))}</h1><p class="sub">Aquí ves cómo va tu asunto, explicado en palabras sencillas. Te avisaremos cada vez que haya un avance.</p>
 ${reqs ? `<div class="card hl" style="margin-bottom:18px"><h2>Documentos que necesitamos</h2><p class="muted sm" style="margin-top:-6px">Súbelos aquí. Revisa que se lean bien: si están borrosos o cortados te pediremos enviarlos otra vez.</p><div class="list">${reqs}</div></div>` : ''}
 ${d.cases.map(c => {
  const E = S.ETAPAS[c.materia], pct = Math.round((c.etapa + 1) / E.length * 100);
  return `<div class="card" style="margin-bottom:18px"><h2 style="margin-bottom:2px">Tu ${S.TS[c.materia]}</h2><div class="muted sm">Expediente ${esc(c.exp)} · ${esc(c.juzgado)} · Te atiende ${esc(c.abogado || 'el despacho')}</div>
  ${tl(c.materia, c.etapa, true, true, c.stages)}
  <div class="row sp"><b>Vas en la etapa ${c.etapa + 1} de ${E.length}: ${esc(E[c.etapa][1])}</b><span class="muted sm">${pct}% del camino</span></div><div class="bar lg"><i style="width:${pct}%;background:var(--acc)"></i></div>
  ${c.proximo ? `<div class="det" style="margin-top:14px"><span class="muted sm">Lo que sigue</span><b>${S.cap(S.fM(c.proximo.fecha))}${c.proximo.hora ? ', ' + S.h12(c.proximo.hora) : ''}: ${esc(S.SIMPLE[c.proximo.kind] || S.SIMPLE.nota)}</b></div>` : ''}
  <h3>Avances</h3><div class="list">${c.avisos.length ? c.avisos.map(a => `<div class="item"><div><span class="muted sm">${fDT(a.created_at)}${a.autor ? ' · ' + esc(a.autor) : ''}</span><div class="bub">${esc(a.texto)}</div>${a.comentario ? `<div class="com"><b>Comentario de tu abogado:</b> ${esc(a.comentario)}</div>` : ''}</div></div>`).join('') : '<p class="muted">Aún no hay avances publicados.</p>'}</div></div>`;
 }).join('') || '<div class="card"><p class="muted">Aún no hay un expediente registrado a tu nombre.</p></div>'}
 ${d.generales.length ? `<div class="card" style="margin-bottom:18px"><h2>Mensajes del despacho</h2><div class="list">${d.generales.map(a => `<div class="item"><div><span class="muted sm">${fDT(a.created_at)}</span><div class="bub">${esc(a.texto)}</div></div></div>`).join('')}</div></div>` : ''}
 <div class="card"><div class="row sp"><h2>Tus documentos</h2><button class="btn sm" data-act="upCli">${ic('up', 16)} Subir otro documento</button></div>
 <div class="list">${d.documents.length ? d.documents.map(x => `<div class="item"><div><a href="/api/documents/${x.id}/file" target="_blank" rel="noopener"><b>${esc(x.nombre)}</b></a><div class="muted sm">Enviado ${fDT(x.created_at)}${x.estado === 'ilegible' ? ` · ${esc(x.motivo)}` : ''}</div></div>${docState(x)}</div>`).join('') : '<p class="muted">Aún no has subido documentos.</p>'}</div></div>
 ${d.whatsapp ? `<p style="margin-top:18px"><a class="btn" href="${esc(waLink(d.whatsapp, 'Hola, tengo una duda sobre mi asunto.'))}" target="_blank" rel="noopener">Escribir al despacho por WhatsApp</a></p>` : ''}`;
}

/* ---------- Registrar gestión ---------- */
async function openG(cid) {
 CASES = await api('/api/cases'); await loadCfg();
 if (!CASES.length) return toast('No tienes expedientes asignados.');
 modal(`${head('Registrar gestión')}<p class="muted sm" style="margin-top:0">Sube el acuerdo escaneado o escribe la nota del juzgado. CJA detecta fechas, horas y plazos para agendarlos y prepara el aviso para el cliente.</p>
 <div class="mg"><div>
 <label for="gC">Expediente</label><select id="gC">${opts(CASES.map(c => [c.id, `${c.client} · Exp. ${c.exp}`]), cid)}</select>
 <label for="gT">Tipo de gestión</label><select id="gT">${opts(S.TIPOS_GESTION.map(t => [t, t]))}</select>
 <label for="gF">Acuerdo o documento escaneado (PDF, JPG o PNG, opcional)</label><input type="file" id="gF" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">
 <label for="gX">Nota o texto del acuerdo</label><textarea id="gX" rows="7" placeholder="Ej.: Se turnó para oficios, pasar a recoger con la Lic. María el miércoles 16 de diciembre de 2026 a partir de las 12 pm"></textarea>
 <div id="gW"></div></div>
 <div><div class="det"><label class="chk"><input type="checkbox" id="gA"> Agendar en el calendario</label>
 <div class="row"><div class="f"><label for="gEF">Fecha</label><input type="date" id="gEF"></div><div class="f"><label for="gEH">Hora</label><input type="time" id="gEH"></div></div>
 <label for="gEK">Tipo de fecha</label><select id="gEK">${opts(Object.entries(S.KIND).filter(([k]) => k !== 'caducidad').map(([k, v]) => [k, v[0]]), 'nota')}</select>
 <label for="gET">Descripción en el calendario</label><input id="gET" type="text"></div>
 <label class="chk"><input type="checkbox" id="gM" checked> Publicar aviso para el cliente</label>
 <div class="row sp"><label for="gMT">Aviso en palabras sencillas</label><button class="btn sm" type="button" data-act="gIA" id="gIA">Redactar con IA</button></div><textarea id="gMT" rows="5"></textarea>
 <p class="muted sm" style="margin-top:4px">La IA solo prepara un borrador desde tu nota; revísalo y edítalo antes de guardar. Nunca se publica ni se envía solo.</p>
 <label for="gMC">Comentario adicional del abogado (opcional)</label><textarea id="gMC" rows="2" placeholder="Ej.: Le llamaremos el lunes para preparar la audiencia."></textarea>
 ${ME.role === 'pasante' ? '<p class="muted sm">Tu aviso quedará pendiente hasta que lo apruebe un abogado o el director.</p>' : ''}</div></div>
 <p class="err" id="gE"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="gSave">Guardar gestión</button></div>`, true);
 gTouched = new Set(); anaG();
}
function anaG() {
 const c = CASES.find(x => x.id === +val('gC')); if (!c) return;
 const T = S.hoy(), txt = val('gX'), tipo = val('gT'), r = S.anal0(txt, T, S.inhSet(CFG.inhabiles));
 const k = r.k || (tipo === 'Promoción presentada' ? 'promocion' : null), f = r.dates[0] || '';
 const set = (id, v) => { if (!gTouched.has(id)) { const e = $('#' + id); if (e.type === 'checkbox') e.checked = v; else e.value = v; } };
 set('gA', !!f); set('gEF', f); set('gEH', r.h); set('gEK', k && k !== 'promocion' ? k : 'nota'); set('gET', f ? S.evTitle(k, r, txt) : '');
 set('gMT', txt || tipo !== 'Nota de seguimiento de juzgado' ? S.msgFor(f ? k : (k === 'promocion' ? k : null), f, r.h, c.client, c.materia, c.exp, tipo, T) : '');
 let h = '';
 if (f) h += `<div class="okb">Fecha detectada: <b>${S.fL(f)}</b>${r.h ? `, ${S.h12(r.h)}` : ''}${k ? ` · ${(S.KIND[k] || S.KIND.nota)[0]}` : ''}.</div>`;
 if (r.calc) h += `<div class="okb">Término de ${r.calc.n} días hábiles: se publica hoy, surte efectos el ${S.fM(r.calc.se)} y vence el <b>${S.fL(r.calc.ve)}</b>. Verifica contra el acuerdo.</div>`;
 h += r.warn.map(w => `<div class="warn bad">${esc(w)}</div>`).join('');
 if (S.REINICIA.includes(tipo)) h += '<p class="muted sm">Este tipo de gestión reinicia el conteo de días sin movimiento y de caducidad.</p>';
 $('#gW').innerHTML = h;
}
async function saveG() {
 const cid = +val('gC'), fd = new FormData(), file = $('#gF').files[0];
 if (!val('gX')) throw new Error('Escribe la nota o el texto del acuerdo.');
 fd.append('tipo', val('gT')); fd.append('texto', val('gX'));
 if (file) { const f2 = await fitFile(file); fd.append('file', f2, f2.name); }
 if (chk('gA')) { if (!val('gEF')) throw new Error('Escribe la fecha que se va a agendar.'); fd.append('ev_agendar', '1'); fd.append('ev_fecha', val('gEF')); fd.append('ev_hora', val('gEH')); fd.append('ev_kind', val('gEK')); fd.append('ev_texto', val('gET') || 'Seguimiento'); }
 if (chk('gM') && val('gMT')) { fd.append('aviso_texto', val('gMT')); fd.append('aviso_comentario', val('gMC')); }
 const r = await api(`/api/cases/${cid}/gestiones`, { method: 'POST', form: fd }), c = CASES.find(x => x.id === cid);
 const ia = r.ia_estatus;
 const iaMsg = ia?.aplicado ? ` La IA actualizó el estatus a ${ia.nombre}.`
  : ia?.propuesta && ia.propuesta.etapa > (c?.etapa ?? -1) ? ` La IA sugiere la etapa ${ia.propuesta.nombre}; revísalo en Editar expediente.` : '';
 const msg = `Gestión guardada${r.agendado ? ` y agendada para el ${S.fM(r.agendado)}` : ''}.${iaMsg}`;
 if (r.aviso === 'publicado') {
  const a = { texto: val('gMT'), comentario: val('gMC') }, wa = waLink(c?.client_phone, avisoFull(a));
  modal(`${head('Gestión guardada')}<p>${msg} El aviso ya aparece en el portal de ${esc(c.client)}.</p><div class="bub">${esc(avisoFull(a))}</div>
  <div class="row end">${wa ? `<a class="btn pri" href="${esc(wa)}" target="_blank" rel="noopener" data-act="waMark" data-id="${r.aviso_id}">Enviar también por WhatsApp</a>` : '<span class="muted sm">El cliente no tiene WhatsApp registrado.</span>'}<button class="btn" data-act="close">Listo</button></div>`);
 } else { close(); toast(r.aviso === 'pendiente' ? msg + ' El aviso espera aprobación.' : msg); }
 go();
}

/* ---------- Documentos ---------- */
/* Cada envío puede pesar hasta 4 MB. Las fotos más pesadas se reducen aquí, en el teléfono o la computadora,
   sin bajar del tamaño mínimo para que se lean; los PDF no se pueden reducir y hay que dividirlos. */
const MAXB = 4 * 1024 * 1024;
const isPdf = f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
const PDF_BIG = 'El PDF pesa más de 4 MB. Divídelo en partes o escanéalo otra vez en blanco y negro, a 200 ppp.';
function loadImg(file) { return new Promise((ok, bad) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('No pudimos abrir la imagen. Vuelve a tomar la foto o súbela en PDF.')); i.src = u; }); }
async function shrink(file, img) {
 const w = img.naturalWidth, h = img.naturalHeight, minNeed = Math.max(MINL, 1200) / Math.min(w, h);
 for (const side of [3200, 2600, 2200, 1800]) {
  const k = Math.min(1, Math.max(side / Math.max(w, h), minNeed)), cv = document.createElement('canvas');
  cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
  for (const qy of [0.88, 0.8, 0.72]) {
   const b = await new Promise(r => cv.toBlob(r, 'image/jpeg', qy));
   if (b && b.size <= MAXB) return new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  }
 }
 throw new Error('No pudimos reducir la foto lo suficiente. Súbela en PDF o tómala con menor resolución.');
}
async function fitFile(file) {
 if (file.size <= MAXB) return file;
 if (isPdf(file)) throw new Error(PDF_BIG);
 return shrink(file, await loadImg(file));
}
function openUp(o) {
 UP = { ...o, ok: false };
 const tips = `<div class="tips"><b>Para que podamos leerlo:</b><ul><li>Toma la foto con buena luz, de frente, sin sombras ni reflejos.</li><li>Que se vea el documento completo, con sus cuatro esquinas.</li><li>Antes de enviarla, haz zoom y revisa que las letras se lean.</li><li>Si tiene varias hojas o dos caras, de preferencia súbelo en un solo PDF.</li><li>Formatos: PDF, JPG o PNG. Los PDF, hasta 4 MB; las fotos más pesadas se reducen solas al enviarlas.</li></ul></div>`;
 modal(`${head(o.nombre ? 'Subir: ' + esc(o.nombre) : 'Subir documento')}
 ${o.nota ? `<div class="warn bad">El documento anterior no se leía: ${esc(o.nota)}. Por favor envíalo otra vez.</div>` : ''}
 ${o.nombre ? '' : `<label for="uN">¿Qué documento es?</label><input id="uN" type="text" list="uL" placeholder="Ej.: Acta de nacimiento"><datalist id="uL">${[...new Set(Object.values(S.DOCS).flat())].map(x => `<option value="${esc(x)}">`).join('')}</datalist>`}
 ${o.cases?.length ? `<label for="uC">Guardar en</label><select id="uC">${opts([['', 'Documentación personal'], ...o.cases.map(c => [c.id, `Expediente ${c.exp} · Documentos del cliente`])])}</select>` : ''}
 ${tips}<label for="uF">Archivo</label><input type="file" id="uF" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"><div id="uP"></div>
 <label class="chk"><input type="checkbox" id="uK"> Revisé que el documento se ve completo y que las letras se leen claramente.</label>
 <p class="err" id="uE"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="upSave" id="uS" disabled>Enviar documento</button></div>`);
}
function upState() { const b = $('#uS'); if (b) b.disabled = !(UP?.ok && chk('uK')); }
function upFile() {
 const f = $('#uF').files[0], P = $('#uP'); UP.ok = false; UP.file = null; P.innerHTML = ''; $('#uE').textContent = '';
 if (!f) return upState();
 const okType = /\.(pdf|jpe?g|png)$/i.test(f.name) || ['application/pdf', 'image/jpeg', 'image/png'].includes(f.type);
 if (!okType) { P.innerHTML = '<div class="warn bad">Ese formato no se acepta. Sube un PDF, JPG o PNG.</div>'; return upState(); }
 if (isPdf(f)) {
  if (f.size > MAXB) { P.innerHTML = `<div class="warn bad">${PDF_BIG}</div>`; return upState(); }
  P.innerHTML = `<div class="okb">PDF listo: ${esc(f.name)} (${(f.size / 1048576).toFixed(1)} MB). Ábrelo antes de enviarlo y revisa que todas las hojas se lean.</div>`; UP.ok = true; UP.file = f; return upState();
 }
 loadImg(f).then(async img => {
  const w = img.naturalWidth, h = img.naturalHeight, small = Math.min(w, h) < MINL;
  let out = f, nota = '';
  if (!small && f.size > MAXB) { out = await shrink(f, img); nota = `<p class="sm">La foto pesaba ${(f.size / 1048576).toFixed(1)} MB; se enviará reducida a ${(out.size / 1048576).toFixed(1)} MB, conservando la nitidez para leerla.</p>`; }
  if ($('#uF')?.files[0] !== f) return;
  P.innerHTML = `<div class="prev"><img src="${img.src}" alt="Vista previa del documento"><div>${small ? `<div class="warn bad" style="margin-top:0">La foto es muy pequeña (${w} × ${h} píxeles) y no se alcanzaría a leer. Tómala otra vez más de cerca o súbela en PDF.</div>` : `<div class="okb" style="margin-top:0">Tamaño adecuado (${w} × ${h} píxeles).</div><p class="sm">Revisa en la vista previa que no esté borrosa, cortada ni con reflejos.</p>${nota}`}</div></div>`;
  UP.ok = !small; UP.file = small ? null : out; upState();
 }, e => { P.innerHTML = `<div class="warn bad">${esc(e.message)}</div>`; upState(); });
}
async function saveUp() {
 const fd = new FormData(), f = $('#uF').files[0];
 if (!f) throw new Error('Elige un archivo.');
 if (!UP.nombre && !val('uN')) throw new Error('Escribe qué documento es.');
 if (!UP.file) throw new Error('Espera a que se revise el archivo.');
 fd.append('file', UP.file, UP.file.name); fd.append('confirm', chk('uK') ? '1' : '0');
 if (UP.request_id) fd.append('request_id', UP.request_id);
 if (!UP.nombre) fd.append('nombre', val('uN'));
 if (UP.client_id) fd.append('client_id', UP.client_id);
 if (val('uC')) { fd.append('case_id', val('uC')); fd.append('carpeta', 'expediente'); }
 const r = await api('/api/documents', { method: 'POST', form: fd });
 close(); toast(r.estado === 'en_revision' ? 'Recibimos tu documento. Lo revisaremos y te avisaremos si hay que enviarlo otra vez.' : 'Documento guardado en la carpeta del cliente.'); go();
}

/* ---------- Alta de cliente ---------- */
async function openAlta() {
 await loadTeam();
 ALTA = { via: S.TIPOS[0][1] };
 const abos = TEAM.filter(t => t.role !== 'pasante'), pas = TEAM.filter(t => t.role === 'pasante');
 modal(`${head('Nuevo cliente')}<div class="mg"><div>
 <label for="aN">Nombre completo</label><input id="aN" type="text" autocomplete="off">
 <div class="row"><div class="f"><label for="aP">WhatsApp</label><input id="aP" type="text" inputmode="tel" placeholder="33 1234 5678"></div><div class="f"><label for="aE">Correo</label><input id="aE" type="email"></div></div>
 <label for="aV">Tipo de juicio</label><select id="aV">${opts(S.TIPOS.map(t => [t[1], `${t[0]} · ${t[1]}`]))}</select>
 ${caseMin()}
 <div class="row"><div class="f"><label for="xA">Abogado responsable</label><select id="xA">${opts([['', 'Elige'], ...abos.map(t => [t.id, t.name])], ME.role === 'abogado' ? ME.id : '')}</select></div><div class="f"><label for="xP">Pasante</label><select id="xP">${opts([['', 'Sin asignar'], ...pas.map(t => [t.id, t.name])])}</select></div></div></div>
 <div><label>Documentos que debe entregar (marca los que ya entregó)</label><div id="aD" class="det docs"></div>
 <label class="chk"><input type="checkbox" id="aPr"> Firmó el aviso de privacidad</label>
 <label class="chk"><input type="checkbox" id="aWa"> Acepta recibir avisos por WhatsApp</label>
 <label class="chk"><input type="checkbox" id="aEm"> Acepta recibir avisos por correo</label>
 <label class="chk"><input type="checkbox" id="aAc" checked> Crear su acceso al portal</label>
 <div id="aUw"><label for="aU">Usuario para entrar al portal</label><input id="aU" type="text" autocapitalize="none" spellcheck="false" placeholder="Se sugiere al escribir el nombre"></div>
 <p class="muted sm">Datos mínimos obligatorios: nombre, un medio de contacto, tipo de juicio, rol del cliente, contraparte, fecha de inicio y abogado. Si ya está radicado, también número, año y juzgado.</p></div></div>
 <p class="err" id="aErr"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="altaSave">Dar de alta</button></div>`, true);
 altaDocs();
}
function altaDocs() { $('#aD').innerHTML = (S.DOCS[val('aV')] || []).map((d, i) => `<label class="chk"><input type="checkbox" data-doc="${esc(d)}" id="aD${i}"> ${esc(d)}</label>`).join(''); }
async function altaConf() {
 const n = val('aN'), c = val('xC'); if (!n && !c) { $('#aK').innerHTML = ''; return; }
 const r = await api(`/api/conflicts?nombre=${encodeURIComponent(n)}&contraparte=${encodeURIComponent(c)}`);
 $('#aK').innerHTML = r.length ? r.map(x => `<div class="warn${x.grave ? ' bad' : ''}">${esc(x.texto)}</div>`).join('') : (c ? '<div class="okb">Sin conflictos de intereses detectados.</div>' : '');
}
async function saveAlta() {
 const docs = $$('#aD input[data-doc]').map(i => ({ nombre: i.dataset.doc, entregado: i.checked }));
 const r = await api('/api/clients', { method: 'POST', body: { name: val('aN'), phone: val('aP'), email: val('aE'), via: val('aV'), ...caseBody(), abogado_id: val('xA'), pasante_id: val('xP'), privacy_ok: chk('aPr'), whatsapp_ok: chk('aWa'), email_ok: chk('aEm'), crear_acceso: chk('aAc'), username: val('aU'), docs } });
 location.hash = 'cliente-' + r.id;
 if (r.acceso) credModal('Alta lista', r.acceso.username, r.acceso.temp, 'el cliente'); else { close(); toast('Alta lista.'); }
}
async function openCase(clientId) {
 await loadTeam();
 const abos = TEAM.filter(t => t.role !== 'pasante'), pas = TEAM.filter(t => t.role === 'pasante');
 modal(`${head('Nuevo expediente')}<label for="aV">Tipo de juicio</label><select id="aV">${opts(S.TIPOS.map(t => [t[1], `${t[0]} · ${t[1]}`]))}</select>${caseMin()}
 <div class="row"><div class="f"><label for="xA">Abogado responsable</label><select id="xA">${opts([['', 'Elige'], ...abos.map(t => [t.id, t.name])], ME.role === 'abogado' ? ME.id : '')}</select></div><div class="f"><label for="xP">Pasante</label><select id="xP">${opts([['', 'Sin asignar'], ...pas.map(t => [t.id, t.name])])}</select></div></div>
 <p class="err"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="caseNewSave" data-id="${clientId}">Agregar expediente</button></div>`);
}
function credModal(t, username, temp, quien) {
 modal(`${head(t)}<p>Comparte estos datos con ${quien} por un medio seguro (en persona o llamada). Esta contraseña temporal solo se muestra ahora; al entrar se le pedirá crear una propia.</p>
 <label>Usuario</label><div class="code">${esc(username)}</div><label>Contraseña temporal</label><div class="code" id="tmp">${esc(temp)}</div>
 <div class="row end"><button class="btn" data-act="copyTmp">Copiar datos</button><button class="btn pri" data-act="close">Listo</button></div>`);
 credModal.txt = `Acceso a CJA\nDirección: ${location.origin}\nUsuario: ${username}\nContraseña temporal: ${temp}`;
}

/* ---------- Acciones ---------- */
const ACT = {
 close: () => close(),
 salir: async () => { try { await api('/api/logout', { method: 'POST' }); } catch { /* ya sin sesión */ } ME = null; CFG = null; TEAM = []; location.hash = ''; loginView(); },
 cuenta: () => modal(`${head('Cambiar mi contraseña')}<label for="ca">Contraseña actual</label><input id="ca" type="password" autocomplete="current-password"><label for="cn">Nueva contraseña (mínimo 10 caracteres)</label><input id="cn" type="password" autocomplete="new-password"><label for="cr">Repite la nueva contraseña</label><input id="cr" type="password" autocomplete="new-password"><p class="err" id="cE"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="cuentaSave">Guardar</button></div>`),
 cuentaSave: async () => { if (await changePass(val('ca'), $('#cn').value, $('#cr').value, $('#cE'))) { close(); toast('Contraseña actualizada.'); } },
 gNew: el => openG(+el.dataset.id),
 gSave: () => saveG(),
 gIA: async el => {
  if (!val('gX')) throw new Error('Escribe primero la nota o el texto del acuerdo.');
  const btn = el, antes = btn.textContent;
  btn.disabled = true; btn.textContent = 'Redactando…'; $('#gE').textContent = '';
  try {
   const r = await api(`/api/cases/${+val('gC')}/redactar-aviso`, { method: 'POST', body: { nota: val('gX'), tipo: val('gT') } });
   $('#gMT').value = r.texto; gTouched.add('gMT'); $('#gM').checked = true;
   toast('Borrador listo. Revísalo y edítalo antes de guardar.');
  } finally { btn.disabled = false; btn.textContent = antes; }
 },
 resIA: async el => {
  modal(`${head('Resumen del expediente con IA')}<p class="muted">Generando resumen a partir de lo registrado…</p>`);
  try {
   const r = await api(`/api/cases/${el.dataset.id}/resumen-ia`, { method: 'POST' });
   const lista = (t, xs) => xs?.length ? `<h3>${t}</h3><ul>${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
   const fechas = r.fechas_clave?.length ? `<h3>Fechas clave</h3><ul>${r.fechas_clave.map(f => `<li><b>${esc(f.fecha)}</b> · ${esc(f.descripcion)}</li>`).join('')}</ul>` : '';
   const textoPlano = [`Resumen: ${r.resumen}`, r.estatus && `Estatus: ${r.estatus}`,
    r.riesgos?.length && 'Riesgos:\n' + r.riesgos.map(x => '- ' + x).join('\n'),
    r.proximos_pasos?.length && 'Próximos pasos:\n' + r.proximos_pasos.map(x => '- ' + x).join('\n'),
    r.fechas_clave?.length && 'Fechas clave:\n' + r.fechas_clave.map(f => `- ${f.fecha}: ${f.descripcion}`).join('\n')].filter(Boolean).join('\n\n');
   modal(`${head('Resumen del expediente con IA')}
   <p class="muted sm" style="margin-top:0">Resumen interno generado por IA a partir de lo registrado en CJA. No se publica ni se manda al cliente; verifica contra el expediente.</p>
   <h3>Resumen</h3><p>${esc(r.resumen)}</p>
   ${r.estatus ? `<h3>Estatus</h3><p>${esc(r.estatus)}</p>` : ''}
   ${lista('Riesgos', r.riesgos)}${lista('Próximos pasos', r.proximos_pasos)}${fechas}
   <div class="row end"><button class="btn" data-act="close">Cerrar</button><button class="btn pri" data-act="copyResIA">Copiar resumen</button></div>`, true);
   ACT.copyResIA = async () => { await navigator.clipboard.writeText(textoPlano); toast('Resumen copiado.'); };
  } catch (e) {
   modal(`${head('Resumen del expediente con IA')}<p class="err">${esc(e.message)}</p><div class="row end"><button class="btn pri" data-act="close">Cerrar</button></div>`);
  }
 },
 goCli: el => { location.hash = 'cliente-' + el.dataset.id; },
 evHecho: async el => { await api(`/api/events/${el.dataset.id}/hecho`, { method: 'POST', body: { hecho: true } }); toast('Marcado como hecho.'); go(); },
 evNew: async el => {
  CASES = await api('/api/cases');
  modal(`${head('Agendar fecha')}<label for="eC">Expediente</label><select id="eC">${opts(CASES.map(c => [c.id, `${c.client} · Exp. ${c.exp}`]), el.dataset.id)}</select>
  <div class="row"><div class="f"><label for="eF">Fecha</label><input id="eF" type="date" value="${calSel || S.hoy()}"></div><div class="f"><label for="eH">Hora (opcional)</label><input id="eH" type="time"></div></div>
  <label for="eK">Tipo</label><select id="eK">${opts(Object.entries(S.KIND).filter(([k]) => k !== 'caducidad').map(([k, v]) => [k, v[0]]), 'tarea')}</select>
  <label for="eT">Descripción</label><input id="eT" type="text"><p class="err" id="eE"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="evSave">Agendar</button></div>`);
 },
 evSave: async () => { await api('/api/events', { method: 'POST', body: { case_id: val('eC'), fecha: val('eF'), hora: val('eH'), kind: val('eK'), texto: val('eT') } }); close(); toast('Fecha agendada.'); go(); },
 calDay: el => { calSel = el.dataset.d; go(); },
 calMov: el => { const d = S.D(calM + '-01'); d.setMonth(d.getMonth() + +el.dataset.n); calM = S.iso(d).slice(0, 7); go(); },
 calHoy: () => { calSel = S.hoy(); calM = calSel.slice(0, 7); go(); },
 copyRes: async () => { await navigator.clipboard.writeText($('#res').textContent); toast('Resumen copiado.'); },
 copyTmp: async () => { await navigator.clipboard.writeText(credModal.txt); toast('Datos copiados.'); },
 ctlF: el => { ctlF = el.dataset.k; go(); },
 avOk: async el => { await api(`/api/avisos/${el.dataset.id}/aprobar`, { method: 'POST' }); toast('Aviso publicado en el portal del cliente.'); go(); },
 waMark: el => { api(`/api/avisos/${el.dataset.id}/whatsapp`, { method: 'POST' }).catch(() => {}); },
 upCli: el => openUp({ request_id: el.dataset.id, nombre: el.dataset.n, nota: el.dataset.nota }),
 upStaff: async el => { const d = await api('/api/clients/' + el.dataset.id); openUp({ client_id: el.dataset.id, cases: d.cases }); },
 upSave: () => saveUp(),
 docOk: async el => { await api(`/api/documents/${el.dataset.id}/revisar`, { method: 'POST', body: { estado: 'aceptado' } }); toast('Documento aceptado.'); go(); },
 docBad: el => modal(`${head('El documento no se lee')}<p class="muted sm" style="margin-top:0">El cliente recibirá un aviso para subirlo otra vez, con el motivo.</p><label for="bM">Motivo</label><select id="bM">${opts(['Está borroso', 'Está cortado o incompleto', 'Tiene reflejos o sombras', 'Faltan hojas o una de las caras', 'No es el documento que pedimos'].map(x => [x, x]))}</select><label for="bX">Detalle (opcional)</label><input id="bX" type="text"><p class="err"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="docBadSave" data-id="${el.dataset.id}">Pedir que lo suba otra vez</button></div>`),
 docBadSave: async el => { await api(`/api/documents/${el.dataset.id}/revisar`, { method: 'POST', body: { estado: 'ilegible', motivo: val('bM') + (val('bX') ? ': ' + val('bX') : '') } }); close(); toast('Se pidió al cliente subirlo otra vez.'); go(); },
 reqNew: el => modal(`${head('Pedir documento al cliente')}<label for="rN">Documento</label><input id="rN" type="text" list="rL"><datalist id="rL">${[...new Set(Object.values(S.DOCS).flat())].map(x => `<option value="${esc(x)}">`).join('')}</datalist><label for="rT">Nota para el cliente (opcional)</label><input id="rT" type="text"><p class="err"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="reqSave" data-id="${el.dataset.id}">Pedir documento</button></div>`),
 reqSave: async el => { await api(`/api/clients/${el.dataset.id}/requests`, { method: 'POST', body: { nombre: val('rN'), nota: val('rT') } }); close(); toast('Solicitud enviada al portal del cliente.'); go(); },
 altaNew: () => openAlta(),
 altaSave: () => saveAlta(),
 cliEdit: async el => {
  const { client: c } = await api('/api/clients/' + el.dataset.id);
  modal(`${head('Datos del cliente')}<label for="kN">Nombre completo</label><input id="kN" type="text" value="${esc(c.name)}"><div class="row"><div class="f"><label for="kP">WhatsApp</label><input id="kP" type="text" value="${esc(c.phone)}"></div><div class="f"><label for="kE">Correo</label><input id="kE" type="email" value="${esc(c.email)}"></div></div><label class="chk"><input type="checkbox" id="kPr"${c.privacy_ok ? ' checked' : ''}> Firmó el aviso de privacidad</label><label class="chk"><input type="checkbox" id="kWa"${c.whatsapp_ok ? ' checked' : ''}> Acepta avisos por WhatsApp</label><label class="chk"><input type="checkbox" id="kEm"${c.email_ok ? ' checked' : ''}> Acepta avisos por correo</label><p class="err"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="cliSave" data-id="${c.id}">Guardar</button></div>`);
 },
 cliSave: async el => { await api('/api/clients/' + el.dataset.id, { method: 'PATCH', body: { name: val('kN'), phone: val('kP'), email: val('kE'), privacy_ok: chk('kPr'), whatsapp_ok: chk('kWa'), email_ok: chk('kEm') } }); close(); toast('Datos guardados.'); go(); },
 caseEdit: async el => {
  await loadTeam(); CASES = await api('/api/cases'); const c = CASES.find(x => x.id === +el.dataset.id);
  modal(`${head('Editar expediente')}<label for="xV">Vía o asunto</label><input id="xV" type="text" value="${esc(c.via)}">${caseMin(c)}
  <div class="row"><div class="f"><label for="xT">Etapa actual</label><select id="xT">${opts(S.ETAPAS[c.materia].map((x, i) => [i, `${i + 1}. ${x[0]}`]), c.etapa)}</select></div><div class="f" id="xTw" hidden><label for="xTF">Fecha en que inició la etapa</label><input id="xTF" type="date" max="${S.hoy()}" value="${S.hoy()}"></div></div>
  <div class="row"><div class="f"><label for="xA">Abogado responsable</label><select id="xA">${opts([['', 'Elige'], ...TEAM.filter(t => t.role !== 'pasante').map(t => [t.id, t.name])], c.abogado_id)}</select></div><div class="f"><label for="xP">Pasante</label><select id="xP">${opts([['', 'Sin asignar'], ...TEAM.filter(t => t.role === 'pasante').map(t => [t.id, t.name])], c.pasante_id)}</select></div></div>
  <label class="chk"><input type="checkbox" id="xX"> Asunto concluido (deja de aparecer en control y calendario)</label><p class="err"></p>
  <div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="caseSave" data-id="${c.id}" data-et="${c.etapa}">Guardar</button></div>`);
 },
 caseSave: async el => { await api('/api/cases/' + el.dataset.id, { method: 'PATCH', body: { via: val('xV'), ...caseBody(), etapa: val('xT'), etapa_fecha: val('xTF'), abogado_id: val('xA'), pasante_id: val('xP'), activo: !chk('xX') } }); close(); toast('Expediente actualizado.'); go(); },
 caseNew: el => openCase(el.dataset.id),
 caseNewSave: async el => { await api(`/api/clients/${el.dataset.id}/cases`, { method: 'POST', body: { via: val('aV'), ...caseBody(), abogado_id: val('xA'), pasante_id: val('xP') } }); close(); toast('Expediente agregado.'); go(); },
 accNew: async el => {
  const { client: c } = await api('/api/clients/' + el.dataset.id);
  modal(`${head('Acceso al portal')}<p class="muted sm" style="margin-top:0">${esc(c.name)} podrá entrar a ver el avance de su asunto y subir documentos. Solo verá lo suyo.</p><label for="nU">Usuario</label><input id="nU" type="text" autocapitalize="none" spellcheck="false" value="${esc(S.userSugg(c.name))}"><label for="nE">Correo (opcional)</label><input id="nE" type="email" value="${esc(c.email)}"><p class="err"></p><div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="accSave" data-id="${c.id}" data-n="${esc(c.name)}">Crear acceso</button></div>`);
 },
 accSave: async el => { const r = await api('/api/users', { method: 'POST', body: { role: 'cliente', client_id: el.dataset.id, name: el.dataset.n, username: val('nU'), email: val('nE') } }); credModal('Acceso creado', r.username, r.temp, 'el cliente'); go(); },
 userNew: async () => {
  const cl = await api('/api/clients');
  modal(`${head('Nueva cuenta')}<label for="uR">Rol</label><select id="uR">${opts([['abogado', 'Abogado'], ['pasante', 'Pasante'], ['director', 'Director'], ['cliente', 'Cliente']])}</select>
  <div id="uCw" hidden><label for="uCl">Cliente</label><select id="uCl">${opts(cl.map(c => [c.id, c.name]))}</select></div>
  <label for="uNm">Nombre</label><input id="uNm" type="text"><label for="uUs">Usuario</label><input id="uUs" type="text" autocapitalize="none" spellcheck="false" placeholder="Se sugiere al escribir el nombre"><label for="uEm">Correo (opcional)</label><input id="uEm" type="email"><p class="err"></p>
  <div class="row end"><button class="btn" data-act="close">Cancelar</button><button class="btn pri" data-act="userSave">Crear cuenta</button></div>`);
 },
 userSave: async () => { const r = await api('/api/users', { method: 'POST', body: { role: val('uR'), client_id: val('uCl'), name: val('uNm'), username: val('uUs'), email: val('uEm') } }); credModal('Cuenta creada', r.username, r.temp, 'la persona'); TEAM = []; go(); },
 userReset: async el => { const r = await api(`/api/users/${el.dataset.id}/reset`, { method: 'POST' }); credModal('Contraseña restablecida', r.username, r.temp, 'la persona'); go(); },
 userAct: async el => { await api(`/api/users/${el.dataset.id}/active`, { method: 'POST', body: { active: el.dataset.on === '1' } }); TEAM = []; go(); },
 cfgSave: async () => { CFG = await api('/api/settings', { method: 'PUT', body: { cad_civil: val('sCc'), cad_mercantil: val('sCm'), cad_familiar: val('sCf'), media: val('sMe'), alta: val('sAl'), urg: val('sUr'), min_lado: val('sMl'), inhabiles: $('#sIn').value, whatsapp: val('sWa'), resumen_para: val('sRes') } }); MINL = CFG.min_lado; toast('Ajustes guardados.'); go(); }
};

/* ---------- Router y eventos ---------- */
const V = { panel: vPanel, clientes: vClientes, cliente: vCliente, calendario: vCal, control: vControl, mensajes: vMens, equipo: vEquipo, ajustes: vAjustes, portal: vPortal };
async function go() {
 if (!ME || !$('#main')) return;
 const def = ME.role === 'cliente' ? 'portal' : 'panel', h = location.hash.slice(1) || def;
 let [v, arg] = h.split('-');
 const nav = NAV.find(n => n[0] === v);
 if (!V[v] || (nav && !nav[3].includes(ME.role)) || (v === 'cliente' && !STAFF.includes(ME.role))) v = def;
 $$('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === (v === 'cliente' ? 'clientes' : v)));
 const main = $('#main'), y = go.last === h ? scrollY : 0; go.last = h;
 let html;
 try { html = await V[v](arg); } catch (e) { html = `<div class="card"><p>${esc(e.message)}</p></div>`; }
 main.innerHTML = `<section class="view${v === 'portal' ? ' portal' : ''}">${html}</section>`;
 scrollTo(0, y);
}
document.addEventListener('click', async e => {
 if (e.target.id === 'ov') return close();
 const el = e.target.closest('[data-act]'); if (!el || !ACT[el.dataset.act]) return;
 if (el.tagName !== 'A') e.preventDefault();
 const busy = el.tagName === 'BUTTON'; if (busy) el.disabled = true;
 try { await ACT[el.dataset.act](el, e); }
 catch (err) { const box = $('#ov.on') && $('#m .err'); if (box) box.textContent = err.message; else toast(err.message); }
 finally { if (busy && el.isConnected && el.id !== 'uS') el.disabled = false; if (el.id === 'uS') upState(); }
});
document.addEventListener('submit', async e => {
 e.preventDefault();
 if (e.target.id === 'loginF') {
  const err = $('#lerr'), b = e.target.querySelector('button[type=submit]'); err.textContent = ''; b.disabled = true;
  try { ME = await api('/api/login', { method: 'POST', body: { usuario: val('le'), password: $('#lp').value } }); await boot(); }
  catch (x) { err.textContent = x.message; $('#lp').value = ''; $('#lp').focus(); } finally { b.disabled = false; }
 }
 if (e.target.id === 'pwF') {
  const err = $('#perr'); err.textContent = '';
  try { if (await changePass($('#pa').value, $('#pn').value, $('#pr').value, err)) { toast('Listo, tu contraseña quedó guardada.'); await boot(); } } catch (x) { err.textContent = x.message; }
 }
});
document.addEventListener('input', e => {
 const id = e.target.id;
 if (id === 'aN' && $('#aU') && !$('#aU').dataset.t) $('#aU').value = S.userSugg(e.target.value);
 if (id === 'uNm' && $('#uUs') && !$('#uUs').dataset.t) $('#uUs').value = S.userSugg(e.target.value);
 if (id === 'aU' || id === 'uUs') e.target.dataset.t = '1';
 if (['gX'].includes(id)) anaG();
 else if (['gEF', 'gEH', 'gEK', 'gET', 'gMT'].includes(id)) gTouched.add(id);
 else if (id === 'cq') { const q = S.norm(e.target.value.trim()); $$('#cl [data-n]').forEach(c => { c.hidden = !!q && !c.dataset.n.includes(q); }); }
});
document.addEventListener('change', e => {
 const id = e.target.id;
 if (id === 'gC' || id === 'gT') anaG();
 else if (id === 'gA' || id === 'gEK') gTouched.add(id);
 else if (id === 'uF') upFile();
 else if (id === 'uK') upState();
 else if (id === 'aV') altaDocs();
 else if ((id === 'aN' || id === 'xC') && $('#aN')) altaConf().catch(() => {});
 else if (id === 'xRad') $('#xRw').hidden = !e.target.checked;
 else if (id === 'aAc') $('#aUw').hidden = !e.target.checked;
 else if (id === 'xT') { const b = $('[data-act=caseSave]'); $('#xTw').hidden = !b || e.target.value === b.dataset.et; }
 else if (id === 'uR') $('#uCw').hidden = e.target.value !== 'cliente';
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#ov.on')) close(); });
addEventListener('hashchange', go);
boot();
