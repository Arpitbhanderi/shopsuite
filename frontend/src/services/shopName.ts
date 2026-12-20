import { useEffect, useState } from 'react';
import { shopAPI } from './api';

/** The shop's name (and Gujarati name, if set) from Settings, kept fresh when Settings are saved. */
export function useShopName() {
  const [names, setNames] = useState<{ name: string; local: string }>({ name: 'ShopSuite', local: '' });
  useEffect(() => {
    let live = true;
    const refresh = () => {
      shopAPI
        .settings()
        .then((r) => live && setNames({ name: r.data.name || 'ShopSuite', local: r.data.name_gu || '' }))
        .catch(() => {});
    };
    refresh();
    window.addEventListener('shop-settings-updated', refresh);
    return () => {
      live = false;
      window.removeEventListener('shop-settings-updated', refresh);
    };
  }, []);
  return names;
}
