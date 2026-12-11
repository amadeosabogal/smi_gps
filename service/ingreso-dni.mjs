// Decisiones del ingreso del trabajador. Lógica pura para poder probarla sin base de datos.

/**
 * ¿Este ingreso se hace SIN contraseña? Solo si la instalación lo activó (LOGIN_SIN_CLAVE=true) y el trabajador
 * escribió su DNI. El ingreso antiguo por nombre (usuarioId, sin DNI) y el de administradores NUNCA van sin clave.
 */
export function ingresoSinClave({ activado, dni }) {
  return activado === true && dni !== undefined && dni !== null && dni !== '';
}

/**
 * ¿Se concede el ingreso? Con contraseña hace falta que sea correcta; sin ella basta que la persona exista,
 * esté activa y tenga un rol permitido. Un usuario sin contraseña guardada no entra con contraseña
 * (hay que cargarle una o activar el ingreso sin clave).
 */
export function ingresoPermitido({ user, pinOk, sinClave, rolesPermitidos }) {
  if (!user || !user.activo || !rolesPermitidos.includes(user.rol)) return false;
  if (sinClave) return true;
  return pinOk === true && Boolean(user.pin);
}
