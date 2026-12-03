package pe.smi.gpstracker;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Configuración local del servicio de avisos: dirección del servidor, token del turno y última alerta mostrada.
 * Sobrevive a que Android cierre la app o reinicie el celular, así el servicio retoma el turno solo.
 */
final class AvisosStore {
    private static AvisosStore instance;
    private final SharedPreferences prefs;

    static synchronized AvisosStore get(Context ctx) {
        if (instance == null) instance = new AvisosStore(ctx.getApplicationContext());
        return instance;
    }

    private AvisosStore(Context ctx) {
        prefs = ctx.getSharedPreferences("smi_avisos", Context.MODE_PRIVATE);
        // La cola de puntos GPS de las versiones anteriores ya no se usa: se libera el espacio
        try {
            ctx.deleteDatabase("smi_tracker.db");
        } catch (Exception ignore) {}
    }

    boolean isActive() { return prefs.getBoolean("activo", false); }
    String getApiBase() { return prefs.getString("apiBase", null); }
    String getToken() { return prefs.getString("token", null); }
    String getLastError() { return prefs.getString("ultimoError", null); }
    long getLastCheckAt() { return prefs.getLong("ultimaConsulta", 0L); }

    /** Última alerta que ya se mostró en este celular (el servidor no la repite). */
    int getUltimaAlerta() { return prefs.getInt("ultimaAlerta", 0); }
    void setUltimaAlerta(int id) { prefs.edit().putInt("ultimaAlerta", id).apply(); }

    void start(String apiBase, String token) {
        prefs.edit()
                .putBoolean("activo", true)
                .putString("apiBase", apiBase)
                .putString("token", token)
                .remove("ultimoError")
                .apply();
    }

    void setActive(boolean activo) { prefs.edit().putBoolean("activo", activo).apply(); }
    void setToken(String token) { prefs.edit().putString("token", token).apply(); }
    void setLastCheckAt(long t) { prefs.edit().putLong("ultimaConsulta", t).apply(); }

    void setLastError(String error) {
        SharedPreferences.Editor ed = prefs.edit();
        if (error == null) ed.remove("ultimoError"); else ed.putString("ultimoError", error);
        ed.apply();
    }

    /** El trabajador tocó la notificación de una alerta: la app debe confirmarla como leída. */
    void guardarAlertaAbierta(int id, String mensaje) {
        prefs.edit().putInt("alertaAbiertaId", id).putString("alertaAbiertaMsg", mensaje).apply();
    }

    /** Devuelve y borra la alerta tocada: {id, mensaje} o null si no hay. */
    synchronized Object[] tomarAlertaAbierta() {
        int id = prefs.getInt("alertaAbiertaId", 0);
        if (id == 0) return null;
        String msg = prefs.getString("alertaAbiertaMsg", "");
        prefs.edit().remove("alertaAbiertaId").remove("alertaAbiertaMsg").apply();
        return new Object[]{id, msg};
    }
}
