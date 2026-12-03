import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { api, getApiOrigin } from './api';

// Puente con la parte nativa de la app instalada (TrackerPlugin.java en Android, TrackerPlugin.swift en iPhone).
// Desde la 1.0.10 la ubicación ya no se rastrea: solo se lee el GPS al marcar. En Android, durante el turno corre un
// servicio liviano que consulta cada pocos minutos si hay avisos de la oficina (alertas y recordatorios), sin usar el GPS.
// En el navegador / PWA no existe: `esAppNativa` es false y no se usa nada de esto.

interface SmiTrackerPlugin {
  abrirEnlace(o: { url: string }): Promise<void>;
  iniciar(o: { apiBase: string; token: string }): Promise<unknown>;
  detener(): Promise<unknown>;
  pedirNotificaciones(): Promise<unknown>;
  alertaAbierta(): Promise<{ id?: number; mensaje?: string }>;
}

export const esAppAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
export const esAppIOS = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
/** App instalada (Android o iPhone). */
export const esAppNativa = esAppAndroid || esAppIOS;

const plugin = esAppNativa ? registerPlugin<SmiTrackerPlugin>('SmiTracker') : null;
const requerido = () => {
  if (!plugin) throw new Error('Esta función solo existe en la aplicación instalada');
  return plugin;
};

export const nativeTracker = {
  /** Versión instalada de la app (versionCode y nombre). */
  async versionInstalada(): Promise<{ code: number; nombre: string }> {
    const info = await CapApp.getInfo();
    return { code: Number.parseInt(info.build, 10) || 0, nombre: info.version };
  },
  /** Abre un enlace en el navegador del teléfono (descarga del APK nuevo). */
  abrirEnlace: (url: string) => requerido().abrirEnlace({ url }),
  /** Si el trabajador abrió la app tocando la notificación de una alerta, la entrega una sola vez. */
  alertaAbierta: () => requerido().alertaAbierta(),
  /**
   * Android, con un turno activo: pide permiso de notificaciones y deja corriendo el servicio de avisos con un token
   * nuevo del turno (si ya corría, solo le renueva el token).
   */
  async asegurarAvisos(): Promise<void> {
    if (!esAppAndroid) return;
    const p = requerido();
    await p.pedirNotificaciones().catch(() => {}); // si las niega, la app sigue funcionando pero no avisa con la pantalla apagada
    const { token } = await api.getTrackToken();
    await p.iniciar({ apiBase: getApiOrigin(), token });
  },
  /** Detiene el servicio de avisos (turno terminado o sesión cerrada). Si no había ninguno, no hace nada. */
  async detener(): Promise<void> {
    try {
      await requerido().detener();
    } catch {
      /* ya estaba detenido */
    }
  },
};
