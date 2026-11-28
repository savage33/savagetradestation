import { useEffect, useState } from 'react';

interface BatteryManager extends EventTarget {
  level: number;
  charging: boolean;
}

export function useBatteryStatus() {
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isCharging, setIsCharging] = useState<boolean | null>(null);

  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
    if (!nav.getBattery) return;

    let batteryRef: BatteryManager | null = null;
    const sync = () => {
      if (!batteryRef) return;
      setBatteryLevel(Math.round(batteryRef.level * 100));
      setIsCharging(batteryRef.charging);
    };

    nav
      .getBattery()
      .then((bat) => {
        batteryRef = bat;
        sync();
        bat.addEventListener('levelchange', sync);
        bat.addEventListener('chargingchange', sync);
      })
      .catch(() => {
        // Battery API blocked/unsupported
      });

    return () => {
      if (batteryRef) {
        batteryRef.removeEventListener('levelchange', sync);
        batteryRef.removeEventListener('chargingchange', sync);
      }
    };
  }, []);

  return { batteryLevel, isCharging };
}
