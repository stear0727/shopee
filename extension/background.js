// 背景程式
// 1. 自動發布：收到貼文 → 開啟 Threads 發文頁，只把貼文交給這個分頁（不會動到其他 Threads 分頁）
// 2. 發布清單：用 Chrome 定時器記住每篇的時間；時間到開啟 Tomatopick（?run=ID）產生串文 → 再走自動發布。一次只發一篇，依序排隊。
const L = chrome.storage.local, S = chrome.storage.session;
const get = (area, k) => new Promise((ok) => area.get(k, (v) => ok(v[k])));
const set = (area, o) => new Promise((ok) => area.set(o, ok));
const BUSY_MAX = 6 * 60e3;   // 一篇最多等 6 分鐘（產生串文＋填寫＋發佈），超過就算失敗、換下一篇

async function result(id, ok, msg) {
  if (!id) return;
  const R = (await get(L, 'results')) || {};
  R[id] = { ok, msg: msg || '', at: new Date().toISOString() };
  const keys = Object.keys(R).sort((a, b) => (R[a].at < R[b].at ? 1 : -1)); keys.slice(200).forEach((k) => delete R[k]);   // 只留最近 200 筆
  await set(L, { results: R });
}
async function next() {
  const busy = await get(L, 'busy');
  if (busy && Date.now() - busy.at < BUSY_MAX) return;
  if (busy) { await result(busy.id, false, '逾時：6 分鐘內沒有完成（可能 AI 忙碌、Threads 沒登入或改版）'); await set(L, { busy: null }); }
  const q = (await get(L, 'queue')) || []; if (!q.length) return;
  const id = q.shift(), origin = (await get(L, 'origin')) || '';
  await set(L, { queue: q });
  if (!origin) { await result(id, false, '不知道 Tomatopick 網址，請在發布清單重新按「排入排程」'); next(); return; }
  await set(L, { busy: { id, at: Date.now() } });
  chrome.alarms.create('pub-watch', { delayInMinutes: 6.5 });
  chrome.tabs.create({ url: `${origin}/?run=${encodeURIComponent(id)}#publist`, active: false }, async (tab) => {
    const b = await get(L, 'busy'); if (b?.id === id) await set(L, { busy: { ...b, runTab: tab.id } });
  });
}
async function done(id, ok, msg, thTab) {
  const busy = await get(L, 'busy');
  await result(id, ok, msg);
  if (busy?.id === id) {
    await set(L, { busy: null });
    if (busy.runTab) chrome.tabs.remove(busy.runTab, () => void chrome.runtime.lastError);
    // 發成功的 Threads 分頁關掉（Threads 那頁回報前已經停留 5 秒）；失敗的留著讓使用者看
    if (ok && thTab) setTimeout(() => chrome.tabs.remove(thTab, () => void chrome.runtime.lastError), 1500);
    setTimeout(next, 3000);
  }
}

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name.startsWith('pub:')) {
    const id = a.name.slice(4), q = (await get(L, 'queue')) || [];
    // 正在發或已經發成功的不再排（網站重新交排程時，避免同一篇發兩次）
    const busy = await get(L, 'busy'), R = (await get(L, 'results')) || {};
    if (busy?.id === id || R[id]?.ok) return;
    if (!q.includes(id)) q.push(id);
    await set(L, { queue: q }); next();
  } else if (a.name === 'pub-watch') next();
});
chrome.runtime.onStartup.addListener(() => next());

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === 'job') {
    chrome.tabs.create({ url: 'https://www.threads.com/intent/post' }, (tab) => {
      S.set({ job: { ...msg.job, tabId: tab.id, at: Date.now() } }, () => reply({ ok: true }));
    });
    return true;
  }
  if (msg?.type === 'getJob') {
    S.get('job', ({ job }) => {
      const ok = job && !job.used && job.tabId === sender.tab?.id && Date.now() - job.at < 10 * 60e3;
      reply(ok ? job : null);
    });
    return true;
  }
  // 填寫完成：標記用過（重新整理 Threads 分頁不會再填一次），結果還要用到所以先留著
  if (msg?.type === 'doneJob') {
    S.get('job', ({ job }) => { if (job && job.tabId === sender.tab?.id) S.set({ job: { ...job, used: true } }, () => reply({ ok: true })); else reply({ ok: true }); });
    return true;
  }
  // Threads 分頁回報結果（發布清單的那篇才記錄）
  if (msg?.type === 'result') {
    S.get('job', async ({ job }) => {
      if (job && job.tabId === sender.tab?.id && job.pubId) await done(job.pubId, !!msg.ok, msg.msg, sender.tab.id);
      reply({ ok: true });
    });
    return true;
  }
  // Tomatopick 那頁產生串文失敗
  if (msg?.type === 'pubFail') { done(msg.pubId, false, msg.msg).then(() => reply({ ok: true })); return true; }
  // 發布清單：整份重設定時器
  if (msg?.type === 'schedule') {
    chrome.alarms.getAll(async (all) => {
      await Promise.all(all.filter((a) => a.name.startsWith('pub:')).map((a) => chrome.alarms.clear(a.name)));
      const now = Date.now();
      (msg.items || []).forEach((x, k) => chrome.alarms.create(`pub:${x.id}`, { when: Math.max(Number(x.at) || 0, now + 2000 + k * 1000) }));
      await set(L, { origin: msg.origin });
      reply({ ok: true, n: (msg.items || []).length });
    });
    return true;
  }
  if (msg?.type === 'getResults') { get(L, 'results').then((R) => reply({ ok: true, results: R || {} })); return true; }
  // 真的滑鼠點擊：Threads 不理會程式模擬的點擊時，用 Chrome 偵錯介面在指定座標點一下，點完立刻放開
  if (msg?.type === 'trustedClick' && sender.tab?.id) {
    const t = { tabId: sender.tab.id }, x = msg.x, y = msg.y, post = msg.label === 'post';
    // add＝「新增到串文」；post＝發文視窗裡的「發佈」鍵（只在發文視窗裡找，找不到就不點，避免點到別的地方）
    const re = post ? '/^(發佈|發布|Post)$/i' : '/^(新增到串文|新增至串文|加到串文|Add to thread)$/i';
    const send = (method, params) => new Promise((ok) => chrome.debugger.sendCommand(t, method, params, ok));
    chrome.debugger.attach(t, '1.3', async () => {
      if (chrome.runtime.lastError) { reply({ ok: false, error: chrome.runtime.lastError.message }); return; }
      // 偵錯提示列出現後頁面會變矮、位置會移動，等一下再重新量位置
      await new Promise((ok) => setTimeout(ok, 700));
      const ev = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const re = ${re};
        const d = [...document.querySelectorAll('[role="dialog"]')].reverse().find((x) => x.querySelector('[contenteditable="true"]')) || document;
        const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
        let hit = null; if (d === document && ${post}) return null;
        for (let n = w.nextNode(); n; n = w.nextNode()) if (re.test(n.nodeValue.trim())) { const r = document.createRange(); r.selectNodeContents(n); const q = r.getBoundingClientRect(); if (q.width) hit = { x: Math.round(q.left + q.width / 2), y: Math.round(q.top + q.height / 2) }; if (hit && !${post}) return hit; }
        return hit; })()` });
      const p = ev?.result?.value || (post ? null : { x, y });
      if (!p) { chrome.debugger.detach(t, () => reply({ ok: false, error: '發文視窗裡找不到「發佈」' })); return; }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await new Promise((ok) => setTimeout(ok, 300));
      chrome.debugger.detach(t, () => reply({ ok: true, x: p.x, y: p.y }));
    });
    return true;
  }
  return false;
});
