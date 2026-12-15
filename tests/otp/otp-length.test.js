"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");
const window = { ExamApp: {} };

vm.runInNewContext(fs.readFileSync(path.join(root, "js/config.js"), "utf8"), { window });
vm.runInNewContext(fs.readFileSync(path.join(root, "js/validation.js"), "utf8"), { window });

test("OTP validation follows each challenge length while retaining the six-digit default", () => {
  const validate = window.ExamApp.validate;

  assert.equal(validate.otp("12345678", 8), "");
  assert.equal(validate.otp("123456", 8), "Enter all 8 digits.");
  assert.equal(validate.otp("12345678"), "Enter all 6 digits.");
});
