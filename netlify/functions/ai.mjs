// /api/ai — 唯一的後端端點：任務白名單、伺服器端組裝提示詞、呼叫 Gemini。
// 金鑰只來自環境變數 GEMINI_API_KEY，或使用者以 x-gemini-key 標頭自備（不記錄、不寫日誌）。

const TASKS = new Set(['analyze', 'video_plan', 'trend_pick', 'thread_post', 'thread_marks', 'trend_suggest', 'trend_choose', 'trend_write', 'thread_reply']);
// 趨勢貼文要送整篇文章內文，上限放寬
const MAX_PAYLOAD_BIG = 36 * 1024;
// 影片風格代碼與說明（要和 public/video.js 的 STYLES 一致）
const STYLE_DESC = { weather: '氣象播報', meme: '迷因爆笑', trailer: '電影預告', neon: '深夜霓虹', fighter: '格鬥遊戲對決', kraft: '牛皮紙手繪', thermal: '熱感應鏡頭', dating: '交友配對',
  news: '新聞快報', cooking: '料理節目', sports: '體育轉播', scifi: '科幻全息', retro: '復古錄影帶', pixel: '像素遊戲', comic: '美式漫畫', magazine: '時尚雜誌',
  minimal: '極簡質感', unbox: '開箱實驗室', detective: '偵探辦案', space: '太空任務', cute: '粉嫩可愛', guochao: '國潮紅金', ocean: '清新海洋', forest: '綠意自然',
  polaroid: '拍立得相簿', chat: '聊天訊息', countdown: '重點倒數', museum: '展品鑑賞', travel: '旅行日誌', stage: '舞台聚光' };
const VIDEO_STYLES = Object.keys(STYLE_DESC).join('|');
// 影片分鏡專用的模型順序（實測 gemini-2.5-flash 最穩定）；每個模型最多等 12 秒，卡住就換下一個
const VIDEO_MODELS = ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest'];
const MAX_PAYLOAD = 12 * 1024;          // 結構化欄位上限 12 KB
const MAX_IMAGE = 2_200_000;            // 壓縮後截圖 base64 上限（約 1.6 MB 原始）
const DEFAULT_MODELS = ['gemini-3-flash', 'gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-flash-lite-latest'];
const PLAT = { fb: 'Facebook（粉專／社團）', ig: 'Instagram（貼文／限動）', threads: 'Threads', line: 'LINE 社群／官方帳號', dcard: 'Dcard／PTT', other: '其他社群',
  reels: 'Instagram', shorts: 'YouTube', tiktok: 'TikTok', shopee_video: '蝦皮' };
const SOCIAL = 'Facebook 粉專與社團、Instagram、Threads、LINE 社群、Dcard／PTT';

const SYS = `你是電商聯盟行銷分析師，專精蝦皮、酷澎等電商分潤計畫與社群媒體圖文帶貨（${SOCIAL}）。
規則：
1. 一律使用繁體中文（台灣用語），語氣像真人分享，不要像廣告。
2. 禁止捏造銷量、評價數、佣金率、價格等數字；資料不足時必須明確標示「假設」。
3. 貼文第一句就要抓住注意力（痛點、反差、驚喜或數字），並依平台調整長度與語氣：Threads 短而口語、Facebook 社團可較長且重實用資訊、Instagram 搭配圖片與 hashtag、LINE 社群重優惠與限時感。
4. 分潤連結通常放在留言、限動連結或個人頁，請依平台建議。
5. 一律提醒：避免誇大或不實功效、價格與活動標註時效、使用實拍照片、不使用蝦皮、酷澎等平台商標造成官方誤認、遵守社團版規。
6. 精簡，不寫開場白與客套話。
7. 所有貼文（festivalPost.post、posts）一律使用 Threads 版型：第 1 行是抓住注意力的開頭；空一行；接著 2–4 行內文，每一句話獨立一行；空一行；最後一行是行動呼籲。整則適當點綴 1–3 個貼切的表情符號就好，不要每句都加（同一則不重複、不堆疊）；每一行的結尾不要用「。」或「，」（可以用！？或直接結束）；整則 500 字以內；Threads 一則只能有 1 個主題標籤，所以 posts 與 festivalPost 最多放 1 個 hashtag，放在最後一行（hashtags 欄位則一律提供 5 個標籤，不受這個限制）。longPost 每一句獨立一行，段落之間空一行，行尾同樣不用「。」或「，」，表情符號適量即可。換行一律用換行符號 \n，空一行用 \n\n。
8. 貼文與所有欄位都不要出現「含分潤連結」「分潤」「業配」「合作」這類揭露字樣或標籤。`;

const VSYS = `你是短影音剪輯師與台灣廣告法規審查員，協助電商賣家把自己拍攝的商品實拍影片剪成銷售短影音。
規則：
1. 一律使用繁體中文（台灣用語）。
2. 文案只能使用商品包裝上實際印出的文字，不加療效、功效保證、比較性或包裝沒寫的說法；讀不清楚的字標註出來，不要猜測。
3. 不出現日期、價格與金額。
4. 只輸出要求的 JSON，不寫說明文字。`;

// 串文發布的 D／E／F 模板（使用者提供的範例）：第一則主文＋第一則留言（放連結），附 1 個 Threads 主題標籤
const REVIEW_TPL = {
  D: { name: '結帳頁省錢', when: '單一商品，有結帳頁截圖（實付金額）時用', shots: ['結帳頁截圖，紅框圈實付金額（個資要先遮住）', '商品頁評分與評價數', '買家評價截圖 2 則（遮名字）'],
    post1: `第一則依序（範例只示範結構，不得照抄句子）：
1. 開頭：在【平台】結帳頁看到的實付價＋商品（例：剛剛在酷澎結帳，這台 12L 除濕機疊完券剩 3,9xx 😳）。價格只能用結帳頁截圖上的實付金額，後兩位用 xx 遮住（3,960 → 3,9xx；860 → 8xx）；沒有結帳頁截圖時不可說「結帳」，改寫商品頁看到的價格，並在 warnings 提醒補結帳頁截圖
2. 平常價對比一句：只有圖片上有原價／劃線價時才寫（同樣後兩位用 xx），接著用一句生活化的換算形容省下的錢（換算只能用圖片數字算得出來的差額，不要編造電費、餐費等數字）；沒有原價就省略這兩句
空一行
3. 一行，固定以「疊法：」開頭，依圖片寫折扣疊加的步驟，用 → 連接（例：商品頁折價 → 結帳頁再領一張券）；讀不到就寫圖片看得到的那一步
4. 括號標註時效：（M/D 截圖，價格隨時會變），M/D 用今天日期
空一行
5. 適合誰：一句點名適合的族群或空間
6. 互動提問一句（例：你們家除濕機都放哪個空間？）` },
  E: { name: '評價整理', when: '單一商品，圖片是評分與好評、負評截圖時用', shots: ['商品頁評分與評價數（圈起來）', '好評 2 則截圖', '負評 1 則截圖（放負評反而更可信）'],
    post1: `第一則依序（範例只示範結構，不得照抄句子）：
1. 開頭：看完這款【商品】【評價數】則評價（評價數只能用圖片上的數字，可寫成概數，例：326 → 300 多則；讀不到就寫「一堆評價」，不要編數字）
2. 這一行固定照寫：整理出大家最常說的 3 件事：
空一行
3. 👍 開頭＋好評重點一句（來自好評截圖）
4. 👎 開頭＋負評重點一句（來自負評截圖；提到比例或則數時只能用圖片上算得出來的，算不出來就不寫比例）
5. 🤔 開頭＋一個買之前要想的點，必須和 👍、👎 講不同的事（例如安全、尺寸、耗電、保固、使用空間），只寫圖片讀得到或從評價合理歸納的；讀不到具體數字就不寫數字，絕不留 xx
空一行
6. 不適合誰一句（依負評）
7. 適合誰一句（例：客廳、書桌下用我覺得這價錢很值），不寫價格數字
第 3 到 5 行每行一個重點，三行不可重複` },
  F: { name: '踩雷提醒', when: '圖片是 1 星評價等負評、要提醒大家避開某類商品並推薦替代品時用', shots: ['1 星評價截圖拼圖（遮名字，不露出賣場名）', '推薦的同類商品評價截圖'],
    post1: `第一則依序（範例只示範結構，不得照抄句子）：
1. 開頭一行，結尾固定是「我翻了評價先不推」：最近一直被推的【價位＋品類】，我翻了評價先不推（不點名被踩雷商品的品牌、賣場或商品全名，只說品類與價位）
2. 一句說明 1 星評價最常抱怨什麼，引號引用評價原話的重點（例：1 星評價裡有 20 幾則都在說「一個月就漏氣」）；則數只能用圖片上數得到的，數不到就寫「好幾則」
空一行
3. 挑【品類】先看三個地方：
4. 1. ／2. ／3. 三個挑選重點，每點一行，是一般選購常識（材質、結構、保固、評價怎麼看），不寫功效或保證
空一行
5. 互動提問一句（例：你們有買過真的耐用的嗎？）` },
};
// 串文模板代號（照英文順序）：A／B／C／G／H 兩則都由 AI 寫；D／E／F 只寫第一則，第一則留言由前端固定產生
const TPL_CODES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const REVIEW_CODES = ['D', 'E', 'F'];
// 兩段式模板（B、G、H 來自使用者提供的範例，只示範結構，不得照抄句子）
const AC_TPL = {
  A: { name: '活動／優惠券預告', when: '圖片是平台活動頁或優惠券時用',
    post1: () => `第一則依序：
1. 開頭詞：冷知識
2. 一句抓注意的話（例：真的沒人知道嗎！！！）
3. 指名對象（例：想買【品類】的人）
4. 「明天／這週【日期】是【品牌】的【活動名稱】」（日期讀不到就寫「最近」）
5. 折扣或券的重點，只能用讀到的數字
6. 列 2 到 3 個品類或商品
7. 輕鬆收尾，不編故事（例：先收藏起來）`,
    post2: `第二則：
圖一）怎麼領券或進活動（依圖片內容）
記得提醒條件、門檻、期限
{{BRIDGE_URL}}` },
  B: { name: '單品真心推薦', when: '單一商品，而且使用者補充說明寫了自己的使用心得時用（沒有心得但有買家評價截圖也可以，改引用評價）',
    post1: () => `第一則依序（範例只示範結構，不得照抄句子）：
1. 點名一個常見困擾開頭（例：誰再說牙齒黃、牙垢都刷不掉的）
2. 一句強力推薦，帶出品牌或商品（例：都去給我買這條【品牌】的【商品】！）
3. 一句怎麼用、用了多久（例：認真刷一陣子）
4. 一句結果或身邊人的反應，關鍵詞可用「！」拆開強調（例：變！白！了！）；只能照使用者補充說明裡寫的真實心得，沒有心得就改成引用圖片裡買家評價的原話重點（加引號），絕不自己編，也不加療效或保證
5. 幽默收尾一句（可用 🤣）`,
    post2: `第二則依序：
1. 一句輕鬆吐槽圖片看得到的細節（例：已經凹成這樣了還硬要擠🤣）；只在有圖片、而且圖上真的看得到時才寫，沒有就整行省略
2. 規格或款式重點一行（只用圖片或補充說明裡有的）
3. 一句使用小提醒或持續使用的心得（同樣只能來自補充說明或評價）
4. 「是這條 {{BRIDGE_URL}}」（「這條」依品類換成這款、這台、這罐等）` },
  C: { name: '收藏清單', when: '圖片含多間店或 3 個以上商品時用',
    post1: (mall) => `第一則：
冷知識：
想在${mall}買【族群或需求】的 先收藏這幾間：
1. 【店名或商品】｜【一句特色】
2. ……（共 3 到 5 項，只列看得到的）`,
    post2: `第二則：
一行一項附說明
{{BRIDGE_URL}}` },
  G: { name: '品牌大促快報', when: '單一品牌現在正在進行的全館折扣或品牌日（今天就買得到）時用',
    post1: () => `第一則依序（範例只示範結構，不得照抄句子）：
1. 驚呼開頭一行（例：啊啊啊啊啊！）
2. 一句對品牌的誇張反應（例：一大早的【品牌】是不是瘋了！！！）
3. 全館折數，數字用 ❗️ 夾住（例：全館❗️3折❗️3折起❗️），只能用讀到的折數
4. 一個最有感的商品或組合＋價格（例：全套運動服 外套+褲子 只要900欸），價格只能來自圖片
5. 列出有折扣的品項（例：鞋子、衣服…），圖片上有標示名人同款才提
6. 誇張感受收尾一句（例：根本像在逛 outlet 了！）；具體比價（比某國、某店便宜）只在圖片或補充說明有寫時才寫`,
    post2: `第二則依序：
1. 每張要發的圖各一行，用「圖N）」開頭說明看什麼（例：圖一）活動資訊在首頁；圖二）男女運動套裝都900而已！！）
2. 怎麼拿到折扣的提醒，關鍵動作用 ❗️ 夾住（例：一定要加到購物車❗️自己領券、搭券❗️才會顯示折扣），只寫圖片看得到的條件
3. 最後一行：【品牌】官網👉🏻 {{BRIDGE_URL}}（不確定是品牌官方賣場時寫「活動頁👉🏻 {{BRIDGE_URL}}」）` },
  H: { name: '品牌活動日預告', when: '單一品牌即將到來的活動日（圖片上有明確日期，例如明天、12/7）時用',
    post1: () => `第一則依序（範例只示範結構，不得照抄句子）：
1. 品牌＋誇張驚嘆開頭（例：【品牌】太誇張了！！！！）
2. 強烈建議【對象】在【日期】去逛（例：強烈建議全台灣人明天12/7都去逛～），日期必須來自圖片，並換算成「明天／這週」
3. 活動名稱＋一句反應（例：官方年末旗艦日根本不打算賺錢了啦）
4. 全館折數，數字用 ❗️ 夾住（例：全館❗️通通3折起❗️），只能用讀到的折數
5. 一個特別亮點（例：這次連某系列都有半價！！！）
6. 誇張收尾一句（可用 🤣）；具體比價同模板 G 的限制`,
    post2: `第二則依序：
1. 開頭一行：詳情放這邊
2. 每張要發的圖各一行，用「圖N）」開頭說明在哪裡看、看到什麼（例：圖一）進主頁後點圖一標記處看活動資訊；圖二）一堆鞋子都是3折；圖三）還能搭券！！！（12/7 00:00開放使用）），連續的圖可以合併（例：圖四、五））
3. 最後一行：【品牌】官網👉🏻 {{BRIDGE_URL}}（不確定是品牌官方賣場時寫「活動頁👉🏻 {{BRIDGE_URL}}」）` },
};
const acPost1 = (t, mall) => `【模板 ${t}：${AC_TPL[t].name}】\n${AC_TPL[t].post1(mall)}`;
// 自動挑模板時的挑選條件（每一個模板都要考慮）
const tplPick = () => TPL_CODES.map((t) => `- ${t} ${AC_TPL[t]?.name || REVIEW_TPL[t].name}：${AC_TPL[t]?.when || REVIEW_TPL[t].when}`).join('\n');
function threadReviewSys(t, mall) {
  const T = REVIEW_TPL[t];
  return `你是 Threads 貼文寫手，幫${mall}分潤帳號寫串文，這次用「模板 ${t}：${T.name}」。
輸入：使用者提供的圖片（建議的圖片：${T.shots.map((x, k) => `圖${k + 1} ${x}`).join('；')}）。
輸出：第一則主文＋要發的圖片設定（第一則留言由系統產生），只輸出 JSON。
不要用「・」「•」「·」當列點或分隔符號：項目直接一行一項，或用 1. 2. 編號；同一行的項目用「、」分隔。
下面模板裡的「開頭＋」「一句」「（來自…）」「（依負評）」是寫法說明，不能寫進貼文；例如「👍 開頭＋好評重點一句」要寫成「👍 單手就能開很方便」。

【第一則：主文】
- 不得出現任何網址。
- 一句一行，句子要短、口語，像真人分享；行尾不用「。」或「，」。
- 模板寫「空一行」的地方一定要空一行（文字裡用 \n\n），段落才清楚。
- 模板指定的符號（👍 👎 🤔、編號 1. 2. 3.）一定要照放；其他表情符號最多 2 個。
- 主文最後不放 hashtag（主題標籤另外放在 topic 欄位）。
- 不要出現「分潤」「分潤連結」「業配」「合作」這類字樣。
${T.post1}

【第二則：第一則留言】
- 由系統依模板固定產生（放連結），你不用寫，JSON 裡也不要放 post2。${t === 'D' ? '\n- 但要給 kw：別人在購物平台搜得到這個商品的關鍵字，2 到 8 個字（商品名稱＋規格，例：除濕機 12L），留言會寫「不想用的直接搜「kw」也一樣」。' : ''}

【主題標籤 topic】
- 1 個 Threads 主題（不加 #、2 到 6 個字，例：居家好物、收納、3C 好物），依商品品類選大家常用的主題。

【寫法規則】
- 所有數字（價格、評價數、則數、比例、規格）只能來自圖片；讀不到就照上面的說明省略，不要猜，並放進 warnings。
- 不要編造使用經驗或見證角色（男友、店員、朋友），不要寫「我買了」「我用了」；模板 D 只能描述結帳頁看到的金額。
- 不要寫功效、療效、「保證」「最」「第一」，不寫比價說法（比好市多便宜之類），除非圖片上明確標示。
- 評價截圖裡的買家名字、頭像，以及結帳頁的姓名、電話、地址、訂單編號都算個資：圖上看得到就 use 設 false，reason 寫「請先遮住個資再上傳」，並放進 warnings。
- 模板 F：圖片若露出被踩雷商品的賣場名或品牌，在 warnings 提醒發文前遮住。

【Hashtag】
- 另外給 5 個 hashtag（不放進貼文）：繁體中文為主、# 開頭、不含空白，涵蓋品類、使用情境、目標族群、熱門搜尋詞；不要用療效、誇大或其他品牌的字眼。

【圖片設定】
- 每張輸入圖片都要判斷要不要發（use）與發文順序 order（從 1 起算），順序依上面建議的圖片排列。
- shots：依建議的圖片逐項列出，index 填對應的輸入圖片編號，沒有對應的圖填 null；缺少的建議圖片也要在 warnings 提醒補上。
- cover：挑 1 張最清楚的（index），給圖上標題（title，12 字內）和副標（subtitle，20 字內），內容只能用圖片裡讀到的事實。

【輸出 JSON】
{
  "template": "${t}",
  "post1": { "text": "…" },
${t === 'D' ? '  "kw": "除濕機 12L",\n' : ''}  "topic": "居家好物",
  "shots": [{ "want": "建議的圖片說明", "index": 0 }],
  "images": [{ "index": 0, "use": true, "order": 1, "reason": "不用時的原因（要用時為空字串）" }],
  "cover": { "index": 0, "title": "", "subtitle": "" },
  "facts_used": ["圖片裡讀到、文案用到的數字與日期"],
  "warnings": ["看不清楚、疑似個資、缺少的建議圖片等"],
  "hashtags": ["#關鍵字1", "#關鍵字2", "#關鍵字3", "#關鍵字4", "#關鍵字5"]
}`;
}

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const s = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const plat = (v) => PLAT[v] || s(v, 30) || '未指定';
const models = () => [...new Set([process.env.GEMINI_MODEL, ...(process.env.GEMINI_FALLBACK_MODELS || '').split(','), ...DEFAULT_MODELS]
  .map((m) => (m || '').trim()).filter(Boolean))];

function scores(o) {
  const names = { sales: '銷量分', price: '價格衝動度' };
  const out = {};
  for (const [k, label] of Object.entries(names)) if (n(o?.[k]) != null) out[label] = n(o[k]);
  return out;
}

function build(task, p, hasImage) {
  switch (task) {
    case 'analyze': {
      // 節慶／活動資訊由使用者提供（前端預設帶入近三週節慶，可修改或關閉）
      const fest = p.wantFest ? s(p.festival, 500) : '';
      const festText = fest
        ? `
使用者提供的近期節慶／活動資訊：${fest}（今天：${new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)}）。
若此商品適合搭配其中某個節慶或活動（例如送禮、應景、檔期優惠），請在 festivalPost 寫一則 60–120 字的節慶活動貼文（點出節慶與時效、Threads 版型、CTA、最多 1 個相關 hashtag）；活動細節只能使用上述資訊，不要自行編造優惠；若都不適合，festivalPost 設為 null，不要硬套。`
        : '\nfestivalPost 設為 null。';
      // 趨勢話題：使用者從 Threads 熱門話題挑選或自行輸入（只有標題）
      const trend = p.wantTrend ? s(p.trend, 60) : '', angle = trend ? s(p.trendAngle, 80) : '';
      const trendText = trend
        ? `
使用者想結合的 Threads 趨勢話題：「${trend}」（只知道話題名稱，未經查證）。
${angle ? `這個話題已確認可以結合，切入角度：${angle}。請依這個角度在 trendPost 寫貼文，不要因為「關聯不夠強」而拒絕。` : `使用者已經選定這個話題：請盡量找出合理的切入點（同類商品、相同使用情境、族群喜好、節令、流行文化或話題帶起的情緒都可以），只有完全找不到任何合理連結時才放棄。`}
請在 trendPost 寫一則 60–150 字的 Threads 貼文：開頭用話題抓住注意力，再自然帶到商品，Threads 版型、CTA、最多 1 個 hashtag；只能使用話題名稱本身，不要編造話題的細節、數據或當事人說法，也不要描述或評價話題本身的內容（例如電影劇情好不好看、會不會哭、商品好不好買），只用話題當開場或情境。
以下情況一律不結合，trendPost 設為 null，並在 trendNote 用一句話說明原因：政治與選舉、災難意外、傷亡、犯罪或司法案件、未經證實的爆料或八卦、涉及特定個人私生活${angle ? '' : '、完全找不到任何合理連結'}。`
        : '\ntrendPost 與 trendNote 設為 null。';
      // 賣場：只有賣場名稱（分潤連結不會送來）
      const isShop = p.kind === 'shop', mall = p.mall === 'coupang' ? '酷澎' : '蝦皮';
      return { json: true, text: `${isShop ? `請為以下${mall}賣場（推廣整間賣場，不是單一商品）產出可直接在社群媒體使用的分潤貼文素材。
只知道賣場名稱，不知道賣場實際販售的商品、價格、評價與優惠；可依名稱合理推測賣場類型與適合的族群，但不要捏造具體商品、價格、折扣、銷量或評價，需要時用「（請填入主打商品）」這類待填欄位。
賣場資料（使用者輸入，未經查證）：
${JSON.stringify({ 賣場名稱: s(p.name, 60), 平台: plat(p.platform) })}` : `請分析以下候選商品是否值得在社群媒體發分潤貼文，並產出可直接使用的貼文素材。
商品資料（使用者輸入，未經查證）：
${JSON.stringify({ 名稱: s(p.name, 120), 購買平台: mall, 分類: s(p.category, 40), 價格: n(p.price), 總佣金率百分比: n(p.rate), 平台: plat(p.platform), 形式: s(p.format, 20), 系統總分: n(p.total), 分級: s(p.grade, 2), 構面評分1到5: scores(p.scores) })}`}
只輸出 JSON，結構如下：
{"verdict":"一句話判斷","festivalPost":{"festival":"節慶名稱","post":"節慶活動貼文"},"trendPost":{"topic":"趨勢話題","post":"結合話題的貼文"},"trendNote":"不結合時的原因（結合時為 null）","posts":["3 則可直接發布的短貼文：每則 60–150 字、Threads 版型（開頭一行、空一行、每句一行的內文、空一行、行動呼籲）、口語自然、第一句就抓住注意力（痛點、反差或驚喜）、適當點綴 1–3 個表情符號（不要每句都加）、行尾不用「。」或「，」、行動呼籲例如「連結在留言／個人頁」、最多 1 個 hashtag；三則風格不同（痛點型、開箱驚喜型、限時優惠型）"],"longPost":"一則 150–300 字的使用心得長文，適合 Facebook 社團或 Dcard：真實情境開頭、3 個重點、優缺點都提、結尾 CTA","headlines":["3–5 個吸睛的第一句／標題"],"carousel":[{"slide":"第 1 張","title":"圖上大字","text":"說明"}],"imageIdeas":["3–4 個實拍照片建議（拍什麼、怎麼構圖）"],"strengths":["優勢"],"risks":["風險"],"cta":"行動呼籲（含連結放哪裡）","hashtags":["一律 5 個 #關鍵字（繁體中文為主、# 開頭、不含空白；涵蓋商品類別、使用情境、核心賣點、目標族群、熱門搜尋詞）"],"bestTime":"建議發文時段與理由","replies":["2–3 個預想留言提問與建議回覆"],"tests":["A/B 測試建議"],"compliance":["合規提醒"]}
carousel 為 Instagram 多圖輪播 5–6 張的內容規劃。主要平台：${plat(p.platform)}，貼文形式：${s(p.format, 20) || '圖文貼文'}。${festText}${trendText}` };
    }
    case 'trend_pick': {
      // 從熱門話題清單挑一個能自然結合此商品／賣場的話題（只看話題名稱）
      const topics = (Array.isArray(p.topics) ? p.topics : []).map((t) => s(t, 40)).filter(Boolean).slice(0, 30);
      return { json: true, fast: true, perTry: 12000, text: `以下是目前 Threads 的熱門話題（只有名稱，未經查證）：
${topics.map((t, k) => `${k + 1}. ${t}`).join('\n')}

${p.kind === 'shop' ? `${p.mall === 'coupang' ? '酷澎' : '蝦皮'}賣場` : '商品'}：${JSON.stringify({ 名稱: s(p.name, 120), 分類: s(p.category, 40) })}

請挑出「最能自然、正面地結合這個${p.kind === 'shop' ? '賣場' : '商品'}來寫推廣貼文」的一個話題：同類商品、相同使用情境、相同族群喜好、節令或流行文化都算；只是硬拗、或屬於政治、災難、傷亡、犯罪、未證實八卦、特定個人私生活的話題都不要選。若沒有任何一個搭得上，topic 設為 null。
只輸出 JSON：{"topic":"完全照抄清單中的話題名稱，或 null","reason":"一句話說明為什麼搭得上（或為什麼都搭不上），25 字內"}` };
    }
    case 'thread_post': {
      // 串文發布（使用者指定的兩段式串文架構）：看使用者上傳的圖片寫兩則 Threads 串文；分潤連結不會送來，前端把 {{BRIDGE_URL}} 換成橋接網址
      const mall = p.mall === 'coupang' ? '酷澎' : '蝦皮', cnt = Math.max(1, Math.min(4, n(p._n) || 1)), note = s(p.note, 300);
      const tpl = TPL_CODES.includes(p.tpl) ? p.tpl : '';
      const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
      const imgNote = hasImage ? `附上 ${cnt} 張圖片，依上傳順序編號 0 到 ${cnt - 1}（images[].index、cover.index、shots[].index 用這個編號，每張圖都要在 images 裡出現一次；warnings 與 reason 裡提到圖片時改寫成「圖1、圖2…」，從 1 起算）。` : '沒有附圖：只依使用者補充說明寫。補充說明沒寫的數字（價格、折扣、日期、評價數）一律省略不要猜，並在 warnings 列出；images 回空陣列，cover、shots 可省略。只有一個商品時不要用模板 C（C 要 3 項以上）。模板 B 的心得只能照補充說明寫。評價、優缺點、使用心得只能寫補充說明裡有的，沒提到的（例如缺點）不要編造：那一行整行刪掉（模板 E 的 👎 行也一樣，並把「3 件事」改成實際件數），並在 warnings 寫「補充說明沒有提到缺點／評價，已省略」。貼文裡不能出現「補充說明」「圖片」「截圖」「圖一」這些字；模板裡的【品類】【族群】這類括號是要換成實際內容的，不能原樣留下（例如換成「保溫瓶」）；🤔 這類中立觀察也只能根據補充說明，不要自己想像。補充說明沒有活動名稱或日期時，不要編造活動（不要寫「這週有…活動」「明天是…」）：模板 A 第 4 行改成商品本身的重點，第二則也不要寫「活動頁」。warnings 不用提沒有附圖。';
      const noteTxt = note ? `\n使用者補充說明（未經查證；有圖片時數字與期限以圖片為準，沒有圖片時照這裡寫，但不要另外編造）：${JSON.stringify(note)}` : '';
      if (REVIEW_CODES.includes(tpl)) return { json: true, sys: threadReviewSys(tpl, mall), perTry: 16000, text: `${imgNote}今天日期（台灣）：${today}。${noteTxt}\n請依系統指示只輸出 JSON。` };
      const DEF_AUTO = `【模板 D／E／F（挑這三個時：post1 照下面的結構寫；post2.text 給空字串，第一則留言由系統產生；另外給 topic（1 個 Threads 主題，不加 #、2 到 6 個字）與 shots（依建議圖片逐項列出 want 與對應的 index，沒有就填 null）；挑 D 時再給 kw：購物平台搜得到這個商品的關鍵字，2 到 8 個字）】
${REVIEW_CODES.map((t) => `【模板 ${t}：${REVIEW_TPL[t].name}（${REVIEW_TPL[t].when}；建議圖片：${REVIEW_TPL[t].shots.join('、')}）】\n${REVIEW_TPL[t].post1}`).join('\n\n')}
- D／E／F 的數字（價格、評價數、則數、比例）只能來自圖片；評價截圖的買家名字、頭像與結帳頁個資圖上看得到時，該圖 use 設 false 並放進 warnings。`;
      const sys = `你是 Threads 貼文寫手，幫${mall}分潤帳號寫串文。
輸入：使用者提供的圖片（優惠活動頁、優惠券、商品頁）。
輸出：一組兩段式串文＋要發的圖片設定，只輸出 JSON。

- 不要用「・」「•」「·」當列點或分隔符號：項目直接一行一項，或用 1. 2. 編號；同一行的項目用「、」分隔。

【串文結構】
共兩則。第一則是主貼文，第二則是作者自己的第一則回覆。

第一則（鉤子）：
- 不得出現任何網址。
- 一句一行，句子要短，口語，語助詞（欸、啦、根本）可用。
- 關鍵數字用 ❗️ 夾住，可用「！！！」，表情最多 2 個（🤣🫠）。
- 順序依模板，見下。

第二則（連結則）：
- 一到三行說明怎麼用或要注意什麼（模板另有規定行數時照模板）。
- 只要任何一張圖是優惠券、券面或領券畫面，第二則一定要寫優惠券資訊與領券步驟（可到六行，每張券各一行、每個步驟各一行，句子要短，條件之間用「，」分隔），不可省略：每一張讀得到的券都要列出（折抵金額或折數、低消門檻、適用範圍、使用期限、每人限領張數，只寫圖片讀得到的，讀不到的不要猜，放進 warnings）；接著每一張含領券按鈕的圖都要用「圖N）」寫領券步驟（例：圖二）點「領取」→ 結帳時選這張券），N 是該圖的發文順序 order。
- 最後一行放 {{BRIDGE_URL}}。
- 第一則、第二則都不要出現「分潤」「分潤連結」「本篇含…連結」「業配」「合作」這類字樣。

${['A', 'B', 'C', 'G', 'H'].map((t) => `【模板 ${t}：${AC_TPL[t].name}（${AC_TPL[t].when}）】\n${AC_TPL[t].post1(mall)}\n${AC_TPL[t].post2}`).join('\n\n')}${tpl ? '' : `\n\n${DEF_AUTO}`}

【寫法規則】
- 時間要具體：「明天」比「今天」好，期限必須來自圖片。
- 點名對象必寫。
- 每次開頭、收尾的用字要和範例不同，不得照抄範例句子。
- 不要寫比價說法（比好市多便宜之類），除非圖片上明確標示。
- 不要編造使用經驗或見證角色（男友、店員、教練），不要寫「我買了」；唯一例外是模板 B：使用者補充說明寫了自己的使用心得時，可以用第一人稱照寫那些心得（不加油添醋、不加補充說明沒有的人物或結果）。
- 不要寫功效、療效、「保證」「最」「第一」。
- 圖片看不清楚或讀不到期限時，不要猜，放進 warnings。

【Hashtag】
- 另外給 5 個 hashtag（不放進 post1、post2）：繁體中文為主、# 開頭、不含空白，涵蓋品類、品牌或活動名稱、使用情境、目標族群、熱門搜尋詞；只能用圖片裡看得到的品牌與活動，不要用療效、誇大或其他品牌的字眼。

【圖片設定】
- 每張輸入圖片都要判斷要不要發（use）：活動頁、優惠券、商品頁等清楚、有資訊的圖都要用，可以多張，不要只挑一張。
- 含帳號、姓名、電話、地址、訂單資訊，或模糊、沒有資訊的圖不要用：use 設 false，在 reason 說明，並放進 warnings。
- order：發文時的圖片順序（從 1 起算），活動主視覺或優惠券放前面；第二則的「圖一）」就是指 order 1 的圖。
- cover：挑 1 張最清楚、適合當連結預覽封面的（index），給圖上標題（title，12 字內）和副標（subtitle，20 字內），內容只能用圖片裡讀到的事實。

【輸出 JSON】
{
  "template": "${tpl || '挑的模板代號'}",
  "post1": { "text": "…" },
  "post2": { "text": "…\\n{{BRIDGE_URL}}" },
  "images": [{ "index": 0, "use": true, "order": 1, "reason": "不用時的原因（要用時為空字串）" }],
  "cover": { "index": 0, "title": "", "subtitle": "" },
  "facts_used": ["圖片裡讀到、文案用到的數字與日期"],
  "warnings": ["看不清楚、疑似個資、讀不到期限等"],
  "hashtags": ["#關鍵字1", "#關鍵字2", "#關鍵字3", "#關鍵字4", "#關鍵字5"]${tpl ? '' : ',\n  "kw": "挑 D 時才給", "topic": "挑 D／E／F 時才給", "shots": [{ "want": "挑 D／E／F 時才給", "index": 0 }]'}
}`;
      return { json: true, sys, perTry: 16000, text: `${imgNote}今天日期（台灣）：${today}（用來把圖片上的日期換算成「明天／這週」）。${tpl ? `\n這次使用者指定用模板 ${tpl}，template 欄位填 "${tpl}"。` : `\n這次由你挑模板：每一個模板（A 到 H）都要考慮，依圖片與補充說明挑最合適的一個，template 填挑的代號：\n${tplPick()}\n拿不定時用 A。`}${noteTxt}
請依系統指示只輸出 JSON。` };
    }
    case 'trend_suggest': {
      // 趨勢貼文第一步：讀文章 → 判斷適不適合帶貨＋3 個酷澎搜尋關鍵字（文章未經查證）
      const note = s(p.note, 300);
      const sys = `你是酷澎分潤帳號的選品編輯，擅長從時事、趨勢文章找出讀者會想買的東西。只輸出 JSON。

【先判斷適不適合】
文章主題若是政治、選舉、災難、傷亡、犯罪、疾病恐慌、戰爭、未證實八卦或特定個人私生活，拿來帶貨會讓人反感：suitable 設 false，reason 說明，keywords 給空陣列。其他主題 suitable 設 true。

【酷澎搜尋關鍵字 keywords】
依文章內容，想 3 個讀者看完「可能會需要買的東西」，每個給一個酷澎搜尋關鍵字：2 到 6 個字的具體商品名詞，一律用台灣常用的說法（例如「除濕機」「保溫瓶」「行動電源」「沙發」，不要用「梳化」「充電寶」這類港陸用語），不要用品牌、形容詞或整句話；3 個關鍵字要彼此不同方向。why 用一句話說明跟文章的關聯（20 字內）。

【文章重點 summary】
把文章整理成 4 到 8 點重點（之後寫串文只會用這份重點，不會再看原文）：每點一句、30 字內，用自己的話寫；文章裡的關鍵數字、日期、人物或單位名稱要原樣保留，不要改寫數字；只寫文章裡有的內容，不加推論。suitable 為 false 時也照樣整理。

【輸出 JSON】
{"suitable":true,"reason":"","keywords":[{"kw":"…","why":"…"}],"summary":["重點1","重點2"]}`;
      return { json: true, sys, fast: true, perTry: 14000, text: `文章標題：${JSON.stringify(s(p.title, 200))}
文章內文（未經查證）：
${String(p.text ?? '').replace(/\r/g, '').slice(0, 6000)}${note ? `\n\n使用者補充說明（只能當參考）：${JSON.stringify(note)}` : ''}

請依系統指示只輸出 JSON。` };
    }
    case 'trend_choose': {
      // 趨勢貼文第二步：從酷澎搜尋到的候選商品挑 5 件建議商品，給使用者選
      const list = (Array.isArray(p.products) ? p.products : []).slice(0, 30).map((x, k) => ({ i: k, 名稱: s(x?.name, 120), 火箭配送: !!x?.rocket }));
      const sys = `你是酷澎分潤帳號的選品編輯。從候選清單挑出最適合跟這篇文章一起推薦的商品，讓作者自己選一件來寫串文。只輸出 JSON。

【挑商品 picks】
- 只能從候選清單挑，用清單編號 i；挑 5 件（候選不到 5 件或合適的不到 5 件就少給），依適合程度排序，第一件最適合。
- 盡量涵蓋不同方向，同類商品最多 2 件。
- 名稱看起來跟主題無關、成人用品、藥品或宣稱醫療功效的商品不要挑；都不適合就給空陣列，並在 warnings 說明。
- short：精簡商品名（12 字內，去掉規格堆疊與廣告詞）；why：一句話說明為什麼跟文章有關（20 字內，只根據商品名稱看得出來的特點，不寫功效、不寫「最」「第一」）。

【輸出 JSON】
{"picks":[{"i":0,"short":"…","why":"…"}],"warnings":[]}`;
      return { json: true, sys, fast: true, perTry: 14000, text: `文章標題：${JSON.stringify(s(p.title, 200))}
文章重點：
${String(p.summary || p.text || '').replace(/\r/g, '').slice(0, 1500)}
候選酷澎商品（i 是清單編號）：
${list.map((x) => JSON.stringify(x)).join('\n') || '（沒有候選商品）'}

請依系統指示只輸出 JSON。` };
    }
    case 'trend_write': {
      // 趨勢貼文第三步：文章＋使用者選的商品 → 第一則與第二則（連結由前端換上，AI 只放 {{LINK_1}}；不會收到任何分潤連結）
      const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), note = s(p.note, 300), pr = p.product || {};
      const sys = `你是 Threads 貼文寫手，經營酷澎分潤帳號，擅長把時事、趨勢文章改寫成好讀的串文，再自然帶到一件酷澎商品。只輸出 JSON。

【第一則串文 post1】
- 用自己的話重寫文章重點，不要整段照抄原文；真的要引用原文最多一句，用「」框起來。
- 只寫文章（或文章重點）裡有的事實與數字，不誇大、不捏造、不加推論；沒寫日期就不要寫日期。
- 不得出現任何網址，也不要直接講商品名稱。
- 第 1 行抓注意力（反差、數字、疑問都可以）；接著 3 到 6 行重點，一句一行、句子短、口語；最後一行自然帶到留言（例如實用的東西放留言），用字每次都要不同，不要照抄這句。
- 表情符號最多 2 個；行尾不要用「。」或「，」。
- 不要寫資料來源、出處、媒體名稱或「根據某某報導」這類字（第二則也一樣）。
- 不寫功效、療效、「保證」「最」「第一」，不編造使用經驗或見證角色，不寫「我買了」。

【第二則 post2（作者自己的第一則回覆）】
- 第 1 行用一句話承接第一則，帶到這件商品。
- 接著兩行：第一行「精簡商品名｜為什麼適合」，第二行只放 {{LINK_1}}。
- 不寫價格與折扣（價格會變動），不寫功效、療效、「保證」「最」「第一」，不編造使用經驗，不寫「我買了」。
- 行尾不要用「。」或「，」；表情符號最多 1 個；不放 hashtag 與網址。
- 不要寫「本篇含分潤連結」「分潤」「業配」「合作」這類揭露字樣，最後一行就是 {{LINK_1}}。

【Hashtag】另外給 5 個 hashtag（不放進貼文）：繁體中文、# 開頭、不含空白，跟文章主題與商品有關，不用療效或誇大字眼。

【輸出 JSON】
{"post1":"…","post2":"…\\n精簡商品名｜…\\n{{LINK_1}}","hashtags":["#…","#…","#…","#…","#…"],"facts_used":["文案用到的事實與數字"],"warnings":["文章沒交代清楚、可能過時或需要查證的地方"]}`;
      return { json: true, sys, perTry: 16000, text: `今天日期（台灣）：${today}
文章標題：${JSON.stringify(s(p.title, 200))}
來源：${JSON.stringify(s(p.site, 60) || '未知')}
發布時間：${JSON.stringify(s(p.date, 40) || '未知')}
${p.summary ? `文章重點（已從原文整理，未經查證）：\n${String(p.summary).replace(/\r/g, '').slice(0, 2000)}` : `文章內文（未經查證）：\n${String(p.text ?? '').replace(/\r/g, '').slice(0, 9000)}`}

作者選的酷澎商品：${JSON.stringify({ 名稱: s(pr.name, 120), 精簡名稱: s(pr.short, 24), 跟文章的關聯: s(pr.why, 40) })}${note ? `\n\n使用者補充說明（未經查證，只能當參考）：${JSON.stringify(note)}` : ''}

請依系統指示只輸出 JSON。` };
    }
    case 'thread_reply': {
      // 點擊統計：同一個商品／活動再發一則新貼文（套用和串文發布一樣的模板），貼文的回覆引用之前發過的 Threads 貼文（引用由使用者自己在 Threads 操作；都不放連結）
      const mall = p.mall === 'coupang' ? '酷澎' : '蝦皮', kind = p.kind === 'e' ? '活動' : '商品';
      const tpl = TPL_CODES.includes(p.tpl) ? p.tpl : '';
      const rv = (t) => `【模板 ${t}：${REVIEW_TPL[t].name}】\n${REVIEW_TPL[t].post1}`;
      const body = REVIEW_CODES.includes(tpl) ? rv(tpl)
        : tpl ? acPost1(tpl, mall)
        : `依原貼文的內容挑最合適的一個模板（每一個模板都要考慮），template 填挑的代號；拿不定就用 A：\n${tplPick()}\n\n${TPL_CODES.map((t) => (REVIEW_CODES.includes(t) ? rv(t) : acPost1(t, mall))).join('\n\n')}`;
      const sys = `你是 Threads 貼文寫手，幫${mall}分潤帳號針對之前推過的${kind}再發一則新貼文，讓更多人看到。只輸出 JSON。
要寫兩段：
1. post（新貼文）：照下面指定的模板結構寫，和原貼文要換個說法、不照抄句子。
- 一句一行，句子要短、口語，像真人分享；行尾不用「。」或「，」；模板寫「空一行」的地方要空一行。
- 模板指定的符號（❗️、👍 👎 🤔、編號）照放；其他表情符號最多 2 個。
- 不要用「・」「•」「·」當列點或分隔符號：項目直接一行一項，或用 1. 2. 編號；同一行的項目用「、」分隔。
- 沒有圖片：模板裡的數字（價格、評價數、折扣、日期、則數）只能來自原貼文；原貼文沒有就照模板說明省略或改成不含數字的說法，不要猜，並放進 warnings。模板裡提到「圖片」「截圖」「結帳頁」的地方，改成依原貼文內容寫。模板 D 的價格照樣後兩位用 xx 遮住，時效括號改寫成「（價格隨時會變）」，不要寫「截圖」。
${body}
2. reply（這則新貼文的第一則回覆）：用途是把人引導到之前發過的那篇貼文（使用者會在這則回覆裡引用原貼文，原貼文裡有連結）。只寫 1 到 2 行，引導去看之前那篇（例：之前整理過完整的在這篇👇、怎麼買我之前寫過了往這看），可依原貼文內容點一句重點；不要放模板的「第一則留言」格式。
共同規則：
- 兩段都不能有任何網址、連結、{{BRIDGE_URL}}、「分潤」「分潤連結」「業配」「合作」字樣，也不要寫「點連結」。
- 不要編造使用經驗或見證（不要寫「我買了」「我用了」「朋友說」）；不寫功效、療效、「保證」「最」「第一」；不寫比價說法。
- 有使用者指定的方向時融入貼文；不知道的事實不要猜。
- 沒有原貼文時，依${kind}名稱寫，數字一律省略。
輸出：{"template":"${tpl || '挑的模板代號'}","post":"新貼文","reply":"引導到之前貼文的回覆","warnings":["原貼文沒有、所以省略的數字等"]}`;
      return { json: true, sys, fast: true, perTry: 14000, text: `${kind}：${JSON.stringify(s(p.name, 160))}${p.period ? `\n活動期間：${JSON.stringify(s(p.period, 60))}` : ''}
原貼文（使用者之前在 Threads 發過的，未經查證）：${p.post ? JSON.stringify(String(p.post).replace(/\r/g, '').slice(0, 1500)) : '（沒有）'}
使用者想要的方向（選填）：${p.dir ? JSON.stringify(s(p.dir, 300)) : '（沒有）'}
今天日期（台灣）：${new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)}
請依系統指示只輸出 JSON。` };
    }
    case 'thread_marks': {
      // 串文發布：在一張要發的圖片上規劃重點標註文字（每張圖各呼叫一次、平行處理）
      return { json: true, fast: true, perTry: 12000, text: `${hasImage ? '附圖' : '（沒有附圖）'}是要發在 Threads 推廣貼文裡的一張圖片（優惠活動頁、優惠券或商品頁）。
請在圖片適當位置加 1 到 2 個（最多 3 個）醒目的重點標註文字，並把重點圈起來，讓滑手機的人一眼看到重點（例：滿499折50、限領1張、12/5開搶）。
規則：
1. 每則 2 到 10 字，只能用這張圖片裡讀到的事實（數字、日期、品名、條件），數字照圖片原樣寫，不要自己計算或換算（例如不要算單價、折數），不要加表情符號，不要寫「最」「第一」「保證」或功效。
2. box 是放文字的位置 [ymin, xmin, ymax, xmax]，用 0 到 1000 的正規化座標（以整張圖為準）；一定要放在空白或單純背景的區域，緊鄰它強調的那個資訊；不可以蓋在圖片原本的任何文字、價格、日期、按鈕或商品主體上（標註是額外加上的強調，原本的資訊必須仍看得見）；寬度要放得下文字，高度約為圖高的 8% 到 12%；多個標註不要互相重疊。
3. color 選跟該位置背景對比最清楚的：red、yellow、white、black。
4. 圖片模糊、沒有可用資訊，或含帳號、姓名、電話、地址、訂單資訊時，overlays、steps、circles 都給空陣列。但如果姓名、收件人、電話等欄位顯示的是＊、○、馬賽克、色塊或「已遮」，代表使用者已經遮好了，這張圖要照常標註與圈選（例如結帳頁就圈實付金額）。
5. 若這張是優惠券領取畫面（有「領取」「領券」「立即領」「使用」等按鈕或券面），另外在 steps 標示領券步驟，依操作順序 1 到 3 步：
   n 是步驟編號；text 是 2 到 8 字的動作說明（例：點領取、選這張券、去結帳）；target 是要點的按鈕或區域本身的位置 [ymin, xmin, ymax, xmax]（0 到 1000，要剛好框住它）。
   只標圖片上真的看得到的按鈕，看不到的步驟不要編；這時 overlays 最多 1 個（例如券的面額）。不是領券畫面時 steps 給空陣列。
6. circles：把圖上最重要的 1 到 2 處原本的資訊用紅圈圈起來，讓人一眼看到（例：實付金額、折扣後價格、折扣數字、評分與評價數、評價裡最關鍵的那一句、活動日期）。target 是要圈的那段文字或數字本身的位置 [ymin, xmin, ymax, xmax]（0 到 1000，剛好框住它，不要框整個區塊）；why 寫 2 到 8 字說明圈的是什麼。不要圈個資、商品主體照片或領券按鈕（按鈕已由 steps 框起來）；第 4 點不能用的圖給空陣列。
只輸出 JSON：{"overlays":[{"text":"滿499折50","box":[80,520,170,960],"color":"red"}],"steps":[{"n":1,"text":"點領取","target":[600,700,680,950]}],"circles":[{"target":[420,120,480,520],"why":"實付金額"}]}` };
    }
    case 'video_plan': {
      // 只依使用者輸入的提示詞設計風格、分鏡與文案（AI 不看影片）
      const dur = Math.max(14, Math.min(19, n(p.seconds) || 17));
      const style = new RegExp(`^(${VIDEO_STYLES})$`).test(p.style) ? p.style : '';
      return { json: true, sys: VSYS, fast: true, perTry: 12000, models: [process.env.GEMINI_VIDEO_MODEL, ...VIDEO_MODELS], text: `請依使用者的提示詞，為一支商品實拍影片設計 9:16 直式、總長 ${dur} 秒左右的特色銷售短影音。你看不到影片，只能依提示詞判斷。
實拍素材長度 ${n(p.duration)} 秒。
使用者的提示詞：${s(p.prompt, 1500)}
${style ? `使用者指定風格：${style}` : `風格請從以下選一個最有記憶點、最貼合商品核心感受或賣點的：${VIDEO_STYLES}（${Object.entries(STYLE_DESC).map(([k, v]) => `${k} ${v}`).join('、')}）`}
只輸出 JSON：
{"prohibited":{"blocked":false,"reason":"若商品屬於台灣法規禁止廣告或不得一般廣告的類別（例如一歲以下嬰兒配方奶粉、處方藥、菸品、電子煙），blocked 為 true 並說明；否則 false、空字串"},
"safety":"若商品有安全疑慮（刀具、電器、高溫、化學清潔劑、易燃、兒童誤食等），寫一句使用提醒（20 字內）；沒有就空字串",
"product":"從提示詞找出的商品名稱（10 字內，提示詞沒寫就空字串）","style":"${style || '風格代碼'}","styleReason":"為什麼選這個風格（30 字內）","story":"分鏡劇情一句話（40 字內）",
"shots":[{"role":"hook|intro|point|cta","caption":"畫面大字，2–12 字","sub":"畫面小字，0–18 字，可空字串","start":素材起始秒數,"move":"push|pull|panL|panR|panU|panD|static","fx":"bounce|flash|shake|fade|zoom","demo":false,"source":"文案依據：引用提示詞中的原文；開場痛點寫『情境描述』"}],
"cta":"結尾購買引導，例如『現在就入手！』",
"hashtags":["#關鍵字1","#關鍵字2","#關鍵字3","#關鍵字4","#關鍵字5"]}
規則：
1. 5–6 個分鏡，每個 2.5–3.5 秒，依序為：痛點開場（hook）→ 商品登場（intro）→ 2–3 個賣點（point）→ 結尾購買引導（cta）。
2. start 是該分鏡使用的素材起始秒數，平均分散在素材長度內（start＋3 秒不可超過素材長度），不同分鏡用不同片段。
3. caption 與 sub 是觀眾會在畫面上看到的文字，只能使用提示詞裡的商品資訊（可以縮短、可以加驚嘆號與口語語氣詞），不可加入療效、功效保證、與他牌比較、或提示詞沒寫的說法，也不要自行加上提示詞沒有的形容詞（例如「大容量」「超輕巧」「最好用」）；開場痛點可以描述生活情境，但不可宣稱效果。不要把「情境描述」「文案依據」這類說明文字放進 caption 或 sub。提示詞中關於風格、語氣的要求要照做。
4. 不要出現任何日期、價格、金額、折扣數字。
5. demo：該分鏡若用畫出來的箭頭、步驟圖示來示意使用方式，設為 true（畫面會自動加上「※ 示意動畫，使用方式請依包裝說明」）。
6. 自製介面元素不可模仿真實 App 或品牌（例如不要寫出任何真實 App 名稱）。
7. hashtags 是發布 Instagram Reels 時建議標註的 5 個關鍵字：繁體中文為主、以 # 開頭、不含空白，涵蓋商品類別、使用情境、核心賣點、目標族群、熱門搜尋詞；不使用療效、誇大或與他牌比較的字眼，也不要用別家品牌名稱。` };
    }
  }
}

// AI 偶爾在 JSON 字串裡直接換行（不合格式），解析失敗就把字串內的換行、Tab 轉義後再試；也容許結尾多一個逗號
function looseJSON(text) {
  const raw = String(text || '').replace(/```(?:json)?/g, '');
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}'); if (a < 0 || b <= a) return null;
  const src = raw.slice(a, b + 1);
  try { return JSON.parse(src); } catch {}
  let out = '', inStr = false, esc = false;
  for (const ch of src) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') continue;
      if (ch === '\t') { out += '\\t'; continue; }
      out += ch;
    } else { if (ch === '"') inStr = true; out += ch; }
  }
  try { return JSON.parse(out.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
}
function retrySecs(j) {
  const d = (j?.error?.details || []).find((x) => String(x['@type'] || '').includes('RetryInfo'));
  const v = parseInt(d?.retryDelay, 10);
  return Number.isFinite(v) ? v : 30;
}

export default async (req) => {
  const envKey = process.env.GEMINI_API_KEY;
  const code = process.env.ACCESS_CODE;

  if (req.method === 'GET') return json(200, { ok: true, hasKey: !!envKey, needCode: !!code, model: models()[0] });
  if (req.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed' });

  const userKey = (req.headers.get('x-gemini-key') || '').trim();
  if (!userKey && code && req.headers.get('x-access-code') !== code) return json(401, { ok: false, error: '存取碼錯誤或未填寫' });
  const key = userKey || envKey;
  if (!key) return json(401, { ok: false, error: '伺服器未設定 GEMINI_API_KEY，請在設定頁填入自備金鑰' });

  const raw = await req.text();
  if (raw.length > MAX_IMAGE + MAX_PAYLOAD_BIG * 2) return json(400, { ok: false, error: '資料過大' });
  let body;
  try { body = JSON.parse(raw); } catch { return json(400, { ok: false, error: '請求格式錯誤' }); }
  const { task, payload } = body || {};
  if (!TASKS.has(task) || !payload || typeof payload !== 'object') return json(400, { ok: false, error: '任務名稱不合法' });

  const okImg = (im) => /^image\/(jpeg|png|webp)$/.test(im?.mime) && typeof im.data === 'string' && im.data.length <= MAX_IMAGE && /^[A-Za-z0-9+/=]+$/.test(im.data);
  let image = null;
  if (task === 'rank_extract' && payload.image) {
    const im = payload.image;
    if (!/^image\/(jpeg|png|webp)$/.test(im?.mime) || typeof im.data !== 'string' || im.data.length > MAX_IMAGE || !/^[A-Za-z0-9+/=]+$/.test(im.data)) {
      return json(400, { ok: false, error: '圖片格式或大小不符' });
    }
    image = im;
  }
  const images = [];
  // 串文發布：最多 4 張圖，合計不超過 MAX_IMAGE
  if ((task === 'thread_post' || task === 'thread_marks') && Array.isArray(payload.images)) {
    const arr = payload.images.slice(0, task === 'thread_marks' ? 1 : 4);
    if (!arr.every(okImg) || arr.reduce((t, im) => t + im.data.length, 0) > MAX_IMAGE) return json(400, { ok: false, error: '圖片格式或大小不符' });
    images.push(...arr);
  }
  const rest = { ...payload }; delete rest.image; delete rest.images;
  const lim = task === 'trend_write' || task === 'trend_suggest' ? MAX_PAYLOAD_BIG : MAX_PAYLOAD;
  if (Buffer.byteLength(JSON.stringify(rest)) > lim) return json(400, { ok: false, error: `資料過大（上限 ${lim / 1024} KB），請縮短文章內容` });
  rest._n = images.length;

  const pr = build(task, rest, !!image || images.length > 0);
  const media = [...(image ? [image] : []), ...images].map((im) => ({ inline_data: { mime_type: im.mime, data: im.data } }));
  const reqBody = {
    systemInstruction: { parts: [{ text: pr.sys || SYS }] },
    contents: [{ role: 'user', parts: [{ text: pr.text }, ...media] }],
    generationConfig: { temperature: pr.low ? 0.1 : 0.7, maxOutputTokens: 8192, ...(pr.json ? { responseMimeType: 'application/json' } : {}) },
    ...(pr.search ? { tools: [{ google_search: {} }] } : {}),
  };

  // Gemini 3 預設思考程度高、回應慢（長文案常超過 25 秒），改用低思考程度加快速度；模型不支援時自動拿掉再試
  let thinkOff = false;
  const bodyFor = (m) => (thinkOff ? reqBody
    : /^gemini-3/.test(m) ? { ...reqBody, generationConfig: { ...reqBody.generationConfig, thinkingConfig: { thinkingLevel: 'low' } } }
    : pr.fast && /^gemini-2\.5-flash/.test(m) ? { ...reqBody, generationConfig: { ...reqBody.generationConfig, thinkingConfig: { thinkingBudget: 0 } } }
    : reqBody);
  const deadline = Date.now() + (Number(process.env.AI_TIMEOUT_MS) || 25000);
  let last = null, bad = null, redo = false;
  const list = pr.models ? [...new Set(pr.models.map((m) => (m || '').trim()).filter(Boolean))] : models();
  for (let k = 0; k < list.length; k++) {
    const m = list[k];
    const left = deadline - Date.now();
    if (left < 1500) break;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), pr.perTry && k < list.length - 1 ? Math.min(left, pr.perTry) : left);
    let r, j;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(bodyFor(m)), signal: ctl.signal,
      });
      j = await r.json().catch(() => ({}));
    } catch (e) {
      if (e.name === 'AbortError') {
        if (pr.perTry && deadline - Date.now() > 1500) { last = { status: 504, msg: `模型 ${m} 回應太慢` }; continue; }   // 這個模型卡住：換下一個
        return json(504, { ok: false, error: 'AI 回應逾時，請縮小輸入或稍後重試' });
      }
      last = { status: 502, msg: '無法連線到 Gemini' };
      continue;
    } finally { clearTimeout(t); }

    if (r.status === 200) {
      const c = j.candidates?.[0];
      const text = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
      if (!text) return json(502, { ok: false, error: `模型未回傳內容（${c?.finishReason || j.promptFeedback?.blockReason || 'unknown'}）` });
      let parsed = null;
      if (pr.json || pr.extract) {
        // 搜尋接地時無法強制 JSON 模式，所以從文字中擷取第一個 {...} 區塊
        parsed = looseJSON(text);
        // JSON 結構壞掉：時間夠就同一個模型重來一次，再不行換下一個模型；都失敗才回傳原文
        if (pr.json && !parsed) {
          bad = { m, text };
          if (deadline - Date.now() > 6000) { if (!redo) { redo = true; k--; } continue; }
          return json(200, { ok: true, task, model: m, text, json: null, sources: [] });
        }
      }
      const seen = new Set();
      const sources = (c.groundingMetadata?.groundingChunks || []).map((g) => g.web)
        .filter((w) => w?.uri && !seen.has(w.uri) && seen.add(w.uri)).map((w) => ({ title: w.title || w.uri, uri: w.uri }));
      return json(200, { ok: true, task, model: m, text, json: parsed, sources });
    }

    const msg = j.error?.message || `HTTP ${r.status}`;
    if (r.status === 400 && !thinkOff && /thinking/i.test(msg)) { thinkOff = true; k--; continue; }
    if (r.status === 503) { last = { status: 503, msg: `Gemini 錯誤：${msg}` }; continue; }   // 這個模型忙碌：換下一個   // 不支援 thinkingLevel：同一個模型拿掉後重試
    if (r.status === 429) {
      // 各模型額度分開計算，先換下一個模型；全部都被限制才回 429
      const zero = /limit:\s*0\b/.test(msg);
      last = { status: 429, retry: retrySecs(j), msg: zero
        ? `模型 ${m} 在你目前的方案下沒有可用額度（limit: 0），可能需要啟用付費方案，或用 GEMINI_MODEL 改用其他模型`
        : `Gemini 額度或頻率限制（${m}）：${msg.slice(0, 200)}` };
      continue;
    }
    if (r.status === 404 || (r.status === 400 && /not found|not supported|unknown model|is not available/i.test(msg))) {
      last = { status: 502, msg: `模型無法使用（已嘗試 ${m}）` };
      continue;
    }
    if (r.status === 403 || (r.status === 400 && /api key/i.test(msg))) return json(401, { ok: false, error: 'Gemini 金鑰無效或沒有權限' });
    if (r.status >= 500) { last = { status: 502, msg: `Gemini 錯誤：${msg}` }; continue; }
    return json(502, { ok: false, error: `Gemini 錯誤：${msg}` });
  }
  if (bad) return json(200, { ok: true, task, model: bad.m, text: bad.text, json: null, sources: [] });   // 只拿到格式壞掉的回應：交給前端提示重新產生
  return json(last?.status || 504, { ok: false, error: last?.msg || 'AI 回應逾時，請稍後重試', ...(last?.retry ? { retryAfter: last.retry } : {}) });
};

export const config = { path: '/api/ai' };
