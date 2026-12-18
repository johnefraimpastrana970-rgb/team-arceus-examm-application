/* ==========================================================================
   TEACHER ACCESS — Live Monitoring (exam-monitor.html).
   The teacher's OWN examinations that are open now, every student taking
   one, and secure-mode warnings as they happen. Data:
   teacher_live_monitoring (live database only). Refreshes every 15 s while
   the page is visible; nothing here changes an attempt.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var R = ExamApp.teacherConfig.routes;
  var REFRESH_MS = 15000;
  var KIND = { "fullscreen-exit": "left full screen", "tab-hidden": "switched tab", "window-blur": "switched window/app",
    "pointer-left": "mouse left the screen", "split-screen": "split/resized window", "second-display": "second display",
    screenshot: "screenshot key", print: "tried to print", "page-left": "closed/reloaded the page",
    copy: "copy attempt", cut: "cut attempt", paste: "paste attempt", drop: "drag-and-drop attempt", "right-click": "right-click attempt",
    shortcut: "restricted shortcut", repeated: "repeated violations", "session-interrupted": "session interrupted", "access-denied": "unauthorized access attempt" };

  function stat(label, value, warn) {
    return h("li", { class: "cr-stat cut-frame" + (warn ? " t-mon__stat--warn" : "") }, [h("span", { class: "cr-stat__value" }, String(value)), h("span", { class: "cr-stat__label" }, label)]);
  }

  T.page("monitoring", function (ctx) {
    var A = ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.teacher;
    var auto = true, timer = null, examFilter = T.param("exam") || "";
    var status = h("p", { class: "text-muted t-mon__status", "aria-live": "polite" });
    var toggle = T.btn("Pause updates", { onClick: function () {
      auto = !auto; toggle.textContent = auto ? "Pause updates" : "Resume updates";
      if (auto) load(); else { clearTimeout(timer); status.textContent = "Updates paused."; }
    } });
    ctx.root.appendChild(T.pageHead("Live Monitoring", "Your examinations that are open now and the students taking them. Updates every 15 seconds.", [
      T.btn("Refresh now", { onClick: function () { load(); } }), toggle,
      h("a", { class: "btn btn--ghost btn--sm", href: R.exams }, "Examination Center"),
    ]));
    ctx.root.appendChild(status);
    var box = h("div");
    ctx.root.appendChild(box);

    if (!A || typeof A.liveMonitoring !== "function" || !(ctx.session && ctx.session.identitySession)) {
      T.empty(box, "Live Monitoring needs the live portal", "Sign in with your Employee ID to see your examinations as they happen.");
      return;
    }

    function timeLeft(ms) {
      if (ms <= 0) return "time up";
      var m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60;
      return m >= 60 ? Math.floor(m / 60) + "h " + (m % 60) + "m left" : m + "m " + ("0" + s).slice(-2) + "s left";
    }

    function draw(d) {
      var skew = Date.parse(d.serverNow) - Date.now();
      var exams = d.exams, attempts = d.attempts.filter(function (a) { return !examFilter || a.examId === examFilter; });
      box.innerHTML = "";
      box.appendChild(h("ul", { class: "cr-stats", "aria-label": "Right now" }, [
        stat("Open examinations", exams.length),
        stat("Students taking an exam", d.attempts.length),
        stat("Warnings, last 15 min", exams.reduce(function (s, e) { return s + e.warnings15m; }, 0), exams.some(function (e) { return e.warnings15m; })),
        stat("Past their time", d.attempts.filter(function (a) { return a.overdue; }).length),
      ]));

      if (!exams.length && !d.attempts.length) {
        T.empty(box, "Nothing is running right now", "When one of your posted examinations opens, its students appear here as they start it.");
      }

      if (exams.length) {
        box.appendChild(T.section("Open examinations", h("ul", { class: "t-mon__exams" }, exams.map(function (e) {
          var notStarted = Math.max(0, e.enrolled - e.started);
          var on = examFilter === e.id;
          return h("li", { class: "t-mon__exam cut-frame" + (on ? " is-on" : "") }, [
            h("div", { class: "t-mon__exam-head" }, [
              h("div", null, [h("p", { class: "cr-eyebrow" }, e.type + " · " + e.classLabel), h("h3", { class: "t-mon__title" }, e.title)]),
              h("p", { class: "t-cell-note" }, e.deadline ? "Closes " + T.relative(e.deadline) : ""),
            ]),
            h("dl", { class: "t-mon__counts" }, [
              h("div", null, [h("dt", null, "Taking now"), h("dd", null, String(e.inProgress))]),
              h("div", null, [h("dt", null, "Submitted"), h("dd", null, e.submitted + " of " + e.enrolled)]),
              h("div", null, [h("dt", null, "Not started"), h("dd", null, String(notStarted))]),
              h("div", { class: e.warnings15m ? "is-warn" : "" }, [h("dt", null, "Warnings"), h("dd", null, e.warnings15m ? e.warnings15m + " new · " + e.warnings + " total" : String(e.warnings))]),
            ]),
            h("div", { class: "t-row-actions" }, [
              T.btn(on ? "Show all students" : "Show only this exam", { onClick: function () { examFilter = on ? "" : e.id; T.setParam("exam", examFilter); draw(d); } }),
              h("a", { class: "btn btn--ghost btn--sm", href: T.links.grades(e.id) }, "Grades & warnings"),
              h("a", { class: "btn btn--ghost btn--sm", href: T.links.violations(e.id) }, "Violation report"),
            ]),
          ]);
        }))));
      }

      if (d.attempts.length) {
        box.appendChild(T.section("Students taking an exam" + (examFilter ? " (one exam)" : ""), attempts.length ? T.table([
          { label: "Student", render: function (a) { return h("div", null, [a.studentName, h("p", { class: "t-cell-note" }, a.studentId)]); } },
          { label: "Examination", render: function (a) { return h("div", null, [a.examTitle, h("p", { class: "t-cell-note" }, a.classLabel)]); } },
          { label: "Time", render: function (a) {
            return a.overdue ? h("span", { class: "t-cell-note--warn" }, "Past its end time — closing") : timeLeft(Date.parse(a.endsAt) - (Date.now() + skew));
          } },
          { label: "Progress", render: function (a) {
            var pct = a.questions ? Math.round(100 * a.answered / a.questions) : 0;
            return h("div", { class: "t-mon__prog" }, [h("span", { class: "t-mon__bar", "aria-hidden": "true" }, h("span", { style: "width:" + pct + "%" })),
              h("span", null, a.answered + " / " + a.questions)]);
          } },
          { label: "Last saved", render: function (a) { return a.lastSavedAt ? T.relative(a.lastSavedAt) : "Not yet"; } },
          { label: "Warnings", render: function (a) {
            return a.warnings ? h("span", { class: "t-cell-note--warn" }, [h("strong", null, String(a.warnings)), a.lastWarning ? " · last: " + (KIND[a.lastWarning] || a.lastWarning) : ""]) : "0";
          } },
        ], attempts, { label: "Students taking an exam", compact: true }) : h("p", { class: "text-muted" }, "No student is taking this examination right now.")));
      }

      var recent = (d.recentWarnings || []).filter(function (w) { return !examFilter || exams.some(function (e) { return e.id === examFilter && e.title === w.examTitle; }); });
      box.appendChild(T.section("Warnings, last 30 minutes", recent.length ? h("ul", { class: "t-mon__feed" }, recent.map(function (w) {
        return h("li", null, [h("time", { datetime: w.at }, new Date(w.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })), " ",
          h("strong", null, w.studentName), " — " + (KIND[w.kind] || w.kind) + " · " + w.examTitle]);
      })) : h("p", { class: "text-muted" }, "No warnings in the last 30 minutes.")));
      box.appendChild(h("p", { class: "text-muted t-cell-note" }, "A warning means the examination locked on the student's screen until they returned. It is a reason to look, not proof of cheating (a notification can take focus, for example)."));
    }

    function load() {
      clearTimeout(timer);
      var first = !box.childNodes.length;
      var p = A.liveMonitoring().then(function (d) {
        draw(d);
        status.textContent = "Updated " + new Date().toLocaleTimeString() + (auto ? " · next update in 15 seconds" : "");
      });
      (first ? T.loadRegion(box, "Loading", function () { return p; }) : p.catch(function (err) {
        if (T.handleAuth(err)) return;
        status.textContent = "Update failed (" + ui.errorMessage(err) + "). Trying again shortly.";
      })).then(schedule, schedule);
    }
    function schedule() {
      clearTimeout(timer);
      if (auto) timer = setTimeout(function () { if (document.visibilityState === "visible") load(); else schedule(); }, REFRESH_MS);
    }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && auto) load(); });
    load();
  });
})(window.ExamApp);
