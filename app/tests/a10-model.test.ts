import test from 'node:test';
import assert from 'node:assert/strict';
import {
  A10_TRIMS, A10_COLORS, averageDcPowerKw, energyBetween, estimateCharge, estimateRemainingRange,
  findTrim, formatDuration, guessTrimId, isA10Vehicle, batterySnapshot, tireStatus, chargeTypeLabel, CHARGE_STATE_LABELS,
} from '../src/features/a10/a10Model.ts';

test('A10 五个配置的电池、续航与价格与官方口径一致', () => {
  assert.equal(A10_TRIMS.length, 5);
  const trim505 = findTrim('505-yuexiang');
  assert.equal(trim505.batteryKwh, 53);
  assert.equal(trim505.cltcKm, 505);
  assert.equal(trim505.dc30to80Min, 16);
  const trim403 = findTrim('403-shuxiang');
  assert.equal(trim403.batteryKwh, 39.8);
  assert.equal(trim403.motorKw, 70);
  assert.equal(A10_COLORS.length, 6);
  assert.equal(findTrim('unknown').id, '505-lidar');
});

test('车型识别仅匹配 A10', () => {
  assert.equal(isA10Vehicle({ model: 'A10', carType: 'A10' }), true);
  assert.equal(isA10Vehicle({ model: 'C10', carType: 'C10' }), false);
  assert.equal(isA10Vehicle(undefined), false);
});

test('按车况续航推算电池版本', () => {
  assert.equal(guessTrimId(null, 50), '505-lidar');
  assert.equal(guessTrimId(250, 50), '505-lidar');
  assert.equal(guessTrimId(400, 100), '403-yuexiang');
  assert.equal(guessTrimId(200, 50), '403-yuexiang');
  assert.equal(guessTrimId(180, 45), '403-yuexiang');
});

test('续航两种口径：CLTC 比例与官方电耗', () => {
  const trim = findTrim('505-yuexiang');
  const half = estimateRemainingRange(trim, 50);
  assert.equal(half.cltcKm, 252.5);
  assert.ok(Math.abs(half.byConsumptionKm - 26.5 / 11.3 * 100) < 1e-9);
  const full = estimateRemainingRange(trim, 150);
  assert.equal(full.cltcKm, 505);
  assert.equal(estimateRemainingRange(trim, -10).cltcKm, 0);
});

test('505 版本 30%-80% 直流快充命中官方 16 分钟', () => {
  const trim = findTrim('505-lidar');
  const estimate = estimateCharge({ trim, fromSoc: 30, toSoc: 80, mode: 'dc', pileKw: 120, efficiency: 0.92, pricePerKwh: 1.2 });
  assert.equal(estimate.isOfficialWindow, true);
  assert.equal(estimate.minutes, 16);
  assert.ok(Math.abs(estimate.addedKwh - 26.5) < 1e-9);
  assert.ok(estimate.costYuan > 26.5 && estimate.costYuan < 36);
  assert.ok(averageDcPowerKw(trim) > 99 && averageDcPowerKw(trim) < 100);
});

test('低功率直流桩会拉长时间，交流按功率与效率计算', () => {
  const trim = findTrim('505-yuexiang');
  const slow = estimateCharge({ trim, fromSoc: 31, toSoc: 80, mode: 'dc', pileKw: 60, efficiency: 0.92, pricePerKwh: 1 });
  const slowAdded = 0.49 * 53;
  assert.ok(Math.abs(slow.addedKwh - slowAdded) < 1e-9);
  assert.ok(Math.abs(slow.minutes - slowAdded) < 1e-9);
  const ac = estimateCharge({ trim, fromSoc: 31, toSoc: 80, mode: 'ac', pileKw: 7, efficiency: 0.9, pricePerKwh: 0.3 });
  const acAdded = 0.49 * 53;
  assert.ok(Math.abs(ac.addedKwh - acAdded) < 1e-9);
  assert.ok(Math.abs(ac.minutes - acAdded / (7 * 0.9) * 60) < 1e-9);
  assert.ok(Math.abs(ac.gridKwh - acAdded / 0.9) < 1e-9);
  const officialAc = estimateCharge({ trim, fromSoc: 30, toSoc: 80, mode: 'ac', pileKw: 7, efficiency: 0.9, pricePerKwh: 0.3 });
  assert.equal(officialAc.isOfficialWindow, true);
  assert.equal(officialAc.minutes, 300);
  assert.equal(officialAc.officialMinutes, 300);
});

test('桩功率不足时 30%-80% 不再套用官方时间', () => {
  const trim = findTrim('505-yuexiang');
  const lowDc = estimateCharge({ trim, fromSoc: 30, toSoc: 80, mode: 'dc', pileKw: 60, efficiency: 0.92, pricePerKwh: 1 });
  assert.equal(lowDc.isOfficialWindow, true);
  assert.ok(Math.abs(lowDc.minutes - 26.5) < 1e-9);
  const slowAc = estimateCharge({ trim, fromSoc: 30, toSoc: 80, mode: 'ac', pileKw: 3.5, efficiency: 0.9, pricePerKwh: 0.3 });
  assert.ok(slowAc.minutes > 300);
});

test('电量边界与空充入', () => {
  const trim = findTrim('403-shuxiang');
  assert.equal(energyBetween(trim, 100, 100), 0);
  const none = estimateCharge({ trim, fromSoc: 80, toSoc: 80, mode: 'dc', pileKw: 120, efficiency: 0.92, pricePerKwh: 1 });
  assert.equal(none.addedKwh, 0);
  assert.equal(none.minutes, 0);
  assert.equal(formatDuration(0), '0 分钟');
  assert.equal(formatDuration(16), '16 分钟');
  assert.equal(formatDuration(253), '4 小时 13 分钟');
  assert.equal(formatDuration(300), '5 小时');
});

test('电池快照：电压电流折算功率与温度/电流状态', () => {
  const charging = batterySnapshot({ soc: 42, capacityKwh: 53, temperatureC: 23, heating: false, voltageV: 388, currentA: -16.3, charging: 'charging' });
  assert.ok(charging.packKwh != null && Math.abs(charging.packKwh - 22.26) < 1e-9);
  assert.ok(charging.toFullKwh != null && Math.abs(charging.toFullKwh - 30.74) < 1e-9);
  assert.ok(charging.powerKw != null && Math.abs(charging.powerKw - 6.3244) < 1e-9);
  assert.equal(charging.currentLabel, '充电');
  assert.equal(charging.temperatureLabel, '正常');
  assert.equal(CHARGE_STATE_LABELS.charging, '充电中');
  assert.equal(chargeTypeLabel('dc'), '直流快充');
  assert.equal(chargeTypeLabel(undefined), '未识别');

  const idle = batterySnapshot({ soc: 100, capacityKwh: 53, temperatureC: -3, heating: null, voltageV: null, currentA: 0.1, charging: 'unplugged', powerKw: null });
  assert.equal(idle.currentLabel, '静置');
  assert.equal(idle.temperatureLabel, '偏低');
  assert.equal(idle.powerKw, null);
  assert.equal(idle.toFullKwh, 0);

  const heating = batterySnapshot({ soc: 50, capacityKwh: 39.8, temperatureC: 46, heating: true, voltageV: 350, currentA: 20, charging: 'plugged', powerKw: 7 });
  assert.equal(heating.currentLabel, '放电');
  assert.equal(heating.temperatureLabel, '加热中');
  assert.equal(heating.powerKw, 7);

  const missing = batterySnapshot({ soc: null, capacityKwh: 53, temperatureC: null, heating: null, voltageV: null, currentA: null, charging: 'unknown' });
  assert.equal(missing.packKwh, null);
  assert.equal(missing.currentLabel, '未上报');
  assert.equal(missing.temperatureLabel, '未上报');
});

test('胎压分级：正常 / 偏低 / 偏高 / 未上报', () => {
  assert.equal(tireStatus(240, 200, 270), 'normal');
  assert.equal(tireStatus(195, 200, 270), 'low');
  assert.equal(tireStatus(275, 200, 270), 'high');
  assert.equal(tireStatus(null, 200, 270), 'missing');
  assert.equal(tireStatus(undefined, 200, 270), 'missing');
});
