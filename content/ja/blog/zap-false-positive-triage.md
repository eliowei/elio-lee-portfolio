---
title: ZAP の診断レポートの調べ方：誤検知は何で証明するか
description: 脆弱性診断のアラートをどう分類し、根拠を残すか。データフローの追跡、AST 解析、バンドルの比較で判断します。誤検知とそうでないものの比較例と、静的解析ではできないことも記録します。
date: 2026-12-03
category: quality
tags: [Security, ZAP, AST]
readingTime: 7
draft: true
---

仕事で ZAP（Zed Attack Proxy）の脆弱性診断に触れ、フロントエンド関連のアラートの分析と検証を担当しました。データフロー系のアラートは、圧縮・バンドルされた JavaScript を指していることが多く、レポートを見るだけではどの行に問題があるのかがなかなか分かりません。

最初は、レポートを受け取り、リスクレベルに沿って修正し、もう一度スキャンする流れだと思っていました。実際にやってみると、本当に修正が必要なアラートもあれば、書かれていることがそもそも起きないものも、最後まで結論を出せないものもありました。この記事では、その見分け方をまとめます。

## まず答えの種類を決める

「修正する」と「誤検知」の 2 つしかないと、調べきれない項目を誤検知に押し込みがちです。私は次の分類を使っています：

| 判定 | 必要な条件 |
|---|---|
| 要修正 | 問題が存在することを確認した |
| 誤検知 | アラートの内容が起きないことを示す証拠がある |
| 既知の悪用経路なし | 追跡して悪用方法は見つからなかったが、証明は完全ではない |
| 要確認 | 証拠が足りない |
| サードパーティまたは対象外 | レスポンスを返したのがこのシステムではない |

特に区別が大事なのは 2 つ目と 3 つ目です。脆弱性が見つからないことは、脆弱性がないと証明したことではありません。

また、リスクレベルの High は「成立すれば深刻」という意味で、「成立を確認済み」という意味ではありません。

## Source → Data Flow → Sink

データフロー系のアラートでは、4 つのことを確認します。データがどこから来るのか（Source）、途中でどんな処理を通るのか、最後にどの危険な操作に入るのか（Sink）、そして外部のユーザーがそれを制御できるのかです。

たとえば、`localStorage` の内容が `XMLHttpRequest.open` に流れ込んでいる、つまりリクエストの URL が操作される可能性がある、というアラートがあるとします。呼び出しの連なりを追うと、次のようになっていることがあります：

```text
localStorage.getItem(...)        ← Source
        │
        ▼
JSON.parse → exportList
        │
        ▼
submitOrder({ order, exportList })
        │
        ├─ request body ← exportList はここまで
        │
        └─ request URL  ← コード内の定数
                │
                ▼
        xhr.open(method, url)    ← Sink
```

データは確かに送信されますが、URL には関与していません。アラートが示す経路は存在しないので、誤検知と判定します。バックエンドが body の内容を信用してよいという意味ではありません。それはバックエンド側で検証する別の問題です。

ツールが示す Source と Sink に関係があるとも限りません。同じバンドルの中にある、呼び出し関係のない 2 つのコードにすぎないこともあります：

```text
同じバンドル
├─ UI ライブラリ：document.querySelector(...)    ← Source とされた
│        ╳  呼び出しや値の受け渡しが見つからない
└─ 別のコード：setTimeout(...)                   ← Sink とされた
```

つまり、レポートは手がかりであって、データフローは自分で追う必要があります。

## setTimeout：キーワード検索の代わりに AST を使う

`setTimeout` の第 1 引数が文字列だと、ブラウザはそれをコードとして実行します。関数を渡す場合にはこの問題はありません。

圧縮されたバンドルを `setTimeout` で検索すれば場所は分かりますが、何が渡されているのかは分かりません。そこでコードを AST（抽象構文木）に解析し、すべての呼び出しの第 1 引数を確認します。以下は簡略版です：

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
  if (!arg) return '引数なし'
  if (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') return '関数'
  if (arg.type === 'TemplateLiteral' || typeof arg.value === 'string') return '文字列'
  return `要追跡（${arg.type}）`
}

walk(ast, (node) => {
  if (node.type !== 'CallExpression' || !isSetTimeout(node.callee)) return
  const first = node.arguments[0]
  console.log(node.start, classify(first), code.slice(node.start, node.end).slice(0, 60))
})
```

いくつかの書き方で試すと：

| 入力 | 出力 |
|---|---|
| `setTimeout(() => save(), 100)` | 関数 |
| `setTimeout("alert(1)", 100)` | 文字列 |
| `setTimeout(this.refresh.bind(this), 100)` | 要追跡（CallExpression） |
| `setTimeout(code, 100)` | 要追跡（Identifier） |
| `setTimeout("a" + location.hash, 100)` | 要追跡（BinaryExpression） |

大事なのは最後の行です。文字列の連結は、構文木の上では文字列ノードではありません。「文字列がいくつあるか」だけを数えると、いちばん危険な書き方を見落とします。**文字列でないからといって、関数とは限りません**。「要追跡」はすべて定義までさかのぼって確認します。

すべての呼び出しで第 1 引数が関数だという根拠が見つかっても、根拠には強弱があります。関数リテラルがいちばん直接的で、名前の一致や言語仕様からの推論はそれより弱い根拠です。

さらに、アラートがどの `setTimeout` なのかを示していなければ、言えるのは「全体として条件に当てはまる呼び出しは見つからない」までで、1 件ずつ対応づけることはできません。この場合、私は誤検知とはせず、既知の悪用経路なしとします。

## 誤検知とそうでないものの比較

危険そうに見える API は、実際に何を受け取り、何をしているのかを確認します。

### 誤検知：href を設定しているが、リンクではない

Link Manipulation のアラートは、axios が同一オリジンを判定するコードを指していることがあります。簡略化すると次のとおりです：

```js
const link = document.createElement('a')

function resolveURL(url) {
  link.setAttribute('href', url)
  return { protocol: link.protocol, host: link.host }
}
```

この `<a>` は一度もページに挿入されず、クリックもされません。ブラウザの URL 解析を借りているだけです。

### 誤検知：appendChild(script) だが中身は空

core-js は古い環境で `setImmediate` を再現するときに、次のようにします：

```js
html.appendChild(createElement('script')).onreadystatechange = function () {
  html.removeChild(this)
  run(id)
}
```

この script には `src` も中身もありません。DOM にデータは何も書き込まれません。

同じように、`this.data = ...` がリンク属性として扱われることもありますが、実際はオブジェクトにたまたま `data` という名前のフィールドがあるだけです。

私が誤検知と判定する根拠は読んだコードであり、「サードパーティのライブラリだから」ではありません。

### 誤検知とは言えない：location.replace

Open Redirect のアラートが `window.location.replace` を指している場合、遷移先が固定の URL に見え、外部の入力で行き先が決まる経路が見つからなくても、実際に動かしていない実行条件があるなら、既知の悪用経路なしとしか書けません。

もう 1 つは、証拠が対応しないケースです。私は最初に誤検知と判定したことがあります。バンドル内で見つけた `Function()` の呼び出しは、引数が定数でした。後で手作業で見直すと、このコードはアラートが発生したページに対応づけられないと分かり、要確認に変更しました。無害な呼び出しを 1 つ見つけても、アラートが指しているものを見つけたとは限りません。

### 対応が必要：既知の脆弱性があるパッケージ

パッケージのバージョンに関するアラートはデータフローを見ません。まずバージョンが影響範囲に入るか、そして本番のバンドルに含まれているかを確認します。悪用経路が見つからなくても、対応しなくてよいわけではありません。

パッケージがどうやって入ったのかにも注意が必要です。`package.json` に書かれていないパッケージが開発ツールと一緒にインストールされ、ソースコードから直接参照できてしまうことがあります：

```js
import { debounce } from 'lodash'
```

インストールされていれば import できるので、開発ツールの依存関係が本番のバンドルに入ります。`package.json` だけでは見つからないため、lockfile とビルド結果を調べます。

更新した後は、順に確認します：

1. 再ビルドし、影響を受けるバージョンがバンドルに現れないこと。
2. 本番環境にデプロイすること。
3. 再スキャンし、アラートが解消したこと。

そのパッケージを持ち込んだツールを更新すればバージョンの問題は解決しますが、より根本的なのは、直接の依存関係として記載するか、参照をなくすことです。

## アラートが消えても、直ったとは限らない

再スキャンでアドオンを無効にすると、そのアドオンが出したアラートは一覧に出ません。直ったのではなく、スキャンしていないだけです。

そのためアラートが消えたときは、まず確認します。スキャンルールとアドオンは同じか。対象範囲は同じか。途中で遮断されたリクエストはないか。デプロイされたバージョンは本当に変わったか。

## 分析の限界

静的解析が中心の場合、結論には次の限界があります：

- 動的な攻撃検証をしなければ、実行時の挙動は確認できません。
- Source Map がない場合、圧縮コードとソースコードの対応の一部は推論です。
- ローカルでビルドしたバンドルは、本番と比較してはじめて結論が当てはまります。
- 実行時に読み込まれるサードパーティのスクリプトは、バンドルに含まれません。
- 上の AST スクリプトは、別名や `window['set' + 'Timeout']` のように組み立てた名前には対応していません。

根拠の記録には、毎回次の項目を入れます。元のアラート、発生元、Source から Sink までの追跡、検証方法、**検証の限界**、判定、担当部署です。限界は結論と一緒に書いておくことで、後で読む人がどれをそのまま使えるのか分かります。

## 今回学んだこと

- ツールのアラートは手がかりです。判定の根拠はリスクレベルではなく、読めるコードとレスポンスです。
- 「見つからない」と「存在しない」は別の結論です。証拠が足りないときは、無理に答えを出すより「要確認」と書くほうが信頼できます。
- 最初の判断は間違っていることがあります。手作業の見直しで対応しないと分かったら、結論を改めます。
- 分析するバンドルは先に本番と比較します。そうしないと、どれだけ細かく調べても、違うものを見ているかもしれません。
- 今回の分析では AI の支援を使い、ビルド結果の手作業での比較と再スキャンで結果を確認しました。AI の結論も、ツールのアラートと同じく根拠が必要です。
- 脆弱性診断の目的は、アラートをすべて消すことではなく、システムに実際にあるリスクを理解して減らすことです。

診断がサードパーティのリソースを指していたケースは、「脆弱性診断からの警告：なぜ CDN の @latest を使ってはいけないのか」に書いています。

---

本記事の例は、公開ライブラリを簡略化した抜粋または説明用のコードで、判断の方法を示すためのものです。実際のシステムの情報や診断レポートは含みません。

## 参考資料

- [ZAP — Alerts](https://www.zaproxy.org/docs/desktop/start/features/alerts/)
- [ZAP — How do I handle a False Positive?](https://www.zaproxy.org/faq/how-do-i-handle-a-false-positive/)
- [MDN — setTimeout](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout)
- [Acorn](https://github.com/acornjs/acorn)
