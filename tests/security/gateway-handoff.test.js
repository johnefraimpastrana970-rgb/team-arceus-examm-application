/* Gateway hand-off (test plan A9, A10, A11). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage, FILES } = require("./harness");

const KEY = "icct-exam.gateway-hint";

test("A9: one-shot — read once, then gone", () => {
  const p = loadPage({ files: FILES.handoff });
  const H = p.ExamApp.gatewayHandoff;
  assert.equal(H.give("teacher", "  T-2026-0001 "), true);
  assert.equal(H.take("teacher"), "T-2026-0001", "trimmed");
  assert.equal(p.storage.getItem(KEY), null);
  assert.equal(H.take("teacher"), "");
});

test("A10: bound to its portal — and cleared even when refused", () => {
  const p = loadPage({ files: FILES.handoff });
  const H = p.ExamApp.gatewayHandoff;
  H.give("teacher", "T-2026-0001");
  assert.equal(H.take("student"), "");
  assert.equal(p.storage.getItem(KEY), null);
  assert.equal(H.take("teacher"), "", "already consumed by the wrong portal");
});

test("expires after 2 minutes; future timestamps refused", () => {
  const p = loadPage({ files: FILES.handoff });
  const H = p.ExamApp.gatewayHandoff;
  H.give("student", "2024-00001");
  p.advance(2 * 60 * 1000);
  assert.equal(H.take("student"), "2024-00001", "exactly at the limit");
  H.give("student", "2024-00001");
  p.advance(2 * 60 * 1000 + 1);
  assert.equal(H.take("student"), "");
  p.storage.setItem(KEY, JSON.stringify({ portal: "student", identifier: "x", at: p.now + 60000 }));
  assert.equal(H.take("student"), "");
});

test("A11: holds only the identifier; refuses bad input", () => {
  const p = loadPage({ files: FILES.handoff });
  const H = p.ExamApp.gatewayHandoff;
  H.give("admin", "someone@gmail.com");
  assert.deepEqual(Object.keys(JSON.parse(p.storage.getItem(KEY))).sort(), ["at", "identifier", "portal"]);
  assert.equal(p.storage.length, 1, "nothing else stored");
  for (const [portal, id] of [["registrar", "x"], ["student", ""], ["student", "   "], ["student", "x".repeat(121)], ["__proto__", "x"]]) {
    p.storage.clear();
    assert.equal(H.give(portal, id), false, `${portal}/${String(id).length}`);
    assert.equal(p.storage.length, 0);
  }
});

test("corrupt or tampered hints are cleared and ignored", () => {
  const p = loadPage({ files: FILES.handoff });
  const H = p.ExamApp.gatewayHandoff;
  for (const raw of ["not json", "null", "[]", '{"portal":"student"}', '{"portal":"student","identifier":42,"at":0}',
    JSON.stringify({ portal: "student", identifier: "y".repeat(500), at: p.now })]) {
    p.storage.setItem(KEY, raw);
    assert.equal(H.take("student"), "", raw.slice(0, 40));
    assert.equal(p.storage.getItem(KEY), null, "cleared: " + raw.slice(0, 40));
  }
});

test("blocked storage: no crash, nothing pre-filled", () => {
  const p = loadPage({ files: FILES.handoff });
  p.storage.blocked = true;
  assert.equal(p.ExamApp.gatewayHandoff.give("student", "2024-00001"), false);
  assert.equal(p.ExamApp.gatewayHandoff.take("student"), "");
});
