import { readSetting, saveSetting } from '../../data/localDatabase';
import { TIRE_POSITIONS } from './a10Model';

export type A10Sample = { at: number; value: number | null };

export type A10History = {
  batteryTemp: A10Sample[];
  batteryVoltage: A10Sample[];
  tires: { label: string; samples: A10Sample[] }[];
};

const HISTORY_LIMIT = 200;
const HISTORY_TTL = 7 * 24 * 3_600_000; // 保留 7 天
const STORE_KEY = 'a10HistoryByVehicle';

function emptyHistory(): A10History {
  return { batteryTemp: [], batteryVoltage: [], tires: TIRE_POSITIONS.map(label => ({ label, samples: [] })) };
}

/** 读取某车辆的历史采样（键含车辆标识，跨车隔离）。 */
export function readA10History(vehicleKey: string): A10History {
  const all = readSetting<Record<string, A10History>>(STORE_KEY, {});
  return all[vehicleKey] ?? emptyHistory();
}

function prune<T extends { at: number }>(samples: T[], now: number): T[] {
  const since = now - HISTORY_TTL;
  return samples.filter(s => s.at >= since).slice(-HISTORY_LIMIT);
}

function pushSample(samples: A10Sample[], at: number, value: number | null): A10Sample[] {
  const next = [...samples, { at, value }];
  // 相邻同值去重，避免静置时无限堆积
  if (next.length > 1) {
    const prev = next[next.length - 2];
    if (prev.value === value) return prune(next.slice(0, -1), at);
  }
  return prune(next, at);
}

/** 追加一次采样点，按车辆隔离并裁剪到 7 天 / 200 点。 */
export function appendA10History(vehicleKey: string, input: {
  batteryTempC: number | null;
  batteryVoltageV: number | null;
  tires: (number | null)[];
}, now = Date.now()): A10History {
  const all = readSetting<Record<string, A10History>>(STORE_KEY, {});
  const history = all[vehicleKey] ?? emptyHistory();
  const tires = TIRE_POSITIONS.map((label, i) => ({
    label,
    samples: pushSample(history.tires[i]?.samples ?? [], now, input.tires[i] ?? null),
  }));
  const next: A10History = {
    batteryTemp: pushSample(history.batteryTemp, now, input.batteryTempC),
    batteryVoltage: pushSample(history.batteryVoltage, now, input.batteryVoltageV),
    tires,
  };
  saveSetting(STORE_KEY, { ...all, [vehicleKey]: next });
  return next;
}
