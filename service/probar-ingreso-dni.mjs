// Pruebas del ingreso del trabajador sin contraseña. Ejecutar:  node --test service/probar-ingreso-dni.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ingresoSinClave, ingresoPermitido } from './ingreso-dni.mjs';

const TRABAJADOR = { id: 1, activo: true, rol: 'trabajador', pin: 'hash' };
const ROLES = ['trabajador'];

test('ingresoSinClave: solo si está activado y se escribió un DNI', () => {
  assert.equal(ingresoSinClave({ activado: true, dni: '74027616' }), true);
  assert.equal(ingresoSinClave({ activado: false, dni: '74027616' }), false);
  assert.equal(ingresoSinClave({ activado: undefined, dni: '74027616' }), false);
  // El ingreso antiguo por nombre (sin DNI) nunca va sin contraseña
  assert.equal(ingresoSinClave({ activado: true, dni: undefined }), false);
  assert.equal(ingresoSinClave({ activado: true, dni: null }), false);
  assert.equal(ingresoSinClave({ activado: true, dni: '' }), false);
});

test('ingresoPermitido: con contraseña hace falta que sea correcta', () => {
  assert.equal(ingresoPermitido({ user: TRABAJADOR, pinOk: true, sinClave: false, rolesPermitidos: ROLES }), true);
  assert.equal(ingresoPermitido({ user: TRABAJADOR, pinOk: false, sinClave: false, rolesPermitidos: ROLES }), false);
  assert.equal(ingresoPermitido({ user: { ...TRABAJADOR, pin: '' }, pinOk: true, sinClave: false, rolesPermitidos: ROLES }), false);
});

test('ingresoPermitido: sin clave basta el DNI, pero sigue exigiendo usuario activo y rol permitido', () => {
  assert.equal(ingresoPermitido({ user: TRABAJADOR, pinOk: false, sinClave: true, rolesPermitidos: ROLES }), true);
  assert.equal(ingresoPermitido({ user: { ...TRABAJADOR, pin: '' }, pinOk: false, sinClave: true, rolesPermitidos: ROLES }), true);
  assert.equal(ingresoPermitido({ user: null, pinOk: false, sinClave: true, rolesPermitidos: ROLES }), false);
  assert.equal(ingresoPermitido({ user: { ...TRABAJADOR, activo: false }, pinOk: false, sinClave: true, rolesPermitidos: ROLES }), false);
  assert.equal(ingresoPermitido({ user: { ...TRABAJADOR, rol: 'administrador' }, pinOk: false, sinClave: true, rolesPermitidos: ROLES }), false);
});
