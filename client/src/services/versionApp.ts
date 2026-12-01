import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

// La app instalada envía su versión (versionCode en Android, número de "Build" en iPhone) en cada petición, para que
// el servidor pueda impedir el ingreso con versiones anteriores a la exigida. La web no envía nada.
let cabeceras: Record<string, string> | null = null;

export async function cabecerasVersion(): Promise<Record<string, string>> {
  if (cabeceras) return cabeceras;
  if (!Capacitor.isNativePlatform()) return {};
  try {
    const info = await CapApp.getInfo();
    cabeceras = { 'X-App-Version': info.build };
    return cabeceras;
  } catch {
    return {}; // se intenta de nuevo en la siguiente petición
  }
}
