"use strict";
// Font preference: chosen in Settings (students) or Display & font (teachers,
// Super Admins); saved per device; applied on every page as <html data-font>.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function load(saved) {
  const store = saved ? { "icct-exam.prefs": JSON.stringify(saved) } : {};
  const attrs = {};
  const window = { ExamApp: {}, addEventListener() {} };
  const document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } }, querySelector: () => null };
  const localStorage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  vm.runInNewContext(read("js/preferences.js"), { window, document, localStorage });
  return { P: window.ExamApp.prefs, attrs, store };
}

test("default font is applied, a choice is saved and applied, junk is ignored", () => {
  const a = load();
  assert.equal(a.attrs["data-font"], "default");
  a.P.set("font", "clear");
  assert.equal(a.attrs["data-font"], "clear");
  assert.equal(JSON.parse(a.store["icct-exam.prefs"]).font, "clear");
  a.P.set("font", "comic-sans<script>");
  assert.equal(a.P.get().font, "clear", "unknown values are refused");
  assert.equal(load({ font: "wide", theme: "light" }).attrs["data-font"], "wide");
  assert.equal(load({ font: "nope" }).attrs["data-font"], "default");
  a.P.reset();
  assert.equal(a.attrs["data-font"], "default");
  assert.deepEqual(Array.from(a.P.FONTS, (f) => f.id), ["default", "clear", "wide", "serif"]);
});

test("every font has styles, a Settings option and a dialog entry", () => {
  const css = read("teacher access/student access/css/tokens.css");
  for (const id of ["clear", "wide", "serif"]) assert.match(css, new RegExp('html\\[data-font="' + id + '"\\] \\{\\s*--font-display'), id);
  const settings = read("teacher access/student access/settings.html");
  for (const id of ["default", "clear", "wide", "serif"]) assert.match(settings, new RegExp('name="pref-font" value="' + id + '"'), id);
  assert.match(read("js/settings.js"), /prefs\.set\("font", r\.value\)/);
  assert.match(read("teacher access/js/components/teacher-ui.js"), /function displayDialog\(\)/);
  assert.match(read("teacher access/js/components/teacher-shell.js"), /data-display/);
  assert.match(read("Central management/js/admin-shell.js"), /data-display/);
  assert.doesNotMatch(css.slice(css.indexOf('html[data-font="clear"]')), /@import|url\(/, "no fonts are downloaded");
});
