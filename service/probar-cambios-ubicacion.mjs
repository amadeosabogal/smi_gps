// Pruebas del cambio de ubicación con una base de datos SIMULADA (no toca ninguna base real).
// Uso:  node service/probar-cambios-ubicacion.mjs
// Comprueban las reglas (precisión, frecuencia, turno, dispositivo) y que se registre y se avise al panel; no
// comprueban que el SQL sea válido en SQL Server: eso se prueba con la migración en la base de pruebas.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESPERA_MIN_SEG, MAX_POR_TURNO, registrarCambiosUbicacion, revisarFrecuencia, validarLectura } from './cambios-ubicacion.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const validCoords = (lat, lng) => isNum(lat) && isNum(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
const reglas = { validCoords, isNum, maxPrecision: 50, maxAntiguedadMs: 30000 };

test('validarLectura: acepta una lectura buena', () => {
  const v = validarLectura({ latitud: -12.05, longitud: -77.04, precision: 12, antiguedadMs: 800 }, reglas);
  assert.equal(v.ok, true);
  assert.equal(v.precision, 12);
});

test('validarLectura: rechaza coordenadas inválidas, imprecisas o viejas', () => {
  assert.equal(validarLectura({}, reglas).codigo, 'UBICACION_INVALIDA');
  assert.equal(validarLectura({ latitud: 99, longitud: 0, precision: 5 }, reglas).codigo, 'UBICACION_INVALIDA');
  const imprecisa = validarLectura({ latitud: -12, longitud: -77, precision: 80 }, reglas);
  assert.equal(imprecisa.codigo, 'GPS_IMPRECISO');
  assert.match(imprecisa.error, /±80 m/);
  assert.match(imprecisa.error, /±50 m/);
  assert.equal(validarLectura({ latitud: -12, longitud: -77 }, reglas).codigo, 'GPS_IMPRECISO');
  assert.equal(validarLectura({ latitud: -12, longitud: -77, precision: 10, antiguedadMs: 45000 }, reglas).codigo, 'GPS_DESACTUALIZADO');
});

test('revisarFrecuencia: espera mínima y tope por turno', () => {
  assert.equal(revisarFrecuencia({ total: 0, segundosDesdeUltimo: null }).permitido, true);
  assert.equal(revisarFrecuencia({ total: 3, segundosDesdeUltimo: ESPERA_MIN_SEG }).permitido, true);
  const seguido = revisarFrecuencia({ total: 3, segundosDesdeUltimo: 20 });
  assert.equal(seguido.permitido, false);
  assert.equal(seguido.codigo, 'MUY_SEGUIDO');
  assert.match(seguido.error, new RegExp(`${ESPERA_MIN_SEG - 20} s`));
  assert.equal(revisarFrecuencia({ total: MAX_POR_TURNO, segundosDesdeUltimo: 9999 }).codigo, 'DEMASIADAS_ACTUALIZACIONES');
});

// ---- Endpoint con una base simulada ----
function montar({ tabla = true, total = 0, segundos = null, turno = { id: 77, dispositivo: null }, otroDispositivo = false } = {}) {
  const rutas = {};
  const app = { post: (ruta, ...manejadores) => (rutas[ruta] = manejadores.at(-1)) };
  const consultas = [];
  const emitidos = [];
  const errores = [];
  const pool = {
    request() {
      const entradas = {};
      const r = {
        input(nombre, _tipo, valor) {
          entradas[nombre] = valor;
          return r;
        },
        async query(texto) {
          consultas.push({ texto, entradas });
          if (texto.includes('OBJECT_ID')) return { recordset: [{ id: tabla ? 1 : null }] };
          if (texto.includes('COUNT(*) AS total')) return { recordset: [{ total, segundos }] };
          if (texto.includes('INSERT INTO CambiosUbicacion')) return { recordset: [{ id: 5, creado_en: new Date('2026-12-10T16:00:00Z') }] };
          if (texto.includes('SELECT id, creado_en, latitud')) {
            return { recordset: [{ id: 1, creado_en: new Date('2026-12-10T12:00:00Z'), latitud: -12.05, longitud: -77.04, precision: 8 }] };
          }
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  const estacion = { id: 2, nombre: 'Estación 02', codigo: 'E02', color: '#0a0' };
  const modulo = registrarCambiosUbicacion(app, {
    sql: { Int: 'Int', Float: 'Float', Bit: 'Bit' },
    getPool: async () => pool,
    requireAuth: () => (_req, _res, next) => next(),
    ROLES_WORKER: ['trabajador'],
    config: { gpsMaxPrecisionCheckin: 50, gpsMaxAgeMs: 30000 },
    fail: (_res, err) => errores.push(err),
    emitStaff: (evento, datos) => emitidos.push({ evento, datos }),
    validCoords,
    isNum,
    detectarEstacionTrabajo: async () => ({ estacion, distanciaMetros: 18, dentroDeEstacion: true, estacionId: 2 }),
    turnoActivoDe: async () => turno,
    dispositivoDe: () => 'dispositivo-1',
    esOtroDispositivo: () => otroDispositivo,
    MSG_OTRO_DISPOSITIVO: 'otro dispositivo',
  });
  const llamar = async (body) => {
    const res = { codigo: 200, cuerpo: null, status(c) { this.codigo = c; return this; }, json(c) { this.cuerpo = c; return this; } };
    await rutas['/api/attendance/ubicacion']({ body, user: { id: 9 }, headers: {} }, res);
    return res;
  };
  return { modulo, llamar, consultas, emitidos, errores, pool };
}

const lectura = { latitud: -12.06, longitud: -77.03, precision: 9, antiguedadMs: 500 };

test('endpoint: sin la tabla responde 503 y no consulta nada más', async () => {
  const t = montar({ tabla: false });
  await t.modulo.comprobarTabla();
  const r = await t.llamar(lectura);
  assert.equal(r.codigo, 503);
  assert.equal(r.cuerpo.codigo, 'CAMBIO_UBICACION_NO_DISPONIBLE');
  assert.equal(t.consultas.length, 1); // solo la comprobación de la tabla
});

test('endpoint: registra el cambio, mueve la posición en vivo y avisa al panel', async () => {
  const t = montar({ total: 1, segundos: 3600 });
  await t.modulo.comprobarTabla();
  const r = await t.llamar(lectura);
  assert.equal(r.codigo, 200);
  assert.equal(r.cuerpo.exito, true);
  assert.equal(r.cuerpo.cambio.id, 5);
  assert.equal(r.cuerpo.cambio.estacion.codigo, 'E02');
  assert.equal(r.cuerpo.cambio.dentroDeEstacion, true);
  const guardado = t.consultas.find((c) => c.texto.includes('INSERT INTO CambiosUbicacion'));
  assert.ok(guardado, 'debe insertar en CambiosUbicacion');
  assert.match(guardado.texto, /UPDATE UbicacionesEnVivo/);
  assert.equal(guardado.entradas.a, 77);
  assert.equal(guardado.entradas.u, 9);
  assert.equal(guardado.entradas.lat, lectura.latitud);
  assert.equal(guardado.entradas.est, 2);
  assert.equal(guardado.entradas.dentro, 1);
  assert.equal(t.emitidos.length, 1);
  assert.equal(t.emitidos[0].evento, 'location_ping');
  assert.equal(t.emitidos[0].datos.usuarioId, 9);
  assert.equal(t.emitidos[0].datos.estacion.codigo, 'E02');
  assert.equal(t.errores.length, 0);
});

test('endpoint: lectura imprecisa, sin turno, otro dispositivo, muy seguido y tope no guardan nada', async () => {
  const casos = [
    [montar(), { ...lectura, precision: 70 }, 400, 'GPS_IMPRECISO'],
    [montar({ turno: null }), lectura, 400, 'SIN_TURNO'],
    [montar({ otroDispositivo: true }), lectura, 409, 'OTRO_DISPOSITIVO'],
    [montar({ total: 2, segundos: 10 }), lectura, 429, 'MUY_SEGUIDO'],
    [montar({ total: MAX_POR_TURNO, segundos: 5000 }), lectura, 429, 'DEMASIADAS_ACTUALIZACIONES'],
  ];
  for (const [t, body, codigo, motivo] of casos) {
    await t.modulo.comprobarTabla();
    const r = await t.llamar(body);
    assert.equal(r.codigo, codigo, motivo);
    assert.equal(r.cuerpo.codigo, motivo);
    assert.ok(!t.consultas.some((c) => c.texto.includes('INSERT INTO CambiosUbicacion')), `${motivo}: no debe guardar`);
    assert.equal(t.emitidos.length, 0, `${motivo}: no debe avisar al panel`);
  }
});

test('listar: devuelve el historial del turno; sin tabla, una lista vacía', async () => {
  const t = montar();
  await t.modulo.comprobarTabla();
  const filas = await t.modulo.listar(t.pool, 77);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].latitud, -12.05);
  const sin = montar({ tabla: false });
  await sin.modulo.comprobarTabla();
  assert.deepEqual(await sin.modulo.listar(sin.pool, 77), []);
});
