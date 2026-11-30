import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { api } from '../services/api';

// Lo que ve en el navegador quien no es administrador: los trabajadores marcan solo desde la aplicación instalada.
export const SoloApp: React.FC = () => {
  const [apk, setApk] = useState<string | null>(null);

  useEffect(() => {
    api
      .getAppVersion()
      .then((v) => setApk(v.android?.url ?? null))
      .catch(() => {
        /* sin enlace publicado: se indica pedirlo a la oficina */
      });
  }, []);

  return (
    <AuthLayout
      titulo="Marque desde la aplicación"
      subtitulo="La asistencia de los trabajadores se registra solo con la aplicación del celular. Esta página web ya no permite marcar."
      panelTitulo="Control de asistencia"
      panelTexto="Instale la aplicación en su celular para registrar su entrada, su almuerzo y su salida."
    >
      {apk ? (
        <a href={apk} className="btn btn-primary w-full py-3 text-base">
          <Download className="h-5 w-5" />
          Descargar para Android
        </a>
      ) : (
        <p className="text-sm text-slate-700">Pida a la oficina el enlace de instalación.</p>
      )}
      <p className="mt-4 text-sm text-slate-600">Si usa iPhone, pida a la oficina cómo instalar la aplicación.</p>
      <p className="mt-8 border-t border-slate-200 pt-4 text-sm">
        <a href="/admin" className="font-semibold text-brand-700 hover:underline">
          Ingreso de administradores
        </a>
      </p>
    </AuthLayout>
  );
};
