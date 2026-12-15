"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "../..");
const migration = fs.readFileSync(
  path.join(root, "supabase/migrations/20261216000000_student_section_free_text.sql"), "utf8");
const masterlistPage = fs.readFileSync(path.join(root, "Central management/js/pages/masterlist.js"), "utf8");

test("the student section is free text: no BSCE - 3A format rule in the database or the form", () => {
  // The table rule is replaced by "not blank, at most 40 characters".
  assert.match(migration, /drop constraint if exists student_masterlist_section_check/);
  assert.match(migration, /check \(btrim\(section\) <> '' and length\(section\) <= 40\)/);
  // The save/import check no longer enforces or rewrites a format, nor forces uppercase.
  assert.doesNotMatch(migration, /Section must look like/);
  assert.doesNotMatch(migration, /\[A-Z\]\{2,8\}/);
  assert.match(migration, /v_sec  text := btrim\(coalesce\(r->>'section', ''\)\);/);
  // The form allows the same 40 characters.
  assert.match(masterlistPage, /section: T\.field\(\{[^}]*maxlength: 40/);
});

test("the replacement check keeps every other student rule unchanged", () => {
  const original = fs.readFileSync(
    path.join(root, "supabase/migrations/20261210000000_masterlist_imports.sql"), "utf8");
  const body = (sql) => sql.match(/create or replace function public\.admin__check_student[\s\S]*?\n\$\$;/)[0];
  const strip = (sql) => body(sql).split("\n").filter((line) => !/v_sec|Section/.test(line)).join("\n");
  assert.equal(strip(migration), strip(original));
});
