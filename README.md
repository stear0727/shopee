# Tomatopick｜蝦皮分潤選品分析

依《蝦皮分潤選品分析網站｜系統規劃書》實作的第一版：原生 HTML/CSS/JS（無建置步驟、無外部套件）＋ 一支 Netlify Function。

## 結構

```
public/               靜態網站（Netlify 發布目錄）
  index.html          版面與表單
  styles.css          RWD、深色模式
  app.js              M1–M10 全部前端邏輯（評分、試算、清單、排行、AI 介面、CSV、自繪 SVG 圖表）
  video.js            🎬 影片製作頁（獨立功能：實拍影片＋提示詞 → AI 分鏡 → Canvas 算圖與錄製）
netlify/functions/
  ai.mjs              /api/ai：任務白名單、伺服器端組裝提示詞、呼叫 Gemini、模型回退
  data.mjs            /api/data：雲端同步（Netlify Blobs）
netlify.toml          發布設定、CSP 與安全標頭
```

## 🛒 公開購物頁（/shop）

給一般訪客逛的酷澎導購網站，不需要存取碼。檔案在 `public/shop/`（index.html、shop.css、shop.js），資料來自 `netlify/functions/shop.mjs`（`/api/shop`）。

- **幫你挑**：三題問答（想買什麼、預算、多快要拿到）→ 從對應分類的熱銷商品挑出三件並寫出推薦原因，可一鍵把商品牆篩成符合條件的全部商品
- **今日特價迴轉台**：酷澎每日特價在輸送帶上轉，盤子顏色代表價格區間；滑鼠移上去或按「暫停轉台」會停
- **酷澎熱門活動**：自動輪播（每 5 秒換一個；滑鼠移上去、鍵盤選到、按暫停或系統設定減少動態時停止；手機可左右滑），點活動在商品牆看活動商品，或用活動分潤連結（帶 `ev_活動ID`，點擊統計可分活動看成效）到酷澎逛完整活動
- **商品牆**：每日特價、15 個大類熱銷排行、熱門分類（即時排名）、活動商品；搜尋（在所有大類的熱銷商品裡找）、只看火箭速配、價格排序；網址會記住分類與搜尋（`?c=1002`、`?c=h<熱門分類ID>`、`?c=e<活動ID>`、`?q=保鮮盒`）
- 每件商品都標註「酷澎買更便宜」
- **購買**：商品卡的「+」直接在新分頁開啟酷澎商品頁（分潤連結）；點商品其他地方看詳情與同類推薦
- **AI 商品介紹**：商品詳情裡有 2–3 句介紹，由 Gemini（`GEMINI_API_KEY`）依商品名稱與分類產生，規則禁止捏造規格、功效與價格；每件商品第一次被點開時才產生，存在 Blobs 30 天（`/api/shop?m=intro&id=…&from=…`，商品必須在該清單裡）。沒設定金鑰或產生失敗時不顯示這一區

`/api/shop` 只開放唯讀清單（`?m=gold`、`1001`–`1015`、`hotcats`、`h<ID>`、`events`、`e<ID>`；熱門分類與活動 ID 必須在目前清單裡），結果存在 Netlify Blobs（`shoopee-shop`）一小時，所以每份清單每小時最多呼叫酷澎一次；酷澎暫時失敗時沿用上一份資料。只回傳公開欄位，商品連結使用 API 回傳的夥伴追蹤網址，並限制只能是酷澎網域。與 `/api/coupang` 共用 `netlify/lib/coupang-api.mjs` 的簽章程式。

## 🎬 影片製作（#video）

獨立功能，不使用、也不修改商品清單。把自己拍的商品實拍影片剪成 9:16、14–19 秒的特色銷售短影音：

1. 新增「影片專案」，選擇實拍影片（只存在這台瀏覽器的 IndexedDB，不上傳、不傳給 AI）
2. 在「提示詞」輸入商品資訊與想要的感覺，AI（`/api/ai` 的 `video_plan` 任務，只送文字）設計風格、5–6 個分鏡、文案、購買引導與 5 個 Reels 推薦標註關鍵字；所有內容都可修改
3. 選用：在畫面上框出價格、日期、促銷吊牌、別家商品等，輸出時全程模糊
4. 關鍵畫面檢查：自動偵測文字重疊、超出範圍與疑似金額／日期／療效用語，確認後才能輸出
5. 瀏覽器用 Canvas 即時算圖並錄製（MediaRecorder），Chrome／Edge 輸出 1080×1920 MP4；30 種風格（氣象播報、迷因、電影預告、新聞快報、料理節目、像素遊戲、美式漫畫、時尚雜誌、拍立得、聊天訊息、舞台聚光等）的字幕、圖示與特效全部程式繪製，配樂與音效用 WebAudio 即時合成
6. 交付說明：風格原因、分鏡劇情、遮蔽項目、文案依據、Reels 關鍵字與需要確認的地方

注意事項：
- 影片分鏡使用專用的模型順序（預設 `gemini-2.5-flash` 起），每個模型最多等 12 秒、卡住就換下一個；Google 忙碌時前端會自動重試最多 4 次
- 輸出是即時錄製，影片多長就要錄多久，錄製中請停留在該分頁；每次開啟頁面第一次輸出 MP4 會先暖機約 4 秒
- 專案資料存在瀏覽器 localStorage（`sp_vproj`），不會雲端同步

## 部署

1. 把此資料夾推到 Git 倉庫，在 Netlify 匯入（build command 留空）。
2. 在 Netlify 後台 → Site configuration → Environment variables 設定：

| 變數 | 必填 | 說明 |
| --- | --- | --- |
| `GEMINI_API_KEY` | 是 | Google AI Studio 金鑰 |
| `GEMINI_MODEL` | 否 | 預設模型；未設定時依序嘗試 `gemini-3-flash` → `gemini-3-flash-preview` → `gemini-flash-latest` |
| `GEMINI_FALLBACK_MODELS` | 否 | 逗號分隔的備用模型清單 |
| `ACCESS_CODE` | 建議 | 存取碼，使用者在設定頁填入後才能用伺服器金鑰 |
| `AI_TIMEOUT_MS` | 否 | 呼叫 Gemini 的總逾時（預設 25000），請配合 Netlify 方案的 Function 逾時上限 |
| `GEMINI_VIDEO_MODEL` | 否 | 影片分鏡優先使用的模型（未設定時依序嘗試 `gemini-2.5-flash` → `gemini-3.5-flash-lite` → `gemini-3.8-flash` → `gemini-flash-latest`） |

3. 在 Google 平台設定 API 用量上限與告警。

## 本機開發

```
npm i -g netlify-cli
netlify dev
```

直接用瀏覽器開 `public/index.html` 也能使用評分、試算、清單、排行，只有 AI 功能需要後端。

## 雲端同步

商品清單、發布狀態、文案與評分設定存在 Netlify Blobs（`/api/data`，免額外設定），電腦與手機打開網站就會自動同步。存取規則與 AI 相同：有設定 `ACCESS_CODE` 時每台裝置需在設定頁填一次存取碼；沒設定則開放使用（知道網址的人都能讀寫）。

## 匯入蝦皮商品

在蝦皮分潤後台用「批量取得商品連結」匯出 CSV（或另存成 Excel .xlsx），到網站「商品」頁選檔匯入即可。

## 待確認（見規劃書第 14 章）

- Netlify 方案的 Function 逾時與請求大小上限（截圖已在前端壓到 1.5 MB 以內）
- 預設使用的 Gemini 模型名稱
