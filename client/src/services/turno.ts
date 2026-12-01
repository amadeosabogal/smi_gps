// Último estado conocido del turno en este celular. Lo anota la pantalla del trabajador y lo usa la pantalla de
// actualización obligatoria: a quien está en turno se le deja continuar para marcar su almuerzo y su salida.
// Se guarda en el teléfono para que siga valiendo sin internet o si la sesión venció.
const CLAVE = 'smi_en_turno';
export const EVENTO_TURNO = 'smi:turno';

export function turnoConocido(): boolean {
  try {
    return localStorage.getItem(CLAVE) === '1';
  } catch {
    return false;
  }
}

export function anotarTurno(enTurno: boolean): void {
  try {
    localStorage.setItem(CLAVE, enTurno ? '1' : '0');
  } catch {
    /* almacenamiento no disponible */
  }
  window.dispatchEvent(new Event(EVENTO_TURNO));
}
