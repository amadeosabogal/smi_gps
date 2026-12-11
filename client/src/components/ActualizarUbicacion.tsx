import React, { useState } from 'react';
import { CheckCircle2, MapPin, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import { geolocationService, type CoordsData } from '../services/geolocation';

interface Props {
  /** Precisión máxima (metros) que exige el servidor; se lee al tocar el botón para usar el valor vigente. */
  maxPrecision: () => number;
  /** Se llama con la lectura guardada, para que la pantalla actualice su ubicación actual. */
  onActualizada?: (coords: CoordsData) => void;
  disabled?: boolean;
}

type Cambio = Awaited<ReturnType<typeof api.actualizarUbicacion>>['cambio'];

const describir = (c: Cambio): string => {
  if (c.dentroDeEstacion && c.estacion) return `Ubicación actualizada: está en ${c.estacion.nombre}.`;
  if (c.estacion) return `Ubicación actualizada. Está fuera de zona, a ${c.distanciaMetros} m de ${c.estacion.nombre}.`;
  return 'Ubicación actualizada.';
};

const hora = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// Durante el turno, el trabajador toca el botón al cambiar de lugar (por ejemplo, de una estación a otra): se guarda una
// lectura GPS nueva sin reconocimiento facial. Cada una queda en el historial del turno.
export const ActualizarUbicacion: React.FC<Props> = ({ maxPrecision, onActualizada, disabled }) => {
  const [buscando, setBuscando] = useState<boolean>(false);
  const [progreso, setProgreso] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ texto: string; hora: string } | null>(null);

  const actualizar = async () => {
    if (buscando) return;
    setBuscando(true);
    setError(null);
    setProgreso('Buscando su ubicación…');
    try {
      const max = maxPrecision();
      const lectura = await geolocationService.getPrecisePosition({
        maxAccuracy: max,
        waitMs: 15000,
        onProgress: (a) => setProgreso(`Buscando su ubicación… (±${Math.round(a)} m)`),
      });
      const c = lectura.coords;
      if (!lectura.precise) {
        throw new Error(
          `Su ubicación no es lo bastante precisa (±${Math.round(c.accuracy)} m). Se requiere ±${max} m o menos: salga a un lugar abierto e intente de nuevo.`
        );
      }
      const r = await api.actualizarUbicacion({
        latitud: c.latitude,
        longitud: c.longitude,
        precision: c.accuracy,
        antiguedadMs: Date.now() - c.timestamp,
      });
      onActualizada?.(c);
      setHecho({ texto: describir(r.cambio), hora: hora(new Date()) });
    } catch (err: any) {
      setHecho(null);
      setError(err?.message || 'No se pudo actualizar su ubicación. Intente de nuevo.');
    } finally {
      setBuscando(false);
    }
  };

  return (
    <div>
      <button type="button" onClick={actualizar} disabled={buscando || disabled} className="btn-secondary w-full py-3 text-base">
        {buscando ? (
          <>
            <RefreshCw className="h-5 w-5 animate-spin" />
            {progreso}
          </>
        ) : (
          <>
            <MapPin className="h-5 w-5" />
            Actualizar mi ubicación
          </>
        )}
      </button>
      {error && (
        <p role="alert" className="mt-1.5 text-sm text-red-800">
          {error}
        </p>
      )}
      {hecho && !error && (
        <p className="mt-1.5 flex items-start gap-1.5 text-sm text-green-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>
            {hecho.texto} <span className="tabular-nums text-green-900">({hecho.hora})</span>
          </span>
        </p>
      )}
      {!hecho && !error && !buscando && (
        <p className="mt-1.5 text-center text-xs text-slate-500">Úselo cuando cambie de estación o de lugar de trabajo.</p>
      )}
    </div>
  );
};
