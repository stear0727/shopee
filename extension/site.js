// 在 Tomatopick 網站上：告訴網站「擴充功能已安裝」，並把網站送來的要求轉給背景程式
document.documentElement.dataset.tpThreadsExt = '1';
try { document.documentElement.dataset.tpThreadsExtVer = chrome.runtime.getManifest().version; } catch {}
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (!m || m.source !== 'tomatopick') return;
  const back = (o) => window.postMessage({ source: 'tp-ext', rid: m.rid, ...o }, location.origin);
  const ack = (ok, error) => back({ type: 'ack', ok, error });
  // 擴充功能重新載入或更新後，這頁上的舊程式會和擴充功能斷線：請使用者重新整理
  if (!chrome.runtime?.id) { ack(false, '擴充功能剛更新過，請重新整理這一頁再按一次'); return; }
  const ask = (msg, cb) => { try { chrome.runtime.sendMessage(msg, (r) => cb(r, chrome.runtime.lastError?.message)); } catch { ack(false, '擴充功能剛更新過，請重新整理這一頁再按一次'); } };
  if (m.type === 'threads-post') {
    const job = { post1: String(m.post1 || ''), post2: String(m.post2 || ''), images: Array.isArray(m.images) ? m.images.slice(0, 10) : [], autoPost: m.autoPost === true, imgAt: m.imgAt === 1 ? 1 : 2, pubId: m.pubId ? String(m.pubId) : '' };
    ask({ type: 'job', job }, (r, err) => ack(!!r?.ok, r?.error || err || ''));
  } else if (m.type === 'pub-schedule') {
    ask({ type: 'schedule', items: Array.isArray(m.items) ? m.items : [], origin: location.origin }, (r, err) => ack(!!r?.ok, err || ''));
  } else if (m.type === 'pub-results') {
    ask({ type: 'getResults' }, (r) => back({ type: 'pub-results', ok: !!r?.ok, results: r?.results || {} }));
  } else if (m.type === 'pub-fail') {
    ask({ type: 'pubFail', pubId: String(m.pubId || ''), msg: String(m.msg || '') }, () => ack(true, ''));
  }
});
