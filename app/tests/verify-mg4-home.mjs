// 端到端验证：欢迎页 → MG4 连接页 → 保存凭证 → 主界面展示 MG4 车况（模拟国内接口响应）
import fs from 'node:fs';
import path from 'node:path';
import { browser, wait } from './cdp.mjs';

const BASE = process.env.MG4_BASE ?? 'http://127.0.0.1:5177/';
const shots = path.resolve('..', 'docs', 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const b = await browser(BASE, 390, 844);
try {
  // 注入国内版 getVehicleStatus 模拟响应，并统计真实网络请求次数以验证缓存/限频
  const mock = `(() => {
    window.__mg4Calls = 0;
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('mp.ebanma.com')) {
        window.__mg4Calls += 1;
        const body = { code: 0, data: {
          battery_pack_prc: 78, battery_pack_range: 312, driving_range: 312, odometer: 12345,
          interior_temperature: 24, exterior_temperature: 15, chrgng_rmnng_time: 0,
          charge_status: 1, speed: 0, lock: 1, door: 0, boot: 0, window: 0, climate: 0,
          front_left_tyre_pressure: 245, front_right_tyre_pressure: 246,
          rear_left_tyre_pressure: 248, rear_right_tyre_pressure: 249,
          latitude: 31.2304, longitude: 121.4737, update_time: 1766200000,
        } };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return original(input, options);
    };
  })()`;
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: mock });
  // 清空上次调试残留的本地设置与凭证，回到首次安装态
  await b.run(`(async () => {
    localStorage.clear();
    await Promise.race([
      new Promise(r => { const req = indexedDB.deleteDatabase('leapmore-records'); req.onsuccess = req.onerror = req.onblocked = () => r(); }),
      new Promise(r => setTimeout(r, 800)),
    ]);
  })()`);
  await b.reload();
  await wait(1800);

  // 关闭欢迎弹窗（若出现）
  await b.run(`(() => { for (const el of document.querySelectorAll('button')) if (el.textContent.trim() === '我知道了') el.click(); })()`);
  await wait(400);
  await b.run(`(() => { for (const el of document.querySelectorAll('.login-alternatives button.link')) if (el.textContent.includes('连接 MG4')) el.click(); })()`);
  await wait(1200);
  const atConnect = await b.run('location.pathname');
  const connectText = await b.run('document.body.innerText');
  const png1 = await b.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, 'mg4-connect-entry.png'), Buffer.from(png1.data, 'base64'));

  // 填写凭证并保存（React 受控输入用原生 setter + input 事件）
  const setInput = (index, value) => `(() => {
    const inputs = document.querySelectorAll('.mg4-field input');
    const el = inputs[${index}];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`;
  await b.run(setInput(0, 'mock-token-prod_SAIC-1234567890'));
  await b.run(setInput(1, 'LSJAB123456789012'));
  await wait(300);
  const filled = await b.run(`Array.from(document.querySelectorAll('.mg4-field input')).map(el => el.value)`);
  await b.run(`(() => { for (const el of document.querySelectorAll('.mg4-actions button')) if (el.textContent.includes('保存凭证')) el.click(); })()`);
  await wait(2500);

  const atHome = await b.run('location.pathname');
  const homeText = await b.run('document.body.innerText');
  const calls = await b.run('window.__mg4Calls');
  const stored = await b.run(`localStorage.getItem('mg4-credentials') || localStorage.getItem('mg4credentials') || Object.keys(localStorage).filter(k => k.includes('mg4')).join(',')`);
  const png2 = await b.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, 'mg4-home.png'), Buffer.from(png2.data, 'base64'));

  // 停留在首页数秒，确认不会因轮询重复唤醒车辆
  await wait(3500);
  const callsLater = await b.run('window.__mg4Calls');

  // 进入「我的」确认 MG4 设置入口与只读身份
  await b.run(`(() => { const el = document.querySelector('a[href="#/mine"]') || Array.from(document.querySelectorAll('a,button')).find(x => x.textContent.trim() === '我的'); if (el) el.click(); })()`);
  await wait(1000);
  const mineText = await b.run('document.body.innerText');
  const png3 = await b.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, 'mg4-mine.png'), Buffer.from(png3.data, 'base64'));

  console.log(JSON.stringify({
    atConnect,
    connectHasForm: /连接凭证|ACCESS_TOKEN|测试连接/.test(connectText),
    filled,
    atHome,
    homeSignals: {
      soc78: homeText.includes('78'),
      range312: homeText.includes('312'),
      locked: homeText.includes('车门已锁'),
      mg4: homeText.includes('MG4'),
      odometer: homeText.includes('12345') || homeText.includes('12,345'),
    },
    mockCalls: calls,
    mockCallsLater: callsLater,
    storedKey: stored,
    mineSignals: {
      connectRow: mineText.includes('MG4 连接设置'),
      noA10Zone: !mineText.includes('A10 专区'),
      readOnlyAccount: mineText.includes('只读连接'),
      clearCredential: mineText.includes('清除 MG4 凭证'),
    },
    errors: b.errors,
    homePreview: homeText.slice(0, 400),
  }, null, 2));
} finally {
  await b.close();
}
