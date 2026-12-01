import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../services/api';
import { esAppIOS, nativeTracker } from '../services/nativeTracker';
import { EVENTO_TURNO, turnoConocido } from '../services/turno';

interface Disponible {
  versionName: string;
  versionCode: number;
  url: string;
  notas: string;
}

const CLAVE_PUBLICADA = 'smi_update_publicada';

// Lo último que publicó el servidor, para exigirlo también cuando no hay internet
const leerGuardada = (): Disponible | null => {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_PUBLICADA) || 'null') as Disponible | null;
    return v && Number.isInteger(v.versionCode) && typeof v.url === 'string' ? v : null;
  } catch {
    return null;
  }
};
const guardar = (v: Disponible | null) => {
  try {
    if (v) localStorage.setItem(CLAVE_PUBLICADA, JSON.stringify(v));
    else localStorage.removeItem(CLAVE_PUBLICADA);
  } catch {
    /* almacenamiento no disponible */
  }
};

// Pantalla completa dentro de la app instalada cuando el servidor publica una versión más nueva: sin instalarla no se
// puede usar la aplicación. En Android descarga el APK; en iPhone abre la App Store o TestFlight. Se compara el
// versionCode (en iPhone, el número de "Build" de Xcode).
// Excepción: quien está en turno puede continuar, para no quedarse sin marcar su almuerzo y su salida.
export const AppUpdateNotice: React.FC = () => {
  const [nueva, setNueva] = useState<Disponible | null>(null);
  const [instalada, setInstalada] = useState<string>('');
  const [enTurno, setEnTurno] = useState<boolean>(turnoConocido);
  const [continuando, setContinuando] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const revisar = useCallback(async () => {
    let version: { code: number; nombre: string };
    try {
      version = await nativeTracker.versionInstalada();
    } catch {
      return;
    }
    if (!version.code) return; // sin saber qué versión hay instalada no se bloquea a nadie
    setInstalada(version.nombre);
    const exigir = (v: Disponible | null) => setNueva(v && v.versionCode > version.code ? v : null);
    exigir(leerGuardada());
    try {
      const versiones = await api.getAppVersion();
      const publicada = esAppIOS ? versiones.ios : versiones.android;
      const v = publicada
        ? { versionName: publicada.versionName, versionCode: publicada.versionCode, url: publicada.url, notas: publicada.notas }
        : null;
      guardar(v);
      exigir(v);
    } catch {
      /* sin conexión: vale lo último que se supo; se vuelve a revisar al regresar a la app */
    }
  }, []);

  useEffect(() => {
    revisar();
    const alCambiarVista = () => {
      if (document.visibilityState === 'visible') revisar();
      else setContinuando(false); // quien continuó su turno vuelve a ver el aviso la próxima vez que abra la app
    };
    const alCambiarTurno = () => {
      const activo = turnoConocido();
      setEnTurno(activo);
      if (!activo) setContinuando(false);
    };
    document.addEventListener('visibilitychange', alCambiarVista);
    window.addEventListener(EVENTO_TURNO, alCambiarTurno);
    return () => {
      document.removeEventListener('visibilitychange', alCambiarVista);
      window.removeEventListener(EVENTO_TURNO, alCambiarTurno);
    };
  }, [revisar]);

  if (!nueva || (enTurno && continuando)) return null;

  const descargar = async () => {
    setError(null);
    try {
      await nativeTracker.abrirEnlace(nueva.url);
    } catch (e: any) {
      setError(e?.message || (esAppIOS ? 'No se pudo abrir la tienda' : 'No se pudo abrir la descarga'));
    }
  };

  const pasos = esAppIOS
    ? ['Toque "Actualizar".', 'Instale la nueva versión.', 'Vuelva a abrir la aplicación.']
    : [
        'Toque "Descargar actualización".',
        'Abra el archivo descargado y toque "Instalar" (si Android lo pide, permita instalar).',
        'Vuelva a abrir la aplicación. No desinstale la anterior.',
      ];

  return (
    <div
      className="fixed inset-0 z-[70] overflow-y-auto bg-white"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="actualizar-titulo"
    >
      <div
        className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-6"
        style={{ paddingTop: 'max(2rem, env(safe-area-inset-top))', paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}
      >
        <Download className="mx-auto h-16 w-16 text-brand-700" />
        <h1 id="actualizar-titulo" className="mt-4 text-center text-2xl font-bold text-slate-900">
          Actualice la aplicación
        </h1>
        <p className="mt-2 text-center text-base text-slate-700">
          Hay una nueva versión ({nueva.versionName}). Para usar la aplicación debe instalarla.
        </p>
        {nueva.notas && <p className="mt-2 text-center text-sm text-slate-600">{nueva.notas}</p>}

        <ol className="mt-6 list-decimal space-y-2 border border-slate-200 bg-slate-50 py-3 pl-9 pr-4 text-sm text-slate-800">
          {pasos.map((paso) => (
            <li key={paso}>{paso}</li>
          ))}
        </ol>

        <button type="button" onClick={descargar} className="btn btn-primary mt-6 w-full py-3 text-base">
          <Download className="h-5 w-5" />
          {esAppIOS ? 'Actualizar' : 'Descargar actualización'}
        </button>
        {error && <p className="mt-2 text-center text-sm text-red-800">{error}</p>}

        {enTurno && (
          <>
            <button type="button" onClick={() => setContinuando(true)} className="btn btn-secondary mt-3 w-full py-3">
              Continuar mi turno
            </button>
            <p className="mt-2 text-center text-sm text-slate-600">
              Está en turno: puede marcar su almuerzo y su salida. Al terminar deberá actualizar.
            </p>
          </>
        )}

        {instalada && <p className="mt-6 text-center text-xs text-slate-500">Versión instalada: {instalada}</p>}
      </div>
    </div>
  );
};
