"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");

function htmlFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return htmlFiles(fullPath);
    return entry.isFile() && entry.name.endsWith(".html") ? [fullPath] : [];
  });
}

test("the application defaults live-only and page HTML does not load mock/demo scripts", () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, "js/config.js"), "utf8"), { window });
  assert.equal(window.ExamApp.config.mode, "live");
  vm.runInNewContext(fs.readFileSync(path.join(root, "Central management/js/admin-config.js"), "utf8"), { window });
  assert.equal(window.ExamApp.adminConfig.mode, "live");

  const pages = [
    path.join(root, "index.html"),
    ...htmlFiles(path.join(root, "teacher access")),
    ...htmlFiles(path.join(root, "Central management")),
  ];
  assert.ok(pages.length > 1);
  for (const file of pages) {
    const source = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(source, /<script\b[^>]*src=["'][^"']*(?:mock|demo-data)[^"']*["']/i, file);
    assert.doesNotMatch(source, /teacher-devpanel|gateway-mock|tpl-bypass|Mock mode|Demo data/i, file);
    assert.match(source, /<script\b[^>]*\bsrc=["'][^"']*(?:^|\/)config\.js\?v=[^"']+["']/i, file);
  }
});
