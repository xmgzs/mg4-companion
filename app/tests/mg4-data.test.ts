import test from 'node:test';
import assert from 'node:assert/strict';
import { mapMg4State, mapChargeStatus } from '../src/data/mg4/mapState.ts';
import { normalizeVin, validVin, validToken } from '../src/data/mg4/credentials.ts';
import { toBool, toNumber, extractStatus } from '../src/data/mg4/api.ts';

const baseRaw = {
  battery_pack_prc: 76,
  battery_pack_range: 320,
  odometer: 12880,
  interior_temperature: 24.5,
  exterior_temperature: 31,
  speed: 0,
  lock: 1,
  boot: 0,
  window: 0,
  charge_status: 0,
  latitude: '31.2033',
  longitude: '121.5578',
  front_left_tyre_pressure: 250,
  front_right_tyre_pressure: 248,
  rear_left_tyre_pressure: 252,
  rear_right_tyre_pressure: 251,
  update_time: 1734660000,
};

test('MG4 车况字段正确映射到领域模型', () => {
  const state = mapMg4State('mg4-1', baseRaw, 1734660000000);
  assert.equal(state.soc, 76);
  assert.equal(state.rangeKm, 320);
  assert.equal(state.odometer, 12880);
  assert.equal(state.insideTempC, 24.5);
  assert.equal(state.outsideTempC, 31);
  assert.equal(state.locked, true);
  assert.equal(state.trunkOpen, false);
  assert.equal(state.windowOpen, false);
  assert.equal(state.charging, 'unplugged');
  assert.equal(state.parked, true);
  assert.equal(state.isDriving, false);
  assert.equal(state.latitude, 31.2033);
  assert.equal(state.longitude, 121.5578);
  assert.deepEqual(state.tirePressureKpa, [250, 248, 252, 251]);
});

test('充电状态映射覆盖插枪/充电/充满/未知', () => {
  assert.equal(mapChargeStatus(0), 'unplugged');
  assert.equal(mapChargeStatus(1), 'charging');
  assert.equal(mapChargeStatus(2), 'done');
  assert.equal(mapChargeStatus(3), 'plugged');
  assert.equal(mapChargeStatus(99), 'unknown');
  assert.equal(mapChargeStatus(null), 'unknown');
});

test('充电中且速度为 0 时判定为驻车充电', () => {
  const state = mapMg4State('mg4-1', { ...baseRaw, charge_status: 1, chrgng_rmnng_time: 45 });
  assert.equal(state.charging, 'charging');
  assert.equal(state.remainingChargeMinutes, 45);
  assert.equal(state.parked, true);
});

test('行驶中判定为 driving', () => {
  const state = mapMg4State('mg4-1', { ...baseRaw, speed: 62 });
  assert.equal(state.isDriving, true);
  assert.equal(state.parked, false);
});

test('秒级与毫秒级时间戳统一为毫秒', () => {
  const sec = mapMg4State('mg4-1', { ...baseRaw, update_time: 1734660000 });
  const ms = mapMg4State('mg4-1', { ...baseRaw, update_time: 1734660000000 });
  assert.equal(sec.reportedAt, 1734660000000);
  assert.equal(ms.reportedAt, 1734660000000);
});

test('VIN 归一化与校验', () => {
  assert.equal(normalizeVin(' lsjaa1234567890ab '), 'LSJAA1234567890AB');
  assert.equal(validVin('LSJAA1234567890AB'), true);
  assert.equal(validVin('LSJAA1234567890A'), false);
  assert.equal(validVin('LSJAI1234567890AB'), false);
});

test('Token 校验拒绝空与含空格', () => {
  assert.equal(validToken('abcdefghijklmnop-prod_SAIC'), true);
  assert.equal(validToken('short'), false);
  assert.equal(validToken('has space token value'), false);
});

test('布尔与数值归一化兼容国内版的多种类型', () => {
  assert.equal(toBool(1), true);
  assert.equal(toBool(0), false);
  assert.equal(toBool('1'), true);
  assert.equal(toBool(true), true);
  assert.equal(toBool(2), null);
  assert.equal(toNumber('250'), 250);
  assert.equal(toNumber(250), 250);
  assert.equal(toNumber(''), null);
});

test('响应解析兼容多种包装层并识别失效凭证', () => {
  const wrapped = extractStatus({ code: 0, data: { vehicleStatus: baseRaw } });
  assert.equal(wrapped.battery_pack_prc, 76);
  const flat = extractStatus(baseRaw);
  assert.equal(flat.odometer, 12880);
  assert.throws(() => extractStatus({ _status: 401 }), /凭证已失效/);
  assert.throws(() => extractStatus({ code: 0, data: { foo: 1 } }), /不含可识别字段/);
});
