package pe.smi.gpstracker;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Servicio liviano que recibe los avisos de la oficina (alertas y recordatorios) durante el turno, con la pantalla
 * apagada o la app cerrada. NO usa el GPS: cada pocos minutos pregunta al servidor si hay avisos y los muestra como
 * notificación. Por eso un aviso puede tardar unos minutos en llegar.
 *
 * - Una alarma despierta el celular cada {@link #INTERVALO_MS} (el sistema puede atrasarla si el celular está en reposo).
 * - START_STICKY: si Android lo cierra por memoria, se vuelve a crear.
 * - Se detiene solo cuando el servidor dice que el turno terminó.
 */
public class AvisosService extends Service {
    private static final String CANAL = "smi_avisos";
    private static final int NOTIF_ID = 4107;
    /** Cada cuánto se consulta al servidor. */
    static final long INTERVALO_MS = 2 * 60_000L;

    static volatile boolean corriendo = false;
    private static final ExecutorService hilo = Executors.newSingleThreadExecutor();

    static void iniciar(Context ctx) {
        ContextCompat.startForegroundService(ctx, new Intent(ctx, AvisosService.class));
    }

    static void detener(Context ctx) {
        AvisosReceiver.cancelar(ctx);
        ctx.stopService(new Intent(ctx, AvisosService.class));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        AvisosStore store = AvisosStore.get(this);
        // Android exige llamar a startForeground pronto aunque luego nos detengamos
        try {
            Notification n = notificacion();
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIF_ID, n);
            }
        } catch (Exception e) {
            // Android 12+ puede negar iniciar el servicio desde segundo plano: se reintenta al abrir la app
            store.setLastError("No se pudo iniciar el servicio: " + e.getClass().getSimpleName());
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!store.isActive()) { // reinicio automático después de terminar el turno
            AvisosReceiver.cancelar(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        corriendo = true;
        AvisosReceiver.programar(this);
        consultarAhora(this); // al arrancar se consulta enseguida
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        corriendo = false;
        super.onDestroy();
    }

    /** Consulta al servidor en segundo plano (con el celular despierto lo justo para terminar) y vuelve a programar la alarma. */
    static void consultarAhora(Context ctx) {
        final Context app = ctx.getApplicationContext();
        PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
        final PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "smi:avisos");
        wl.acquire(30_000L);
        hilo.execute(() -> {
            try {
                boolean seguir = consultar(app);
                if (seguir) AvisosReceiver.programar(app);
                else {
                    AvisosReceiver.cancelar(app);
                    app.stopService(new Intent(app, AvisosService.class));
                }
            } finally {
                if (wl.isHeld()) wl.release();
            }
        });
    }

    /** Devuelve false cuando hay que dejar de consultar (el turno terminó o el token venció). */
    private static boolean consultar(Context ctx) {
        AvisosStore store = AvisosStore.get(ctx);
        String apiBase = store.getApiBase();
        String token = store.getToken();
        if (!store.isActive() || apiBase == null || token == null) return false;

        int codigo;
        String respuesta;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(apiBase + "/api/avisos?ultima=" + store.getUltimaAlerta()).openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setRequestProperty("Authorization", "Bearer " + token);
            codigo = c.getResponseCode();
            respuesta = leer(codigo >= 400 ? c.getErrorStream() : c.getInputStream());
        } catch (Exception e) {
            store.setLastError("No se pudo contactar al servidor");
            return true; // sin internet: se reintenta en la siguiente vuelta
        } finally {
            if (c != null) c.disconnect();
        }

        if (codigo == 200) {
            store.setLastCheckAt(System.currentTimeMillis());
            store.setLastError(null);
            mostrarAlertas(ctx, store, respuesta);
            return true;
        }
        if (codigo == 403 && respuesta.contains("OTRO_DISPOSITIVO")) {
            store.setActive(false); // el turno es de otro teléfono: aquí no hay avisos
            store.setLastError("El turno está activo en otro dispositivo");
            return false;
        }
        if (codigo == 403 && respuesta.contains("SIN_TURNO")) {
            store.setActive(false);
            store.setLastError("El turno ya no está activo");
            AlertNotifier.avisar(ctx, ctx.getString(R.string.marca_corta), "Su turno ha terminado. Si no registró su salida, un administrador la registró.");
            return false;
        }
        if (codigo == 401) {
            store.setActive(false); // el token venció: la app lo renueva al abrirse
            store.setLastError("La sesión de avisos venció; abra la aplicación");
            return false;
        }
        store.setLastError("Servidor respondió " + codigo);
        return true;
    }

    private static void mostrarAlertas(Context ctx, AvisosStore store, String respuesta) {
        try {
            JSONArray alertas = new JSONObject(respuesta).optJSONArray("alertas");
            if (alertas == null) return;
            for (int i = 0; i < alertas.length(); i++) {
                JSONObject a = alertas.getJSONObject(i);
                int id = a.getInt("id");
                if (id <= store.getUltimaAlerta()) continue;
                AlertNotifier.mostrar(ctx, id, a.optString("mensaje", ""));
                store.setUltimaAlerta(id);
            }
        } catch (Exception ignore) {
            // una respuesta con otro formato no debe detener las consultas
        }
    }

    private static String leer(InputStream is) {
        if (is == null) return "";
        try (InputStream in = is; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[2048];
            int n;
            int total = 0;
            while ((n = in.read(buf)) > 0 && total < 16_384) {
                out.write(buf, 0, n);
                total += n;
            }
            return out.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    private Notification notificacion() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CANAL) == null) {
            NotificationChannel canal = new NotificationChannel(CANAL, "Avisos del turno", NotificationManager.IMPORTANCE_LOW);
            canal.setDescription("Mantiene activa la recepción de avisos de la oficina durante el turno");
            canal.setShowBadge(false);
            nm.createNotificationChannel(canal);
        }
        Intent abrir = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CANAL)
                .setContentTitle(getString(R.string.marca_corta) + " · Turno activo")
                .setContentText("Recibiendo avisos de la oficina")
                .setSmallIcon(R.drawable.ic_stat_notificacion)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setContentIntent(pi)
                .build();
    }
}
