"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function gatewayPage() {
  const elements = Object.create(null);
  const handlers = Object.create(null);
  const routes = [];
  const handoffs = [];
  const alerts = [];
  let step = "id";

  function element(id) {
    if (!elements[id]) {
      elements[id] = {
        id,
        value: "",
        textContent: "",
        hidden: false,
        addEventListener(type, handler) {
          handlers[id + ":" + type] = handler;
        },
        focus() {},
        querySelector() { return { innerHTML: "", appendChild() {} }; },
      };
    }
    return elements[id];
  }

  const app = {
    config: { mode: "live" },
    teacherConfig: { employeeIdPattern: /^[A-Z0-9][A-Z0-9-]{3,19}$/ },
    validate: {
      requiredEmail(value) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) ? "" : "invalid"; },
      normalizeEmail(value) { return String(value || "").trim().toLowerCase(); },
      studentId(value) {
        const id = String(value || "").trim();
        return /^[A-Za-z0-9-]{3,24}$/.test(id) ? "" : "invalid";
      },
      normalizeStudentId(value) { return String(value || "").trim().toUpperCase(); },
    },
    ui: {
      liveValidate() {},
      validateFields(fields) {
        return fields.map((field) => field.check(field.input.value)).filter(Boolean);
      },
      hideAlert() {},
      showAlert(_el, alert) { alerts.push(alert); },
      showStep(_root, name) { step = name; },
      setFieldError() {},
    },
    portals: {
      get(key) { return { label: key, signIn: key + ".html" }; },
      url(env, route) { return "/" + env.label + "/" + route; },
      signedIn() { return []; },
    },
    gatewayHandoff: {
      give(portal, id) { handoffs.push({ portal, id }); },
    },
  };

  const context = {
    window: {
      ExamApp: app,
      location: {
        search: "",
        assign(url) { routes.push(url); },
      },
      addEventListener() {},
    },
    document: { getElementById: element },
    URLSearchParams,
  };
  const file = path.join(ROOT, "js/security/gateway.js");
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context, { filename: file });

  return {
    app,
    elements,
    handlers,
    routes,
    handoffs,
    alerts,
    get step() { return step; },
    submit(value) {
      element("account-id").value = value;
      handlers["gateway-form:submit"]({ preventDefault() {} });
    },
  };
}

test("Employee ID rule accepts numeric IDs and preserves existing T-format IDs", () => {
  const context = { window: { ExamApp: {} } };
  const file = path.join(ROOT, "teacher access/js/teacher-config.js");
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context, { filename: file });
  const pattern = context.window.ExamApp.teacherConfig.employeeIdPattern;

  assert.equal(pattern.test("12345678"), true);
  assert.equal(pattern.test("T-2026-0010"), true);
  assert.equal(pattern.test("A123"), true);
  assert.equal(pattern.test("123"), false);
  assert.equal(pattern.test("123456789012345678901"), false);
  assert.equal(pattern.test("ID_1234"), false);
});

test("legacy T-format Employee IDs continue directly to Teacher sign-in", () => {
  const page = gatewayPage();
  page.submit("t-2026-0010");

  assert.equal(page.step, "routing");
  assert.deepEqual(page.handoffs, [{ portal: "teacher", id: "T-2026-0010" }]);
  assert.deepEqual(page.routes, ["/teacher/teacher.html"]);
});

test("numeric IDs offer both portal choices without guessing", () => {
  const page = gatewayPage();
  page.submit("12345678");

  assert.equal(page.step, "portal-choice");
  assert.equal(page.elements["confirm-id"].textContent, "12345678");
  assert.deepEqual(page.routes, []);

  page.handlers["choose-teacher:click"]();
  assert.deepEqual(page.handoffs, [{ portal: "teacher", id: "12345678" }]);
  assert.deepEqual(page.routes, ["/teacher/teacher.html"]);

  const studentPage = gatewayPage();
  studentPage.submit("12345678");
  studentPage.handlers["choose-student:click"]();
  assert.deepEqual(studentPage.handoffs, [{ portal: "student", id: "12345678" }]);
  assert.deepEqual(studentPage.routes, ["/student/student.html"]);
});

test("an invalid ID remains on the entry step and shows validation feedback", () => {
  const page = gatewayPage();
  page.submit("bad_id");

  assert.equal(page.step, "id");
  assert.equal(page.routes.length, 0);
  assert.equal(page.alerts.length, 1);
});
