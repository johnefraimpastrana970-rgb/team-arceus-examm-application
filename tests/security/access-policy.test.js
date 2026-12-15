/* Role-permission matrix and environment entry (docs/security/access-control.md §4, test plan Z1/Z2). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage, FILES } = require("./harness");

const page = loadPage({ files: [...FILES.teacherPolicy, ...FILES.policy] });
const P = page.ExamApp.accessPolicy;

const student = { role: "student", id: "2024-00001", status: "active" };
const teacher = { role: "teacher", id: "T-2026-0001", status: "active" };
const admin = { role: "super-admin", id: "adm-1", status: "active" };

test("deny by default: missing or malformed principal / permission", () => {
  assert.equal(P.can(null, "dashboard.view"), false);
  assert.equal(P.can(undefined, "dashboard.view"), false);
  assert.equal(P.can({}, "dashboard.view"), false);
  assert.equal(P.can(student, undefined), false);
  assert.equal(P.can(student, 42), false);
  assert.equal(P.can(student, ""), false);
  assert.equal(P.can(student, "no.such.permission"), false);
});

test("deny: unknown role, inactive or restricted principal", () => {
  assert.equal(P.can({ role: "registrar", id: "x", status: "active" }, "dashboard.view"), false);
  assert.equal(P.can({ role: "admin", id: "x", status: "active" }, "masterlist.view"), false, "'admin' is not a role name");
  assert.equal(P.can({ ...student, status: "restricted" }, "dashboard.view"), false);
  assert.equal(P.can({ ...teacher, status: "inactive" }, "dashboard.view"), false);
  assert.equal(P.can({ ...admin, status: undefined }, "masterlist.view"), false);
});

test("deny: prototype keys are not permissions", () => {
  for (const k of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) {
    assert.equal(P.can(admin, k), false, k);
    assert.equal(P.can(student, k), false, k);
  }
});

test("matrix and lists are frozen", () => {
  assert.ok(Object.isFrozen(P.MATRIX));
  assert.ok(Object.isFrozen(P.MATRIX["exam.view"]));
  assert.ok(Object.isFrozen(P.ROLES));
  assert.ok(Object.isFrozen(P.ENVIRONMENT_ROLE));
  assert.deepEqual([...P.ROLES], ["student", "teacher", "super-admin"]);
});

test("every matrix row grants only known roles and known scopes", () => {
  for (const [perm, row] of Object.entries(P.MATRIX)) {
    for (const [role, scope] of Object.entries(row)) {
      assert.ok(P.ROLES.includes(role), `${perm}: role ${role}`);
      assert.ok(["own", "assigned", "institution"].includes(scope), `${perm}: scope ${scope}`);
    }
  }
});

test("students cannot do teacher or admin work", () => {
  for (const perm of ["exam.create", "exam.edit", "exam.publish", "exam.approve", "grade.edit", "result.release",
    "student.view", "masterlist.view", "masterlist.edit", "masterlist.import", "appeal.decide",
    "announcement.manage", "environment.teacher", "environment.admin", "exam.code.generate", "upload.manage"]) {
    assert.equal(P.can(student, perm), false, perm);
  }
});

test("teachers cannot do admin work or take exams", () => {
  for (const perm of ["exam.approve", "masterlist.view", "masterlist.edit", "masterlist.import", "masterlist.export",
    "appeal.decide", "environment.admin", "environment.student", "exam.attempt.start", "class.join"]) {
    assert.equal(P.can(teacher, perm), false, perm);
  }
});

test("super admins administer but never author exams or take them", () => {
  for (const perm of ["masterlist.view", "masterlist.edit", "masterlist.import", "exam.approve", "appeal.decide", "environment.admin"]) {
    assert.equal(P.can(admin, perm), true, perm);
  }
  for (const perm of ["exam.create", "exam.edit", "grade.edit", "result.release", "exam.attempt.start",
    "environment.student", "environment.teacher", "class.join"]) {
    assert.equal(P.can(admin, perm), false, perm);
  }
});

test("scope 'own': the resource owner only", () => {
  assert.equal(P.can(student, "result.view", { ownerId: "2024-00001" }), true);
  assert.equal(P.can(student, "result.view", { ownerId: "2024-00002" }), false, "another student's result (Z4)");
  assert.equal(P.can(student, "result.view", { ownerId: 202400001 }), false);
  assert.equal(P.can(student, "result.view", {}), false, "no owner → deny");
  assert.equal(P.can(student, "result.view", null), false);
  assert.equal(P.can(student, "exam.attempt.save", { ownerId: "2024-00001" }), true);
  assert.equal(P.can(teacher, "exam.edit", { ownerId: "T-2026-0002" }), false, "another teacher's exam");
});

test("scope 'assigned': only when the server says so", () => {
  assert.equal(P.can(student, "exam.view", { assigned: true }), true);
  assert.equal(P.can(student, "exam.view", { assigned: false }), false, "other class (E2)");
  assert.equal(P.can(student, "exam.view", { assigned: "true" }), false, "truthy is not true");
  assert.equal(P.can(student, "exam.view", { ownerId: "2024-00001" }), false, "ownership is not assignment");
  assert.equal(P.can(teacher, "class.view", { assigned: false }), false, "unassigned class (Z3)");
});

test("scope 'institution': any resource", () => {
  assert.equal(P.can(admin, "class.view", { assigned: false }), true);
  assert.equal(P.can(admin, "result.view", { ownerId: "anyone" }), true);
});

test("without a resource: 'may this role ever?'", () => {
  assert.equal(P.can(student, "exam.view"), true);
  assert.equal(P.can(teacher, "exam.create"), true);
});

test("principalFrom: only the server profile shape of that environment", () => {
  assert.deepEqual({ ...P.principalFrom("student", { studentId: "2024-00001", enrollmentStatus: "enrolled" }) },
    { role: "student", id: "2024-00001", status: "active" });
  assert.equal(P.principalFrom("student", { studentId: "2024-00001", enrollmentStatus: "inactive" }).status, "restricted");
  assert.equal(P.principalFrom("student", { employeeId: "T-2026-0001" }), null, "teacher profile on a student page");
  assert.equal(P.principalFrom("teacher", { studentId: "2024-00001" }), null);
  assert.equal(P.principalFrom("admin", { email: "x@gmail.com" }), null);
  assert.equal(P.principalFrom("nowhere", { studentId: "1" }), null);
  assert.equal(P.principalFrom("student", null), null);
  assert.equal(P.principalFrom("student", "2024-00001"), null);
});

test("canEnter: each environment admits only its own active role", () => {
  const sp = { studentId: "2024-00001", enrollmentStatus: "enrolled" };
  const tp = { employeeId: "T-2026-0001", role: "teacher", status: "active" };
  const ap = { adminId: "adm-1", role: "super-admin" };
  assert.equal(P.canEnter("student", sp), true);
  assert.equal(P.canEnter("teacher", tp), true);
  assert.equal(P.canEnter("admin", ap), true);
  // A profile that claims a different role than the environment's
  assert.equal(P.canEnter("teacher", { ...tp, role: "student" }), false);
  assert.equal(P.canEnter("teacher", { ...tp, role: "super-admin" }), false);
  assert.equal(P.canEnter("admin", { ...ap, role: "teacher" }), false);
  // Inactive / restricted
  assert.equal(P.canEnter("student", { ...sp, enrollmentStatus: "on-leave" }), false);
  assert.equal(P.canEnter("teacher", { ...tp, status: "inactive" }), false);
  // Unknown environment
  assert.equal(P.canEnter("registrar", sp), false);
});

test("teacher:<action> delegates to teacherPolicy, flags included", () => {
  const profile = { employeeId: "T-2026-0001", role: "teacher", status: "active", permissions: { generateExamCodes: true } };
  const tp = P.principalFrom("teacher", profile);
  assert.equal(P.can(tp, "teacher:exam.view"), true);
  assert.equal(P.can(tp, "teacher:exam.code"), true, "flag granted");
  assert.equal(P.can(tp, "teacher:grade.release"), false, "flag not granted");
  assert.equal(P.can(tp, "teacher:no.such.action"), false);
  // Not a teacher, or no profile attached → deny
  assert.equal(P.can(student, "teacher:exam.view"), false);
  assert.equal(P.can(teacher, "teacher:exam.view"), false, "principal without profile");
  assert.equal(P.can(admin, "teacher:exam.view"), false);
});

test("teacher:<action> denies when teacherPolicy is not loaded", () => {
  const bare = loadPage({ files: FILES.policy }).ExamApp.accessPolicy;
  const tp = bare.principalFrom("teacher", { employeeId: "T-2026-0001", role: "teacher", status: "active" });
  assert.equal(bare.can(tp, "teacher:exam.view"), false);
});
