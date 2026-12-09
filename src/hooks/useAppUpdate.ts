/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  getAppUpdateManager,
  type AppUpdateSnapshot,
} from '../utils/appUpdateManager';

export function useAppUpdate() {
  const manager = getAppUpdateManager();
  const [snapshot, setSnapshot] = useState<AppUpdateSnapshot>(() => manager.getSnapshot());

  useEffect(() => {
    setSnapshot(manager.getSnapshot());
    return manager.subscribe(() => {
      setSnapshot(manager.getSnapshot());
    });
  }, [manager]);

  const checkForUpdates = useCallback(async () => {
    return manager.checkForUpdates({ manual: true, reason: 'manual' });
  }, [manager]);

  return {
    ...snapshot,
    checkForUpdates,
  };
}
