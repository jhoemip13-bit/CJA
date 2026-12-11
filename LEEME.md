# CJA: control jurídico del despacho

Aplicación web para el despacho: director, abogados, pasantes y clientes entran con su propio usuario y contraseña. Todo se guarda en una base de datos PostgreSQL y los documentos quedan guardados con el nombre de cada cliente.

Funciona en dos lugares con el mismo código:

| | Base de datos | Documentos |
|---|---|---|
| **Vercel** (en línea) | Postgres en la nube (Neon) | Vercel Blob privado |
| **Tu computadora** (pruebas) | PGlite: el mismo Postgres, guardado en `data/pg` | Carpeta `data/documentos` |

## Publicar en Vercel

El proyecto ya está conectado a GitHub: cada `git push` a `main` publica una versión nueva. La primera vez hay que conectar tres cosas en el panel de Vercel (proyecto → **Storage** y **Settings**):

1. **Base de datos.** Storage → Create Database → **Neon (Postgres)** → conéctala al proyecto. Vercel agrega sola la variable `DATABASE_URL`.
2. **Documentos.** Storage → Create → **Blob** → acceso **Private** → conéctalo al proyecto. Vercel agrega solas las variables del almacenamiento. Con acceso privado ningún documento tiene enlace público: solo se abren desde CJA, con sesión iniciada y permiso.
3. **Contraseña inicial del director.** Settings → Environment Variables → agrega `DIRECTOR_PASSWORD` con una contraseña temporal de al menos 10 caracteres. Opcional: `DIRECTOR_USER` (por defecto `director`).

Después, en **Deployments**, vuelve a publicar la última versión (**Redeploy**) para que tome las variables. Entra con el usuario `director` y esa contraseña: la app pedirá cambiarla. Ya cambiada, puedes borrar `DIRECTOR_PASSWORD` de Vercel.

Si el director no puede entrar antes de haber cambiado la contraseña temporal: cambia `DIRECTOR_PASSWORD` en Vercel y vuelve a publicar. La contraseña temporal se actualiza y se quita el bloqueo por intentos fallidos. Una vez que el director la cambia dentro de la app, la variable ya no tiene efecto.

Para revisar que todo quedó conectado abre `https://<tu-proyecto>.vercel.app/api/salud`: debe decir `"base":"postgres"` y `"documentos":"blob"`.

Si algo falta, la pantalla de inicio de sesión dice qué conectar.

### Datos de ejemplo en Vercel (opcional)

Para probar con datos ficticios agrega `CJA_DEMO=1` y `DEMO_PASSWORD` (al menos 10 caracteres; todas las cuentas de ejemplo usan esa contraseña): `drios`, `mherrera`, `snavarro`, `dparedes`, `mflopez`, `agomez`. Úsalo solo en una base de prueba: los datos de ejemplo no se borran solos.

### Límites de Vercel

- Cada archivo puede pesar hasta **4 MB** (Vercel no acepta envíos de más de 4.5 MB). Las fotos más pesadas se reducen solas en el teléfono o la computadora antes de enviarse, sin bajar del tamaño mínimo para que se lean. Los PDF de más de 4 MB hay que dividirlos o escanearlos en blanco y negro a 200 ppp.
- En el plan gratuito, Vercel Blob incluye 1 GB de documentos y Neon un espacio limitado de base de datos. Para el uso diario del despacho conviene un plan de pago.
- Neon permite restaurar la base de datos a un momento anterior; el plazo depende del plan.

## Arrancar en tu computadora

Requisitos: Node.js 22 o más reciente. La primera vez instala los paquetes:

```powershell
npm install
```

Con datos de ejemplo, para probar:

```powershell
npm run demo
```

Sin datos de ejemplo:

```powershell
npm start
```

Abre http://localhost:3000.

La primera vez se crea la cuenta del director (usuario `director`). Su contraseña temporal queda en `data/PRIMER-ACCESO.txt`. Al entrar se pide cambiar la contraseña; después borra ese archivo. Con datos de ejemplo también se crean cuentas de prueba en `data/credenciales-demo.txt`.

Cada persona entra con su **usuario** (o su correo, si tiene) y su contraseña. El correo es opcional: un cliente sin correo también puede tener acceso.

## Pruebas automáticas

```powershell
npm test
```

Las pruebas corren dos veces, con la base local y con el mismo conector de Postgres que usa Vercel, y comprueban que:

- se entra con usuario y contraseña, una contraseña incorrecta se rechaza y tras 5 intentos fallidos se bloquea el acceso;
- un cliente no puede ver los datos, avisos ni documentos de otro cliente, ni subir archivos a su carpeta;
- el pasante solo ve los expedientes que tiene asignados, y sus avisos esperan aprobación;
- los archivos de más de 4 MB y las fotos ilegibles se rechazan;
- el expediente no se guarda sin sus datos mínimos, y un alta rechazada no deja datos a medias;
- la cronología reúne las fechas con año, mes y día en números;
- el cron del resumen exige su secreto, encola una sola vez por destinatario y día, y un aviso publicado encola solo los canales con consentimiento (el de un pasante, hasta aprobarse); sin proveedor queda registrado sin romperse, y con proveedores simulados se envía y se guarda el id del proveedor.

También simulan el arranque en Vercel: sin base de datos o sin la contraseña inicial, la app explica qué falta; el director debe cambiar su contraseña al entrar; la cookie de sesión es segura (solo HTTPS).

## Datos mínimos de un expediente

Obligatorios siempre: tipo de juicio, si el cliente es actor, demandado, promovente o tercero, nombre completo de la contraparte (salvo promovente), fecha de inicio y abogado responsable. Del cliente: nombre completo y al menos un WhatsApp o un correo.

Si el asunto ya está radicado, también: número de expediente, año del expediente y juzgado. No se permite repetir el mismo número y año en el mismo juzgado.

## Fechas

- Se guardan como números en formato año-mes-día (`2026-12-05`) y se muestran como día/mes/año (`05/12/2026`). La fecha de "hoy" se calcula con la hora de Guadalajara, también en los servidores de Vercel.
- Al registrar una nota o acuerdo se leen fechas escritas con palabras ("5 de diciembre de 2026") o con números (`05/12/2026`, `5-12-26`, `2026-12-05`). Se avisa si la fecha no existe, si ya pasó, si es día inhábil o si el día de la semana no coincide.
- Cada expediente tiene una **cronología** con todas sus fechas (inicio, etapas, acuerdos, notas, términos, audiencias y límite de caducidad), en columnas de año, mes y día. Se puede descargar para Excel.
- La línea de tiempo muestra la fecha en que empezó cada etapa.

## Cambios en la estructura de la base de datos

Al arrancar, CJA revisa la versión de la base de datos y aplica en orden los cambios pendientes (`MIGRATIONS` en `db.js`), cada uno dentro de una transacción: si algo falla, no se aplica nada. Solo una instancia a la vez hace la revisión.

## Qué hace cada rol

| Rol | Ve y hace |
|---|---|
| Director | Todo. Crea cuentas, restablece contraseñas, cambia ajustes, aprueba avisos, ve la bitácora. |
| Abogado | Todos los clientes y expedientes. Da de alta clientes, edita expedientes, aprueba avisos de pasantes, da acceso al portal a clientes. |
| Pasante | Solo los expedientes que tiene asignados. Registra gestiones; sus avisos a clientes esperan aprobación. |
| Cliente | Solo su asunto: línea de tiempo en palabras sencillas, avances, documentos pedidos y subida de documentos. |

## Cómo se nombran los documentos

`<Nombre del cliente>/<carpeta>/<Documento> - <Cliente> - <fecha>.pdf`

- `Documentación personal` para lo que suben los clientes.
- `Expediente <número> (<materia>)/Acuerdos`, `/Promociones`, `/Notas y oficios` para lo que suben los litigantes.

En tu computadora quedan en `data/documentos`. Para usar otra carpeta, usa la variable `DATA_DIR`:

```powershell
$env:DATA_DIR = "D:\CJA-datos"; npm start
```

No dejes la carpeta `data` dentro de OneDrive u otra carpeta sincronizada: la sincronización puede dañar la base de datos mientras está abierta y copia documentos confidenciales.

## Documentos legibles

- Solo se aceptan PDF, JPG y PNG (se revisa el contenido real del archivo, no solo la extensión), hasta 4 MB.
- Las fotos más pequeñas que el mínimo configurado (800 píxeles del lado corto por defecto) se rechazan con una explicación.
- El cliente ve una guía para tomar la foto, una vista previa y debe confirmar que se lee.
- Cada documento del cliente queda "En revisión". El despacho lo marca como "Se lee bien" o "No se lee" con un motivo; en ese caso el cliente recibe un aviso y el documento vuelve a quedar pendiente.

## Seguridad incluida

- Acceso con usuario y contraseña; cada rol ve solo lo que le corresponde (tabla de permisos en **Equipo y accesos**).
- Al cliente solo se le envían los datos mínimos para entender su asunto: no ve la contraparte, notas internas, tareas ni el cómputo de caducidad.
- Contraseñas guardadas con scrypt (nunca en texto plano); contraseña temporal obligatoria de cambiar.
- Sesiones de 12 horas en cookie `HttpOnly` y `SameSite=Strict`; en Vercel, además, solo por HTTPS.
- Bloqueo de 15 minutos tras 5 intentos fallidos (se guarda en la base de datos, así que aplica en todas las instancias de Vercel).
- Permisos revisados en el servidor en cada solicitud; un cliente nunca puede ver datos de otro.
- Documentos en almacenamiento privado; se entregan solo después de revisar la sesión y el permiso.
- Bitácora de accesos, cambios y documentos consultados.
- En tu computadora el servidor solo escucha en `127.0.0.1`.

## Notificaciones automáticas y resumen de las 9 a. m.

Al publicarse un aviso (del director o un abogado, o al aprobar el de un pasante) CJA encola el envío por WhatsApp y/o correo, solo si el cliente tiene ese contacto y aceptó ese canal (se marca en el alta y en **Datos del cliente**). Cada envío queda en la cola de notificaciones con su estado, intentos, último error e id del proveedor; se ve en **Avisos a clientes → Envíos automáticos recientes**, con el destinatario enmascarado. Si falta el proveedor, la notificación queda como «Sin proveedor configurado» y se reintenta sola cuando se configure; el aviso siempre se publica en el portal. El enlace manual de WhatsApp sigue disponible.

El resumen interno se programa con Vercel Cron (`vercel.json`): lunes a viernes a las 15:00 UTC, que son las 9:00 a. m. en Guadalajara. Llama a `/api/cron/resumen`, que arma la agenda del día en el servidor (hoy, próximos términos y audiencias de 5 días hábiles y expedientes urgentes), encola un resumen por destinatario y procesa la cola pendiente. Los destinatarios se escriben en **Ajustes → Resumen de las 9 a. m. para**, separados por coma. **WhatsApp Business API no envía a grupos**: escribe el número individual de cada persona del equipo.

### Variables de entorno nuevas (Vercel → Settings → Environment Variables)

| Variable | Para qué |
|---|---|
| `CRON_SECRET` | Secreto que Vercel Cron manda como `Authorization: Bearer …`. Sin esta variable el endpoint se niega (503); con un secreto incorrecto, 401. Genera uno largo y aleatorio. |
| `WHATSAPP_TOKEN` | Token de acceso de WhatsApp Cloud API (Meta). |
| `WHATSAPP_PHONE_NUMBER_ID` | Id del número emisor en WhatsApp Cloud API. |
| `WHATSAPP_TEMPLATE_AVISO` | Opcional: plantilla aprobada para avisos a clientes, con un solo parámetro de cuerpo (el texto del aviso). |
| `WHATSAPP_TEMPLATE_RESUMEN` | Opcional: plantilla aprobada para el resumen interno, con un solo parámetro de cuerpo. |
| `WHATSAPP_TEMPLATE_LANG` | Opcional: idioma de la plantilla (por defecto `es_MX`). |
| `RESEND_API_KEY` | Llave de Resend para el correo. |
| `EMAIL_FROM` | Remitente del correo, por ejemplo `CJA <avisos@tudominio.mx>` (dominio verificado en Resend). |

Sin plantilla, WhatsApp manda mensaje de texto libre, que solo llega dentro de la **ventana de 24 horas** desde el último mensaje del cliente al número del despacho; fuera de esa ventana Meta exige una plantilla aprobada. Por eso, para avisos y resumen conviene crear plantillas en Meta y poner sus nombres en las variables de arriba. En la plantilla, el texto va en un solo parámetro y sin saltos de línea (CJA los convierte en espacios).

Para pruebas se pueden apuntar `WHATSAPP_API_URL` y `RESEND_API_URL` a un servidor simulado; en producción no se definen.

## Redactar avisos con IA (OpenRouter)

En **Registrar gestión**, el botón **Redactar con IA** convierte la nota interna del juzgado en un borrador de aviso en palabras sencillas, usando OpenRouter. El borrador queda en el campo «Aviso en palabras sencillas» para **revisión y edición humana obligatorias**: nunca se publica ni se envía solo, y solo se guarda al pulsar «Guardar gestión».

A OpenRouter se manda únicamente lo necesario para redactar: el primer nombre del cliente, la materia, el tipo de gestión y la nota escrita por el equipo. No se mandan teléfono, correo, documentos, contraparte ni el nombre completo. Aun así, la nota sale del despacho hacia el proveedor de IA: no escribas en la nota datos que no deban salir (por ejemplo, datos de salud o cuentas).

| Variable | Para qué |
|---|---|
| `OPENROUTER_API_KEY` | Llave de OpenRouter. Sin esta variable, el botón responde que falta configurarla (503) y el aviso se escribe a mano como siempre. |
| `OPENROUTER_MODEL` | Opcional: modelo de OpenRouter (por defecto `openrouter/free`, el router de modelos gratuitos: no requiere tarjeta ni saldo). |

Sin saldo en OpenRouter solo funcionan los modelos gratuitos (`openrouter/free` o variantes `:free`); si defines un modelo de pago sin créditos, OpenRouter rechazará la solicitud. Los modelos gratuitos tienen límites de uso (al momento de escribir esto, 20 solicitudes por minuto y 50 por día sin haber comprado créditos), pueden tardar más y el router elige el modelo disponible al azar, así que la calidad puede variar entre borradores. Si se alcanza el límite, el botón mostrará el error y el aviso se puede escribir a mano.

Para pruebas se puede apuntar `OPENROUTER_API_URL` a un servidor simulado; en producción no se define.

## Resumen de expediente y estatus automático con IA

Con la misma llave de OpenRouter hay dos funciones más, solo para el equipo:

- **Resumir con IA** (botón en el bloque de cada expediente, en la ficha del cliente): genera un resumen interno con estatus, riesgos, próximos pasos y fechas clave, a partir de lo registrado en CJA (movimientos, próximas fechas y avisos recientes). No se publica ni se manda al cliente. A OpenRouter van materia, vía, juzgado, etapa, caducidad y esos registros; no van teléfono, correo, contraparte ni nombre completo.
- **Estatus automático al registrar una gestión**: la IA clasifica la etapa procesal según la nota. Solo **avanza** la etapa (nunca retrocede), solo si su confianza es **0.8 o mayor** y solo cuando registra un director o abogado; queda en la bitácora (`estatus_ia`) con etapa anterior, nueva, confianza y motivo. Con confianza menor, o si registra un pasante, no cambia nada y la app solo muestra la sugerencia para revisarla en «Editar expediente». Si OpenRouter falla o tarda, la gestión se guarda igual, sin cambio de estatus.

La nota de la gestión sale hacia OpenRouter para clasificarla: no escribas en la nota datos sensibles innecesarios. Con el modelo gratuito aplican los mismos límites de uso de arriba; cada gestión registrada por el equipo consume una solicitud, además del resumen y la redacción de avisos.

## Valores por confirmar

Los plazos de caducidad (civil 180 días, mercantil 120 días), los umbrales de prioridad y los días inhábiles son valores de partida y se cambian en **Ajustes**. Confírmalos con el código aplicable y el calendario oficial del Poder Judicial de Jalisco.
