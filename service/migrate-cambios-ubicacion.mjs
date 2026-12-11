// Cambio de ubicación durante el turno (app 1.0.11): crea la tabla CambiosUbicacion.
//   - El trabajador toca «Actualizar mi ubicación» (por ejemplo, al pasar de la estación E10 a la E02) y cada
//     actualización queda como una fila: fecha, coordenadas, precisión y estación. Nunca se sobrescribe la anterior.
//   - No requiere reconocimiento facial: solo una lectura GPS precisa del momento.
//
// Uso:   node service/migrate-cambios-ubicacion.mjs            (crea lo que falte)
//        node service/migrate-cambios-ubicacion.mjs --dry-run   (solo muestra qué haría)
import sql from 'mssql';
import { dbConfig } from './config.mjs';

const dryRun = process.argv.includes('--dry-run');

const pool = await sql.connect({ ...dbConfig, requestTimeout: 180000 });
try {
  console.log(`📍 Tabla CambiosUbicacion en [${dbConfig.database}] ${dryRun ? '(SIMULACIÓN, no se cambia nada)' : ''}`);
  const r = await pool.request().query("SELECT OBJECT_ID('CambiosUbicacion', 'U') AS id");
  if (r.recordset[0].id) {
    console.log('• CambiosUbicacion: ya existe.');
  } else if (dryRun) {
    console.log('• Se crearía la tabla CambiosUbicacion y su índice.');
  } else {
    await pool.request().query(`
      CREATE TABLE CambiosUbicacion (
        id INT IDENTITY(1,1) PRIMARY KEY,
        asistencia_id INT NOT NULL FOREIGN KEY REFERENCES RegistroAsistencia(id),
        usuario_id INT NOT NULL FOREIGN KEY REFERENCES Usuarios(id),
        creado_en DATETIME2 NOT NULL DEFAULT GETDATE(),
        latitud FLOAT NOT NULL,
        longitud FLOAT NOT NULL,
        precision FLOAT NULL,
        estacion_id INT NULL,            -- estación en la que estaba (NULL = fuera de zona); sin clave foránea a propósito
        dentro_de_estacion BIT NOT NULL DEFAULT 0
      );
      CREATE INDEX IX_CambiosUbicacion_asistencia ON CambiosUbicacion (asistencia_id, creado_en);
    `);
    console.log('✅ Tabla CambiosUbicacion creada. Reinicia el servidor (pm2 restart smi-gps) para habilitar el cambio de ubicación.');
  }
} catch (err) {
  console.error('❌ Error:', err.message);
  process.exitCode = 1;
} finally {
  await pool.close();
}
