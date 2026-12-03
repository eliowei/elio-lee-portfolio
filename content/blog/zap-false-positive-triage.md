---
title: ZAP 弱掃報告怎麼排查：誤報要拿什麼證明
description: 弱掃警示怎麼分類與舉證：用資料流追蹤、AST 分析與打包檔比對判斷警示是否成立。包含誤報與非誤報的對照範例，以及靜態分析做不到的事。
date: 2026-12-03
category: quality
tags: [Security, ZAP, AST]
readingTime: 7
draft: true
---

我在工作中接觸到 ZAP（Zed Attack Proxy）弱點掃描，負責分析和驗證前端相關的警示。其中資料流類的警示，指到的位置常常是打包壓縮後的 JavaScript，光看報告很難知道問題在哪一行。

一開始我以為流程是收到報告、照風險等級修改、再掃一次。實際做下去才發現，有些警示確實要修，有些描述的事情根本沒發生，也有些最後還是無法下結論。這篇整理我分辨它們的方式。

## 先決定有哪些答案

只分「要修」和「誤報」兩種，很容易把查不下去的項目塞進誤報。我用的分類是：

| 判定 | 需要的條件 |
|---|---|
| 需要修正 | 確認問題存在 |
| 誤報 | 有證據證明警示描述的事情不成立 |
| 目前無已知可利用路徑 | 追過了，沒找到利用方式，但證明得不完整 |
| 尚待確認 | 證據不足 |
| 第三方或非本系統 | 回應不是本系統送出的 |

最需要分清楚的是第二和第三種。沒有發現漏洞，不等於證明漏洞不存在。

另外，風險等級 High 說的是「如果成立會很嚴重」，不是「已經確認成立」。

## Source → Data Flow → Sink

資料流類的警示，我會問四件事：資料從哪裡來（Source）、中間經過什麼處理、最後進到哪個敏感操作（Sink），以及外部使用者能不能控制它。

舉例來說，警示指出 `localStorage` 的內容流進了 `XMLHttpRequest.open`，也就是請求網址可能被操控。追完呼叫鏈後可能是這樣：

```text
localStorage.getItem(...)        ← Source
        │
        ▼
JSON.parse → exportList
        │
        ▼
submitOrder({ order, exportList })
        │
        ├─ request body ← exportList 只到這裡
        │
        └─ request URL  ← 程式裡的常數
                │
                ▼
        xhr.open(method, url)    ← Sink
```

資料確實送出去了，但沒有參與網址。警示描述的路徑不存在，所以判定為誤報。這不代表後端可以信任 body 的內容，那是另一件要由後端驗證的事。

工具標示的 Source 和 Sink 也不一定有關係。它們可能只是同一個壓縮檔裡兩段沒有呼叫關係的程式：

```text
同一個打包檔
├─ UI 函式庫：document.querySelector(...)    ← 標成 Source
│        ╳  找不到呼叫或傳值關係
└─ 另一段程式：setTimeout(...)               ← 標成 Sink
```

所以報告給的是線索，資料流要自己追。

## setTimeout：用 AST 取代關鍵字搜尋

`setTimeout` 的第一個參數如果是字串，瀏覽器會把它當程式碼執行。傳函式就沒有這個問題。

壓縮後的打包檔搜尋 `setTimeout` 可以找到位置，卻看不出傳了什麼。所以我把程式解析成 AST（抽象語法樹），逐一檢查每個呼叫的第一個參數。下面是簡化後的版本：

```js
const fs = require('fs')
const acorn = require('acorn')

const code = fs.readFileSync(process.argv[2], 'utf8')
const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module' })

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return
  visit(node)
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach((c) => walk(c, visit))
    else walk(child, visit)
  }
}

const isSetTimeout = (callee) =>
  callee.name === 'setTimeout' || callee.property?.name === 'setTimeout'

function classify(arg) {
  if (!arg) return '沒有參數'
  if (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') return '函式'
  if (arg.type === 'TemplateLiteral' || typeof arg.value === 'string') return '字串'
  return `需追蹤（${arg.type}）`
}

walk(ast, (node) => {
  if (node.type !== 'CallExpression' || !isSetTimeout(node.callee)) return
  const first = node.arguments[0]
  console.log(node.start, classify(first), code.slice(node.start, node.end).slice(0, 60))
})
```

拿幾種寫法測試：

| 輸入 | 輸出 |
|---|---|
| `setTimeout(() => save(), 100)` | 函式 |
| `setTimeout("alert(1)", 100)` | 字串 |
| `setTimeout(this.refresh.bind(this), 100)` | 需追蹤（CallExpression） |
| `setTimeout(code, 100)` | 需追蹤（Identifier） |
| `setTimeout("a" + location.hash, 100)` | 需追蹤（BinaryExpression） |

最後一行是重點：字串相加在語法樹上不是字串節點。如果只數「字串有幾個」，會漏掉最危險的那種寫法。**不是字串，不等於是函式**，「需追蹤」的每一處都要回頭找定義。

就算每一處都找到第一個參數是函式的依據，依據也有強弱：函式字面值最直接，名稱比對或語言規範推論弱一些。

如果警示又沒有指出是哪一個 `setTimeout`，只能說「整體找不到符合條件的呼叫」，無法逐筆對應。這種情況我不判誤報，而是列為目前無已知可利用路徑。

## 誤報與非誤報的對照

看起來危險的 API，要看它實際拿到什麼、做了什麼。

### 誤報：設定 href，但不是連結

Link Manipulation 警示可能指到 axios 判斷同源用的程式，簡化後如下：

```js
const link = document.createElement('a')

function resolveURL(url) {
  link.setAttribute('href', url)
  return { protocol: link.protocol, host: link.host }
}
```

這個 `<a>` 從頭到尾沒有插入頁面，也不會被點擊，只是借用瀏覽器解析網址。

### 誤報：appendChild(script)，但是空的

core-js 在舊環境模擬 `setImmediate` 時會這樣做：

```js
html.appendChild(createElement('script')).onreadystatechange = function () {
  html.removeChild(this)
  run(id)
}
```

這個 script 沒有 `src`，也沒有內容。沒有任何資料被寫進 DOM。

類似的還有 `this.data = ...` 被當成連結屬性，實際上只是物件上剛好叫 `data` 的欄位。

我判誤報的依據是讀到的程式碼，而不是「它來自第三方函式庫」。

### 不能判誤報：location.replace

Open Redirect 警示指到 `window.location.replace` 時，即使目標看起來是固定網址、找不到由外部輸入決定目的地的路徑，只要某些執行條件沒有實際跑過，就只能寫目前無已知可利用路徑。

另一種情況是證據對不上。我曾一開始判為誤報：打包檔裡找到的 `Function()` 呼叫，參數是常數。後來人工複查時發現，這段程式無法對應到警示發生的頁面，於是改列尚待確認。找到一個無害的呼叫，不代表找到警示指的那一個。

### 需要處理：有已知弱點的套件

套件版本類的警示不看資料流，先確認版本是否落在受影響範圍，以及它有沒有進到正式打包檔。沒有找到利用路徑，不代表可以不處理。

要留意套件是怎麼進來的。`package.json` 沒有列的套件，可能由開發工具順帶安裝，而原始碼照樣可以直接引用：

```js
import { debounce } from 'lodash'
```

安裝得到，就 import 得到，於是開發工具的依賴進了正式打包檔。只看 `package.json` 會找不到它，要查 lockfile 和打包結果。

更新之後依序確認：

1. 重新建置，打包檔裡不再出現受影響的版本。
2. 部署到正式環境。
3. 複掃，確認警示結束。

升級帶它進來的工具能解決版本問題，但比較徹底的做法是把它列為正式依賴，或移除這個引用。

## 警示消失，不代表修好了

複掃時如果停用了某個外掛，由它產生的警示就不會列出。那不是修好了，是沒有掃。

所以看到警示消失，我會先確認：掃描規則和外掛一樣嗎？範圍一樣嗎？請求有沒有被中途擋下？部署的版本真的換了嗎？

## 分析限制

以靜態分析為主時，結論有這些邊界：

- 沒有做動態攻擊驗證，就無法確認執行期行為。
- 沒有 Source Map 時，壓縮碼和原始碼的對應有一部分是推論。
- 本機建置的打包檔要和正式環境比對過，結論才適用。
- 執行期才載入的第三方腳本不在打包檔裡。
- 上面的 AST 腳本不處理別名，也不處理 `window['set' + 'Timeout']` 這類組出來的名稱。

佐證紀錄每一項固定包含：原始警示、來源位置、Source 到 Sink 的追蹤、驗證方式、**驗證限制**、判定與負責單位。限制要跟結論寫在一起，之後的人才知道哪些可以直接採用。

## 這次學到的事

- 工具的警示是線索。判定要靠讀得到的程式碼和回應內容，不是風險等級。
- 「沒找到」和「不存在」是兩種結論。證據不夠時寫「尚待確認」，比硬給一個答案可靠。
- 一開始的判斷可能是錯的。人工複查發現對不上時，就改掉結論。
- 分析的打包檔要先和正式環境比對，否則查得再細也可能查錯對象。
- 這次有使用 AI 輔助分析，我用打包後的人工比對和複掃確認結果。AI 給的結論和工具的警示一樣，都需要證據。
- 弱掃的目的不是讓警示全部消失，而是理解並降低系統實際存在的風險。

弱掃指到第三方資源的情況，我另外寫在《弱點掃描的提醒：為什麼不要用 CDN 的 @latest》。

---

本文範例為公開函式庫的簡化片段或示意程式，用來說明判斷方式，不包含任何實際系統資訊與掃描報告。

## 參考資料

- [ZAP — Alerts](https://www.zaproxy.org/docs/desktop/start/features/alerts/)
- [ZAP — How do I handle a False Positive?](https://www.zaproxy.org/faq/how-do-i-handle-a-false-positive/)
- [MDN — setTimeout](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout)
- [Acorn](https://github.com/acornjs/acorn)
