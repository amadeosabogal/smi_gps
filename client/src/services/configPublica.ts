import { useEffect, useState } from 'react';
import { api } from './api';

/** Ajustes del servidor que la app necesita antes de iniciar sesión. */
export interface ConfigPublica {
  /** true = el trabajador ingresa solo con su DNI, sin contraseña */
  loginSinClave: boolean;
  /** false = al marcar no se piden los gestos de la prueba de vida (solo foto y comparación del rostro) */
  pruebaVidaGestos: boolean;
}

// Mientras no se sepa lo que dice el servidor (o si no responde) se usa lo más exigente: contraseña y gestos
const ESTRICTA: ConfigPublica = { loginSinClave: false, pruebaVidaGestos: true };

let actual: ConfigPublica | null = null;
let pendiente: Promise<ConfigPublica> | null = null;

/** Consulta al servidor (una sola vez por sesión de la app; si falla se reintenta la próxima vez). */
export function cargarConfigPublica(): Promise<ConfigPublica> {
  if (actual) return Promise.resolve(actual);
  if (!pendiente) {
    pendiente = api
      .getConfigPublica()
      .then((c) => {
        actual = {
          // Un servidor sin actualizar no manda estos campos: ahí rige lo anterior
          loginSinClave: c?.loginSinClave === true,
          pruebaVidaGestos: c?.pruebaVidaGestos !== false,
        };
        return actual;
      })
      .finally(() => {
        pendiente = null;
      });
  }
  return pendiente;
}

/** Los ajustes ya cargados (o los más exigentes mientras llegan) y si ya se conocen. */
export function useConfigPublica(): ConfigPublica & { cargada: boolean } {
  const [valor, setValor] = useState<ConfigPublica | null>(actual);
  useEffect(() => {
    let vivo = true;
    cargarConfigPublica()
      .then((c) => vivo && setValor(c))
      .catch(() => vivo && setValor(ESTRICTA));
    return () => {
      vivo = false;
    };
  }, []);
  return { ...(valor ?? ESTRICTA), cargada: valor !== null };
}
