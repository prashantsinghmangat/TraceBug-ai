// TraceBug early capture, option B gate — hand-written, no build step (ADR 005).
//
// Where the user already granted access to a captured site, the worker registers
// early-capture.js at document_start for that site (MAIN world) so errors from
// the very first inline <script> are buffered too. A registration covers every
// tab on that site, but TraceBug may only run in the tab being captured. This
// isolated-world script asks the worker whether this tab is that tab; if not,
// it tells the stub to switch off and drop what it buffered. The buffer never
// left the page either way.
(() => {
  try {
    if (window.top !== window) return;
    chrome.runtime.sendMessage({ type: "tb:early:mine" }, (res) => {
      void chrome.runtime.lastError;
      if (res && res.mine === true) return;
      document.dispatchEvent(new CustomEvent("tracebug-early-off"));
    });
  } catch {
    try { document.dispatchEvent(new CustomEvent("tracebug-early-off")); } catch {}
  }
})();
