import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

// Editor de encuadre: permite mover (arrastrar) y acercar/alejar una foto antes de guardarla.
// Lo que se ve dentro del visor es exactamente lo que se guarda (getCropped). El recuadro es solo una guía:
// la cabeza completa (con el cabello) debe caber dentro de él. Si la foto es muy ajustada, se puede alejar hasta
// verla entera y el espacio sobrante se rellena con el color de fondo.

/** Tamaño del recuadro guía del rostro, respecto del visor. Lo usa también la cámara para que ambos coincidan. */
export const CLASES_MARCO_ROSTRO = 'h-[92%] w-[62%]';

export interface PhotoFramerHandle {
  /** Devuelve el encuadre actual como imagen JPEG (data URL). */
  getCropped: () => string | null;
}

interface PhotoFramerProps {
  src: string;
}

const ZOOM_INICIAL = 1; // la foto cubre todo el visor
const ZOOM_MINIMO_ABSOLUTO = 0.4; // hasta verla entera, sin pasar de aquí
const MAX_ZOOM = 4;
const COLOR_FONDO = '#f1f5f9'; // lo que rodea a la foto si se aleja; es el mismo del visor y de la imagen guardada
const OUTPUT_WIDTH = 960; // ancho de la foto guardada; el alto sigue la proporción del visor

export const PhotoFramer = forwardRef<PhotoFramerHandle, PhotoFramerProps>(({ src }, ref) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [zoom, setZoom] = useState<number>(ZOOM_INICIAL);
  const [off, setOff] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [loadError, setLoadError] = useState<boolean>(false);

  // Cargar la imagen y reiniciar el encuadre cuando cambia la foto
  useEffect(() => {
    setNatural(null);
    setLoadError(false);
    setZoom(ZOOM_INICIAL);
    setOff({ x: 0, y: 0 });
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = () => setLoadError(true);
    img.src = src;
  }, [src]);

  // Medir el visor
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Escala actual: la foto siempre cubre todo el visor (sin bordes vacíos) y el zoom la amplía
  const base = natural && box.w && box.h ? Math.max(box.w / natural.w, box.h / natural.h) : 1;
  const scale = base * zoom;

  // Zoom mínimo: el que deja ver la foto entera dentro del visor (una foto vertical cabe más pequeña)
  const minZoom =
    natural && box.w && box.h
      ? Math.min(ZOOM_INICIAL, Math.max(ZOOM_MINIMO_ABSOLUTO, Math.min(box.w / natural.w, box.h / natural.h) / base))
      : ZOOM_INICIAL;

  // Mantiene la foto cubriendo el visor al mover o ampliar
  const clamp = useCallback(
    (x: number, y: number, s: number) => {
      if (!natural) return { x: 0, y: 0 };
      const maxX = Math.max(0, (natural.w * s - box.w) / 2);
      const maxY = Math.max(0, (natural.h * s - box.h) / 2);
      return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
    },
    [natural, box.w, box.h]
  );

  const changeZoom = useCallback(
    (z: number) => {
      const nz = Math.min(MAX_ZOOM, Math.max(minZoom, z));
      setZoom(nz);
      setOff((o) => clamp(o.x, o.y, base * nz));
    },
    [base, clamp, minZoom]
  );

  // Zoom con la rueda del mouse (listener no pasivo para poder evitar el desplazamiento de la página)
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      changeZoom(zoom + (e.deltaY < 0 ? 0.12 : -0.12));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, changeZoom]);

  useImperativeHandle(
    ref,
    () => ({
      getCropped: () => {
        const img = imgRef.current;
        if (!img || !natural || !box.w || !box.h) return null;
        // Región de la foto original que se ve en el visor
        const sx = natural.w / 2 - (box.w / 2 + off.x) / scale;
        const sy = natural.h / 2 - (box.h / 2 + off.y) / scale;
        const sw = box.w / scale;
        const sh = box.h / scale;
        const canvas = document.createElement('canvas');
        canvas.width = OUTPUT_WIDTH;
        canvas.height = Math.round((OUTPUT_WIDTH * box.h) / box.w);
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        // Si se alejó la foto, parte de la región queda fuera de ella: se rellena y solo se dibuja lo que existe
        ctx.fillStyle = COLOR_FONDO;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const x0 = Math.max(0, sx);
        const y0 = Math.max(0, sy);
        const x1 = Math.min(natural.w, sx + sw);
        const y1 = Math.min(natural.h, sy + sh);
        if (x1 <= x0 || y1 <= y0) return null;
        const kx = canvas.width / sw;
        const ky = canvas.height / sh;
        ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * kx, (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
        return canvas.toDataURL('image/jpeg', 0.9);
      },
    }),
    [natural, box.w, box.h, off.x, off.y, scale]
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setOff(clamp(drag.current.ox + (e.clientX - drag.current.x), drag.current.oy + (e.clientY - drag.current.y), scale));
  };
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div>
      <div
        ref={boxRef}
        className="relative aspect-[4/3] w-full cursor-grab touch-none select-none overflow-hidden bg-slate-100 active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {natural && (
          <img
            src={src}
            alt="Foto oficial"
            draggable={false}
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: natural.w * scale,
              height: natural.h * scale,
              maxWidth: 'none',
              transform: `translate(calc(-50% + ${off.x}px), calc(-50% + ${off.y}px))`,
            }}
          />
        )}

        {loadError && (
          <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-700">
            No se pudo mostrar la imagen. Use un archivo JPG, PNG o WebP.
          </p>
        )}

        {/* Recuadro guía: el resto de la foto se atenúa para ubicar bien el rostro */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className={`${CLASES_MARCO_ROSTRO} border-2 border-white/90`} style={{ boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.5)' }} />
        </div>
      </div>

      <div className="space-y-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => changeZoom(zoom - 0.25)}
            aria-label="Alejar"
            className="border border-slate-300 bg-white p-1.5 text-slate-700 transition-colors hover:bg-slate-100"
          >
            <Minus className="h-4 w-4" />
          </button>
          <input
            type="range"
            min={minZoom}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(e) => changeZoom(Number(e.target.value))}
            aria-label="Acercar o alejar"
            className="h-2 w-full cursor-pointer accent-brand-600"
          />
          <button
            type="button"
            onClick={() => changeZoom(zoom + 0.25)}
            aria-label="Acercar"
            className="border border-slate-300 bg-white p-1.5 text-slate-700 transition-colors hover:bg-slate-100"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(ZOOM_INICIAL);
              setOff({ x: 0, y: 0 });
            }}
            className="whitespace-nowrap text-sm font-medium text-brand-700 hover:underline"
          >
            Centrar
          </button>
        </div>
        <p className="text-sm text-slate-600">
          Arrastre la foto para moverla y use el control para acercar o alejar. Deje la cabeza completa, con el cabello,
          dentro del recuadro; si no cabe, aleje la foto.
        </p>
      </div>
    </div>
  );
});

PhotoFramer.displayName = 'PhotoFramer';
