# Despliegue a producción — SMI GPS

Guía para publicar el sistema y hacer pruebas en producción.

## 1. Requisitos
- Node.js 20 o superior (probado con 24).
- Acceso a la base SQL Server `GPS_SMI`.
- **HTTPS obligatorio**: el navegador del celular solo permite cámara y GPS en páginas seguras.
  Usa un proxy inverso (Caddy, nginx, Cloudflare) o los certificados propios (`SSL_KEY_PATH` / `SSL_CERT_PATH`).

## 2. Configuración (`service/.env`)
Copia `service/.env.example` a `service/.env` y completa los valores. **Nunca subas este archivo a git** (ya está en `.gitignore`).

| Variable | Qué es |
|---|---|
| `NODE_ENV=production` | Activa errores genéricos, HSTS y CORS cerrado |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Conexión a SQL Server |
| `JWT_SECRET` | Clave para firmar sesiones (mín. 32 caracteres, aleatoria) |
| `CORS_ORIGINS` | Dominios permitidos (vacío = solo el mismo dominio, lo recomendado si el backend sirve el frontend) |
| `TRUST_PROXY=1` | Si hay un proxy inverso delante |
| `FACE_MATCH_THRESHOLD` | Umbral de coincidencia facial (0.58 por defecto; más bajo = más estricto) |
| `ALLOW_SELF_ENROL=false` | Opcional: obliga a que solo un administrador enrole rostros |
| `LOGIN_IP_MAX` | Intentos de login **fallidos** permitidos por IP cada 10 min (60 por defecto). Toda una planta suele compartir IP, así que debe ser alto; cada cuenta se protege aparte (8 fallos / 15 min) |
| `GPS_MAX_ACCURACY_CHECKIN_M`, `GPS_MAX_ACCURACY_PING_M` | Precisión GPS exigida en metros para marcar entrada (50) y para los puntos durante el turno (100). Una ubicación aproximada como ±2000 m se rechaza |
| `BUSINESS_TZ` | Zona horaria que decide qué día es "hoy" para el calendario de días no laborables (`America/Lima` por defecto) |
| `RETENCION_UBICACIONES_DIAS` | Opcional. Días que se conservan los **puntos GPS del recorrido** (mínimo 7). Vacío = no borrar nunca. No afecta a la asistencia ni a las fotos |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Claves de las **notificaciones push** (alertas al celular). Se generan con `npm run vapid`. La privada es un secreto; usa una pareja distinta en producción |

Generar un `JWT_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## 3. Antes del primer arranque (una sola vez)
```bash
npm install
npm run migrate-security      # amplía la columna pin y convierte los PIN a hash
```
Prueba primero sin cambiar nada: `node service/migrate-security.mjs --dry-run`.

Impide que un trabajador tenga dos turnos activos a la vez (doble toque, dos dispositivos):
```bash
npm run migrate-turnos        # primero revisa si hay duplicados; con --dry-run solo simula
```

Índices para que el historial y la retención sigan rápidos con muchos registros:
```bash
npm run migrate-historial     # con --dry-run solo muestra qué haría
```

Después **cambia todos los PIN por defecto** (el script anterior te lista quiénes los tienen):
```bash
npm run set-pin -- ADM-001 "UnaClaveLarga2026"   # administrador: mínimo 8 caracteres
npm run set-pin -- EMP-101 482916                 # trabajador: 4 a 6 dígitos
```

## 4. Compilar y arrancar
```bash
npm run build:prod     # genera client/dist
npm run start:prod     # el backend sirve la API, los WebSockets y la app web/PWA
```
La app queda en `https://tu-dominio/` (trabajadores) y `https://tu-dominio/admin` (administración).

Opciones de compilación del frontend (`client/.env`, se leen al hacer `build`):
- `VITE_GOOGLE_MAPS_API_KEY`: clave de Google Maps. **Restríngela por dominio** en Google Cloud Console.
- `VITE_ENABLE_SIMULATION=true`: muestra los botones de "Simular movimiento" (pruebas de geocerca en interiores). **Déjalo apagado en producción real**: permite que un trabajador marque estar en cualquier estación.
- `VITE_API_BASE_URL`: solo para la app móvil Capacitor (ej. `https://asistencia.tuempresa.com`).

### Rendimiento con muchos trabajadores a la vez
- Las listas del panel **no incluyen fotos**: se piden una por una al verlas (`/api/photos/...`, solo para administradores).
- El panel recibe los cambios al instante por la conexión en vivo. Como respaldo pide el estado cada 15 s (antes 3 s) y los listados completos cada 30 s o, tras un grupo de marcas, en **una sola** recarga. Con la pestaña oculta no hace esas consultas y se actualiza al volver; las autorizaciones pendientes se siguen consultando cada 30 s para que el aviso de la pestaña no se pierda.
- El login no congela el servidor: el hash del PIN se calcula en hilos aparte.
- **Puntos GPS:** el celular envía uno cada 15 s (o antes, mínimo 5 s, si el trabajador se movió más de 25 m), y el servidor descarta los casi idénticos (menos de 5 s y 10 m). Sin esto el GPS puede avisar cada segundo (~30 GB/año con 30 trabajadores). La app Android 1.0.8 además agrupa los envíos y lee menos cuando el trabajador está quieto (ver **Ahorro de batería**).
- **Historial del panel:** filtro por fechas (últimos 7 días por defecto), búsqueda en el servidor y paginación de 50 en 50; **Exportar CSV** descarga todo el rango filtrado.
- **Retención de puntos GPS (opcional):** `npm run purge-historial -- --days=90` solo **cuenta**; con `--apply` borra. O define `RETENCION_UBICACIONES_DIAS=90` y el servidor lo hace solo cada 24 h. Es irreversible: haz un respaldo antes.
- Entrada y salida se guardan en una transacción: si algo falla, no queda nada a medias.
- Si ves que PM2 reinicia el servidor por memoria, sube `max_memory_restart` en `ecosystem.config.cjs`.

### Alertas al celular del trabajador (notificaciones push)
El administrador/supervisor puede enviar una alerta a un trabajador en turno (botón **🔔 Enviar alerta** en *Personal en Turno*, destacado en ámbar si está fuera de zona). Le llega al celular como una notificación del sistema, **aunque tenga la pantalla apagada y la app cerrada**.

Puesta en marcha (una vez):
```bash
npm run vapid                 # imprime 3 líneas VAPID_*: pégalas en service/.env y pon un correo real en VAPID_SUBJECT
npm run migrate-push          # crea SuscripcionesPush y AlertasEnviadas (con --dry-run solo simula)
pm2 restart smi-gps
```
En nginx, el archivo que importa el service worker tampoco debe quedar en caché (junto al bloque de `/sw.js`):
```nginx
    location = /push-sw.js {
        add_header Cache-Control "no-cache";
    }
```

Cómo funciona y qué esperar:
- Cada trabajador debe **tocar "Activar alertas"** una vez en su celular y aceptar el permiso. En el panel se ve quién las tiene activadas (🔔) y quién no (🔕).
- El mensaje viaja **cifrado** a Google/Apple/Mozilla y de ahí al celular. Cada alerta queda en la tabla `AlertasEnviadas` (quién la envió, a quién, cuándo y si fue leída).
- Si el trabajador tiene la app abierta, ve además un aviso a pantalla completa con vibración. Al tocar la notificación o "Entendido" la alerta queda **leída** y el panel lo avisa en vivo.
- **Android (Chrome):** funciona con la app instalada o en el navegador. **iPhone/iPad:** solo funciona si la app está **instalada en la pantalla de inicio** (iOS 16.4 o superior).
- Al cerrar sesión, el celular deja de recibir las alertas de ese trabajador (así no llegan a otra persona si comparten teléfono).

Límites que conviene saber:
- Las notificaciones push web son *casi* tan fiables como las de WhatsApp, pero no iguales: el servidor confirma que **entregó** el mensaje al servicio de Google/Apple, no que el celular lo haya mostrado. La confirmación real es la lectura (cuando el trabajador la toca).
- Algunos fabricantes de Android (Xiaomi, Huawei, Oppo…) y el "ahorro de batería" pueden retrasar o bloquear notificaciones de apps en segundo plano. Se arregla en Ajustes → Batería → permitir sin restricciones, o dejando la app instalada.
- Si el trabajador desactiva las notificaciones o desinstala la app, el servidor lo detecta en el siguiente envío y elimina esa suscripción.
- Para entrega garantizada tipo WhatsApp (alta prioridad nativa) haría falta una app nativa con Firebase; el proyecto ya incluye Capacitor por si se quiere dar ese paso.

### Precisión y continuidad del GPS
- **Entrada:** exige una ubicación fresca y precisa (±50 m o menos por defecto). La app espera hasta 15 s a que el GPS mejore y, si no llega a esa precisión, no deja marcar y explica cómo mejorarla. El servidor lo verifica aparte, así que no se puede saltar. Si el rechazo es por el GPS, el ticket facial no se consume.
- **Durante el turno:** los puntos con precisión peor a ±100 m se descartan (no se guardan) y el trabajador ve el aviso. En el panel se ve la antigüedad de la última señal ("Sin señal GPS desde hace N min") y los trabajadores con GPS impreciso.
- **Límite de las aplicaciones web (PWA):** el navegador **deja de entregar el GPS cuando la pantalla se apaga o la app pasa a segundo plano**. La app mantiene la pantalla encendida durante el turno y avisa al trabajador, pero si bloquea el teléfono o cambia de aplicación el seguimiento se detiene (en iPhone es más estricto). Para seguimiento continuo en un vehículo hace falta una app nativa con servicio en segundo plano (el proyecto ya incluye Capacitor).

### App Android (rastreo con la pantalla apagada) — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
La app nativa es la misma interfaz dentro de Capacitor, más un **servicio en primer plano** (`client/android/.../TrackerService.java`) que captura el GPS y lo envía **por sí mismo** al servidor, sin depender del navegador. Sigue funcionando con la pantalla apagada, con la app cerrada y en modo de ahorro (Doze); si no hay internet, guarda los puntos en el teléfono y los envía después con su hora real; si el celular se reinicia en medio del turno, lo retoma.

Cómo se conecta con el servidor:
- Al marcar entrada la app pide `POST /api/location/track-token` (token que solo sirve para `POST /api/location/batch`, atado a ese turno, caduca en `TRACK_TOKEN_HOURS`=18 h) y se lo entrega al servicio.
- El servicio envía lotes a `/api/location/batch`. Si el servidor responde `SIN_TURNO` (salida marcada), el servicio se detiene solo.
- En `service/.env` añade `https://localhost` a `CORS_ORIGINS` (origen del WebView de la app), por ejemplo `CORS_ORIGINS=https://asistencia.smi-peru.com,https://localhost`.

Compilar el APK (requiere Android Studio; usa su JDK 21):
```bash
cd client
VITE_API_BASE_URL=https://asistencia.smi-peru.com npx vite build   # la app necesita la dirección absoluta del servidor
npx cap sync android
cd android
JAVA_HOME="C:/Program Files/Android/Android Studio/jbr" ./gradlew assembleDebug   # APK en app/build/outputs/apk/debug/
```
Cada trabajador debe conceder en el celular: ubicación precisa, **"Permitir todo el tiempo"**, notificaciones y batería "sin restricciones" (la app los guía paso a paso antes de la primera entrada). Xiaomi/Redmi/POCO además necesitan "Inicio automático".

**Alertas del supervisor en la app Android (hasta la 1.0.9):** viajaban en la respuesta de cada envío de ubicación (cada ~15 s; desde la app 1.0.8, cerca de un minuto). El servicio las muestra como notificación del sistema (suena y vibra, también con la pantalla apagada). Al tocarla, la app abre la alerta y la marca como leída. Una alerta sin leer se entrega durante 15 minutos; si el celular no tiene internet en ese momento, la recibe al reconectar. No usa Firebase.

**APK firmado (versión de entrega):**
- La llave de firma está en `C:\Users\LENOVO\SMI-GPS-llave\` (`smi-gps.jks` + `claves.txt` con las contraseñas). **Respáldala en al menos dos lugares fuera de la computadora** (USB, gestor de contraseñas). Si se pierde, no se podrá actualizar la app: habría que desinstalarla y reinstalarla en todos los celulares. Nunca se sube a git (`client/android/.gitignore`).
- `client/android/keystore.properties` (también fuera de git) le dice a Gradle dónde está la llave. En otra computadora hay que copiar la carpeta de la llave y crear ese archivo.
- Compilar: `VITE_API_BASE_URL=https://asistencia.smi-peru.com npx vite build`, `npx cap sync android`, y en `client/android`: `./gradlew assembleRelease`. El APK queda en `client/android/app/build/outputs/apk/release/app-release.apk`.
- Para publicar una versión nueva, sube `versionCode` (y `versionName`) en `client/android/app/build.gradle`: Android no instala encima una versión con el mismo `versionCode`.
- La versión de entrega solo admite HTTPS; la de depuración también HTTP (pruebas locales).

**Actualización obligatoria (desde la app 1.0.8):** al abrirla (y al volver a ella), la app consulta `GET /api/app/version`, que lee el archivo `version.json` junto al APK. Si el `versionCode` publicado es mayor que el instalado, muestra una **pantalla completa** y no se puede usar hasta instalar la versión nueva (botón **Descargar actualización**; en iPhone, **Actualizar**). Quien está **en turno** puede tocar **Continuar mi turno** para marcar almuerzo y salida; el rastreo no se detiene. Sin internet se exige lo último que la app supo. Las apps **1.0.7 o anteriores** no tienen esta pantalla (ver `minVersionCode`).

**Cuidado:** el `versionCode` de `version.json` debe ser **igual** al del APK publicado. Si es mayor, todos quedan bloqueados aun después de instalarlo. Para publicar una versión nueva:
1. En `client/android/app/build.gradle` sube `versionCode` (entero, siempre mayor) y `versionName`.
2. Compila el APK firmado (ver arriba) y súbelo, **reemplazando** `/var/www/smi_descargas/smi-gps.apk`.
3. Edita (o crea) `/var/www/smi_descargas/version.json` **después** de subir el APK:
```json
{
  "versionCode": 2,
  "versionName": "1.0.1",
  "minVersionCode": 1,
  "url": "https://asistencia.smi-peru.com/descargas/smi-gps.apk",
  "notas": "Qué cambia en esta versión (máx. 200 caracteres)"
}
```
`minVersionCode` solo lo usan las apps **1.0.7 o anteriores**: quien tenga una versión menor ve un aviso rojo arriba que **no puede cerrar** (no bloquea la app ni detiene el rastreo). Al publicar la 1.0.8 pon `9` para que lo vean así; la 1.0.8 y posteriores exigen siempre la versión publicada. No hace falta reiniciar el servidor (se relee cada 30 s). La ruta del archivo se puede cambiar con `ANDROID_VERSION_FILE` en `service/.env`.
**Impedir el ingreso con versiones anteriores (app Android 1.0.9 o posterior):** agrega en `version.json` el campo `"ingresoMinVersionCode": 10`. El servidor rechaza (`403 ACTUALIZAR_APP`) el ingreso y las acciones de trabajadores cuya app Android envíe una versión menor o ninguna (1.0.8 y anteriores no la envían). La 1.0.7 muestra el motivo como mensaje al intentar ingresar y cierra las sesiones abiertas; la 1.0.8 muestra además la pantalla completa. **Quien está en turno puede terminarlo** con la app anterior y el rastreo no se detiene. No afecta a iPhone ni al panel. Sin el campo, o con 0, no se bloquea a nadie, y nunca se exige más que el `versionCode` publicado. Orden: desplegar el servidor, subir el APK y recién entonces actualizar `version.json`. Para anularlo, quita el campo (se relee cada 30 s, sin reiniciar).

El aviso existe solo desde la versión 1.0.1 de la app: quien tenga la 1.0.0 debe instalar la 1.0.1 una vez a mano.

**Enlace de descarga y web instalada:** el service worker de la web respondía con la app a cualquier dirección, también a `/descargas/smi-gps.apk`: en un navegador que ya había entrado a la web no se descargaba nada. Se excluyen `/descargas/` y `/api/` (`navigateFallbackDenylist` en `client/vite.config.ts`). **Despliega la web antes de publicar un APK nuevo**; los teléfonos con la web ya guardada deben aceptar el aviso de actualización o cerrar todas las pestañas del sitio (mientras tanto sirve una pestaña de incógnito).

**Aviso de nueva versión en iPhone:** funciona igual, con el mismo `version.json`, usando el bloque `ios`. El botón dice **Actualizar** y abre la App Store o TestFlight (el enlace debe ser `https`).
```json
{
  "versionCode": 2,
  "versionName": "1.0.1",
  "url": "https://asistencia.smi-peru.com/descargas/smi-gps.apk",
  "ios": {
    "versionCode": 2,
    "versionName": "1.0.1",
    "minVersionCode": 1,
    "url": "https://apps.apple.com/app/idNUMERO_DE_LA_APP",
    "notas": "Qué cambia en esta versión"
  }
}
```
- `ios.versionCode` es el número de **Build** de Xcode (`CURRENT_PROJECT_VERSION`), no el "Version". Súbelo en cada envío a Apple y usa solo números enteros.
- Publica el bloque `ios` **después** de que la versión ya esté disponible para descargar.
- No pongas en `ios.minVersionCode` un número mayor que el de la versión que Apple está revisando: el revisor vería el aviso obligatorio.
- El servidor debe tener este cambio (`git pull` y reiniciar con PM2) para enviar el bloque `ios`; uno anterior simplemente no muestra el aviso en iPhone.

### Un turno, un dispositivo
Cada instalación de la app (o navegador) genera un identificador y lo envía en la cabecera `X-Device-Id`. Al marcar la entrada, el turno queda **atado a ese dispositivo** (`RegistroAsistencia.dispositivo_id`): solo él puede enviar la ubicación del turno. Si el mismo usuario abre la app en otro teléfono, ese teléfono muestra "Su turno está activo en otro dispositivo", **no registra ubicación** y su servicio se detiene; el servidor responde `409/403 OTRO_DISPOSITIVO`. Así dos celulares con el mismo usuario no mezclan sus puntos y no se puede dejar un teléfono quieto mientras el trabajador se mueve con otro.

Puesta en marcha (una vez): `npm run migrate-dispositivo` (añade la columna; con `--dry-run` solo muestra qué haría) y `pm2 restart smi-gps`. Sin la columna todo funciona como antes y el servidor avisa en el arranque.

Qué esperar:
- Los turnos que ya estaban activos al migrar, y los iniciados con versiones anteriores de la app (sin identificador), **no quedan atados**: cualquier dispositivo puede enviar ubicación hasta que termine ese turno.
- La app instalada (APK) y la web (PWA) cuentan como dispositivos distintos, aunque estén en el mismo teléfono.
- Si el trabajador borra los datos de la app o la reinstala a mitad de turno, el teléfono pasa a ser "otro dispositivo": debe registrar la salida y volver a marcar la entrada. La salida se puede registrar desde cualquier dispositivo (con verificación facial), por ejemplo si perdió el teléfono donde empezó el turno.

### Prueba de vida con retos aleatorios (anti-video)
El parpadeo fijo se podía esquivar con un video grabado frente a la cámara. Ahora, antes de capturar el rostro, la app pide una **secuencia distinta cada vez** de 3 movimientos tomados al azar entre: girar la cabeza a la izquierda, girar a la derecha, sonreír, abrir la boca y parpadear dos veces (60 secuencias posibles). Solo cuenta lo que ocurre **después** de pedirlo y con el rostro antes en reposo, con 4,5 s para cada movimiento. Al final se pide mirar de frente y quieto, y esa imagen es la que se compara con el rostro registrado. Además se compara la cara del inicio con la del final de la prueba (si cambia la persona o la foto, se rechaza).
- **Intentos fallidos:** desde la app 1.0.8, **cada** fallo se guarda en **Alertas de fraude** ("Falla en la prueba de vida") con la foto del intento (así se ve un video o una pantalla frente a la cámara); al 3.º se bloquea **30 segundos** (en las apps anteriores, 2 minutos). Los intentos se cuentan en el celular por 10 minutos. Las apps anteriores siguen avisando desde el 2.º.
- **Cámara:** se apaga tras un intento fallido y durante la espera, y se enciende al tocar **Reintentar con otra secuencia**. Para pedir autorización con la cámara apagada, el primer toque la enciende y el segundo envía la foto.
- **Diagnóstico:** junto a cada fallo se guarda, después de `|`, la etapa (`inicio`, `reposo` entre gestos, `gesto`, `final`), el gesto pedido, qué le faltó, las lecturas (ojos 0 abiertos – 1 cerrados, giro, boca, sonrisa), el máximo alcanzado, los fotogramas por segundo, la versión de la app y el teléfono. Sirve para decidir con datos si algún límite debe cambiar (hoy no se ha cambiado ninguno).
- **Ayuda al trabajador:** la app muestra una guía animada de los gestos la primera vez (botón **Ver cómo se hace**), la carita del gesto pedido durante la prueba y qué corregir ("Abra bien los ojos", "Mire de frente a la cámara"…).
- **Límite honesto:** frena el video grabado y el cambio de rostro, pero un atacante que reproduzca a mano clips cortos de cada movimiento según lo que pida la pantalla todavía podría intentarlo. Las capas posibles son un detector de pantallas con IA y comparar el rostro en el servidor.
- **Cómo comprobar el sentido del giro:** abre la web en el celular con `?debug` al final de la dirección (por ejemplo `https://asistencia.smi-peru.com/?debug`) y mira la línea de "giro" bajo la cámara: de frente marca ≈ 0.50 y al girar hacia **su izquierda** debe **subir** (≈ 0.65 o más). Si en un teléfono ocurre lo contrario, cambia `INVERTIR_GIRO` a `true` en `client/src/services/eyeBlink.ts`. La app instalada (APK) usa exactamente el mismo código.

### Autorización de la oficina (app 1.0.8 o posterior y web)
Tras 3 intentos fallidos de la prueba de vida (o si la verificación no carga en el celular), el trabajador puede tocar **Pedir autorización a la oficina**. La app envía una foto, la ubicación y el tipo de marcación (entrada, salida, inicio o fin de almuerzo).
- El servidor **compara el rostro** con el registrado: si no coincide, no se crea la solicitud y queda como "Suplantación de rostro". Quien no tiene el rostro registrado no puede pedirla. La entrada exige la misma precisión de GPS que una marcación normal.
- En el panel (**solo administradores**) aparece un aviso, el número en la pestaña del navegador y la pestaña **Autorizaciones**, con la foto registrada junto a la de la solicitud, la similitud, la ubicación y los fallos. **Alguien debe tener el panel abierto** a las horas de marcación: no envía avisos al celular de la oficina.
- Al **aprobar**, el servidor registra la marcación con la **hora de la solicitud** y la anota como autorizada (`metodo_validacion = autorizacion_oficina` en las entradas; nota en `RegistroAsistencia.notas`; el historial la marca "Autorizado por oficina"). Los almuerzos autorizados se identifican en la lista de solicitudes. Al **rechazar** se pide un motivo, que ve el trabajador.
- Una solicitud pendiente por trabajador; vence a los **30 minutos**. Si mientras tanto el trabajador marca con la prueba normal, la solicitud se anula sola.
- El trabajador debe **mantener la app abierta**: el rastreo GPS de una entrada autorizada empieza cuando su app se entera (consulta cada 10 s o al abrirla).
- Las solicitudes y sus fotos entran en los plazos de borrado (`RETENCION_FOTOS_DIAS`, `RETENCION_REGISTROS_DIAS`), en la copia y eliminación de datos del trabajador y en `limpiar-pruebas`.

**Puesta en marcha (en este orden):**
1. Probar primero en una base de pruebas: `npm run migrate-autorizaciones` y aprobar una solicitud de cada tipo (las consultas de aprobación solo se han probado con una base simulada).
2. En producción: respaldo de la base, `git pull`, `npm run migrate-autorizaciones -- --dry-run`, luego sin `--dry-run`, `cd client && npm run build`, `pm2 restart smi-gps`. Sin la tabla el servidor funciona como antes y la app no ofrece pedir autorización.
3. Compilar el APK **1.0.8** (`versionCode 9`), subirlo y actualizar `version.json`. Hasta que actualicen, quienes tengan la app anterior siguen marcando igual, sin la guía ni el botón de autorización. La web (PWA) se actualiza al desplegar.

### Alertas agrupadas en el panel
La pestaña **Alertas de fraude** muestra **una fila por trabajador, día y tipo de evento**, con la cantidad, el horario y un resumen; **Ver intentos** abre cada uno con su foto. No se borra ni se cambia ningún registro (`GET /api/attendance/fraud-groups`; considera las 3000 alertas más recientes).

### Recordatorios de marcación (almuerzo y salida)
En el panel, **Calendario y avisos → Recordatorios de marcación**, el administrador fija la hora de salida a almorzar y la de salida del trabajo (lunes a viernes, sábado y domingo) y si se avisa al cumplirse los minutos de almuerzo (`ALMUERZO_MINUTOS`). Sin nada guardado no se envía ningún aviso.
- Solo llegan a quien está **en turno** y todavía no marcó. Cada aviso se envía a la hora y se repite **una vez a los 15 minutos**. No se avisa a quien entró después de la hora, ni a quien tiene una autorización de la oficina pendiente para esa marcación. No hay recordatorio de entrada.
- El fin del almuerzo cuenta desde que **cada trabajador** lo inició, no por la hora del reloj.
- Las horas son las de la zona `BUSINESS_TZ` (por defecto `America/Lima`) y son las mismas para toda la empresa (no por proyecto ni por trabajador). Los feriados trabajados usan el horario del día de la semana que corresponda.
- **Cómo llegan:** igual que las alertas del supervisor. La app Android (también la ya instalada, **sin actualizar el APK**) los recibe con el envío de ubicación del turno y muestra una notificación con sonido (título "Alerta de SMI"); la app nueva rotula el cartel como "Recordatorio de marcación". En el navegador hace falta haber activado las notificaciones. Si el celular está sin internet, con la ubicación apagada o con la app cerrada a la fuerza, el aviso no llega; un servidor apagado más de 10 minutos tampoco envía los atrasados.
- Cada recordatorio queda en `AlertasEnviadas` (columna `recordatorio`) y se borra con los mismos plazos que las demás alertas.

**Puesta en marcha:** primero en una base de pruebas (solo se ha probado con una base simulada). En producción: respaldo, `git pull`, `npm run migrate-recordatorios -- --dry-run`, luego sin `--dry-run` (requiere las tablas de `npm run migrate-push`), `cd client && npm run build`, `pm2 restart smi-gps` y guardar las horas en el panel.

### Ubicación solo al marcar (app 1.0.10)
La empresa pidió guardar la ubicación **únicamente cuando el trabajador marca** entrada, inicio y fin de almuerzo y salida. Ya no hay recorrido.
- **App:** lee el GPS una vez en cada marcación (la entrada sigue exigiendo ±`GPS_MAX_ACCURACY_CHECKIN_M`; en almuerzo y salida, si no se logra una lectura buena se marca igual y queda "sin ubicación"). Ya no hay rastreo ni permiso "todo el tiempo": solo ubicación precisa **mientras se usa la app**, cámara y notificaciones. Durante el turno corre un servicio liviano de avisos (ver abajo).
- **Servidor:** el almuerzo guarda el GPS que envía la app (`latitud_inicio/fin` de `AlmuerzosTurno`; no hace falta migración) y esa posición pasa a ser la "en vivo" del trabajador. `/api/location/batch`, `/ping` y `/gps-evento` siguen respondiendo para las apps anteriores, pero **descartan lo que reciben**. Ya no se generan las alertas `SIN_SENAL_GPS`, `GPS_APAGADO` ni `PERMISO_UBICACION` (`SIN_SENAL_ALERTA_MIN` no tiene efecto).
- **Panel:** el mapa muestra la posición de la **última marcación**; **Ver marcaciones** (antes "Ver recorrido") abre un mapa con las marcaciones del turno y su estación; ya no hay batería ni "sin señal".
- **Datos anteriores:** los puntos de recorridos viejos siguen en `HistorialUbicaciones` pero ya no se muestran. Borrarlos es **irreversible** y lo decide la empresa (`npm run purge-historial -- --days=N`, con respaldo antes; o `RETENCION_UBICACIONES_DIAS`).
- **Aviso de privacidad:** el texto de la app ya no menciona rastreo ni batería.
- **Compilar:** `versionCode 11` / `1.0.10`. Quita del APK los permisos de ubicación en segundo plano, servicio en primer plano, arranque y batería. En `version.json` pon `versionCode`/`minVersionCode`/`ingresoMinVersionCode` en **11** para que todos pasen a esta versión.

**Avisos y recordatorios: servicio liviano (sin Firebase).** Se decidió no usar Firebase. Antes viajaban dentro de las respuestas del rastreo; ahora, durante el turno, la app Android deja un servicio en primer plano que **cada ~2 minutos pregunta al servidor si hay avisos** (`GET /api/avisos`, con el token del turno) y los muestra como notificación con sonido. No usa el GPS ni necesita cuentas ni claves.
- **Retraso:** un aviso tarda unos minutos en llegar (hasta ~2 con el celular en uso; más si el celular lleva rato quieto con la pantalla apagada, porque Android atrasa las alarmas en reposo profundo; llegan antes si el trabajador está en movimiento o con el celular cargando). Las alertas se entregan si tienen menos de 15 minutos. Con la app cerrada a la fuerza (deslizada y detenida desde Ajustes) o sin internet no llegan hasta que vuelva la conexión o se abra la app.
- **Notificación fija:** mientras dura el turno aparece una notificación discreta "Turno activo · Recibiendo avisos de la oficina" (canal `smi_avisos`, importancia baja). Se quita sola al marcar la salida.
- **Salida forzada por un administrador:** el servicio lo detecta en su siguiente consulta, muestra "Su turno ha terminado…" y se detiene.
- **Qué hace el servicio:** arranca al abrir la app con un turno activo (pide también el permiso de notificaciones), se renueva el token cada vez que se abre la app, vuelve a arrancar si el celular se reinicia y se detiene al marcar la salida, al cerrar sesión o si el servidor dice que el turno terminó. No se usa ningún permiso de batería: si el fabricante (Xiaomi, Samsung…) cierra la app en segundo plano, los avisos se retrasan hasta que se abra.
- **Panel:** "push activo" de un trabajador es verdadero si tiene el navegador suscrito o si su app Android consultó avisos en los últimos 8 minutos.
- iPhone: iOS no permite este servicio; los avisos solo podrían llegar con notificaciones push de Apple (APNs), que requieren la cuenta de Apple. Pendiente para la fase iPhone.
- Orden de despliegue: servidor (pull, compilar la web, reiniciar; no hay migraciones nuevas) → compilar y probar el APK → subir el APK → `version.json`.

### Cambio de ubicación durante el turno (app 1.0.11)
La empresa pidió que, si un trabajador cambia de lugar durante el turno (por ejemplo, empieza en la estación E10 a las 7:00 y a las 11:00 pasa a la E02), su ubicación pueda actualizarse **sin perder el historial**.
- **App:** durante el turno aparece el botón **Actualizar mi ubicación** (no aparece en el almuerzo ni si el turno es de otro dispositivo). Lee el GPS del momento y exige la misma precisión que la entrada (`GPS_MAX_ACCURACY_CHECKIN_M`, ±50 m por defecto). **No pide reconocimiento facial.** Muestra en qué estación quedó, o a cuántos metros está de la más cercana.
- **Servidor:** `POST /api/attendance/ubicacion`. Cada actualización es una fila nueva en `CambiosUbicacion` (fecha, coordenadas, precisión, estación): nunca se sobrescribe la anterior. La última pasa a ser la ubicación «en vivo» del trabajador y el mapa del panel se mueve al instante. Límites: **60 s** entre una y otra y **30 por turno** (respuestas 429 con el motivo).
- **Panel:** **Ver marcaciones** muestra cada cambio como «Cambio de ubicación», con su hora, su estación y un punto morado en el mapa.
- **Datos personales:** la tabla entra en la exportación de datos de un trabajador, en su eliminación, en `limpiar-pruebas` y en la retención (`RETENCION_REGISTROS_DIAS`). El aviso de privacidad de la app dice ahora que la ubicación se lee al marcar **o cuando el trabajador la actualiza**: la empresa debe comunicarlo a sus trabajadores.
- **Puesta en marcha:** primero en la base de pruebas (la lógica se probó con una base simulada: `node --test service/probar-cambios-ubicacion.mjs`; el SQL no se ha ejecutado contra SQL Server). En producción: respaldo, `git pull`, `npm run migrate-cambios-ubicacion -- --dry-run`, luego sin `--dry-run`, `cd client && npm run build`, `pm2 restart smi-gps`. Sin la tabla el servidor funciona como antes y el endpoint responde 503.
- **Compilar:** `versionCode 12` / `1.0.11`. Los trabajadores con la 1.0.10 siguen funcionando (solo les falta el botón), así que **no hace falta exigir la actualización**: en `version.json` pon `versionCode` 12 y deja `minVersionCode` e `ingresoMinVersionCode` en 11.

### Ingreso solo con DNI y marcación sin gestos (app 1.0.12)
La empresa pidió dos simplificaciones: que muchos trabajadores no logran pasar los gestos de la prueba de vida, y que la contraseña sea igual al DNI (escribirlo dos veces no aporta nada). Ambas se activan **en `service/.env` de cada instalación** y vienen **apagadas por defecto** (la demo y otros clientes siguen como siempre):
- `LOGIN_SIN_CLAVE=true`: el trabajador entra **solo con su DNI**. Aplica únicamente al ingreso con DNI; el ingreso antiguo por nombre, los administradores y los supervisores **siguen con su clave**. Un DNI que no existe o de un trabajador inactivo se rechaza como antes, y el límite de intentos por dirección IP y por cuenta se mantiene.
- `PRUEBA_VIDA_GESTOS=false`: al marcar **no se piden gestos**. La app muestra la cámara y el botón **Tomar foto y verificar**; el servidor compara el rostro con el registrado como siempre (`SUPLANTACION_ROSTRO` si no coincide). No se carga el módulo de parpadeo, así que también abre más rápido.
- **La app lee ambos ajustes del servidor** (`GET /api/public/config-app`): cambiarlos no exige compilar otra vez, solo reiniciar `pm2`. Con un servidor sin actualizar rige lo anterior (contraseña y gestos).
- **Pedir autorización a la oficina:** sin gestos ya no hay «fallos de prueba de vida». Ahora cuentan también los rostros que no coinciden (`SUPLANTACION_ROSTRO`): tras **3 en 10 minutos** el trabajador puede pedir autorización, como antes con los fallos de gestos.
- **Qué pierde la seguridad (conviene decirlo a la empresa):** el DNI no es secreto y sin gestos una foto o un video del compañero ya no se frena en el celular. Lo que queda: la comparación del rostro en el servidor, un turno por dispositivo, y que cada marcación guarda la **foto del intento y el porcentaje de parecido**. Se revisan en el historial de asistencias (foto de cada marcación) y en **Alertas de fraude** (rostros que no coinciden).
- **Quién necesita la app nueva:** las apps 1.0.11 o anteriores siguen mostrando el campo de contraseña (con `LOGIN_SIN_CLAVE=true` el servidor la ignora, pueden escribir cualquier número de 4 a 6 cifras) y **siguen pidiendo gestos**. Para que desaparezcan hay que publicar la **1.0.12** (`versionCode 13`).
- **Aviso de privacidad:** sin gestos, la línea sobre los gestos de la prueba de vida deja de mostrarse. No hace falta subir `PRIVACIDAD_VERSION`.
- **Puesta en marcha:** `git pull`, `cd client && npm run build`, añadir las dos líneas a `service/.env`, `pm2 restart smi-gps`. Probar con un trabajador de prueba: entrar solo con DNI y marcar con la foto. Luego compilar el APK 1.0.12 y publicarlo (`versionCode` 13 en `version.json`; los mínimos pueden quedar en 11).
- **Para volver atrás:** `LOGIN_SIN_CLAVE=false` y `PRUEBA_VIDA_GESTOS=true` y reiniciar. Las contraseñas (PIN) siguen guardadas y nadie las perdió.

### Ahorro de batería (app Android 1.0.8) — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
- **Envíos agrupados:** el teléfono guarda cada punto con su hora y envía como mucho **una vez por minuto** (antes, uno por cada lectura, cada ~15 s). Se envía de inmediato al apagar o encender la ubicación, al empezar a moverse y antes de marcar la salida.
- **Quieto:** tras **3 minutos** sin alejarse más de ~50 m (o más que el margen de error del GPS) pide **una lectura por minuto**, con la misma precisión. Apenas una lectura muestra movimiento vuelve a cada 15 s; esa detección puede tardar hasta un minuto, y en ese primer minuto el recorrido tiene menos detalle (`RitmoGps.java`).
- **Efecto en el panel:** el mapa en vivo, las alertas y los recordatorios llegan con hasta ~1 minuto de retraso. "Sin señal" y los huecos del recorrido pasan de 90 s a **3 minutos** (también para las apps anteriores). El aviso en Alertas de fraude sigue en `SIN_SENAL_ALERTA_MIN` (5 min).
- **Sin medir todavía:** no se sabe cuánta batería ahorra. Antes de repartir el APK, instalarlo en un teléfono, hacer un turno normal (con tramos quieto, a pie y en vehículo) y comparar en Ajustes → Batería el porcentaje y el tiempo de GPS y "bloqueos de inactivación" de la app, además del recorrido en el panel.
- **Orden:** desplegar el servidor y la web **antes** de repartir el APK 1.0.8; si no, el panel anterior marcaría "sin señal" a quien está quieto. No aplica a iPhone ni a la web (PWA).

**App en segundo plano (app 1.0.8, Android y iPhone):** fuera de la vista se detienen los cronómetros de la pantalla; durante un turno con el rastreo activo también se corta la conexión en vivo. El GPS y los envíos no cambian. Las alertas y recordatorios llegan como notificación del rastreo (hasta ~1 minuto); si el trabajador abre la app sin tocar la notificación, no ve el cartel dentro de la app. Ahorro **sin medir**; falta probarlo en un celular real (por ejemplo, enviar una alerta y forzar una salida con la app en segundo plano).

### Pantalla de permisos (app Android 1.0.8) — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
Antes de la primera entrada aparece un **asistente**: el trabajador toca **Activar permisos** y la app pide un paso a la vez, con un dibujo de dónde tocar (`NativePermissionsModal.tsx`, `pasosPermisos.ts`).
- Las ventanas de Android (ubicación precisa, notificaciones, batería) se abren solas al segundo y medio; para la ubicación encendida y **"Permitir todo el tiempo"** hay que tocar **Abrir ajustes**. Lo ya concedido se salta.
- La batería es obligatoria solo en las marcas que cierran apps (si no, se puede saltar). Samsung y Xiaomi tienen un último paso opcional, que la app no puede comprobar.
- También se puede tocar el círculo de un paso en la pantalla inicial. Al terminar dice "Listo" y continúa con la entrada.
- Los dibujos son orientativos: cada marca y versión de Android muestra las ventanas algo distinto. **Probar en celulares reales.**

### Trabajadores: solo la aplicación (la web queda para administradores)
- En el navegador, `/` y `/trabajador` muestran "Marque desde la aplicación" con el enlace de descarga; `/admin` no cambia.
- El servidor rechaza (`403 SOLO_APP`) el ingreso y las acciones de trabajadores que lleguen desde un navegador, también desde una web ya guardada en el celular. La app (incluida la 1.0.7) y el rastreo nativo no se ven afectados. `TRABAJADOR_WEB=true` en `service/.env` vuelve a permitirlo.
- **Antes de desplegar:** quien hoy marque desde el navegador (por ejemplo, con iPhone) se queda sin forma de marcar hasta instalar la app. La app de iPhone todavía no está publicada.

### Permiso "todo el tiempo" quitado durante el turno (app 1.0.8, Android y iPhone) — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
Si durante un turno el teléfono deja de permitir la ubicación **"todo el tiempo"** (iPhone: **"Siempre"**) o la ubicación **precisa**, por ejemplo al elegir "solo mientras se usa la app":
- La app muestra una pantalla que bloquea, con **Cambiar permiso**, **Abrir ajustes** y **Registrar salida** (la salida sí se puede marcar). Se cierra sola al corregirlo.
- El teléfono avisa con una notificación y lo informa al servidor, que registra `PERMISO_UBICACION` y, al corregirlo, `PERMISO_RESTABLECIDO` en Alertas de fraude. La tarjeta del trabajador dice `Sin permiso "todo el tiempo"`.
- **Hora:** es la de la detección, que puede ser posterior al cambio. Android cierra la app al quitar un permiso; una alarma lo revisa cada 15 minutos aprox. (más en teléfonos con ahorro de batería; si se fuerza la detención de la app, recién al abrirla). En iPhone se detecta cuando iOS vuelve a activar la app.
- Necesita el servidor actualizado: uno anterior ignora estos avisos.

### iPhone con las mismas novedades
La rama une la app de iPhone con las novedades 1.0.8: guía de gestos, autorización de la oficina, recordatorios, asistente de permisos (pasos propios de iPhone; las notificaciones son opcionales), aviso de permiso quitado y ahorro de batería (envíos cada minuto; quieto, un punto por minuto con precisión de ~10 m en vez de la máxima).
- **Probado:** compila para el simulador y la lógica de reposo pasa pruebas; **falta probarlo en un iPhone real** (permisos, rastreo con pantalla apagada y batería).
- Para publicarlo en TestFlight o App Store hay que subir el número de **Build** en Xcode y publicar el bloque `ios` de `version.json`.

### Almuerzo dentro del turno (app 1.0.3 o posterior y web)
Durante un turno activo el trabajador toca **Iniciar almuerzo** y, al volver, **Terminar almuerzo**; ambos momentos exigen verificación facial con prueba de vida y guardan foto y similitud. El **GPS NO se detiene**: sigue registrándose igual (en la web y en el servicio de Android). Las horas del turno **no se descuentan** (solo se registra el almuerzo).
- **Panel:** la tarjeta del trabajador muestra "En almuerzo" (turquesa; no cuenta como "fuera de zona"), cuántos minutos lleva de los permitidos y se pone en rojo si se pasa; hay una tarjeta de resumen "En almuerzo". El historial tiene la columna "Almuerzo" (inicio–fin y minutos) y el CSV suma sus columnas. El visor de recorrido dibuja en turquesa los puntos del almuerzo y muestra las dos fotos.
- **Reglas:** `ALMUERZO_MINUTOS=60` (tiempo permitido) y `ALMUERZOS_POR_TURNO=1` en `service/.env`. Si el trabajador marca salida (o el administrador fuerza la salida) con el almuerzo abierto, se cierra solo. Solo se puede iniciar desde el dispositivo que marcó la entrada.
- **Puesta en marcha (una vez):** `npm run migrate-almuerzo` (crea la tabla `AlmuerzosTurno`; con `--dry-run` solo simula) y `pm2 restart smi-gps`. Sin la tabla el botón no aparece y el servidor lo avisa en el arranque.

### Días no laborables / feriados (calendario)
En un día no laborable **toda la aplicación queda bloqueada** para los trabajadores: no pueden ingresar con su PIN ni marcar asistencia. El bloqueo lo hace el **servidor** (no solo la pantalla), así que también vale para sesiones ya abiertas y para versiones viejas de la app.
- **Qué es "no laborable":** se decide por este orden → 1) lo que el administrador fijó para esa fecha (habilitar o bloquear) · 2) los **días libres fijos de la semana** (por ejemplo, domingos) · 3) los **feriados de Perú precargados** · 4) si nada aplica, día laborable. Por defecto **no hay días libres fijos** (configúralos en la pestaña *Calendario*), pero los feriados precargados **sí bloquean** hasta que el administrador los habilite.
- **Pestaña "Calendario" del panel (solo administrador escribe; el supervisor mira):** calendario por mes; al tocar un día se puede *Habilitar la app este día*, *Bloquear la app este día*, *Quitar mi decisión* y **autorizar a trabajadores concretos** (por trabajador y por fecha) aunque el día esté bloqueado. No se pueden cambiar días que ya pasaron.
- **Intentos:** si un trabajador pone su PIN correcto o usa una sesión abierta en un día bloqueado, se rechaza (403 `DIA_NO_LABORABLE`) y **queda anotado en "Alertas de fraude"** como "Intento en día no laborable" (una anotación cada 10 minutos por trabajador, sin foto). En el celular ve una pantalla con el motivo; la pantalla de ingreso avisa de antemano.
- **Quien ya tiene un turno abierto** puede seguir y terminarlo (por ejemplo, un turno nocturno que cruza la medianoche hacia un feriado); el rastreo GPS de ese turno no se corta.
- **Zona horaria:** "hoy" se decide con `BUSINESS_TZ` (por defecto `America/Lima`), no con la hora de la VPS.
- **Los feriados son una SUGERENCIA.** Están en `service/feriados-peru.mjs` (fijos + Jueves/Viernes Santo calculados): Año Nuevo, Día del Trabajo, 7 jun, San Pedro y San Pablo, 23 jul, Fiestas Patrias (28-29 jul), 6 ago, Santa Rosa de Lima, 8 oct, Todos los Santos, 8 y 9 dic, Navidad. **Verifícalos con el decreto oficial (El Peruano)** cada año: el Gobierno puede declarar días no laborables adicionales o mover alguno. Si falta uno, bloquéalo desde el calendario; si uno sobra o ese día se trabaja, usa *Habilitar la app*.
- **Puesta en marcha (una vez):** `npm run migrate-calendario` (crea `CalendarioDias`, `CalendarioExcepciones` y `CalendarioConfig`; con `--dry-run` solo simula) y `pm2 restart smi-gps`. **Sin las tablas el bloqueo NO funciona** (nadie queda bloqueado) y el servidor lo avisa en el arranque.
- **Para ver la pantalla de bloqueo en el APK** hace falta la app 1.0.4; con una versión anterior el servidor igual rechaza el ingreso y el trabajador ve el mensaje del servidor en una alerta.

### Batería del teléfono (app Android 1.0.2 o posterior) — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
Con cada punto GPS la app lee el porcentaje de batería y si el teléfono está conectado al cargador (lo entrega el sistema sin permisos ni gasto extra) y lo envía junto a la ubicación. Se ve en:
- **Tarjeta de cada trabajador** (Personal en Turno): "62 %", en ámbar por debajo de 30 %, en rojo por debajo de 15 %, y en verde con "· cargando". Si además está "Sin señal GPS" y su última batería fue de 10 % o menos, el panel avisa que probablemente el teléfono se apagó.
- **Visor de recorrido:** curva de batería del turno (franja verde = cargador conectado) y consumo medio por hora sin contar los tramos con cargador (solo si hubo al menos 30 min sin cargador).

Puesta en marcha (una vez): `npm run migrate-bateria` (añade `bateria` y `cargando` a `HistorialUbicaciones` y `UbicacionesEnVivo`; son columnas NULL, se crean al instante; con `--dry-run` solo muestra qué haría) y `pm2 restart smi-gps`. Sin las columnas todo funciona como antes y el servidor lo avisa en el arranque. Las versiones anteriores de la app no envían batería: esos turnos muestran "Sin datos de batería". Los puntos guardados sin internet conservan la batería que tenían al capturarse. La versión web (PWA) no envía batería.

### Ubicación apagada o sin señal durante el turno — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
Tres medidas, todas con alerta en **Alertas de fraude** (y aviso en pantalla al administrador conectado). **No necesitan migración**: reutilizan la tabla de alertas existente.
- **Falta de señal (servidor, sirve con cualquier versión de la app y con la web):** cada minuto el servidor busca trabajadores en turno que llevan más de `SIN_SENAL_ALERTA_MIN` minutos (por defecto 5, mínimo 2, `0` = desactivado) sin enviar ubicación y crea una alerta **"Sin señal GPS en turno"** con la hora desde la que no hay datos. Una sola alerta por interrupción. Causas posibles: sin internet, app cerrada, celular apagado o ubicación apagada sin conexión.
- **Ubicación apagada (app Android 1.0.7 o posterior):** el servicio detecta al instante que el trabajador apaga la ubicación del celular y registra **"Apagó la ubicación (GPS)"** y, al volver a encenderla, **"Reactivó la ubicación (GPS)"** con cuánto tiempo estuvo apagada. Si en ese momento no hay internet, el aviso se guarda en el celular y se envía al volver la conexión con su hora real. Cuando el celular ya avisó que apagó la ubicación, no se repite la alerta de falta de señal.
- **Presión sobre el trabajador (app 1.0.7):** notificación fuerte que no se quita deslizando y lleva a los ajustes de ubicación (se repite cada 2 min mientras siga apagada), y con la app abierta una pantalla que se bloquea hasta que la reactive.
- **Límites:** Android no permite impedir que se apague la ubicación (solo con gestión de dispositivos de empresa); se detecta y deja evidencia. Si el celular no tiene internet ni ubicación a la vez, el administrador ve la alerta de falta de señal pero no sabe dónde estuvo.
- **Puesta en marcha:** `git pull`, `cd client && npm run build`, `pm2 restart smi-gps`; opcional `SIN_SENAL_ALERTA_MIN` en `service/.env`. Subir el APK 1.0.7 y poner `versionCode 8` / `"1.0.7"` en `version.json`.

### Proyectos (agrupan las estaciones)
En la pestaña **Estaciones** el administrador crea **proyectos** (por ejemplo "Metro de Lima") y asigna cada estación a uno. Las estaciones se muestran agrupadas por proyecto (grupos plegables, con filtro), el selector **Proyecto** aparece al crear o editar una estación (también al registrarla desde el mapa) y el **historial de asistencia** se puede filtrar por proyecto (el CSV incluye la columna Proyecto). Un proyecto con estaciones no se puede eliminar hasta moverlas o eliminarlas. Los supervisores ven los proyectos pero no los modifican.
- **Necesita migración (una vez por instalación, cada una con su propia base de datos):** `npm run migrate-proyectos` (o `node service/migrate-proyectos.mjs --dry-run` para ver qué haría) y luego reiniciar el servidor. Crea la tabla `Proyectos` y la columna opcional `EstacionesTrabajo.proyecto_id`; las estaciones existentes quedan "Sin proyecto". Sin la migración el panel funciona como antes y no muestra proyectos.
- **Puesta en marcha:** `git pull`, `npm run migrate-proyectos`, `cd client && npm run build`, `pm2 restart <proceso>`. En la demo, hacerlo en su carpeta (`GPS_DEMO`, `demo-gps`).

### Plan de la instalación: máximo de trabajadores
Cada cliente tiene su propia instalación, así que su plan se fija en su `service/.env` con `MAX_TRABAJADORES=50` (vacío o ausente = sin límite; SMI y la demo siguen sin límite). Solo quien administra el servidor puede cambiarlo; para subir o bajar de plan se edita el número y se reinicia (`pm2 restart <proceso>`).
- **Qué cuenta:** solo los trabajadores **activos**. Los administradores, los supervisores y las cuentas dadas de baja no cuentan, así que el cliente puede rotar personal dando de baja.
- **Qué bloquea:** al llegar al máximo no se puede **dar de alta** (panel y `agregar-trabajadores.mjs`) ni **reactivar** a un trabajador dado de baja; el servidor responde con un mensaje claro ("Su plan permite N trabajadores activos…"). Reactivar a quien ya está activo no consume cupo.
- **Si ya hay más trabajadores que el límite** (por ejemplo, al bajar de plan): no se desactiva a nadie; solo se bloquean las altas nuevas hasta que bajen del máximo.
- **Panel:** en *Personal y biometría* se ve "Plan: 38 / 50 activos" (ámbar desde el 90 %, rojo al completarse). No hace falta migración.
- **Límites:** no controla el pago ni el vencimiento del plan (eso se gestiona aparte), y quien tenga acceso al servidor puede cambiar el número.

### Salida forzada por un administrador
En **Personal en Turno** (y en el historial, en los turnos activos) el administrador tiene el botón **Forzar salida**: cierra el turno **sin verificación facial ni foto**, con la hora actual y la última ubicación conocida del trabajador. Pide un motivo obligatorio (3 a 200 caracteres) que queda en `RegistroAsistencia.notas` como `SALIDA FORZADA por <código> <nombre>: <motivo>`; el historial la marca con la etiqueta "Forzada". Solo el rol `administrador` puede hacerlo (no los supervisores) y no se puede deshacer. Si el trabajador tiene la app abierta se entera al instante; la app Android además muestra una notificación y detiene su servicio de GPS en el siguiente envío (hasta ~15 s; desde la app 1.0.8, cerca de un minuto).

### Recorrido de un turno (panel de administración) — **reemplazado en la 1.0.10 (ver «Ubicación solo al marcar»)**
En **Historial de asistencia** (botón "Ver recorrido" de cada turno) y en **Personal en Turno** (turnos activos) se abre un visor con el recorrido sobre el mapa: tramos verdes dentro de una estación y naranjas fuera de zona, huecos de señal punteados (más de 3 minutos sin ubicación), distancia, tiempo dentro/fuera y reproducción del recorrido. Un turno activo se actualiza solo cada 15 s. Lee los puntos de `HistorialUbicaciones`, por lo que **desaparecen del visor cuando la retención los borra**. Antes de usarlo en producción ejecuta una vez `npm run migrate-historial` (crea el índice `IX_HistorialUbicaciones_asistencia`; con muchos puntos tarda un poco).

Pendiente para producción: subir el servidor con los endpoints nuevos (`/api/location/batch` y `/api/location/track-token`) y publicar el APK en una ruta del dominio.

### Marca propia de una instalación (demostración o cliente nuevo)
Cada instalación puede mostrar **su propio nombre** en lugar del logo de SMI. Sin configurar nada, todo sigue como siempre (logo y nombre de SMI).
- **Web:** en `client/.env` pon `VITE_BRAND_NAME=Nombre de la marca` y compila (`npm run build:prod`). El nombre se muestra como texto en lugar del logo (ingreso, encabezados, pie), en el título de la pestaña, en el nombre de la app instalada y en las marcas de agua de las fotos.
- **Servidor:** en `service/.env` pon `BRAND_NAME=Nombre de la marca` (sale en las alertas al celular) y reinicia con `pm2 restart`.
- Quedan sin cambiar los **íconos** (favicon y el ícono de la app instalada), que siguen siendo los de SMI hasta que se agreguen los del cliente en `client/public`.
- El **APK Android** lleva su nombre y su dirección fijos al compilarse: cada cliente necesita su propio APK.

### Segunda instalación en el mismo servidor (demostración)
Cada instalación va en su propia carpeta (`/var/www/<nombre>`), con su propio `.env`, **su propia base de datos** y un usuario de base de datos que solo accede a ella, su propio puerto y proceso de PM2, y su dirección en nginx con su certificado. Nunca se comparte la base ni las claves con otra instalación. Ejemplo hecho: `demo.woditek.com` -> carpeta `smi_gps_demo`, base `GPS_DEMO`, puerto 3011, proceso `demo-gps`.
- Al pedir el certificado con `certbot --nginx`, si hay un bloque comodín (`*.dominio`) `certbot` puede instalar el certificado en ese bloque. El bloque de la instalación debe tener **su propio** `listen 443 ssl` con su certificado.
- **APK propio de cada instalación:** el APK queda fijo a su servidor, así que hay uno por instalación (SMI, demo, cada cliente). El nombre, el identificador y la marca de las notificaciones se cambian al compilar con `-PappId`, `-PappName` y `-PappBrand` de Gradle (y `APP_ID`/`APP_NAME` para Capacitor); sin ellos se compila la app de SMI. El identificador distinto permite instalar varias en el mismo celular. Para la demo: `cd client` y `.\compilar-apk-demo.ps1` (opcional `-Marca "Nombre"`, el mismo que `VITE_BRAND_NAME` de la demo web) → `client\android\app\build\outputs\apk\release\demo-gps.apk` (`pe.woditek.gpsdemo`, "Demo GPS Asistencia", apunta a `https://demo.woditek.com`). El script deja en el proyecto la web de la demo (carpetas que no van a git): para compilar SMI de nuevo usa los pasos de arriba (vite build con la dirección de SMI + `cap sync` + `assembleRelease`). Un cliente nuevo se compila igual con su dirección, nombre e identificador (`.\compilar-apk-demo.ps1 -Url https://… -AppId pe.cliente.gps -Nombre "…" -Marca "…"`; el APK saldrá con el nombre `demo-gps.apk`: renómbralo).
- En el `service/.env` de esa instalación: `CORS_ORIGINS` debe incluir `https://localhost` (el origen interno de la app) y conviene `ANDROID_VERSION_FILE` con su propia ruta, para que no lea el `version.json` de SMI.
- Para crear la base con datos de ejemplo se usa `node service/init-db.mjs --force-destroy-all-data` (**borra todo** lo que haya en la base del `.env`: comprobar siempre `DB_NAME`) y luego todas las migraciones en orden: `face-recognition photos security turnos historial dispositivo bateria almuerzo calendario push privacidad dni`.

### Ingreso del trabajador con DNI y contraseña
El trabajador ya no busca su nombre en una lista: escribe su **DNI** y su **contraseña** (el mismo PIN de 4 a 6 dígitos de siempre). Así la pantalla de ingreso no muestra ningún nombre.
- **Puesta en marcha (una vez):** `npm run migrate-dni` (añade `Usuarios.dni`, único; con `--dry-run` solo simula) y `pm2 restart smi-gps`.
- **El código del trabajador pasa a ser su DNI** (por ejemplo, `EMP-106` -> `74027616`). Los administradores y supervisores conservan su código (`ADM-001`). El historial no se pierde: está ligado al trabajador, no a su código.
- **Cargar los DNI de los trabajadores que ya existen, con un archivo** (`service/cargar-dnis.mjs`):
  1. `node service/cargar-dnis.mjs --listar` crea `dnis.csv` con los trabajadores actuales (columnas `codigo_actual,nombre,dni`, con `dni` vacío).
  2. Edita `dnis.csv` (por ejemplo con `nano`) y escribe el DNI de cada uno en la tercera columna.
  3. `node service/cargar-dnis.mjs` **simula**: valida (formato, repetidos, códigos que no existen) y muestra qué cambiaría; no toca nada.
  4. `node service/cargar-dnis.mjs --apply` aplica los cambios en una sola transacción. Luego `pm2 restart smi-gps`.
  5. **Borra `dnis.csv`** al terminar (contiene datos personales). Ya está en `.gitignore` para que no se suba a git.
- **Dar de alta varios trabajadores nuevos con un archivo** (`service/agregar-trabajadores.mjs`): crea un archivo con una línea por persona (`DNI`, tabulador o espacio, `nombre completo`), ejecuta `node service/agregar-trabajadores.mjs --archivo=nuevos.txt` (**simula**: no crea nada, avisa de DNI repetidos o de alguien que ya existe con ese nombre) y luego con `--apply`. Al aplicar muestra la **contraseña (PIN) de cada uno una sola vez**: entrégasela. Borra el archivo después (tiene datos personales).
- **Trabajadores nuevos:** el panel pide solo el DNI (obligatorio; 8 dígitos, o 8 a 12 letras y números para carnet de extranjería o pasaporte) y el código se asigna solo. No puede repetirse. Para corregir el DNI de alguien: *Personal y biometría* → **Datos** → DNI (el código cambia con él).
- Las tarjetas sin DNI muestran "Sin DNI: no puede ingresar".
- **Transición sin cortar a nadie:** mientras `LOGIN_SOLO_DNI=false` (valor por defecto), las apps anteriores siguen ingresando por nombre y la lista pública de nombres sigue disponible. La app nueva (1.0.6) y la web ya piden el DNI.
- **Cuando todos tengan la app 1.0.6 y su DNI cargado**, pon `LOGIN_SOLO_DNI=true` y reinicia: se apaga el ingreso antiguo por nombre y la lista pública de nombres queda vacía (ya no se publica ningún nombre).
- El DNI es un dato personal más: figura en el aviso de privacidad y en la copia de datos del trabajador.
- Para quitar a un trabajador (por ejemplo, de prueba): *Personal y biometría* → **Datos** → *Eliminar todos sus datos* (pide escribir su código de empleado). Es irreversible.

### Protección de datos personales: plazos, aviso en la app y derechos del trabajador
Complementa el aviso de privacidad y la guía para la empresa (documentos aparte). Todo se activa con una migración y variables en `service/.env`.

**1. Borrado automático por plazos** (`service/retencion.mjs`; el servidor lo ejecuta solo cada 24 h)
- `RETENCION_FOTOS_DIAS=N` borra las **fotos** de verificación (entrada, salida, almuerzo y alertas de fraude) de más de N días; la asistencia (horas) se conserva.
- `RETENCION_REGISTROS_DIAS=N` borra las **asistencias terminadas** (con sus almuerzos y recorridos GPS), las alertas de fraude y los avisos de más de N días.
- Los puntos GPS siguen con `RETENCION_UBICACIONES_DIAS`. Mínimo 30 días en los dos nuevos (7 en GPS); vacío = no borrar nunca. Nunca se tocan turnos activos.
- A pedido: `npm run purgar-vencidos -- --fotos=365 --registros=1095` **solo cuenta**; con `--apply` borra. Es irreversible: haz un respaldo antes.
- Los plazos que configures deben ser los mismos que figuran en el aviso que se entrega al trabajador.

**2. Aviso de privacidad dentro de la app** (app Android 1.0.5 o posterior y web)
- Una vez: `npm run migrate-privacidad` (tabla `AceptacionesPrivacidad`; con `--dry-run` solo simula) y `pm2 restart smi-gps`.
- Completa en `service/.env` los datos de la empresa que ve el trabajador: `EMPRESA_NOMBRE`, `EMPRESA_RUC`, `EMPRESA_DOMICILIO`, `EMPRESA_CORREO_DATOS`, `EMPRESA_PROVEEDOR`, `EMPRESA_PAIS_SERVIDOR`, `EMPRESA_ALTERNATIVA_SIN_AUTORIZACION` y `EMPRESA_DIAS_ROSTRO_TRAS_CESE`. Los plazos que muestra salen de las variables `RETENCION_*`.
- `EXIGIR_ACEPTACION_PRIVACIDAD=true` hace obligatorio el aviso: el trabajador debe marcar las tres autorizaciones (rostro, ubicación, datos) antes de usar la app. Queda guardado cuándo, qué versión y desde qué dispositivo. Quien ya tiene un turno abierto puede terminarlo. **Actívalo cuando todos tengan la app 1.0.5**: con una versión anterior la app no muestra el aviso y el servidor rechaza sus peticiones con un mensaje.
- Si cambias el texto del aviso, sube `PRIVACIDAD_VERSION` (todos deberán aceptar de nuevo). La pestaña *Personal y biometría* muestra quién aceptó y quién está pendiente.

**3. Derechos del trabajador desde el panel** (pestaña *Personal y biometría* → botón **Datos**; solo administradores)
- **Corregir datos** (rectificación): nombre, cargo, correo y teléfono.
- **Generar un PIN nuevo**: aleatorio, se muestra una sola vez (por ejemplo, si perdió el celular).
- **Copia de sus datos** (acceso): archivo JSON con sus datos, asistencias, almuerzos, recorrido GPS, alertas y aceptaciones. "Con fotos" puede pesar mucho. No incluye el PIN ni la huella del rostro.
- **Dar de baja**: desactiva la cuenta (su sesión deja de servir de inmediato), borra su foto de referencia, la huella del rostro y sus suscripciones de notificaciones. Se niega si tiene un turno activo (fuerza antes la salida). Se puede **Reactivar**; deberá registrar su rostro de nuevo.
- **Eliminar todos sus datos** (cancelación): borra su usuario, asistencias, almuerzos, recorridos, alertas y fotos. **Irreversible**: pide escribir su código de empleado. Descarga antes una copia si hace falta.
- Cada una de estas acciones queda en el registro del servidor (`pm2 logs smi-gps`, líneas `[DATOS]`).

### Limpiar los datos de prueba antes de producción
`npm run limpiar-pruebas` borra **todo el historial** (asistencias y sus fotos, recorridos GPS, ubicaciones en vivo, almuerzos, alertas enviadas y alertas de fraude) y reinicia los contadores. **Conserva** usuarios (con su rostro y PIN), estaciones, calendario y suscripciones push.
1. Sin opciones solo **muestra** qué borraría: `npm run limpiar-pruebas`.
2. Para borrar: `npm run limpiar-pruebas -- --confirmar --respaldo "RUTA.bak"`. El respaldo (`BACKUP DATABASE`) se guarda en el equipo donde corre SQL Server; sin `--respaldo` lo borrado no se puede recuperar.
3. Se niega a borrar si hay turnos activos: antes deben marcar salida (o forzarla desde el panel).
4. Después: `pm2 restart smi-gps`.

## 5. Qué protege el sistema
- Los PIN se guardan con hash (scrypt); el login se bloquea tras varios intentos fallidos.
- Toda la API exige sesión; los trabajadores solo pueden operar sobre su propio usuario.
- El rostro se compara **en el servidor**; el navegador ya no recibe el descriptor facial de nadie.
- Para marcar entrada/salida hace falta un ticket de verificación facial de un solo uso (válido 3 min).
- Los intentos con rostro ajeno quedan en la auditoría de fraude y bloquean tras 5 fallos en 10 min.
- El parpadeo es obligatorio en el celular (prueba de vida).
- Los WebSockets exigen sesión y los eventos en vivo solo llegan a administradores.

## 6. Límites conocidos (conviene saberlos)
- **La prueba de parpadeo corre en el celular.** Un atacante técnico podría enviar al servidor un descriptor facial fabricado. El servidor valida el formato, compara con el rostro enrolado y limita los intentos, pero no puede comprobar que el descriptor provenga de una cámara real. Un video grabado de la persona parpadeando podría engañar a la cámara.
- **El GPS lo reporta el celular**, y puede falsearse con apps de ubicación falsa.
- **El primer enrolamiento** lo puede hacer quien conozca el PIN del trabajador. Para mayor control, `ALLOW_SELF_ENROL=false` y enrola desde el panel de administración.
- La contraseña de la base que estuvo en el código debe considerarse comprometida: **cámbiala en SQL Server** y actualiza `DB_PASSWORD`.
- Prefiere un usuario de SQL con permisos solo sobre `GPS_SMI` en lugar de `sa`, y no expongas el puerto de SQL Server a internet.
- `service/init-db.mjs` **borra todas las tablas**; exige `--force-destroy-all-data` a propósito.

## 7. Lista de verificación para las pruebas en producción
1. `GET https://tu-dominio/api/health` responde `{"estado":"ok"}`.
2. Ingreso en `/admin` con tu código y clave (un PIN incorrecto es rechazado).
3. Crear un trabajador de prueba desde el panel (se muestra su PIN una sola vez).
4. En el celular (HTTPS): ingresar como ese trabajador, enrolar el rostro, parpadear, marcar entrada.
5. Ver el movimiento en vivo en el panel de administración.
6. Marcar salida; probar con otra persona para ver que se bloquea y queda en la auditoría de fraude.
7. Revisar que la app se pueda instalar como PWA (ícono, pantalla completa).
