export interface Usuario {
  id: number;
  codigo_empleado: string;
  dni?: string | null; // documento con el que el trabajador ingresa a la app
  nombre: string;
  correo: string;
  rol: 'administrador' | 'supervisor' | 'trabajador';
  cargo: string;
  telefono?: string;
  activo: boolean;
  foto_ref_bytes?: number; // tamaño de la foto de referencia (0 = sin foto); la imagen se pide aparte
  facial_enrolado?: boolean;
  privacidad_aceptada_en?: string | null; // cuándo aceptó la versión vigente del aviso de privacidad (null = pendiente)
}

export interface EstacionTrabajo {
  id: number;
  codigo: string;
  nombre: string;
  latitud: number;
  longitud: number;
  radio_metros: number;
  color: string;
  descripcion?: string;
  activo: boolean;
  proyecto_id?: number | null; // proyecto al que pertenece (null = sin proyecto)
}

// Agrupa estaciones (por ejemplo "Metro de Lima")
export interface Proyecto {
  id: number;
  codigo: string;
  nombre: string;
  color: string;
  total_estaciones?: number;
}

export interface RegistroAsistencia {
  proyecto_nombre?: string | null; // proyecto de la estación de ingreso
  id: number;
  usuario_id: number;
  nombre_usuario?: string;
  codigo_empleado?: string;
  cargo?: string;
  hora_ingreso: string;
  hora_salida: string | null;
  latitud_ingreso: number;
  longitud_ingreso: number;
  precision_ingreso?: number;
  estacion_ingreso_nombre?: string;
  latitud_salida?: number;
  longitud_salida?: number;
  precision_salida?: number;
  estacion_salida_nombre?: string;
  tiene_foto_ingreso?: boolean;
  tiene_foto_salida?: boolean;
  foto_ref_bytes?: number;
  similitud_facial?: number | null;
  verificacion_facial_exitosa?: boolean | null;
  metodo_validacion?: string | null;
  estado: 'activo' | 'completado';
  horas_totales: number | null;
  notas?: string;
  almuerzo_id?: number | null;
  almuerzo_inicio?: string | null;
  almuerzo_fin?: string | null;
}

export interface AuditoriaFraudeFacial {
  id: number;
  usuario_id: number;
  nombre_usuario?: string;
  codigo_empleado?: string;
  cargo?: string;
  fecha_intento: string;
  tipo_evento: string;
  tiene_foto_intento?: boolean;
  similitud_obtenida?: number | null;
  latitud?: number | null;
  longitud?: number | null;
  notas?: string | null;
}

/** Alertas de un mismo trabajador, día y tipo, juntas en una sola fila. */
export interface GrupoAlertas {
  clave: string;
  usuario_id: number;
  nombre_usuario?: string;
  codigo_empleado?: string;
  tipo_evento: string;
  /** Día (AAAA-MM-DD) en la zona horaria de la empresa */
  dia: string;
  total: number;
  primera: string;
  ultima: string;
  /** Fallos de la prueba de vida por motivo, p. ej. { inestable: 12, tiempo: 6 } */
  motivos: Record<string, number>;
  /** Cada intento, del más reciente al más antiguo */
  alertas: AuditoriaFraudeFacial[];
}

export type EstadoSolicitud = 'pendiente' | 'aprobada' | 'rechazada' | 'vencida' | 'anulada';

/** Solicitud de autorización vista por el trabajador. */
export interface SolicitudMarcacion {
  id: number;
  tipo: TipoVerificacion;
  estado: EstadoSolicitud;
  creada_en: string;
  /** Segundos que faltan para que venza (0 si ya no está pendiente) */
  segundos_restantes: number;
  motivo_rechazo?: string | null;
}

/** Solicitud vista por la oficina. */
export interface AutorizacionPanel extends SolicitudMarcacion {
  usuario_id: number;
  nombre_usuario: string;
  codigo_empleado: string;
  cargo?: string | null;
  similitud: number;
  latitud?: number | null;
  longitud?: number | null;
  precision?: number | null;
  estacion_nombre?: string | null;
  sin_verificacion: boolean;
  fallos: number;
  tiene_foto: boolean;
  resuelta_en?: string | null;
  resuelta_por_nombre?: string | null;
}

export interface DatosTrabajadorEnVivo {
  usuario_id: number;
  codigo_empleado: string;
  nombre_usuario: string;
  cargo: string;
  telefono?: string;
  asistencia_id: number | null;
  hora_ingreso: string | null;
  tiene_foto_ingreso?: boolean;
  push_activo?: boolean | number; // ¿tiene las alertas activadas en su celular?
  segundos_sin_ping?: number | null; // antigüedad de la última señal GPS recibida
  permiso_quitado?: number; // 1 = su celular dejó de permitir la ubicación "todo el tiempo" en este turno
  gps_imprecisa?: boolean; // el celular está enviando una ubicación demasiado imprecisa
  en_almuerzo?: boolean; // está en su almuerzo
  almuerzo_segundos?: number | null; // desde hace cuánto
  almuerzo_inicio?: string | null;
  bateria?: number | null; // % de batería del teléfono (solo app Android)
  cargando?: boolean | number | null; // ¿está conectado al cargador?
  estado_asistencia: 'activo' | null;
  latitud: number | null;
  longitud: number | null;
  precision: number | null;
  ultimo_ping: string | null;
  dentro_de_estacion: boolean | null;
  estacion_id: number | null;
  estacion_nombre: string | null;
  estacion_codigo: string | null;
  estacion_color: string | null;
}

export interface ResumenDashboard {
  totalTrabajadores: number;
  activosConteo: number;
  dentroEstacionConteo: number;
  fueraEstacionConteo: number;
  almuerzoConteo?: number;
}

// Modo "colocar estación en el mapa": el administrador marca el punto con el cursor y ajusta el radio
export interface ColocacionEstacion {
  activo: boolean;
  punto: { lat: number; lng: number } | null;
  radio: number;
  color: string;
}

export interface CambioColocacion {
  lat?: number;
  lng?: number;
  radio?: number;
}

// Ubicaciones de un turno: las de cada marcación y las que el trabajador actualiza (la app no guarda recorrido)
export type TipoMarcacion = 'entrada' | 'cambio_ubicacion' | 'almuerzo_inicio' | 'almuerzo_fin' | 'salida';

export interface Marcacion {
  tipo: TipoMarcacion;
  fecha: string;
  lat: number | null;
  lng: number | null;
  precision: number | null;
  estacion: { id: number; nombre: string; codigo?: string } | null;
  dentroDeEstacion: boolean | null;
  distanciaMetros: number | null;
  nota: string | null;
}

export interface MarcacionesTurno {
  ahora: string;
  asistencia: {
    id: number;
    usuario_id: number;
    nombre_usuario: string;
    codigo_empleado: string;
    cargo?: string;
    hora_ingreso: string;
    hora_salida: string | null;
    estado: 'activo' | 'completado';
  };
  marcaciones: Marcacion[];
}

// Qué se está verificando con el rostro (cada uno tiene su propio ticket de un solo uso en el servidor)
export type TipoVerificacion = 'entrada' | 'salida' | 'almuerzo_inicio' | 'almuerzo_fin';

// ----- Calendario de días no laborables -----
export interface AutorizadoDia {
  usuarioId: number;
  nombre: string;
  codigo: string;
  motivo: string | null;
}

export interface DiaCalendario {
  fecha: string; // AAAA-MM-DD
  laborable: boolean;
  origen: 'admin' | 'semanal' | 'feriado' | 'normal';
  motivo: string | null;
  feriado: string | null;
  decision: boolean | null; // lo fijado por el administrador (null = nada)
  autorizados: AutorizadoDia[];
}

export interface CalendarioRespuesta {
  hoy: string;
  zonaHoraria: string;
  diasLibres: number[];
  dias: DiaCalendario[];
}

/** Horas "HH:MM" a las que se recuerda marcar; null = no avisar */
export interface HorasAviso {
  almuerzo: string | null;
  salida: string | null;
}

export interface RecordatoriosConfig {
  /** Avisar cuando se cumplen los minutos de almuerzo */
  finAlmuerzo: boolean;
  semana: HorasAviso;
  sabado: HorasAviso;
  domingo: HorasAviso;
}

export interface RecordatoriosRespuesta {
  habilitado: boolean;
  config: RecordatoriosConfig;
  almuerzoHabilitado: boolean;
  almuerzoMinutos: number;
}

export interface EstadoDiaHoy {
  fecha: string;
  laborable: boolean;
  motivo: string | null;
}

// ----- Aviso de privacidad -----
export interface InfoPrivacidad {
  version: number;
  exigida: boolean;
  aceptada: boolean;
  empresa: {
    nombre: string;
    ruc: string;
    domicilio: string;
    correoDatos: string;
    proveedor: string;
    paisServidor: string;
    alternativa: string;
    diasRostroTrasCese: number;
  };
  plazos: { gpsDias: number; fotosDias: number; registrosDias: number };
}
