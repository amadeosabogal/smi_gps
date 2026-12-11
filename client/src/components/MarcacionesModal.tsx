import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Circle, CircleMarker, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import { MapPinOff, RefreshCw, X } from 'lucide-react';
import { api } from '../services/api';
import type { EstacionTrabajo, Marcacion, MarcacionesTurno, TipoMarcacion } from '../types';

// Ubicaciones de un turno: la app solo guarda el GPS al marcar entrada, almuerzo y salida (no hay recorrido).

interface Props {
  asistenciaId: number;
  workstations: EstacionTrabajo[];
  onClose: () => void;
}

const ETIQUETA: Record<TipoMarcacion, string> = {
  entrada: 'Entrada',
  cambio_ubicacion: 'Cambio de ubicación',
  almuerzo_inicio: 'Inicio de almuerzo',
  almuerzo_fin: 'Fin de almuerzo',
  salida: 'Salida',
};
const COLOR: Record<TipoMarcacion, string> = {
  entrada: '#1c42ba',
  cambio_ubicacion: '#7e22ce',
  almuerzo_inicio: '#0e7490',
  almuerzo_fin: '#0e7490',
  salida: '#b45f06',
};

const hora = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const lugar = (m: Marcacion): string => {
  if (m.lat === null || m.lng === null) return 'Sin ubicación (no se pudo leer el GPS)';
  if (m.dentroDeEstacion && m.estacion) return `En ${m.estacion.nombre}`;
  if (m.estacion && m.distanciaMetros !== null) return `Fuera de zona · a ${m.distanciaMetros} m de ${m.estacion.nombre}`;
  return 'Fuera de zona';
};

const AjustarVista: React.FC<{ puntos: [number, number][]; clave: number }> = ({ puntos, clave }) => {
  const map = useMap();
  useEffect(() => {
    if (puntos.length === 0) return;
    map.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 18 });
    // solo al abrir (clave = id del turno), no en cada actualización
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, map]);
  return null;
};

export const MarcacionesModal: React.FC<Props> = ({ asistenciaId, workstations, onClose }) => {
  const [data, setData] = useState<MarcacionesTurno | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState<boolean>(true);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setData(await api.getMarcaciones(asistenciaId));
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'No se pudieron cargar las marcaciones');
    } finally {
      setCargando(false);
    }
  }, [asistenciaId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const conMapa = useMemo(() => (data?.marcaciones ?? []).filter((m) => m.lat !== null && m.lng !== null), [data]);
  const a = data?.asistencia;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-2 sm:p-4">
      <div className="panel my-2 w-full max-w-4xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Marcaciones del turno{a ? ` · ${a.nombre_usuario}` : ''}</h2>
            {a && (
              <p className="text-sm text-slate-600">
                {a.codigo_empleado} · Ingresó {new Date(a.hora_ingreso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                {a.hora_salida ? ` · Salió ${new Date(a.hora_salida).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : ' · Turno en curso'}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={cargar} className="btn-secondary btn-sm" title="Actualizar">
              <RefreshCw className={`h-4 w-4 ${cargando ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {error && <p className="p-4 text-sm text-red-800">{error}</p>}
        {cargando && !data && <p className="p-8 text-center text-sm text-slate-500">Cargando marcaciones…</p>}

        {data && (
          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-5">
            <div className="md:col-span-3">
              {conMapa.length > 0 ? (
                <div className="h-[380px] w-full overflow-hidden border border-slate-300">
                  <MapContainer center={[conMapa[0].lat as number, conMapa[0].lng as number]} zoom={17} scrollWheelZoom className="h-full w-full">
                    <TileLayer
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    <AjustarVista puntos={conMapa.map((m) => [m.lat as number, m.lng as number])} clave={asistenciaId} />
                    {workstations.map((w) => (
                      <Circle
                        key={w.id}
                        center={[w.latitud, w.longitud]}
                        radius={w.radio_metros}
                        pathOptions={{ color: w.color || '#3B82F6', fillColor: w.color || '#3B82F6', fillOpacity: 0.1, weight: 1.5, dashArray: '4, 4' }}
                      />
                    ))}
                    {conMapa.map((m, i) => (
                      <CircleMarker
                        key={`${m.tipo}-${i}`}
                        center={[m.lat as number, m.lng as number]}
                        radius={9}
                        pathOptions={{ color: '#ffffff', weight: 2, fillColor: COLOR[m.tipo], fillOpacity: 1 }}
                      >
                        <Tooltip direction="top" offset={[0, -8]} permanent>
                          {ETIQUETA[m.tipo]} · {hora(m.fecha)}
                        </Tooltip>
                      </CircleMarker>
                    ))}
                  </MapContainer>
                </div>
              ) : (
                <div className="flex h-[200px] flex-col items-center justify-center gap-2 border border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
                  <MapPinOff className="h-6 w-6 text-slate-400" />
                  Este turno no tiene ubicaciones guardadas.
                </div>
              )}
              <p className="mt-2 text-xs text-slate-500">
                La aplicación solo guarda la ubicación en el momento de marcar la entrada, el almuerzo y la salida, y cuando el trabajador
                toca «Actualizar mi ubicación»; no registra el recorrido.
              </p>
            </div>

            <ol className="space-y-2 md:col-span-2">
              {data.marcaciones.map((m, i) => (
                <li key={`${m.tipo}-${i}`} className="border border-slate-200 bg-white p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold text-slate-900">
                      <span className="inline-block h-2.5 w-2.5" style={{ backgroundColor: COLOR[m.tipo], borderRadius: '50%' }} />
                      {ETIQUETA[m.tipo]}
                    </span>
                    <span className="tabular-nums text-slate-600">{hora(m.fecha)}</span>
                  </div>
                  <p className={`mt-1 ${m.lat === null ? 'text-amber-800' : m.dentroDeEstacion ? 'text-green-800' : 'text-slate-700'}`}>{lugar(m)}</p>
                  {m.precision !== null && <p className="text-xs text-slate-500">Precisión ±{Math.round(m.precision)} m</p>}
                  {m.nota && <p className="text-xs text-slate-500">{m.nota}</p>}
                </li>
              ))}
              {data.marcaciones.length === 0 && <li className="text-sm text-slate-600">No hay marcaciones en este turno.</li>}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
};
