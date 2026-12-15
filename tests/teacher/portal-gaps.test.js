"use strict";
// 20261224 portal gaps: admin appeal review, student announcements with read
// counts, announcement attachments (Storage), and subject units.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));
const MIGRATION = "supabase/migrations/20261224000000_portal_gaps.sql";

function ApiError(code, message, details) { this.code = code; this.message = message; this.details = details; }

// Teacher live adapter with a fake Supabase: records every call in order.
function teacherAdapter(opts) {
  opts = opts || {};
  const log = [];
  let version = 1;
  const registered = {};
  const teacher = {
    portal: (name, params) => {
      log.push([name, plain(params || {})]);
      if (name === "teacherPortalSaveAnnouncement") {
        const p = params.p;
        if (p.id) return Promise.resolve([{ id: p.id, classLabel: "CE301 · A", version: ++version, status: p.publish }]);
        return Promise.resolve(p.classIds.map((c, i) => ({ id: "aaaaaaaa-0000-4000-8000-00000000000" + i, classLabel: c, version, status: p.publish })));
      }
      if (name === "teacherPortalListAnnouncements") return Promise.resolve([{ id: "aaaaaaaa-0000-4000-8000-000000000000", attachments: [{ id: "f1" }] }]);
      if (name === "teacherPortalDeleteAnnouncement") return Promise.resolve({ deleted: true, paths: ["p/1.pdf"] });
      return Promise.resolve({});
    },
    uploadAnnouncementFile: (annId, file, key) => {
      log.push(["upload", annId, file.name, key.length <= 100]);
      return opts.failUpload ? Promise.reject(new ApiError("FILE_TYPE", "bad file")) : Promise.resolve({ id: "file-" + log.length });
    },
    removeAnnouncementFile: (id) => { log.push(["removeFile", id]); return Promise.resolve({ removed: true }); },
    deleteAnnouncementObjects: (paths) => { log.push(["deleteObjects", paths]); return Promise.resolve(true); },
    checkAnnouncementFile: () => null,
    getAnnouncementFile: () => Promise.resolve({}),
  };
  const window = { ExamApp: {
    ApiError,
    teacherConfig: { pageSize: 20, appeals: { categories: {} } },
    teacherApi: { registerPartialAdapter: (mode, a) => Object.assign(registered, a), idempotencyKey: () => "ann_fallback_key" },
    portalAcademicApi: { teacher },
  } };
  vm.runInNewContext(read("teacher access/js/services/teacher-live-portal.js"), { window, Date });
  return { registered, log };
}

const FILE = { name: "Seat plan.pdf", size: 4, file: { slice() {}, name: "Seat plan.pdf" } };

test("new announcement with files: draft first, files, then published", async () => {
  const { registered, log } = teacherAdapter();
  const out = await registered.saveAnnouncement("t", { classIds: ["c1"], title: "T", body: "B", publish: "now", pinned: true,
    attachments: [FILE], idempotencyKey: "ann_0123456789" });
  assert.equal(log[0][0], "teacherPortalSaveAnnouncement");
  assert.equal(log[0][1].p.publish, "draft", "saved hidden first");
  assert.equal("attachments" in log[0][1].p, false, "file objects never go to the RPC");
  assert.deepEqual(log[1], ["upload", "aaaaaaaa-0000-4000-8000-000000000000", "Seat plan.pdf", true]);
  assert.equal(log[2][1].p.publish, "now");
  assert.equal(log[2][1].p.baseVersion, 1);
  assert.equal(out.length, 1);
});

test("without files the announcement is saved in one call", async () => {
  const { registered, log } = teacherAdapter();
  await registered.saveAnnouncement("t", { classIds: ["c1"], title: "T", body: "B", publish: "now", attachments: [{ name: "old.pdf", size: 3 }], idempotencyKey: "ann_0123456789" });
  assert.equal(log.length, 1);
  assert.equal(log[0][1].p.publish, "now");
});

test("a failed upload keeps the announcement as a draft and says so", async () => {
  const { registered, log } = teacherAdapter({ failUpload: true });
  await assert.rejects(registered.saveAnnouncement("t", { classIds: ["c1"], title: "T", body: "B", publish: "now",
    attachments: [FILE], idempotencyKey: "ann_0123456789" }), (e) => e.code === "ATTACHMENT_FAILED" && /draft/.test(e.message));
  assert.equal(log.filter((l) => l[0] === "teacherPortalSaveAnnouncement").length, 1, "never published");
});

test("editing with new files replaces the old ones after saving", async () => {
  const { registered, log } = teacherAdapter();
  await registered.saveAnnouncement("t", { id: "aaaaaaaa-0000-4000-8000-000000000000", title: "T", body: "B", publish: "now",
    attachments: [FILE], replaceFileIds: ["old-1"], baseVersion: 3, idempotencyKey: "ann_0123456789" });
  assert.deepEqual(log.map((l) => l[0]), ["upload", "teacherPortalSaveAnnouncement", "removeFile", "teacherPortalListAnnouncements"]);
});

test("deleting a draft removes its stored files; units are sent as text", async () => {
  const { registered, log } = teacherAdapter();
  await registered.deleteAnnouncement("t", "x");
  assert.deepEqual(log[1], ["deleteObjects", ["p/1.pdf"]]);
  await registered.setSubjectUnits("t", [{ subjectId: "CE301", units: 3 }, { subjectId: "CE302", units: null }]);
  assert.deepEqual(log[2], ["teacherPortalSetSubjectUnits", { p: [{ subjectId: "CE301", units: "3" }, { subjectId: "CE302", units: "" }] }]);
  const api = read("teacher access/js/services/teacher-api.js");
  ["getAnnouncementFile", "setSubjectUnits"].forEach((m) => assert.match(api, new RegExp('"' + m + '"')));
  assert.match(read("teacher access/js/services/teacher-mock-support.js"), /A\.setSubjectUnits = /);
});

test("load out: the UNITS column becomes units per subject, rows unchanged", () => {
  const window = { ExamApp: {} };
  vm.runInNewContext(read("teacher access/js/components/load-out-ui.js"), { window });
  const L = window.ExamApp.teacherLoadOut;
  const rows = [["SUBJECT CODE", "SUBJECT NAME", "UNITS", "SECTION"], ["ce301", "Structures", "3", "BSCE - 3A"],
    ["CE302", "Hydraulics", "1.5 units", "BSCE - 3A"], ["CE303", "Lab", "abc", "BSCE - 3A"], ["CE304", "Big", "12", "BSCE - 3A"]]
    .map((cells, i) => ({ line: i + 1, cells }));
  const m = L.mapSheet(rows, { academicYear: "2026-2027", semester: "1st", program: "BS Civil Engineering" });
  assert.deepEqual(plain(m.units), { CE301: "3", CE302: "1.5" });
  assert.equal("units" in m.rows[0], false);
});

test("student stream: live announcements, marked read, files downloadable", async () => {
  const marked = [];
  const registered = {};
  const window = { ExamApp: {
    ApiError,
    classroom: { registerPartialAdapter: (mode, a) => Object.assign(registered, a) },
    portalAcademicApi: { student: {
      listAnnouncements: (classId, limit) => Promise.resolve([
        { id: "a1", classId, title: "Bring IDs", body: "x", read: false, attachments: [{ id: "f", name: "a.pdf", path: "p" }] },
        { id: "a2", classId, title: "Old", body: "y", read: true, attachments: [] }]),
      markAnnouncementsRead: (ids) => { marked.push(ids); return Promise.resolve({ marked: ids.length }); },
      getAnnouncementFile: (f) => Promise.resolve({ name: f.name }),
    } },
  } };
  vm.runInNewContext(read("js/classroom/classroom-live-academic.js"), { window });
  const posts = await registered.getStream("t", "class-1");
  assert.deepEqual(plain(marked), [["a1"]]);
  assert.equal(posts[0].type, "announcement");
  assert.equal((await posts[0].attachments[0].download()).name, "a.pdf");
  assert.equal(typeof registered.listRecentPosts, "function");
  assert.match(read("js/classroom/classroom-ui.js"), /f\.download\(\)/);
});

test("Super Admin: Teacher Appeals page is live and wired", () => {
  const nav = read("Central management/js/admin-shell.js");
  assert.match(nav, /\{ key: "requests", label: "Teacher Appeals" \}/);
  assert.match(read("Central management/js/admin-config.js"), /requests: "appeals\.html"/);
  const html = read("Central management/appeals.html");
  const liveAt = html.indexOf('<script src="js/admin-live.js"'), pageAt = html.indexOf('<script src="js/pages/appeals.js"');
  assert.ok(liveAt > 0 && pageAt > liveAt, "appeals.html loads the live adapter before the page");
  const live = read("Central management/js/admin-live.js");
  ["admin_list_teacher_appeals", "admin_get_teacher_appeal", "admin_review_teacher_appeal"].forEach((r) => assert.match(live, new RegExp('"' + r + '"')));
  const api = read("Central management/js/admin-api.js");
  ["listTeacherAppeals", "getTeacherAppeal", "reviewTeacherAppeal"].forEach((m) => {
    assert.match(api, new RegExp('"' + m + '"'));
    assert.match(read("Central management/js/admin-mock.js"), new RegExp('"' + m + '"'));
  });
});

test("migration: private bucket, helpers revoked, attachments accepted, units stored", () => {
  const sql = read(MIGRATION);
  assert.match(sql, /values \('announcement-files', 'announcement-files', false, 10485760/);
  assert.doesNotMatch(sql, /ATTACHMENTS_UNAVAILABLE/);
  assert.match(sql, /'units', \(select u\.units from public\.academic_subject_units u/);
  (sql.match(/function public\.(academic__\w+|admin__\w+)\(/g) || []).forEach((m) => {
    const name = m.replace(/^function public\./, "").replace(/\($/, "");
    assert.match(sql, new RegExp("revoke all on function public\\." + name + "\\("), name);
  });
  // Storage helpers: authenticated only (RLS), never anon.
  assert.match(sql, /grant execute on function public\.academic__ann_folder_owned\(text, boolean\) to authenticated;/);
  assert.doesNotMatch(sql, /to anon/);
  ["academic_announcement_reads", "academic_announcement_files", "academic_subject_units"].forEach((t) =>
    assert.match(sql, new RegExp("alter table public\\." + t + " enable row level security")));
});
