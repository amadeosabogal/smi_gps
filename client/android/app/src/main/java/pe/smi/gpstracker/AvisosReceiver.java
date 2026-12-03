package pe.smi.gpstracker;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

/**
 * Alarma que despierta el celular para consultar los avisos de la oficina. Es inexacta a propósito
 * (no requiere permisos especiales): el sistema puede atrasarla unos minutos si el celular está en reposo profundo.
 */
public class AvisosReceiver extends BroadcastReceiver {
    private static final int CODIGO = 4108;

    @Override
    public void onReceive(Context context, Intent intent) {
        AvisosStore store = AvisosStore.get(context);
        if (!store.isActive()) return;
        AvisosService.consultarAhora(context);
    }

    private static PendingIntent intencion(Context ctx) {
        return PendingIntent.getBroadcast(ctx, CODIGO, new Intent(ctx, AvisosReceiver.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void programar(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + AvisosService.INTERVALO_MS, intencion(ctx));
    }

    static void cancelar(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(intencion(ctx));
    }
}
