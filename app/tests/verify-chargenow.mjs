// 验证「我要充电」入口层级 + 充电页功率/评分/位置/一键预热（无电价字段）
import { browser, wait } from './cdp.mjs';
import { mkdirSync } from 'node:fs';

const origin = 'http://127.0.0.1:5176/';
const shotDir = '../docs/screenshots';
mkdirSync(shotDir, { recursive: true });
const b = await browser(origin, 390, 844);
await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
const click = async (text, selector = 'button,a') => {
  await b.run(`(() => { const e = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e => e.getClientRects().length && e.textContent.trim() === ${JSON.stringify(text)}); if (!e) throw Error('missing ' + ${JSON.stringify(text)}); e.click(); })()`);
  await wait(180);
};
const snap = async (name) => {
  const data = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(shotDir + '/' + name + '.png', Buffer.from(data.data, 'base64'));
};

// 关闭欢迎弹窗 + 演示账号登录
await click('我知道了').catch(() => {});
await wait(200);
await click('使用演示账号').catch(() => {});
await click('进入车辆').catch(() => {});
await wait(600);

// 1. 首页工具入口检查
const homeEntries = await b.run(`(() => Array.from(document.querySelectorAll('.home-entries .entry')).map(e => e.textContent.trim()))()`);
console.log('首页工具入口:', JSON.stringify(homeEntries));
await snap('a10-home-entries');

// 2. 从首页点「我要充电」
const clicked = await b.run(`(() => {
  const a = Array.from(document.querySelectorAll('a')).find(e => e.textContent.includes('我要充电') && (e.getAttribute('href') || '').includes('charge-now'));
  if (a) { a.click(); return true; } return false;
})()`);
console.log('首页「我要充电」入口可点:', clicked);
await wait(900);

// 3. 充电页功能点检查
const result = await b.run(`(() => {
  const txt = document.body.innerText;
  return {
    title: document.querySelector('.settings-page h1, .appbar .title')?.textContent?.trim() || '',
    hasPreheat: txt.includes('一键电池预热'),
    hasPower: !!document.querySelector('.charge-now-power'),
    powerLabels: Array.from(document.querySelectorAll('.charge-now-power')).map(e => e.textContent.trim()),
    hasRating: !!Array.from(document.querySelectorAll('.charge-now-meta em')).find(e => e.textContent.includes('★')),
    hasAddress: !!document.querySelector('.charge-now-addr'),
    hasPriceDisplay: ['电价', '元/度', '参考价'].some(k => (document.querySelector('.charge-now-stations')?.innerText || '').includes(k)),
    hasNav: Array.from(document.querySelectorAll('button')).some(e => e.textContent.trim() === '发车机'),
    stationCount: document.querySelectorAll('.charge-now-station').length,
    errors: Array.from(document.querySelectorAll('[role=alert], .error')).map(e => e.textContent.trim()),
  };
})()`);
console.log('充电页功能检查:', JSON.stringify(result, null, 2));
await snap('a10-charge-now-full');

await b.close();
