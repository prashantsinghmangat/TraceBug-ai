// Entry for tracebug-extension/tracebug-home.js (tsup IIFE, generated — never
// edit the built file). Loaded only by home.html, an extension page.
import { startHome } from "./app";

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { void startHome(); });
} else {
  void startHome();
}
