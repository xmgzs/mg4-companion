// A10 专区 + 自建更新通道 浏览器端自测
// 运行前提：
//   1) 预览服务（vite preview）运行于 LEAPMORE_DEMO_ORIGIN（默认 http://127.0.0.1:5175/）；
//   2) 若验证更新通道 UI，需以 VITE_UPDATE_REPOSITORY=demo/a10-updates
//      VITE_UPDATE_MANIFEST_URLS=http://127.0.0.1:8787/latest.json 构建，
//      并在 8787 端口提供 updates/sample-latest.json（见 docs/update-channel.md）。
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { browser, wait } from './cdp.mjs';

const origin = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';
const shotDir = process.env.A10_SCREENSHOT_DIR;
const expectUpdate = process.env.A10_EXPECT_UPDATE !== '0';
const b = await browser('about:blank', 390, 844);
await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

const find = (text, selector = 'button,a') =>
  `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e => e.getClientRects().length && e.textContent.trim() === ${JSON.stringify(text)})`;
const click = async (text, selector) => {
  await b.run(`(() => { const e = ${find(text, selector)}; if (!e) throw Error('missing ' + ${JSON.stringify(text)}); e.click(); })()`);
  await wait(180);
};
const clickSelector = async selector => {
  await b.run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw Error('missing ' + ${JSON.stringify(selector)}); e.click(); })()`);
  await wait(200);
};
const waitText = async (text, timeout = 8000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (String(await b.run('document.body.innerText')).includes(text)) return;
    await wait(120);
  }
  throw new Error('未出现文案：' + text + '\n当前：' + String(await b.run('document.body.innerText')).slice(0, 400));
};
const waitFor = async (expression, message, timeout = 8000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await b.run(`Boolean(${expression})`)) return;
    await wait(100);
  }
  throw new Error('条件未满足：' + message);
};
const text = async selector => String(await b.run(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`));
const norm = value => String(value).replace(/\s+/g, '');
const go = async hash => { await b.run('location.hash=' + JSON.stringify(hash)); await wait(320); };
const setRange = async (index, value) => {
  await b.run(`(() => {
    const el = document.querySelectorAll('.a10-range')[${index}];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(String(value))});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(140);
};
const openTab = async label => {
  await click(label, '.a10-tab');
  await wait(240);
};
const shot = async name => {
  if (!shotDir) return;
  await mkdir(shotDir, { recursive: true });
  const result = await b.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await writeFile(join(shotDir, 'a10-' + name + '.png'), Buffer.from(result.data, 'base64'));
};

try {
  await b.send('Storage.clearDataForOrigin', { origin: new URL(origin).origin, storageTypes: 'local_storage,indexeddb' });
  await b.navigate(origin);
  await b.send('Page.bringToFront');
  await waitText('欢迎使用 A10 随行');
  await click('我知道了');
  await click('使用演示账号');
  await click('进入车辆');
  await waitText('我的 C10');

  // 我的 → A10 专区入口
  await b.click('.tabbar .tab[aria-label="我的"]');
  await waitText('A10 专区');
  await shot('mine-entry');
  await b.run(`Array.from(document.querySelectorAll('.mine-page .list-row')).find(e => e.textContent.includes('A10 专区')).click()`);
  await wait(280);
  await b.run('document.querySelector(".view").scrollTo(0, 0)');
  await wait(200);
  await waitText('零跑 A10 专属工具');

  const hero = await b.run('document.querySelector(".a10-hero").innerText');
  assert.match(hero, /当前车辆识别为 C10/);
  assert.match(hero, /505[\s\S]*16[\s\S]*53/);
  assert.deepEqual(await b.run(`Array.from(document.querySelectorAll('.a10-tab')).map(e => e.textContent)`), ['车况', '电池', '补能', '用车', '选配']);
  assert.equal(await b.run(`document.querySelector('.a10-tab[aria-selected="true"]').textContent`), '车况');
  await waitText('实时车况');
  await shot('page-top');

  // ── 车况：实时车况 + 温度与胎压 + 空调控制 ──
  assert.match(await text('.a10-live-state'), /已驻车 · 演示数据/);
  const stats = norm(await b.run(`Array.from(document.querySelectorAll('.a10-stat')).map(e => e.innerText).join('|')`));
  assert.match(stats, /电量42%/);
  assert.match(stats, /电池温度23\.0°C正常/);
  assert.match(stats, /车内温度24\.0°C/);
  assert.match(stats, /车外温度21\.0°C/);
  assert.match(stats, /总里程\d+km/);
  assert.equal(await b.run('document.querySelectorAll(".a10-stat").length'), 6);

  await clickSelector('.a10-refresh');
  await waitFor(`document.querySelector('.a10-live-state')?.innerText.includes('已刷新')`, '刷新后显示已刷新');

  assert.match(await text('.a10-temp .a10-ribbon'), /提醒范围 200–270 kPa/);
  const tires = await b.run(`Array.from(document.querySelectorAll('.a10-tire')).map(e => e.innerText.replace(/\\s+/g, ''))`);
  assert.deepEqual(tires, ['左前240kPa正常', '右前240kPa正常', '左后230kPa正常', '右后230kPa正常']);
  assert.equal(await b.run('document.querySelectorAll(".a10-tire[data-status=normal]").length'), 4);
  const tempGrid = norm(await b.run(`Array.from(document.querySelectorAll('.a10-temp-item')).map(e => e.innerText).join('|')`));
  assert.match(tempGrid, /车内温度24\.0°C/);
  assert.match(tempGrid, /车外温度21\.0°C/);

  // 座舱舒适 / 车窗遮阳帘哨兵卡片
  assert.match(await text('.a10-comfort'), /座椅与加热/);
  assert.match(await text('.a10-comfort'), /更多座舱控制/);
  assert.match(await text('.a10-windows'), /车窗 · 遮阳帘 · 哨兵/);

  // 胎压提醒范围弹层
  await clickSelector('button[aria-label="胎压与提醒范围"]');
  await waitText('胎压提醒范围');
  assert.match(await text('dialog[open]'), /均在提醒范围内/);
  await clickSelector('dialog[open] button[aria-label="关闭"]');
  await wait(260);

  // 空调控制：开启前二次确认，演示模式约 2 秒后车端确认
  assert.equal((await text('.a10-climate .a10-pill')).trim(), '已关闭');
  assert.match(norm(await text('.a10-climate')), /目标温度/);
  await clickSelector('.a10-climate-power');
  await waitText('确认开启空调？');
  await click('确认发送');
  await waitFor(`document.querySelector('.a10-climate .a10-pill')?.innerText.trim() === '已开启'`, '空调状态变为已开启', 7000);
  await waitFor(`!!Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === '关闭空调')`, '出现关闭空调按钮');
  await wait(900);
  assert.match(norm(await text('.a10-climate .a10-tiny')), /车内24\.0°C/);
  await shot('status-climate');

  // ── 电池：温度 / 电压 / 电流 / 功率 / 充电状态 / 锁 / 剩余时间 / 健康充电 ──
  await openTab('电池');
  await waitText('电池信息');
  assert.equal(await b.run('document.querySelectorAll(".a10-batt-item").length'), 8);
  assert.match(await text('.a10-battery .a10-ribbon'), /53 kWh · 505 激光雷达版/);
  assert.equal((await text('.a10-batt-soc b')).trim(), '42%');
  assert.match(norm(await text('.a10-batt-soc span')), /当前约22\.3kWh\/53kWh/);
  const batt = norm(await b.run(`Array.from(document.querySelectorAll('.a10-batt-item')).map(e => e.innerText).join('|')`));
  assert.match(batt, /电池温度23\.0°C/);
  assert.match(batt, /23\.0°C·正常·未加热/);
  assert.match(batt, /电压388\.0V实时信号1177/);
  assert.match(batt, /电流0\.0A静置/);
  assert.match(batt, /充电功率0\.0kW车辆静置/);
  assert.match(batt, /充电状态未插枪未连接充电枪/);
  assert.match(batt, /充电口锁未锁枪锁状态/);
  assert.match(batt, /剩余充满未上报/);
  assert.match(batt, /健康充电/);
  // 健康充电开关 + 充电计划入口
  assert.match(norm(await text('.a10-battery')), /充电计划与预约/);
  // 趋势图容器（电池温度 / 电压 / 胎压；演示首次仅 1 采样点，部分显示"采样不足"属正常）
  const trendTitles = await b.run(`Array.from(document.querySelectorAll('.a10-trend-head b')).map(e => e.textContent)`);
  assert.ok(trendTitles.includes('电池温度'), '应含电池温度趋势');
  assert.ok(trendTitles.includes('电池电压'), '应含电池电压趋势');
  const battNote = await text('.a10-battery > p.a10-tiny');
  assert.match(battNote, /电压 \/ 电流来自 1177 \/ 1178/);
  assert.match(norm(battNote), /约需再充入30\.7kWh/);
  assert.match(norm(await text('.a10-sync')), /当前车辆设置：55kWh/);
  await shot('tab-battery');

  // 同步电池容量到车辆设置（从选配页移至电池页）
  await click('同步电池容量到车辆设置');
  await waitText('已将 53 kWh 同步为当前车辆的电池容量');
  assert.match(norm(await text('.a10-sync .a10-tiny')), /当前车辆设置：53kWh/);

  // ── 补能：电量 / 目标电量 / 直流交流 / 桩功率 / 电价 ──
  await openTab('补能');
  await waitText('续航与补能估算');
  await setRange(0, 30);
  await setRange(1, 80);
  await wait(160);
  const result = await b.run('document.querySelector(".a10-result").innerText');
  assert.match(result, /16 分钟/);
  assert.match(result, /官方 30%-80% 参考值/);
  assert.match(result, /26\.5 kWh/);
  assert.match(await b.run('document.querySelectorAll(".a10-metric b")[0].innerText'), /152/);
  await b.run('document.querySelector(".a10-result").scrollIntoView({ block: "center" })');
  await wait(200);
  await shot('calc-result');

  await click('60 kW', '.a10-chip');
  const slow = await b.run('document.querySelector(".a10-result").innerText');
  assert.match(slow, /27 分钟/);
  assert.match(slow, /按 60\.0 kW 平均功率估算/);
  await click('120 kW', '.a10-chip');
  assert.match(await b.run('document.querySelector(".a10-result").innerText'), /16 分钟/);

  await click('交流慢充', '.seg button');
  const ac = await b.run('document.querySelector(".a10-result").innerText');
  assert.match(ac, /5 小时/);
  assert.match(ac, /官方 30%-80% 参考值/);
  await click('3.5 kW', '.a10-chip');
  assert.match(await b.run('document.querySelector(".a10-result").innerText'), /8 小时 25 分钟/);
  await click('7 kW', '.a10-chip');
  await click('直流快充', '.seg button');

  // ── 用车：位置 / 驻车照片 / 行程 / 附近充电站 ──
  await openTab('用车');
  await waitText('位置与驻车照片');
  assert.equal((await text('.a10-place .a10-pill')).trim(), '演示位置');
  assert.match(await text('.a10-place-title'), /上海市浦东新区花木路 · 世纪公园/);
  assert.match(norm(await text('.a10-place-coords')), /31\.2218,121\.5443·2分钟前·演示定位/);
  const links = await b.run(`Array.from(document.querySelectorAll('.a10-panel a')).map(a => [a.textContent.trim(), a.getAttribute('href')])`);
  assert.ok(links.some(([label, href]) => label === '查看地图' && String(href).endsWith('/location')), '缺少查看地图入口');
  assert.ok(links.some(([label, href]) => label === '查看全部行程与充电记录' && String(href).endsWith('/records')), '缺少全部行程入口');

  const trips = await b.run('document.querySelectorAll(".a10-trip").length');
  assert.equal(trips, 3, '最近行程应展示 3 条');
  assert.match(await text('.a10-trips .a10-ribbon'), /共 \d+ 段/);
  assert.match(norm(await text('.a10-trip')), /\d+\.\dkm/);

  assert.equal(await b.run('document.querySelectorAll(".a10-station").length'), 3);
  assert.equal((await text('.a10-stations .a10-ribbon')).trim(), '演示数据');
  const station = norm(await text('.a10-station'));
  assert.match(station, /充电站（示例）/);
  assert.match(station, /\d+(\.\d+)?(km|m)/);
  // 双导航按钮：发车机 + 手机导航
  assert.equal(await b.run('document.querySelectorAll(".a10-nav-btn.a10-nav-phone").length'), 3);
  assert.equal(await b.run('document.querySelectorAll(".a10-nav-btn:not(.a10-nav-phone)").length'), 3);
  assert.match(await b.run('document.querySelector(".a10-nav-btn:not(.a10-nav-phone)").getAttribute("aria-label")'), /^发送到车机 · /);
  assert.match(await b.run('document.querySelector(".a10-nav-btn.a10-nav-phone").getAttribute("aria-label")'), /^手机导航到 /);
  await b.run('document.querySelector(".a10-stations").scrollIntoView({ block: "center" })');
  await wait(200);
  await shot('tab-use');

  // 更新驻车照片：打开既有驻车照片弹层（演示模式展示模拟车位）
  await click('更新驻车照片');
  await waitText('B1 层 · C 区 036 号');
  const photoSheet = await text('dialog[open]');
  assert.match(photoSheet, /驻车照片/);
  assert.match(photoSheet, /世纪公园 · 模拟停车场景/);
  await shot('parking-photo');
  await clickSelector('dialog[open] button[aria-label="关闭"]');
  await wait(280);

  // ── 选配：默认 505 激光雷达版 / 5 配置 / 6 车色 / 参数速览 ──
  await openTab('选配');
  await waitText('我的 A10 配置');
  assert.equal(await b.run('document.querySelectorAll(".a10-trim").length'), 5);
  assert.equal(await b.run('document.querySelectorAll(".a10-color").length'), 6);
  const selected = await text('.a10-trim.on');
  assert.match(selected, /505 激光雷达版/);
  assert.equal(await b.run('document.querySelector(".a10-trim[aria-checked=true] .a10-trim-name").textContent'), '505 激光雷达版');
  assert.equal((await text('.a10-ribbon')).trim(), '8.68 万');
  assert.match(norm(await text('.a10-panel')), /已根据车况续航推算默认项（505激光雷达版）/);
  await b.run('document.querySelector(".a10-trims").scrollIntoView({ block: "start" })');
  await wait(200);
  await shot('tab-trim');

  // 应用近似外观色
  await clickSelector('button[aria-label="将外观色设为 莓莓蓝"]');
  await waitText('已将「莓莓蓝」近似色设为当前车辆外观色');

  // 关于页 + 更新通道
  await go('#/mine/about');
  await waitText('关于 A10 随行');
  assert.match(await b.run('document.querySelector(".about-brand").innerText'), /v1\.0\.2（3）/);
  assert.match(await b.run('document.body.innerText'), /SHA256withRSA · RSA-2048/);
  await shot('about');
  if (expectUpdate) {
    assert.doesNotMatch(await b.run('document.body.innerText'), /更新通道尚未配置/);
    await click('检查更新');
    await waitText('发现新版本 v1.0.3');
    await shot('about-update-found');
    await click('查看详情');
    await wait(400);
    const sheetText = await b.run('document.querySelector("dialog[open]")?.innerText ?? ""');
    assert.match(sheetText, /安装包信息/);
    assert.match(sheetText, /1343db0f145015e8403fb5f9fbd799108b7500638dd49fc0783ba0829d68b10b/);
    const hrefs = await b.run(`Array.from(document.querySelectorAll('dialog[open] .update-links a'), a => a.href)`);
    assert.ok(hrefs.some(href => href.includes('github.com/OWNER/a10-updates')), '直链缺失');
    assert.ok(hrefs.some(href => href.startsWith('https://gh-proxy.org/')), '镜像链接缺失');
    await shot('update-details');
    await clickSelector('dialog[open] button[aria-label="关闭"]');
  }
  assert.deepEqual(b.errors, []);
  console.log('A10 browser checks passed:', JSON.stringify({ tabs: 5, trims: 5, colors: 6, demoStations: 3, updates: expectUpdate }));
} finally {
  await b.close();
}
