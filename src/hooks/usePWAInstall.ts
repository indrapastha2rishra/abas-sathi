/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  getPWAInstallSnapshot,
  subscribePWAInstall,
  triggerNativePWAInstall,
  type PWAInstallSnapshot,
} from '../utils/pwaInstall';

export function usePWAInstall() {
  const [snapshot, setSnapshot] = useState<PWAInstallSnapshot>(() => getPWAInstallSnapshot());

  useEffect(() => {
    setSnapshot(getPWAInstallSnapshot());
    return subscribePWAInstall(() => {
      setSnapshot(getPWAInstallSnapshot());
    });
  }, []);

  const install = useCallback(async () => {
    return triggerNativePWAInstall();
  }, []);

  return {
    ...snapshot,
    install,
  };
}
