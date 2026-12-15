/* CENTRAL MANAGEMENT — Teacher Appeals.
   Appeals teachers send from the Appeal Center. The Super Admin opens one,
   reads its history and moves it on: under review, needs information,
   approved, not approved, resolved. Every decision is audited and the
   teacher is notified by the server. */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, S = ExamApp.adminShell, ui = ExamApp.ui;
  var FILTERS = [["open", "Open"], ["submitted", "Submitted"], ["under-review", "Under review"], ["info-requested", "Needs information"],
                 ["approved", "Approved"], ["rejected", "Not approved"], ["resolved", "Resolved"], ["", "All"]];
  var STATUS_TEXT = { submitted: "Submitted", "under-review": "Under review", "info-requested": "Needs information",
                      approved: "Approved", rejected: "Not approved", resolved: "Resolved" };

  // Next statuses the server accepts from each status.
  function nextStatuses(cur) {
    if (cur === "rejected" || cur === "resolved") return [];
    if (cur === "approved") return ["resolved"];
    return ["under-review", "info-requested", "approved", "rejected", "resolved"].filter(function (s) { return s !== cur; });
  }

  function chip(status) {
    return h("span", { class: "t-status t-status--" + status }, STATUS_TEXT[status] || status);
  }

  S.page("requests", function (ctx) {
    // ?status=all shows everything; a missing or unknown status shows the open ones.
    var raw = T.param("status");
    var status = raw === "all" ? "" : FILTERS.some(function (f) { return f[0] && f[0] === raw; }) ? raw : "open";
    var q = "", page = 1;

    ctx.root.appendChild(T.pageHead("Teacher Appeals",
      "Appeals teachers send from their Appeal Center. Open one to review it; your decision is recorded and the teacher is notified."));
    var counts = h("p", { class: "text-muted", "aria-live": "polite" });
    ctx.root.appendChild(T.chips(FILTERS.map(function (f) { return [f[0], f[1]]; }), status, function (v) {
      status = v; page = 1; T.setParam("status", v || "all"); load();
    }, "Appeal status"));

    var search = h("input", { class: "input", type: "search", id: "appeal-q", maxlength: 100, autocomplete: "off",
      placeholder: "Reference, teacher, subject or words in the appeal" });
    var form = h("form", { class: "t-row-actions", role: "search", onsubmit: function (e) { e.preventDefault(); q = search.value.trim(); page = 1; load(); } }, [
      h("label", { class: "visually-hidden", for: "appeal-q" }, "Search appeals"),
      h("div", { class: "input-frame cut-frame cut-frame--sm" }, search),
      T.btn("Search", { submit: true }),
    ]);
    ctx.root.appendChild(form);
    ctx.root.appendChild(counts);
    var box = h("div");
    ctx.root.appendChild(box);

    function load() {
      return S.loadRegion(box, "Loading appeals", function () {
        return ctx.call("listTeacherAppeals", { status: status, q: q, page: page }).then(function (res) {
          box.innerHTML = "";
          var c = res.counts || {};
          counts.textContent = (c.open || 0) + " open · " + (c.all || 0) + " in total";
          if (!res.items.length) {
            T.empty(box, q ? "No matching appeals" : "No appeals here", q ? "Try other words." : "Teachers' appeals with this status appear here.");
            return;
          }
          box.appendChild(T.table([
            { label: "Reference", render: function (a) { return a.reference; } },
            { label: "Teacher", render: function (a) { return h("div", null, [a.teacherName, h("p", { class: "t-cell-note" }, a.teacherId)]); } },
            { label: "Category", render: function (a) { return a.categoryLabel; } },
            { label: "Subject", render: function (a) { return a.classLabel || a.subjectCode || "—"; } },
            { label: "Status", render: function (a) { return chip(a.status); } },
            { label: "Updated", render: function (a) { return T.dayTime(a.updatedAt); } },
            { label: "Open", render: function (a) {
              return T.btn("Review", { aria: "Review appeal " + a.reference, onClick: function (e) { open(a.reference, e.currentTarget); } });
            } },
          ], res.items, { label: "Teacher appeals", compact: true }));
          box.appendChild(T.pager(res, function (p) { page = p; load(); }));
        });
      });
    }

    function open(reference) {
      ctx.call("getTeacherAppeal", reference).then(function (a) {
        T.setParam("ref", a.reference);
        var allowed = nextStatuses(a.status);
        var body = h("div", { class: "stack" }, [
          T.kv([
            ["Status", chip(a.status)],
            ["Teacher", a.teacherName + " · " + a.teacherId + (a.department ? " · " + a.department : "")],
            ["Teacher e-mail", a.teacherEmail],
            ["Category", a.categoryLabel],
            ["Subject / class", a.classLabel || a.subjectCode || ""],
            ["Examination", a.examTitle || ""],
            ["Student number", a.studentNo || ""],
            ["Attachment named", a.attachmentName || ""],
            ["Submitted", ui.formatDate(a.submittedAt)],
          ]),
          h("div", null, [h("h3", { class: "cr-group-title" }, "Description"), h("p", { class: "t-ann__body" }, a.description)]),
          h("div", null, [h("h3", { class: "cr-group-title" }, "History"), T.timeline((a.history || []).map(function (x) {
            return { title: STATUS_TEXT[x.status] || x.status, by: x.by, at: x.at, note: x.note };
          }))]),
        ]);
        var statusField = null, response = null;
        if (allowed.length) {
          statusField = T.field({ label: "New status", type: "select", options: allowed.map(function (s) { return [s, STATUS_TEXT[s]]; }) });
          response = T.field({ label: "Response to the teacher", type: "textarea", rows: 4, maxlength: 2000,
            hint: "Required when you ask for information or do not approve. The teacher sees this text." });
          body.appendChild(h("div", { class: "stack" }, [h("h3", { class: "cr-group-title" }, "Decision"), statusField.wrap, response.wrap]));
        } else {
          body.appendChild(h("p", { class: "text-muted" }, "This appeal is closed. No further changes can be made."));
        }
        T.dialog({
          title: "Appeal " + a.reference, eyebrow: "Teacher Appeals", wide: true, body: body,
          onClose: function () { T.setParam("ref", ""); },
          actions: allowed.length ? [{ label: "Cancel" }, { label: "Save decision", primary: true, onClick: function () {
            ui.setFieldError(response.input, "");
            var st = statusField.input.value, text = response.input.value.trim();
            if (!text && (st === "info-requested" || st === "rejected")) {
              ui.setFieldError(response.input, "Write what the teacher should know.");
              return Promise.reject(new ExamApp.ApiError("VALIDATION", st === "info-requested"
                ? "Write what information you need from the teacher." : "Write why the appeal was not approved."));
            }
            return ctx.call("reviewTeacherAppeal", { reference: a.reference, status: st, response: text, updatedAt: a.updatedAt }).then(function (out) {
              T.announce("Appeal " + out.reference + ": " + (STATUS_TEXT[out.status] || out.status) + ". The teacher was notified.");
              load();
            }, function (err) {
              if (err && err.code === "VERSION_CONFLICT") load();
              throw err;
            });
          } }] : [{ label: "Close" }],
        });
      }, function (err) { T.showError(ctx.alert, err, { title: "Could not open the appeal" }); });
    }

    load().then(function () { var ref = T.param("ref"); if (ref) open(ref); });
  });
})(window.ExamApp);
