# CJA: control jurídico del despacho

Aplicación web para el despacho: director, abogados, pasantes y clientes entran con su propio correo y contraseña. Todo se guarda en una base de datos (SQLite) y los documentos quedan en carpetas con el nombre de cada cliente.

## Requisitos

- Node.js 22.13 o más reciente (no necesita instalar paquetes adicionales).

## Arrancar

Con datos de ejemplo, para probar:

```powershell
node server.js --demo
```

Sin datos de ejemplo, para uso real:

```powershell
node server.js
```

Abre http://localhost:3000.

La primera vez se crea la cuenta del director (usuario `director`). Su contraseña temporal queda en `data/PRIMER-ACCESO.txt`. Al entrar se pide cambiar la contraseña; después borra ese archivo. Con `--demo` también se crean cuentas de prueba en `data/credenciales-demo.txt`.

Cada persona entra con su **usuario** (o su correo, si tiene) y su contraseña. El correo es opcional: un cliente sin correo también puede tener acceso.

## Pruebas automáticas

```powershell
node --test
```

Arranca un servidor de prueba en una carpeta temporal y comprueba que:

- se entra con usuario y contraseña, y una contraseña incorrecta se rechaza;
- un cliente no puede ver los datos, avisos ni documentos de otro cliente, ni subir archivos a su carpeta;
- el pasante solo ve los expedientes que tiene asignados;
- el expediente no se guarda sin sus datos mínimos;
- la cronología reúne las fechas con año, mes y día en números.

## Datos mínimos de un expediente

Obligatorios siempre: tipo de juicio, si el cliente es actor, demandado, promovente o tercero, nombre completo de la contraparte (salvo promovente), fecha de inicio y abogado responsable. Del cliente: nombre completo y al menos un WhatsApp o un correo.

Si el asunto ya está radicado, también: número de expediente, año del expediente y juzgado. No se permite repetir el mismo número y año en el mismo juzgado.

## Fechas

- Se guardan como números en formato año-mes-día (`2026-12-05`) y se muestran como día/mes/año (`05/12/2026`).
- Al registrar una nota o acuerdo se leen fechas escritas con palabras ("5 de diciembre de 2026") o con números (`05/12/2026`, `5-12-26`, `2026-12-05`). Se avisa si la fecha no existe, si ya pasó, si es día inhábil o si el día de la semana no coincide.
- Cada expediente tiene una **cronología** con todas sus fechas (inicio, etapas, acuerdos, notas, términos, audiencias y límite de caducidad), en columnas de año, mes y día. Se puede descargar para Excel.
- La línea de tiempo muestra la fecha en que empezó cada etapa.

## Actualizaciones de la base de datos

Al arrancar, CJA revisa la versión de la base de datos y aplica en orden los cambios pendientes, sin perder información. Antes de cada actualización guarda una copia completa en `data/respaldo-antes-de-version-N.db`.

## Qué hace cada rol

| Rol | Ve y hace |
|---|---|
| Director | Todo. Crea cuentas, restablece contraseñas, cambia ajustes, aprueba avisos, ve la bitácora. |
| Abogado | Todos los clientes y expedientes. Da de alta clientes, edita expedientes, aprueba avisos de pasantes, da acceso al portal a clientes. |
| Pasante | Solo los expedientes que tiene asignados. Registra gestiones; sus avisos a clientes esperan aprobación. |
| Cliente | Solo su asunto: línea de tiempo en palabras sencillas, avances, documentos pedidos y subida de documentos. |

## Dónde se guarda todo

- Base de datos: `data/cja.db`
- Documentos: `data/documentos/<Nombre del cliente>/<carpeta>/<Documento> - <Cliente> - <fecha>.pdf`
  - `Documentación personal` para lo que suben los clientes.
  - `Expediente <número> (<materia>)/Acuerdos`, `/Promociones`, `/Notas y oficios` para lo que suben los litigantes.

Para guardar los datos en otra carpeta usa la variable `DATA_DIR`:

```powershell
$env:DATA_DIR = "D:\CJA-datos"; node server.js
```

**Importante:** no dejes la carpeta `data` dentro de OneDrive u otra carpeta sincronizada. La sincronización puede dañar la base de datos mientras está abierta y copia documentos confidenciales a la nube. Haz respaldos diarios de esa carpeta, con la app detenida o copiando `cja.db` junto con `cja.db-wal`.

## Documentos legibles

- Solo se aceptan PDF, JPG y PNG (se revisa el contenido real del archivo, no solo la extensión), hasta 15 MB.
- Las fotos más pequeñas que el mínimo configurado (800 píxeles del lado corto por defecto) se rechazan con una explicación.
- El cliente ve una guía para tomar la foto, una vista previa y debe confirmar que se lee.
- Cada documento del cliente queda "En revisión". El despacho lo marca como "Se lee bien" o "No se lee" con un motivo; en ese caso el cliente recibe un aviso y el documento vuelve a quedar pendiente.

## Seguridad incluida

- Acceso con usuario y contraseña; cada rol ve solo lo que le corresponde (tabla de permisos en **Equipo y accesos**).
- Al cliente solo se le envían los datos mínimos para entender su asunto: no ve la contraparte, notas internas, tareas ni el cómputo de caducidad.
- Contraseñas guardadas con scrypt (nunca en texto plano); contraseña temporal obligatoria de cambiar.
- Sesiones de 12 horas en cookie `HttpOnly` y `SameSite=Strict`.
- Bloqueo de 15 minutos tras 5 intentos fallidos.
- Permisos revisados en el servidor en cada solicitud; un cliente nunca puede ver datos de otro.
- Bitácora de accesos, cambios y documentos consultados.
- Por defecto el servidor solo escucha en esta computadora (`127.0.0.1`).

## Para ponerlo en línea (siguiente paso)

1. Un servidor o VPS con Node.js, fuera de OneDrive, con respaldos automáticos.
2. Un dominio y HTTPS (por ejemplo con Caddy o Nginx delante), arrancando con `HOST=0.0.0.0` y `COOKIE_SECURE=1`.
3. WhatsApp Business API (Meta) para el envío automático del resumen de las 9 a. m. y de los avisos. Mientras tanto, CJA abre WhatsApp con el mensaje ya escrito.

## Valores por confirmar

Los plazos de caducidad (civil 180 días, mercantil 120 días), los umbrales de prioridad y los días inhábiles son valores de partida y se cambian en **Ajustes**. Confírmalos con el código aplicable y el calendario oficial del Poder Judicial de Jalisco.
