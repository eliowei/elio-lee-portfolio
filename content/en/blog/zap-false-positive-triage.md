---
title: 'Triaging a ZAP Scan Report: What It Takes to Prove a False Positive'
description: How to classify scan alerts and back up each verdict, using data-flow tracing, AST analysis, and bundle comparison. With examples of false positives and findings that aren't, and what static analysis can't do.
date: 2026-12-03
category: quality
tags: [Security, ZAP, AST]
readingTime: 7
draft: true
---

At work I came across ZAP (Zed Attack Proxy) vulnerability scanning, and was responsible for analysing and verifying the frontend alerts. The data-flow alerts often point into minified, bundled JavaScript, where the report alone hardly tells you which line is the problem.

At first I thought the process was to receive the report, fix things by risk level, and scan again. Once I started, I found that some alerts really did need fixing, some described something that never happens, and some I still couldn't settle. This note covers how I tell them apart.

## Decide on the possible answers first

With only "fix it" and "false positive", it's easy to push anything you can't finish investigating into "false positive". These are the categories I use:

| Verdict | What it requires |
|---|---|
| Needs fixing | The problem is confirmed to exist |
| False positive | Evidence shows that what the alert describes doesn't happen |
| No known exploitable path | Traced, no way to exploit it found, but the proof is incomplete |
| To be confirmed | Not enough evidence |
| Third party or outside this system | The response wasn't sent by this system |

The second and third are the ones that matter most to keep apart. Not finding a vulnerability is not the same as proving there isn't one.

Also, a risk level of High means "serious if it holds", not "confirmed".

## Source → Data Flow → Sink

For data-flow alerts I ask four questions: where the data comes from (source), what happens to it on the way, which sensitive operation it ends up in (sink), and whether an outside user can control it.

Say an alert reports that the contents of `localStorage` flow into `XMLHttpRequest.open`, meaning the request URL could be manipulated. After following the call chain, it might look like this:

```text
localStorage.getItem(...)        ← Source
        │
        ▼
JSON.parse → exportList
        │
        ▼
submitOrder({ order, exportList })
        │
        ├─ request body ← exportList only goes here
        │
        └─ request URL  ← a constant in the code
                │
                ▼
        xhr.open(method, url)    ← Sink
```

The data is sent, but it plays no part in the URL. The path the alert describes doesn't exist, so it's a false positive. That doesn't mean the backend can trust the body; that's a separate thing for the backend to validate.

The source and sink a tool reports aren't necessarily related either. They may just be two pieces of code in the same bundle with no call between them:

```text
The same bundle
├─ UI library: document.querySelector(...)    ← marked as Source
│        ╳  no call or value passing found
└─ Other code: setTimeout(...)                ← marked as Sink
```

So the report gives you leads; you have to trace the data flow yourself.

## setTimeout: an AST instead of keyword search

If the first argument of `setTimeout` is a string, the browser runs it as code. Passing a function doesn't have this problem.

Searching a minified bundle for `setTimeout` finds the locations, but doesn't show what is passed in. So I parse the code into an AST (abstract syntax tree) and check the first argument of every call. Here is a simplified version:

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
  if (!arg) return 'no argument'
  if (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') return 'function'
  if (arg.type === 'TemplateLiteral' || typeof arg.value === 'string') return 'string'
  return `needs tracing (${arg.type})`
}

walk(ast, (node) => {
  if (node.type !== 'CallExpression' || !isSetTimeout(node.callee)) return
  const first = node.arguments[0]
  console.log(node.start, classify(first), code.slice(node.start, node.end).slice(0, 60))
})
```

Testing a few forms:

| Input | Output |
|---|---|
| `setTimeout(() => save(), 100)` | function |
| `setTimeout("alert(1)", 100)` | string |
| `setTimeout(this.refresh.bind(this), 100)` | needs tracing (CallExpression) |
| `setTimeout(code, 100)` | needs tracing (Identifier) |
| `setTimeout("a" + location.hash, 100)` | needs tracing (BinaryExpression) |

The last row is the point: string concatenation isn't a string node in the syntax tree. If you only count "how many strings", you miss the most dangerous form. **Not a string doesn't mean it's a function**; every "needs tracing" case has to be followed back to its definition.

Even when every call has some basis for saying the first argument is a function, that basis varies in strength: a function literal is the most direct, while name matching or inference from the language specification is weaker.

And if the alert doesn't say which `setTimeout` it means, all you can say is "no call meeting the condition was found anywhere"; you can't match it one to one. In that case I don't call it a false positive, but record it as no known exploitable path.

## False positives and findings that aren't

With an API that looks dangerous, look at what it actually receives and what it does.

### False positive: href is set, but it isn't a link

A Link Manipulation alert may point at the code axios uses to check for same origin. Simplified:

```js
const link = document.createElement('a')

function resolveURL(url) {
  link.setAttribute('href', url)
  return { protocol: link.protocol, host: link.host }
}
```

This `<a>` is never inserted into the page and never clicked. It only borrows the browser's URL parsing.

### False positive: appendChild(script), but it's empty

This is what core-js does to emulate `setImmediate` in old environments:

```js
html.appendChild(createElement('script')).onreadystatechange = function () {
  html.removeChild(this)
  run(id)
}
```

This script has no `src` and no content. No data is written into the DOM.

Similarly, `this.data = ...` can be reported as a link attribute, when it's just a field on an object that happens to be called `data`.

I base a false-positive verdict on the code I've read, not on "it comes from a third-party library".

### Not a false positive: location.replace

When an Open Redirect alert points at `window.location.replace`, even if the target looks like a fixed URL and no path lets outside input decide the destination, as long as some execution conditions haven't actually been run, all I can write is no known exploitable path.

The other case is evidence that doesn't match. I once judged an alert a false positive at first: the `Function()` call found in the bundle took a constant argument. A later manual review showed that this code couldn't be matched to the page where the alert occurred, so I changed it to to be confirmed. Finding a harmless call doesn't mean you've found the one the alert is about.

### Needs handling: packages with known vulnerabilities

Package version alerts aren't about data flow. First confirm whether the version is in the affected range, and whether it made it into the production bundle. Finding no exploit path doesn't mean it can be left alone.

Pay attention to how the package got in. A package not listed in `package.json` may be installed along with a development tool, and the source code can still import it directly:

```js
import { debounce } from 'lodash'
```

If it gets installed, it can be imported, and so a development tool's dependency ends up in the production bundle. Looking only at `package.json` won't find it; check the lockfile and the build output.

After updating, confirm in order:

1. Rebuild, and the affected version no longer appears in the bundle.
2. Deploy to production.
3. Rescan, and confirm the alert is closed.

Upgrading the tool that brought it in solves the version problem, but the more thorough fix is to list it as a direct dependency, or remove the import.

## An alert disappearing doesn't mean it's fixed

If an add-on is disabled for a rescan, the alerts it produced won't be listed. That isn't fixed; it wasn't scanned.

So when an alert disappears, I first check: are the scan rules and add-ons the same? Is the scope the same? Were any requests blocked along the way? Has the deployed version really changed?

## Limits of the analysis

When the work is mainly static analysis, the conclusions have these boundaries:

- Without dynamic attack testing, runtime behaviour can't be confirmed.
- Without source maps, part of the mapping between minified and source code is inference.
- A locally built bundle has to be compared with production before conclusions apply.
- Third-party scripts loaded at runtime aren't in the bundle.
- The AST script above doesn't handle aliases, or assembled names such as `window['set' + 'Timeout']`.

Each entry in my evidence record always includes: the original alert, the source location, the trace from source to sink, the verification method, **the limits of the verification**, the verdict, and who is responsible. The limits belong next to the conclusion, so whoever comes later knows which ones can be used as they are.

## What I learned

- A tool's alert is a lead. The verdict rests on code and responses you can read, not on the risk level.
- "Not found" and "doesn't exist" are two different conclusions. When the evidence isn't enough, writing "to be confirmed" is more reliable than forcing an answer.
- The first judgement can be wrong. When a manual review shows it doesn't match, change the conclusion.
- Compare the bundle you analyse with production first, or however carefully you investigate, you may be looking at the wrong thing.
- I used AI assistance for this analysis, and confirmed the results through manual comparison of the build output and rescanning. Conclusions from AI need evidence just like alerts from a tool.
- The point of a vulnerability scan isn't to make every alert disappear, but to understand and reduce the risks that actually exist in the system.

For a case where a scan pointed at third-party resources, see "A Vulnerability Scan's Warning: Why Not to Use @latest from a CDN".

---

The examples here are simplified excerpts from public libraries or illustrative code, used to explain how to judge alerts. They contain no real system information or scan reports.

## References

- [ZAP — Alerts](https://www.zaproxy.org/docs/desktop/start/features/alerts/)
- [ZAP — How do I handle a False Positive?](https://www.zaproxy.org/faq/how-do-i-handle-a-false-positive/)
- [MDN — setTimeout](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout)
- [Acorn](https://github.com/acornjs/acorn)
