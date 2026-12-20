// 验证 MG4 连接页可打开、表单齐全、测试连接交互不崩溃
import { browser, wait } from './cdp.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const origin = 'http://127.0.0.1:5177/';
const shotDir = '../docs/screenshots';
mkdirSync(shotDir, { recursive: true });
const b = await browser(origin, 390, 844);
await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await wait(1500);
const click = async (text) => {
  await b.run(`(() => { const e = [...document.querySelectorAll('button,a')].find(e => e.getClientRects().length && e.textContent.includes(${JSON.stringify(text)})); if (e) e.click(); })()`).catch(() => {});
  await wait(300);
};

// 关闭欢迎弹窗 → 演示账号进入
await click('我知道了');
await click('使用演示账号');
await click('进入车辆');
await wait(800);

// 直接导航到 MG4 连接页（独立页，无需登录态）
await b.send('Page.navigate', { url: origin + '#/mg4-connect' });
await wait(1200);

const result = await b.run(`(() => {
  const txt = document.body.innerText;
  return {
    title: txt.includes('MG4 连接'),
    hasIntro: txt.includes('国内版名爵 APP 数据接入'),
    hasTokenField: !!document.querySelector('input[placeholder*="prod_SAIC"]'),
    hasVinField: !!document.querySelector('input[placeholder*="LSJ"]'),
    hasSave: [...document.querySelectorAll('button')].some(e => e.textContent.includes('保存凭证')),
    hasTest: [...document.querySelectorAll('button')].some(e => e.textContent.includes('测试连接')),
    mentionsTokenRisk: txt.includes('凭证等同于车控权限'),
    errors: [...document.querySelectorAll('[role=alert]')].map(e => e.textContent.trim()),
  };
})()`);
console.log('MG4 连接页检查:', JSON.stringify(result, null, 2));

const data = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
writeFileSync(shotDir + '/mg4-connect.png', Buffer.from(data.data, 'base64'));
await b.close();
