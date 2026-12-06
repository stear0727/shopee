// 在 Threads 上：把 Tomatopick 送來的貼文填進發文框
// 第一則＝文字；按「新增到串文」加第二則；第二則＝圖片（依序）＋文字。
// 使用者有勾「自動按發佈」才會按：兩則都填好才按，按之前倒數 5 秒可取消。
(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 只找發文視窗（dialog）裡的輸入框，避免填到頁面上其他地方
  const scope = () => [...document.querySelectorAll('[role="dialog"]')].reverse().find((d) => d.querySelector('[contenteditable="true"]')) || document;
  // Threads 的輸入框是 Lexical 編輯器（裡面是 <p dir="auto">），根節點有 contenteditable 或 data-lexical-editor
  const ED_SEL = '[contenteditable="true"], [contenteditable="plaintext-only"], [data-lexical-editor="true"]';
  const shown = (el) => el.getClientRects().length > 0;
  const editors = () => [...scope().querySelectorAll(ED_SEL)]
    .filter((el, i, a) => shown(el) && !a.some((o) => o !== el && o.contains(el)));
  // 從 Lexical 的段落 <p> 往上找它的編輯器
  const edOf = (el) => el?.closest?.(ED_SEL) || null;
  async function waitFor(fn, ms = 20000) { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) return null; await sleep(250); } }

  // 右上角提示（直接設定 style，不受頁面 CSP 影響）
  let bar, count = false, cancel = false;
  // 回報結果給背景程式（發布清單用來記錄成功／失敗）
  const report = (ok, msg) => { try { chrome.runtime.sendMessage({ type: 'result', ok, msg }); } catch { /* 擴充功能重新載入過 */ } };
  function say(text, kind) {
    if (!bar) {
      bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;max-width:360px;padding:12px 14px;border-radius:12px;font:14px/1.6 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);white-space:pre-line;cursor:pointer';
      bar.title = '按一下關閉';
      bar.addEventListener('click', () => { if (count) { cancel = true; return; } bar.remove(); });
      document.body.appendChild(bar);
    }
    bar.style.background = kind === 'err' ? '#fff1f0' : kind === 'ok' ? '#f0fff4' : '#fff';
    bar.style.color = '#111'; bar.style.border = `2px solid ${kind === 'err' ? '#e5484d' : kind === 'ok' ? '#30a46c' : '#d9480f'}`;
    bar.textContent = `🍅 Tomatopick\n${text}`;
  }

  // 用「貼上」事件放內容：Threads 的編輯器會照一般貼上處理（換行、表情符號都正確）
  function paste(el, { text, files }) {
    el.focus();
    const dt = new DataTransfer();
    if (text) dt.setData('text/plain', text);
    for (const f of files || []) dt.items.add(f);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }
  const norm = (s) => String(s || '').replace(/\s+/g, '');
  async function putText(el, text) {
    if (!text) return true;
    paste(el, { text });
    await sleep(400);
    const head = norm(text).slice(0, 12);
    if (norm(el.textContent).includes(head)) return true;
    // 備用：一行一行打字
    el.focus();
    text.split('\n').forEach((line, i) => { if (i) document.execCommand('insertLineBreak'); if (line) document.execCommand('insertText', false, line); });
    await sleep(300);
    return norm(el.textContent).includes(head);
  }
  function toFile(dataUrl, n) {
    const [h, b64] = String(dataUrl).split(','); const mime = (h.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new File([u], `tomatopick-${n}.${mime === 'image/png' ? 'png' : 'jpg'}`, { type: mime });
  }
  const mediaCount = () => scope().querySelectorAll('img[src^="blob:"], video[src^="blob:"]').length;
  async function putImages(el, files) {
    if (!files.length) return true;
    const before = mediaCount();
    paste(el, { files });
    if (await waitFor(() => mediaCount() >= before + files.length, 6000)) return true;
    // 備用：找最後一個選圖片的欄位（第二則的）直接放檔案
    const inputs = [...document.querySelectorAll('input[type="file"]')];
    const inp = inputs[inputs.length - 1]; if (!inp) return false;
    const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f)); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return !!(await waitFor(() => mediaCount() >= before + files.length, 8000));
  }
  const ADD_RE = /^(新增到串文|新增至串文|加到串文|Add to thread)$/i;
  function addText() {
    const w = document.createTreeWalker(scope(), NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (ADD_RE.test(n.nodeValue.trim()) && n.parentElement?.offsetParent !== null) return n;
    return null;
  }
  function addThreadBtn() { return addText()?.parentElement || null; }
  // 「新增到串文」那幾個字正中央的座標
  function addPoint() {
    const n = addText(); if (!n) return null;
    const rg = document.createRange(); rg.selectNodeContents(n); const q = rg.getBoundingClientRect();
    return q.width ? { x: Math.round(q.left + q.width / 2), y: Math.round(q.top + q.height / 2) } : null;
  }

  // 發文視窗裡的「發佈」鍵（最後一個；頁面上方動態牆的「發佈」不在發文視窗裡，不會找到）
  function postBtn() {
    const d = scope(); if (d === document) return null;
    const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT); let hit = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) if (/^(發佈|發布|Post)$/i.test(n.nodeValue.trim()) && n.parentElement && shown(n.parentElement)) hit = n.parentElement;
    return hit ? (hit.closest('[role="button"], button') || hit) : null;
  }
  const dialogOpen = () => scope() !== document;
  async function autoPost() {
    count = true; cancel = false;
    for (let s = 5; s > 0; s--) { if (cancel) break; say(`✅ 兩則都填好了，${s} 秒後自動按「發佈」。
要先檢查的話，按這裡取消。`, 'ok'); await sleep(1000); }
    count = false;
    if (cancel) { say('已取消自動發佈。請檢查後由你自己按「發佈」。'); report(false, '你在 Threads 取消了自動發佈'); return; }
    // 圖片上傳中「發佈」可能暫時不能按：最多等 15 秒
    const btn = await waitFor(() => { const b = postBtn(); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled ? b : null; }, 15000);
    if (!btn) { say('找不到可以按的「發佈」（可能還在上傳圖片，或 Threads 改版了）。請由你自己按「發佈」。', 'err'); report(false, '找不到可以按的「發佈」（可能還在上傳圖片，或 Threads 改版了）。請由你自己按「發佈」。'); return; }
    say('正在發佈…');
    btn.click();
    let gone = await waitFor(() => !dialogOpen(), 6000);
    // 按了 6 秒還在、而且「發佈」仍可按（表示剛才的點擊沒被接受，不是發佈中），才用真的滑鼠點擊再按一次，避免重複發文
    const still = () => { const b = postBtn(); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; };
    if (!gone && still()) {
      const r = await new Promise((ok) => chrome.runtime.sendMessage({ type: 'trustedClick', label: 'post' }, ok));
      if (r?.ok) gone = await waitFor(() => !dialogOpen(), 15000);
    }
    // 發文視窗關掉時 Threads 可能還在上傳：等「已發佈」提示出現（最多 30 秒），再停留 5 秒才回報（回報後分頁才會被關掉）
    if (gone) {
      say('發佈中…請稍等，完成前不要關掉這個分頁。');
      await waitFor(() => /已發佈|發佈成功|Posted/.test(document.body.innerText), 30000);
      say('🎉 已發佈到 Threads。5 秒後完成。', 'ok');
      await sleep(5000);
    }
    report(!!gone, gone ? '' : '沒有確認到發佈成功');
    say(gone ? '🎉 已發佈到 Threads。' : '沒有確認到發佈成功，請看一下發文視窗：還在的話請自己按「發佈」，已經不見的話到個人檔案確認有沒有發出去（不要重複發）。', gone ? 'ok' : 'err');
  }

  async function run(job) {
    say('正在填寫貼文…');
    const first = await waitFor(() => editors()[0], 30000);
    if (!first) { say(/login|accounts/.test(location.pathname) ? '請先登入 Threads，登入後回到 Tomatopick 再按一次「自動發布到 Threads」。' : '找不到發文框（Threads 可能改版了）。請改用手動貼上。', 'err'); report(false, /login|accounts/.test(location.pathname) ? '請先登入 Threads，登入後回到 Tomatopick 再按一次「自動發布到 Threads」。' : '找不到發文框（Threads 可能改版了）。請改用手動貼上。'); return; }
    const miss = [];
    if (!(await putText(first, job.post1))) miss.push('第一則文字');
    // 趨勢貼文：圖片放在第一則
    const files = (job.images || []).map(toFile), imgFirst = job.imgAt === 1 && files.length;
    if (imgFirst && !(await putImages(first, files))) miss.push('第一則的圖片');
    const add = addThreadBtn();
    if (!add) { say(`第一則已填好，但找不到「新增到串文」（Threads 可能改版了）。\n請自己按「新增到串文」，再把第二則的圖片與文字貼上。`, 'err'); report(false, `第一則已填好，但找不到「新增到串文」（Threads 可能改版了）。\n請自己按「新增到串文」，再把第二則的圖片與文字貼上。`); return; }
    // 第二則：「新增到串文」可能是按鈕，也可能本身就是預留的輸入框；任何一個「不是第一則」的輸入框出現就用它
    const notFirst = (e) => e && e !== first && !first.contains(e) && !e.contains(first);
    const other = () => {
      const e = editors().filter(notFirst).pop(); if (e) return e;
      const a = edOf(document.activeElement); if (notFirst(a)) return a;          // 點下去後游標所在的輸入框
      const p = [...scope().querySelectorAll('p[dir="auto"]')].map(edOf).filter(notFirst).pop();   // 空的 Lexical 段落
      return p || null;
    };
    const near = (el) => { for (let p = el, k = 0; p && k < 6; p = p.parentElement, k++) { const e = p.querySelector?.('[contenteditable="true"]'); if (e && e !== first && !e.contains(first)) return e; } return null; };
    const press = (el) => {
      const t = el.closest('[role="button"]') || el, r = t.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
      t.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse', isPrimary: true })); t.dispatchEvent(new MouseEvent('mousedown', o));
      t.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true })); t.dispatchEvent(new MouseEvent('mouseup', o));
      t.dispatchEvent(new MouseEvent('click', o));
    };
    let second = other() || near(add), tc = null;
    if (!second) { press(add); second = await waitFor(() => other() || near(add), 4000); }
    if (!second) {
      // 畫面上那個位置真正的元素，往上逐層試點
      const pt = addPoint() || { x: 0, y: 0 }, cx = pt.x, cy = pt.y;
      for (let el = document.elementFromPoint(cx, cy), k = 0; el && k < 6 && !second; el = el.parentElement, k++) { press(el); el.focus?.(); second = await waitFor(() => other() || near(add), 800); }
      // 還是不行：請背景程式送出真的滑鼠點擊（Chrome 上方會短暫出現「正在偵錯」提示，屬正常）
      if (!second) {
        add.scrollIntoView({ block: 'center' }); await sleep(200);
        const q = addPoint();
        if (q) { tc = await new Promise((ok) => chrome.runtime.sendMessage({ type: 'trustedClick', x: q.x, y: q.y }, ok)); tc = { ...q, ...(tc || { ok: false, error: '背景程式沒有回應' }) }; }
        second = await waitFor(() => other() || near(add), 4000);
      }
    }
    if (!second) {
      const dbg = `${tc ? `真實點擊 (${tc.x},${tc.y}) ${tc.ok ? '已送出' : `失敗：${tc.error}`}；` : '沒有送出真實點擊；'}輸入框 ${editors().length} 個；按鈕 ${add.tagName.toLowerCase()}${add.getAttribute('role') ? `[role=${add.getAttribute('role')}]` : ''}${add.closest('[role="button"]') ? '，在 role=button 裡' : ''}`;
      say(`第一則已填好，但找不到第二則的輸入框。請自己按「新增到串文」，再把第二則貼上（回 Tomatopick 可複製）。\n（偵錯：${dbg}）`, 'err'); report(false, `第一則已填好，但找不到第二則的輸入框。請自己按「新增到串文」，再把第二則貼上（回 Tomatopick 可複製）。\n（偵錯：${dbg}）`); return;
    }
    second.focus(); await sleep(300);
    if (files.length && !imgFirst && !(await putImages(second, files))) miss.push('第二則的圖片');
    if (!(await putText(second, job.post2))) miss.push('第二則文字');
    chrome.runtime.sendMessage({ type: 'doneJob' });
    if (job.autoPost && !miss.length) { await autoPost(); return; }
    if (job.autoPost) report(false, `沒填好：${miss.join('、')}`);
    say(miss.length ? `大部分已填好，但「${miss.join('、')}」沒放進去，請手動補上（回 Tomatopick 可複製）。\n檢查後由你按「發佈」。` : `✅ 已填好第一則、第二則${files.length ? `與 ${files.length} 張圖片` : ''}。\n請檢查內容與主題，由你按「發佈」。`, miss.length ? 'err' : 'ok');
  }

  chrome.runtime.sendMessage({ type: 'getJob' }, (job) => { if (job) run(job).catch((e) => { say(`填寫時發生錯誤：${e.message}\n請改用手動貼上。`, 'err'); report(false, `填寫時發生錯誤：${e.message}`); }); });
})();
