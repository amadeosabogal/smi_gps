package pe.smi.gpstracker;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Puente entre la app web (React) y el servicio nativo de avisos. (Conserva el nombre "SmiTracker" por compatibilidad:
 * desde la 1.0.10 ya no rastrea la ubicación.) La app solo dice "empieza / termina / dame el estado".
 */
@CapacitorPlugin(
        name = "SmiTracker",
        permissions = {
                @Permission(alias = "notificaciones", strings = {Manifest.permission.POST_NOTIFICATIONS})
        }
)
public class TrackerPlugin extends Plugin {

    private boolean notificaciones() {
        return Build.VERSION.SDK_INT < 33
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    /** Android 13+: permiso para mostrar las notificaciones (avisos y recordatorios). */
    @PluginMethod
    public void pedirNotificaciones(PluginCall call) {
        if (notificaciones()) {
            call.resolve(estado());
            return;
        }
        requestPermissionForAlias("notificaciones", call, "trasPermiso");
    }

    @PermissionCallback
    private void trasPermiso(PluginCall call) {
        call.resolve(estado());
    }

    /** Abre un enlace (la descarga del APK nuevo) en el navegador del teléfono. */
    @PluginMethod
    public void abrirEnlace(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("Enlace inválido");
            return;
        }
        try {
            getContext().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo abrir el enlace");
        }
    }

    /**
     * Inicia el servicio de avisos. Se llama con un turno activo (al marcar entrada o al reabrir la app).
     * apiBase: https://dominio ; token: token del turno que da el servidor.
     */
    @PluginMethod
    public void iniciar(PluginCall call) {
        String apiBase = call.getString("apiBase");
        String token = call.getString("token");
        if (apiBase == null || token == null || apiBase.isEmpty() || token.isEmpty()) {
            call.reject("Faltan apiBase o token");
            return;
        }
        AvisosStore store = AvisosStore.get(getContext());
        boolean yaCorre = store.isActive() && AvisosService.corriendo;
        store.start(apiBase.replaceAll("/+$", ""), token);
        if (!yaCorre) {
            try {
                AvisosService.iniciar(getContext());
            } catch (Exception e) {
                call.reject("No se pudo iniciar el servicio: " + e.getMessage(), "SERVICIO");
                return;
            }
        }
        call.resolve(estado());
    }

    /** Termina los avisos (al marcar salida o cerrar sesión). Si no había nada en marcha, no hace nada. */
    @PluginMethod
    public void detener(PluginCall call) {
        AvisosStore.get(getContext()).setActive(false);
        AvisosService.detener(getContext());
        call.resolve(estado());
    }

    /** Si el trabajador abrió la app tocando la notificación de una alerta, la entrega una sola vez. */
    @PluginMethod
    public void alertaAbierta(PluginCall call) {
        Object[] a = AvisosStore.get(getContext()).tomarAlertaAbierta();
        JSObject o = new JSObject();
        if (a != null) {
            o.put("id", (Integer) a[0]);
            o.put("mensaje", (String) a[1]);
        }
        call.resolve(o);
    }

    @PluginMethod
    public void estado(PluginCall call) {
        call.resolve(estado());
    }

    private JSObject estado() {
        AvisosStore s = AvisosStore.get(getContext());
        JSObject o = new JSObject();
        o.put("activo", s.isActive());
        o.put("servicioCorriendo", AvisosService.corriendo);
        o.put("notificaciones", notificaciones());
        o.put("ultimaConsulta", s.getLastCheckAt());
        o.put("ultimoError", s.getLastError());
        o.put("fabricante", Build.MANUFACTURER);
        o.put("modelo", Build.MODEL);
        o.put("android", Build.VERSION.SDK_INT);
        return o;
    }
}
