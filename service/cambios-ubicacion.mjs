// Cambio de ubicación durante el turno (app 1.0.11).
// El trabajador toca «Actualizar mi ubicación» y la app envía una lectura GPS del momento. Cada una se guarda como una
// fila nueva en CambiosUbicacion (historial: nunca se sobrescribe) y pasa a ser la ubicación «en vivo» del panel.
// No lleva reconocimiento facial: solo una lectura precisa y reciente, con tope de frecuencia para evitar abusos.
//
// La tabla se prepara con:  npm run migrate-cambios-ubicacion   (sin ella todo funciona como antes y el endpoint responde 503).

/** Segundos mínimos entre una actualización y la siguiente del mismo turno. */
export const ESPERA_MIN_SEG = 60;
/** Máximo de actualizaciones por turno. */
export const MAX_POR_TURNO = 30;

/** Revisa la lectura GPS que envía la app. */
export function validarLectura(body, { validCoords, isNum, maxPrecision, maxAntiguedadMs }) {
  const { latitud, longitud, precision, antiguedadMs } = body || {};
  if (!validCoords(latitud, longitud)) {
    return { ok: false, status: 400, codigo: 'UBICACION_INVALIDA', error: 'No se recibió una ubicación válida. Intente de nuevo.' };
  }
  if (!isNum(precision) || precision <= 0 || precision > maxPrecision) {
    const dato = isNum(precision) ? `±${Math.round(precision)} m` : 'sin dato';
    return {
      ok: false,
      status: 400,
      codigo: 'GPS_IMPRECISO',
      error: `Su ubicación no es lo bastante precisa (${dato}). Se requiere ±${maxPrecision} m o menos: salga a un lugar abierto e intente de nuevo.`,
    };
  }
  if (isNum(antiguedadMs) && antiguedadMs > maxAntiguedadMs) {
    return {
      ok: false,
      status: 400,
      codigo: 'GPS_DESACTUALIZADO',
      error: 'La ubicación está desactualizada. Espere a que el GPS se actualice e intente de nuevo.',
    };
  }
  return { ok: true, latitud, longitud, precision };
}

/** ¿Se puede registrar otra actualización ahora? `total` ya hechas en el turno y segundos desde la última (null si no hay). */
export function revisarFrecuencia({ total, segundosDesdeUltimo }) {
  if (total >= MAX_POR_TURNO) {
    return {
      permitido: false,
      status: 429,
      codigo: 'DEMASIADAS_ACTUALIZACIONES',
      error: `Ya actualizó su ubicación ${MAX_POR_TURNO} veces en este turno. Si necesita registrar otro cambio, avise a la oficina.`,
    };
  }
  if (segundosDesdeUltimo !== null && segundosDesdeUltimo < ESPERA_MIN_SEG) {
    const faltan = Math.max(1, ESPERA_MIN_SEG - segundosDesdeUltimo);
    return {
      permitido: false,
      status: 429,
      codigo: 'MUY_SEGUIDO',
      error: `Acaba de actualizar su ubicación. Espere ${faltan} s para volver a hacerlo.`,
    };
  }
  return { permitido: true };
}

export function registrarCambiosUbicacion(app, d) {
  const { sql } = d;
  let habilitado = false;

  async function comprobarTabla() {
    try {
      const p = await d.getPool();
      const r = await p.request().query("SELECT OBJECT_ID('CambiosUbicacion', 'U') AS id");
      habilitado = Boolean(r.recordset[0].id);
      if (!habilitado) console.warn('⚠️ El cambio de ubicación aún no está habilitado: ejecuta  npm run migrate-cambios-ubicacion  y reinicia.');
    } catch (err) {
      console.warn('No se pudo comprobar la tabla de cambios de ubicación:', err.message);
    }
  }

  const noDisponible = (res) => {
    if (habilitado) return false;
    res.status(503).json({
      error: 'El cambio de ubicación aún no está habilitado en el servidor. Avise al administrador.',
      codigo: 'CAMBIO_UBICACION_NO_DISPONIBLE',
    });
    return true;
  };

  /** Cambios de ubicación de un turno, del más antiguo al más reciente (para «Ver marcaciones»). */
  async function listar(p, asistenciaId) {
    if (!habilitado) return [];
    const r = await p.request().input('a', sql.Int, asistenciaId).query(
      'SELECT id, creado_en, latitud, longitud, precision FROM CambiosUbicacion WHERE asistencia_id = @a ORDER BY id ASC'
    );
    return r.recordset;
  }

  app.post('/api/attendance/ubicacion', d.requireAuth(d.ROLES_WORKER), async (req, res) => {
    try {
      if (noDisponible(res)) return;
      const v = validarLectura(req.body, {
        validCoords: d.validCoords,
        isNum: d.isNum,
        maxPrecision: d.config.gpsMaxPrecisionCheckin,
        maxAntiguedadMs: d.config.gpsMaxAgeMs,
      });
      if (!v.ok) return res.status(v.status).json({ error: v.error, codigo: v.codigo });

      const usuarioId = req.user.id;
      const p = await d.getPool();
      const turno = await d.turnoActivoDe(p, usuarioId);
      if (!turno) return res.status(400).json({ error: 'No hay un turno activo', codigo: 'SIN_TURNO' });
      if (d.esOtroDispositivo(turno, d.dispositivoDe(req))) {
        return res.status(409).json({ error: d.MSG_OTRO_DISPOSITIVO, codigo: 'OTRO_DISPOSITIVO' });
      }

      const previos = (await p.request().input('a', sql.Int, turno.id).query(
        'SELECT COUNT(*) AS total, DATEDIFF(SECOND, MAX(creado_en), GETDATE()) AS segundos FROM CambiosUbicacion WHERE asistencia_id = @a'
      )).recordset[0];
      const frecuencia = revisarFrecuencia({ total: previos.total, segundosDesdeUltimo: previos.segundos ?? null });
      if (!frecuencia.permitido) return res.status(frecuencia.status).json({ error: frecuencia.error, codigo: frecuencia.codigo });

      const geo = await d.detectarEstacionTrabajo(v.latitud, v.longitud);
      const r = await p.request()
        .input('a', sql.Int, turno.id)
        .input('u', sql.Int, usuarioId)
        .input('lat', sql.Float, v.latitud)
        .input('lng', sql.Float, v.longitud)
        .input('acc', sql.Float, v.precision)
        .input('est', sql.Int, geo.estacionId)
        .input('dentro', sql.Bit, geo.dentroDeEstacion ? 1 : 0)
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRANSACTION;
          INSERT INTO CambiosUbicacion (asistencia_id, usuario_id, latitud, longitud, precision, estacion_id, dentro_de_estacion)
          OUTPUT INSERTED.id, INSERTED.creado_en
          VALUES (@a, @u, @lat, @lng, @acc, @est, @dentro);
          UPDATE UbicacionesEnVivo
          SET asistencia_id = @a, latitud = @lat, longitud = @lng, precision = @acc, estacion_actual_id = @est,
              dentro_de_estacion = @dentro, activo = 1, ultimo_ping = GETDATE()
          WHERE usuario_id = @u;
          COMMIT TRANSACTION;`);
      const fila = r.recordset[0];

      const estacion = geo.estacion ? { id: geo.estacion.id, nombre: geo.estacion.nombre, codigo: geo.estacion.codigo } : null;
      console.log(`📍 [UBICACIÓN] Usuario ${usuarioId} actualizó su ubicación (turno ${turno.id}): ${geo.dentroDeEstacion && estacion ? estacion.codigo : 'fuera de zona'}.`);
      // El mapa en vivo del panel se mueve al instante (mismo aviso que usa para la posición de cada trabajador)
      d.emitStaff('location_ping', {
        usuarioId,
        latitud: v.latitud,
        longitud: v.longitud,
        precision: v.precision,
        dentroDeEstacion: geo.dentroDeEstacion,
        estacion: geo.dentroDeEstacion && geo.estacion ? geo.estacion : null,
        fecha: new Date().toISOString(),
      });
      res.json({
        exito: true,
        cambio: { id: fila.id, fecha: fila.creado_en, estacion, dentroDeEstacion: geo.dentroDeEstacion, distanciaMetros: geo.distanciaMetros },
      });
    } catch (err) {
      d.fail(res, err);
    }
  });

  return { comprobarTabla, estaHabilitado: () => habilitado, listar };
}
