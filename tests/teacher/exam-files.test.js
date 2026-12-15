"use strict";
// Exam files: private Supabase Storage bucket + teacher-scoped records.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("exam-files migration: private bucket, owner-only storage rules, additive", () => {
  const sql = read("supabase/migrations/20261220000000_teacher_exam_files.sql");
  assert.match(sql, /values \('exam-files', 'exam-files', false, 20971520/);
  assert.match(sql, /set public = false/);
  assert.doesNotMatch(sql, /drop table|drop column|delete from/i);
  for (const op of ["select", "insert", "delete"]) {
    assert.match(sql, new RegExp("on storage\\.objects for " + op + " to authenticated"), op + " policy");
  }
  assert.doesNotMatch(sql, /for (update|all) to authenticated/, "no update/all policy on exam files");
  assert.match(sql, /public\.academic__exam_folder_owned\(\(storage\.foldername\(name\)\)\[1\], true\)/, "uploads need a non-archived own exam");
  for (const fn of ["teacher_list_exam_files", "teacher_register_exam_file", "teacher_replace_exam_file", "teacher_remove_exam_file"]) {
    const body = sql.slice(sql.indexOf("function public." + fn + "("));
    assert.match(body.slice(0, 500), /v_teacher text := public\.academic__teacher_id\(\);/, fn + " resolves the signed-in teacher");
    assert.match(sql, new RegExp("revoke all on function public\\." + fn + "\\([^)]*\\) from public, anon, authenticated;"), fn + " revoked from anon");
  }
  // The record is created only after the stored object is checked (owner, type, size).
  assert.match(sql, /o\.owner_id = auth\.uid\(\)::text or o\.owner = auth\.uid\(\)/);
  assert.match(sql, /v_meta->>'mimetype'/);
});

test("exam files never use a public URL and the page no longer says 'not connected'", () => {
  const api = read("js/services/portal-academic-api.js");
  assert.doesNotMatch(api, /object\/public\//);
  assert.match(api, /"authenticated\/" \+ EXAM_FILE_BUCKET/);
  assert.match(api, /"x-upsert": "false"/);
  const page = read("teacher access/js/pages/uploads.js");
  assert.doesNotMatch(page, /not connected to the database yet/);
  assert.match(page, /examFiles\(ctx, box, true\)/);
  const live = read("teacher access/js/services/teacher-live-exams.js");
  for (const m of ["listUploads", "uploadFile", "replaceUpload", "removeUpload", "getUploadContent"]) assert.match(live, new RegExp(m + ": function"));
  assert.match(read("teacher access/uploads.html"), /teacher-live-exams\.js/);
});
