"use strict";
// Secure examination mode (js/classroom/exam-lockdown.js): key rules, preflight
// and the exam page wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function load(env) {
  env = env || {};
  const window = { ExamApp: { ApiError: function (c, m) { this.code = c; this.message = m; } }, screen: env.screen || {} };
  const documentElement = env.noFullscreen ? {} : { requestFullscreen() {} };
  const document = { documentElement, fullscreenEnabled: !env.noFullscreen };
  vm.runInNewContext(read("js/classroom/exam-lockdown.js"), { window, document, navigator: {}, localStorage: {}, sessionStorage: {}, setTimeout, clearTimeout, setInterval, clearInterval });
  return window.ExamApp.examLockdown;
}

const L = load();
const key = (k, mods) => Object.assign({ key: k }, mods || {});
const act = (e) => { const r = L.classifyKey(e); return r ? r.action + ":" + r.kind : null; };

test("typing is never blocked", () => {
  for (const k of ["a", "Z", "5", " ", "Enter", "Backspace", "Tab", "Escape", "ArrowLeft", "ñ", "Ñ", "é", "^", "√"]) {
    assert.equal(act(key(k)), null, k);
    assert.equal(act(key(k, { shiftKey: true })), null, "shift+" + k);
  }
  assert.equal(act(key("z", { ctrlKey: true })), null, "undo");
  assert.equal(act(key("y", { ctrlKey: true })), null, "redo");
  assert.equal(act(key("a", { ctrlKey: true })), null, "select all in a box");
  assert.equal(act(key("Backspace", { ctrlKey: true })), null);
});

test("AltGr characters and Alt+numpad codes still type (Ñ)", () => {
  assert.equal(act(key("ñ", { ctrlKey: true, altKey: true })), null, "AltGr via Ctrl+Alt");
  assert.equal(act(key("@", { getModifierState: (m) => m === "AltGraph", ctrlKey: true, altKey: true })), null);
  for (const d of ["0", "2", "9"]) assert.equal(act(key(d, { altKey: true })), null, "Alt+" + d);
});

test("copy, cut and paste shortcuts are blocked", () => {
  assert.equal(act(key("c", { ctrlKey: true })), "block:copy");
  assert.equal(act(key("C", { ctrlKey: true, shiftKey: true })), "block:copy");
  assert.equal(act(key("Insert", { ctrlKey: true })), "block:copy");
  assert.equal(act(key("x", { ctrlKey: true })), "block:cut");
  assert.equal(act(key("v", { ctrlKey: true })), "block:paste");
  assert.equal(act(key("Insert", { shiftKey: true })), "block:paste");
  assert.equal(act(key("Delete", { shiftKey: true })), "block:cut");
  assert.equal(act(key("v", { metaKey: true })), "block:shortcut", "Cmd+V on a Mac");
});

test("switching away and system keys are blocked", () => {
  assert.equal(act(key("Tab", { altKey: true })), "block:shortcut", "Alt+Tab");
  assert.equal(act(key("Tab", { altKey: true, ctrlKey: true })), "block:shortcut", "Ctrl+Alt+Tab");
  assert.equal(act(key("Tab", { metaKey: true })), "block:shortcut", "Win+Tab");
  assert.equal(act(key("Escape", { altKey: true })), "block:shortcut");
  assert.equal(act(key("Escape", { ctrlKey: true })), "block:shortcut", "Start menu");
  assert.equal(act(key("Escape", { ctrlKey: true, shiftKey: true })), "block:shortcut", "Task Manager");
  assert.equal(act(key("Meta")), "block:shortcut", "Windows key");
  assert.equal(act(key("ArrowLeft", { metaKey: true })), "block:shortcut", "Win+Left snaps (split screen)");
  assert.equal(act(key("ArrowLeft", { altKey: true })), "block:shortcut", "back");
  for (const k of ["t", "n", "w", "r", "l", "p", "s", "u", "Tab", "1", "9", "PageDown"]) {
    assert.ok(L.classifyKey(key(k, { ctrlKey: true })), "Ctrl+" + k);
  }
  for (const k of ["F5", "F11", "F12", "F3", "ContextMenu", "BrowserBack"]) assert.ok(L.classifyKey(key(k)), k);
  assert.equal(act(key("i", { ctrlKey: true, shiftKey: true })), "block:shortcut", "developer tools");
});

test("screenshot keys are security warnings", () => {
  assert.equal(act(key("PrintScreen")), "violation:screenshot");
  assert.equal(act(key("PrintScreen", { altKey: true })), "violation:screenshot");
  assert.equal(act(key("S", { metaKey: true, shiftKey: true })), "violation:screenshot", "Win+Shift+S snipping");
  assert.equal(act(key("4", { metaKey: true, shiftKey: true })), "violation:screenshot", "Cmd+Shift+4");
});

test("preflight refuses devices without full screen or with a second display", () => {
  assert.equal(load().preflight().length, 0);
  assert.match(load({ noFullscreen: true }).preflight()[0], /full screen/);
  assert.match(load({ screen: { isExtended: true } }).preflight()[0], /display/);
  assert.equal(load({ screen: { isExtended: false } }).preflight().length, 0);
});

test("exam page wiring: full screen inside the click, stopped on submit and leave", () => {
  const js = read("js/exam-take.js");
  const html = read("teacher access/student access/exam-take.html");
  assert.ok(html.indexOf("exam-lockdown.js") > 0 && html.indexOf("exam-lockdown.js") < html.indexOf("js/exam-take.js"), "loaded before the page");
  assert.match(html, /data-warnings/);
  const begin = js.slice(js.indexOf("function begin(btn)"), js.indexOf("function enter(att)"));
  assert.ok(begin.indexOf("L.enterFullscreen()") < begin.indexOf("startWithRetry"), "full screen requested before any await");
  assert.match(begin, /L\.preflight\(\)/);
  assert.match(js.slice(js.indexOf("function renderDone"), js.indexOf("function renderDone") + 200), /stopSecureMode\(\)/);
  assert.match(js, /stopSecureMode\(\); window\.location\.href = href/);
  assert.match(js.slice(js.indexOf("function reauthenticate")), /stopSecureMode\(\)/);
  assert.match(read("js/classroom/classroom-api.js"), /"reportIntegrity"/);
  assert.match(read("js/classroom/classroom-mock.js"), /reportIntegrity: guard/);
});
