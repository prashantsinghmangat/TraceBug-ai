"use strict";
var TraceBugReplay = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/replay/worker.ts
  var worker_exports = {};
  __export(worker_exports, {
    CHECK_TIMEOUT_MS: () => CHECK_TIMEOUT_MS,
    STEP_TIMEOUT_MS: () => STEP_TIMEOUT_MS,
    otherExtensionFrameGuard: () => otherExtensionFrameGuard,
    runTest: () => runTest
  });

  // src/locator.ts
  function resolveTarget(loc, doc, structural = false) {
    const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
    const first = (s) => norm((s || "").trim().split("\n")[0]).slice(0, 60);
    const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const one = (sel) => {
      try {
        return doc.querySelector(sel);
      } catch (e) {
        return null;
      }
    };
    const visible = (el) => {
      var _a;
      const r = (_a = el.getBoundingClientRect) == null ? void 0 : _a.call(el);
      return !r || r.width > 0 || r.height > 0 || el.offsetParent !== null;
    };
    const pick = (els) => els.find(visible) || els[0] || null;
    if (loc.testId) {
      const el = one(`[data-testid="${esc(loc.testId)}"]`) || one(`[data-test-id="${esc(loc.testId)}"]`) || one(`[data-test="${esc(loc.testId)}"]`);
      if (el) return el;
    }
    if (loc.id) {
      const el = doc.getElementById(loc.id);
      if (el) return el;
    }
    if (loc.ariaLabel) {
      const want = norm(loc.ariaLabel);
      const el = pick(Array.from(doc.querySelectorAll("[aria-label]")).filter((e) => norm(e.getAttribute("aria-label")) === want));
      if (el) return el;
    }
    if (loc.name && /^(input|textarea|select)$/.test(loc.tag || "input")) {
      const el = pick(Array.from(doc.querySelectorAll(`[name="${esc(loc.name)}"]`)));
      if (el) return el;
    }
    const text = first(loc.text);
    const role = loc.role || (loc.tag === "button" ? "button" : loc.tag === "a" ? "link" : "");
    if (!structural && role && text) {
      const sel = role === "button" ? 'button, [role="button"], input[type="submit"], input[type="button"]' : role === "link" ? 'a[href], [role="link"]' : `[role="${esc(role)}"]`;
      const el = pick(Array.from(doc.querySelectorAll(sel)).filter((e) => {
        const t = first(e.innerText || e.textContent || e.value);
        return t === text || t.startsWith(text);
      }));
      if (el) return el;
    }
    const all = (sel) => {
      try {
        return Array.from(doc.querySelectorAll(sel));
      } catch (e) {
        return [];
      }
    };
    if (loc.selector) {
      const els = all(loc.selector);
      const worded = text && els.length > 1 ? els.filter((e) => first(e.innerText || e.textContent) === text) : [];
      const el = pick(worded.length ? worded : els);
      if (el) return el;
      const made = (id) => /^(:r[0-9a-z]*:|ember\d+|highcharts-|radix-|headlessui-|mui-\d)/i.test(id) || /\d{4,}/.test(id) || id.split(/[-_:.]/).some((seg) => seg.length >= 5 && /[a-z]\d+[a-z]|\d[a-z]+\d/i.test(seg));
      let changed = false;
      const loose = loc.selector.replace(/#((?:\\.|[\w-])+)/g, (m, raw) => {
        const id = raw.replace(/\\(.)/g, "$1");
        if (!made(id)) return m;
        changed = true;
        const segs = id.split("-");
        const head = [];
        for (const s of segs) {
          if (/^[a-z]+$/i.test(s)) head.push(s);
          else break;
        }
        const tail = segs.length > 1 && /^\d{1,3}$/.test(segs[segs.length - 1]) ? segs[segs.length - 1] : "";
        const parts = (head.length ? `[id^="${esc(head.join("-") + "-")}"]` : "") + (tail ? `[id$="-${tail}"]` : "");
        return parts || "*";
      });
      if (changed) {
        const el2 = pick(all(loose));
        if (el2) return el2;
      }
      const base = changed ? loose : loc.selector;
      if (/:nth-of-type\(\d+\)/.test(base)) {
        const parts = base.split(/\s*>\s*/);
        const lastKept = parts.map((p, i) => i === parts.length - 1 ? p : p.replace(/:nth-of-type\(\d+\)/g, "")).join(" > ");
        const none = base.replace(/:nth-of-type\(\d+\)/g, "");
        for (const sel of [lastKept, none]) {
          let found = all(sel).filter(visible);
          if (text) found = found.filter((e) => first(e.innerText || e.textContent) === text);
          if (found.length === 1) return found[0];
        }
      }
    }
    if (loc.name) {
      const el = pick(Array.from(doc.querySelectorAll(`[name="${esc(loc.name)}"]`)));
      if (el) return el;
    }
    if (text && !structural) {
      const tag = loc.tag && /^[a-z][a-z0-9-]*$/i.test(loc.tag) ? loc.tag : "*";
      const matches = Array.from(doc.querySelectorAll(tag)).filter((e) => first(e.innerText || e.textContent) === text);
      const inner = matches.filter((e) => !matches.some((o) => o !== e && e.contains(o)));
      const el = pick(inner);
      if (el) return el;
    }
    return null;
  }

  // src/replay/page-fns.ts
  function probe(resolve, loc, structural, at) {
    const el = resolve(loc, document, structural);
    if (!el) return { found: false };
    try {
      el.scrollIntoView({ block: "center", inline: "center" });
    } catch (e) {
    }
    let r = el.getBoundingClientRect();
    if (at && r.height > innerHeight && typeof scrollBy === "function") {
      try {
        scrollBy(0, r.top + Math.min(at.y, r.height - 1) - innerHeight / 2);
        r = el.getBoundingClientRect();
      } catch (e) {
      }
    }
    const st = getComputedStyle(el);
    const hiddenWhy = !(r.width > 0 && r.height > 0) ? `${Math.round(r.width)}\xD7${Math.round(r.height)}` : st.display === "none" ? "display: none" : st.visibility === "hidden" ? "visibility: hidden" : Number(st.opacity || "1") <= 0 ? "opacity: 0" : "";
    const visible = !hiddenWhy;
    const inside = (v, size) => Math.max(1, Math.min(size - 1, v));
    const x = at ? r.left + inside(at.x, r.width) : r.left + r.width / 2;
    const y = at ? r.top + inside(at.y, r.height) : r.top + r.height / 2;
    const top = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
    const labels = el.labels;
    const hit = !!top && (top === el || el.contains(top) || !!labels && Array.from(labels).some((l) => l === top || l.contains(top)));
    const describe = (n) => n ? n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") : "";
    return {
      found: true,
      x,
      y,
      visible,
      hit,
      ...hiddenWhy ? { hiddenWhy } : {},
      cover: hit ? "" : describe(top),
      disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
      checked: typeof el.checked === "boolean" ? el.checked : void 0
    };
  }
  function focusField(resolve, loc) {
    const el = resolve(loc, document, false);
    if (!el) return { ok: false, hadText: false };
    el.focus();
    const input = el;
    if (typeof input.select === "function" && "value" in input) {
      input.select();
      return { ok: true, hadText: String(input.value || "").length > 0 };
    }
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel == null ? void 0 : sel.removeAllRanges();
      sel == null ? void 0 : sel.addRange(range);
      return { ok: true, hadText: (el.textContent || "").length > 0 };
    }
    return { ok: true, hadText: false };
  }
  function fieldValue(resolve, loc) {
    const el = resolve(loc, document, false);
    if (!el) return null;
    return "value" in el ? String(el.value) : el.innerText || "";
  }
  function chooseOption(resolve, loc, label) {
    const el = resolve(loc, document, false);
    if (!el || !el.options) return { ok: false };
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const opts = Array.from(el.options);
    const opt = opts.find((o) => norm(o.text) === norm(label)) || opts.find((o) => norm(o.text).startsWith(norm(label)));
    if (!opt) return { ok: false, options: opts.map((o) => norm(o.text)).slice(0, 20) };
    el.focus();
    el.value = opt.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }
  function toggleBox(resolve, loc) {
    const el = resolve(loc, document, false);
    if (!el) return false;
    el.click();
    return true;
  }
  function checkElement(resolve, loc, kind, expected) {
    const el = resolve(loc, document, true);
    if (!el) return { found: false, ok: false, actual: "" };
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const text = norm(el.innerText || el.textContent || "");
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const visible = r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    switch (kind) {
      case "contains":
        return { found: true, ok: text.includes(norm(expected)), actual: text.slice(0, 300) };
      case "text":
        return { found: true, ok: text === norm(expected), actual: text.slice(0, 300) };
      case "value": {
        const v = "value" in el ? String(el.value) : text;
        return { found: true, ok: v === expected, actual: v.slice(0, 300) };
      }
      default:
        return { found: true, ok: visible, actual: visible ? "visible" : "hidden" };
    }
  }

  // src/replay/engine.ts
  function otherExtensionFrameGuard(ownOrigin) {
    return `(() => {
  const own = ${JSON.stringify(ownOrigin.toLowerCase().replace(/\/$/, "") + "/")};
  const bad = (f) => {
    if (!f || (f.tagName !== "IFRAME" && f.tagName !== "FRAME")) return false;
    const s = (f.getAttribute("src") || "").trim().toLowerCase();
    return (s.startsWith("chrome-extension:") || s.startsWith("moz-extension:")) && !s.startsWith(own);
  };
  const sweep = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (bad(n)) { n.remove(); return; }
    if (n.querySelectorAll) n.querySelectorAll("iframe,frame").forEach((f) => { if (bad(f)) f.remove(); });
  };
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === "attributes") { if (bad(m.target)) m.target.remove(); continue; }
      m.addedNodes.forEach(sweep);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
  sweep(document.documentElement);
})();`;
  }
  var STEP_TIMEOUT_MS = 1e4;
  var CHECK_TIMEOUT_MS = 5e3;
  var LOAD_TIMEOUT_MS = 15e3;
  var QUIET_MS = 500;
  var QUIET_CAP_MS = 5e3;
  var MAX_LIST = 20;
  var StepFailure = class extends Error {
    constructor(message, expected, actual) {
      super(message);
      this.expected = expected;
      this.actual = actual;
    }
  };
  var Stopped = class extends Error {
  };
  function pageCall(fn, ...args) {
    return `(${fn.toString()})(${resolveTarget.toString()}, ${args.map((a) => JSON.stringify(a === void 0 ? null : a)).join(", ")})`;
  }
  async function runTest(test, cdp, opts) {
    var _a, _b, _c, _d, _e, _f;
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = opts.now || (() => Date.now());
    const stepTimeout = (_a = opts.stepTimeoutMs) != null ? _a : STEP_TIMEOUT_MS;
    const checkTimeout = (_b = opts.checkTimeoutMs) != null ? _b : CHECK_TIMEOUT_MS;
    const startedAt = now();
    const consoleErrors = [];
    const failedRequests = [];
    const methods = /* @__PURE__ */ new Map();
    const urls = /* @__PURE__ */ new Map();
    const inflight = /* @__PURE__ */ new Set();
    let lastNetAt = now();
    let mainFrame = "";
    let loading = false;
    const push = (list, s) => {
      if (list.length < MAX_LIST && s) list.push(s.slice(0, 500));
    };
    const off = cdp.onEvent((method, p) => {
      var _a2, _b2, _c2, _d2, _e2, _f2;
      switch (method) {
        case "Network.requestWillBeSent":
          if (p.type === "WebSocket" || p.type === "EventSource") return;
          inflight.add(p.requestId);
          methods.set(p.requestId, ((_a2 = p.request) == null ? void 0 : _a2.method) || "GET");
          urls.set(p.requestId, ((_b2 = p.request) == null ? void 0 : _b2.url) || "");
          lastNetAt = now();
          break;
        case "Network.responseReceived":
          if (((_c2 = p.response) == null ? void 0 : _c2.status) >= 400) push(failedRequests, `${methods.get(p.requestId) || "GET"} ${p.response.url} \u2192 ${p.response.status}`);
          break;
        case "Network.loadingFinished":
          inflight.delete(p.requestId);
          lastNetAt = now();
          break;
        case "Network.loadingFailed":
          inflight.delete(p.requestId);
          lastNetAt = now();
          if (!p.canceled) push(failedRequests, `${methods.get(p.requestId) || "GET"} ${urls.get(p.requestId) || ""} \u2192 ${p.errorText || "FAILED"}`);
          break;
        case "Runtime.exceptionThrown": {
          const d = p.exceptionDetails || {};
          push(consoleErrors, String(((_d2 = d.exception) == null ? void 0 : _d2.description) || ((_e2 = d.exception) == null ? void 0 : _e2.value) || d.text || "Uncaught error").split("\n")[0]);
          break;
        }
        case "Runtime.consoleAPICalled":
          if (p.type === "error" || p.type === "assert") {
            push(consoleErrors, (p.args || []).map((a) => {
              var _a3, _b3;
              return (_b3 = (_a3 = a.value) != null ? _a3 : a.description) != null ? _b3 : "";
            }).join(" "));
          }
          break;
        case "Page.frameStartedLoading":
          if (!mainFrame || p.frameId === mainFrame) loading = true;
          break;
        case "Page.frameNavigated":
          if (!((_f2 = p.frame) == null ? void 0 : _f2.parentId)) {
            mainFrame = p.frame.id;
            inflight.clear();
          }
          break;
        case "Page.loadEventFired":
        case "Page.frameStoppedLoading":
          if (method === "Page.loadEventFired" || p.frameId === mainFrame) loading = false;
          break;
      }
    });
    const stopCheck = () => {
      if (opts.shouldStop()) throw new Stopped("stopped");
    };
    const evaluate = async (expression) => {
      var _a2, _b2;
      const r = await cdp.send(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: false }
      );
      if (r.exceptionDetails) throw new Error(((_a2 = r.exceptionDetails.exception) == null ? void 0 : _a2.description) || r.exceptionDetails.text || "Page script failed");
      return (_b2 = r.result) == null ? void 0 : _b2.value;
    };
    const settle = async () => {
      await sleep(120);
      const t0 = now();
      while (loading && now() - t0 < LOAD_TIMEOUT_MS) {
        stopCheck();
        await sleep(100);
      }
      const q0 = now();
      while (now() - q0 < QUIET_CAP_MS) {
        stopCheck();
        if (inflight.size === 0 && now() - lastNetAt >= QUIET_MS) break;
        await sleep(100);
      }
    };
    const click = async (x, y) => {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    };
    const waitFor = async (step, needHit) => {
      const t0 = now();
      let last = { found: false };
      while (now() - t0 < stepTimeout) {
        stopCheck();
        last = await evaluate(pageCall(probe, step.target, false, step.kind === "click" ? step.at : null)) || { found: false };
        if (last.found && last.visible && !last.disabled && (!needHit || last.hit)) return last;
        await sleep(200);
      }
      if (!last.found) throw new StepFailure("The element wasn't found on the page.", "the element is on the page", "not found");
      if (!last.visible) throw new StepFailure(`The element is on the page but hidden${last.hiddenWhy ? ` (${last.hiddenWhy})` : ""}.`, "visible", last.hiddenWhy ? `hidden: ${last.hiddenWhy}` : "hidden");
      if (last.disabled) throw new StepFailure("The element is disabled.", "enabled", "disabled");
      throw new StepFailure(`The element is covered by another element${last.cover ? ` (${last.cover})` : ""}.`, "nothing on top of it", last.cover || "covered");
    };
    const checkOrigin = async () => {
      const at = await evaluate("location.origin");
      if (at && at !== test.origin) throw new StepFailure(`The page left ${test.origin}.`, test.origin, at);
    };
    const runStep = async (step, i) => {
      var _a2, _b2, _c2, _d2;
      switch (step.kind) {
        case "navigate":
          await cdp.send("Page.navigate", { url: step.url });
          loading = true;
          await settle();
          return;
        case "wait_url": {
          const t0 = now();
          let path = "";
          while (now() - t0 < stepTimeout) {
            stopCheck();
            path = await evaluate("location.pathname");
            if (path === step.url) return;
            await sleep(200);
          }
          throw new StepFailure(`The page didn't reach ${step.url}.`, step.url, path);
        }
        case "click": {
          const p = await waitFor(step, true);
          await click(p.x, p.y);
          await settle();
          return;
        }
        case "check":
        case "uncheck": {
          const want = step.kind === "check";
          const p = await waitFor(step, false);
          if (p.checked === want) return;
          if (p.hit) await click(p.x, p.y);
          else await evaluate(pageCall(toggleBox, step.target));
          await settle();
          const after = await evaluate(pageCall(probe, step.target, false));
          if ((after == null ? void 0 : after.checked) !== void 0 && after.checked !== want) {
            throw new StepFailure(`The box didn't become ${want ? "checked" : "unchecked"}.`, want ? "checked" : "unchecked", after.checked ? "checked" : "unchecked");
          }
          return;
        }
        case "type": {
          const value = step.askAtRun ? opts.values[i] : (_a2 = step.value) != null ? _a2 : "";
          if (value === void 0) throw new StepFailure("No value was given for this step.", "a value", "none");
          await waitFor(step, false);
          const f = await evaluate(pageCall(focusField, step.target));
          if (!(f == null ? void 0 : f.ok)) throw new StepFailure("The field wasn't found on the page.", "the field is on the page", "not found");
          if (f.hadText) {
            await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
            await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
          }
          if (value) await cdp.send("Input.insertText", { text: value });
          await settle();
          const got = await evaluate(pageCall(fieldValue, step.target));
          if (value && got === "") throw new StepFailure("The typed text didn't stay in the field.", step.askAtRun ? "(asked value)" : value, "");
          return;
        }
        case "select": {
          const value = step.askAtRun ? opts.values[i] : (_b2 = step.value) != null ? _b2 : "";
          if (value === void 0) throw new StepFailure("No value was given for this step.", "a value", "none");
          await waitFor(step, false);
          const r = await evaluate(pageCall(chooseOption, step.target, value));
          if (!(r == null ? void 0 : r.ok)) throw new StepFailure("That option isn't in the list.", value, ((r == null ? void 0 : r.options) || []).join(", ") || "no options");
          await settle();
          return;
        }
        case "assert": {
          const kind = ((_c2 = step.assert) == null ? void 0 : _c2.kind) || "visible";
          const expected = ((_d2 = step.assert) == null ? void 0 : _d2.expected) || "";
          const t0 = now();
          let last = { found: false, ok: false, actual: "" };
          while (now() - t0 < checkTimeout) {
            stopCheck();
            last = await evaluate(pageCall(checkElement, step.target, kind, expected)) || last;
            if (last.ok) return;
            await sleep(200);
          }
          const want = kind === "contains" ? `contains "${expected}"` : kind === "text" ? `is "${expected}"` : kind === "value" ? `value is "${expected}"` : "visible";
          if (!last.found) throw new StepFailure("The element to check wasn't found.", want, "not found");
          throw new StepFailure("The check didn't hold.", want, last.actual);
        }
      }
    };
    let current = -1;
    const done = (r) => {
      off();
      return { ...r, startedAt, durationMs: now() - startedAt, consoleErrors, failedRequests };
    };
    try {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Network.enable");
      if (opts.ownOrigin) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: otherExtensionFrameGuard(opts.ownOrigin) });
      try {
        const tree = await cdp.send("Page.getFrameTree");
        mainFrame = ((_d = (_c = tree == null ? void 0 : tree.frameTree) == null ? void 0 : _c.frame) == null ? void 0 : _d.id) || "";
      } catch (e) {
      }
      (_e = opts.onProgress) == null ? void 0 : _e.call(opts, { index: -1, total: test.steps.length, label: `Opening ${test.startUrl}` });
      await cdp.send("Page.navigate", { url: test.startUrl });
      loading = true;
      await settle();
      for (let i = 0; i < test.steps.length; i++) {
        current = i;
        stopCheck();
        const step = test.steps[i];
        (_f = opts.onProgress) == null ? void 0 : _f.call(opts, { index: i, total: test.steps.length, label: step.label });
        if (step.kind !== "navigate") await checkOrigin();
        await runStep(step, i);
      }
      current = -1;
      await settle();
      if (test.failure) {
        const list = test.failure.kind === "network" ? failedRequests : consoleErrors;
        const again = list.find((s) => s.includes(test.failure.needle));
        if (again) {
          return done({ result: "failed", message: "The bug this test was recorded on happened again.", expected: `no ${test.failure.display}`, actual: again });
        }
      }
      return done({ result: "passed" });
    } catch (e) {
      if (e instanceof Stopped) return done({ result: "stopped", ...current >= 0 ? { failedStep: current } : {}, message: "Stopped before the end." });
      if (e instanceof StepFailure) {
        return done({ result: "failed", failedStep: current >= 0 ? current : void 0, message: e.message, expected: e.expected, actual: e.actual });
      }
      return done({ result: "error", ...current >= 0 ? { failedStep: current } : {}, message: String((e == null ? void 0 : e.message) || e).slice(0, 300) });
    }
  }
  return __toCommonJS(worker_exports);
})();
