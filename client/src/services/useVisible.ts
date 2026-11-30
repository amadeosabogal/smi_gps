import { useEffect, useState } from 'react';

/** true mientras la app (o la pestaña) está a la vista. Sirve para no trabajar en segundo plano y gastar batería. */
export function useVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const revisar = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', revisar);
    revisar();
    return () => document.removeEventListener('visibilitychange', revisar);
  }, []);
  return visible;
}
