/* ==========================================================================
   Help & Appeal Center (student) — my appeals, a new appeal, one appeal.
     appeals.html                    my appeals + invitations to confirm
     appeals.html?new=<category>     the form
     appeals.html?ref=<reference>    one appeal
   The server decides who handles an appeal, what a student may read and
   every status; this page only shows what it returns. All text from the
   server is inserted with textContent.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var S = ExamApp.portalAcademicApi.student;
  var CUI = ExamApp.classroomUI, ui = ExamApp.ui, el = CUI.el;
  var alertEl = document.getElementById("page-alert");
  var live = document.getElementById("ap-live");
  var $ = function (id) { return document.getElementById(id); };
  var region = function (name) { return document.querySelector('[data-region="' + name + '"]'); };

  var STATUS = {
    "submitted":            ["Submitted", "info"],
    "under-teacher-review": ["Under teacher review", "warning"],
    "awaiting-student":     ["Waiting for your reply", "warning"],
    "escalated":            ["Sent to Super Admin", "info"],
    "under-investigation":  ["Under investigation", "warning"],
    "awaiting-teacher":     ["Waiting for the teacher", "info"],
    "awaiting-admin":       ["Waiting for Super Admin", "info"],
    "approved":             ["Approved", "success"],
    "rejected":             ["Not approved", "error"],
    "resolved":             ["Resolved", "success"],
    "reopened":             ["Reopened", "warning"],
  };
  var KIND = { individual: "Individual", group: "Group", section: "Section" };
  var WHO = { teacher: "Teacher", admin: "Super Admin", system: "System", student: "Student representative" };
  var TERM = { first: "First semester", second: "Second semester", summer: "Summer" };
  var CONTACT = { portal: "In the portal", email: "Registered Gmail", "in-person": "In person" };
  var MAX_FILES = 5;

  function newKey(prefix) { return ExamApp.classroom.idempotencyKey(prefix); }
  function say(text) { live.textContent = text; }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }
  function button(text, cls, onClick) {
    var b = el("button", "btn btn--sm " + (cls || "btn--ghost"), text);
    b.type = "button";
    b.addEventListener("click", function () { onClick(b); });
    return b;
  }
  function badge(status) {
    var s = STATUS[status] || [status, "info"];
    return el("span", "badge badge--" + s[1], s[0]);
  }
  function classLine(a) {
    if (a.subjectCode) return a.subjectCode + " · " + a.subjectName + (a.kind === "individual" ? "" : " · " + a.section);
    return a.unverifiedClass || "";
  }
  function dateOnly(s) {
    var p = String(s || "").split("-");
    return p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
  }
  function fail(box, title, err, retry) {
    ui.renderState(box, { tone: "error", title: title, text: ui.errorMessage(err) });
    box.appendChild(button("Try again", "btn--ghost cr-retry", retry));
  }

  /* ---- views ------------------------------------------------------------ */

  function show(view, query, focusEl) {
    document.querySelectorAll("[data-view]").forEach(function (v) { v.hidden = v.getAttribute("data-view") !== view; });
    ui.hideAlert(alertEl);
    var url = location.pathname + (query ? "?" + query : "");
    if (location.pathname + location.search !== url) history.pushState(null, "", url);
    if (focusEl) focusEl.focus();
    window.scrollTo(0, 0);
  }

  function openList(focus) {
    show("list", "", focus ? $("ap-list-title") : null);
    loadList();
  }

  function route() {
    var q = new URLSearchParams(location.search);
    if (q.get("ref")) openDetail(q.get("ref"));
    else if (q.has("new")) openForm(q.get("new"));
    else openList(false);
  }
  window.addEventListener("popstate", route);
  document.querySelectorAll("[data-back]").forEach(function (b) { b.addEventListener("click", function () { openList(true); }); });
  document.querySelector("[data-new]").addEventListener("click", function () { openForm(""); });

  /* ---- my appeals -------------------------------------------------------- */

  function loadList() {
    var box = region("list");
    CUI.skeleton(box, { label: "Loading your appeals", count: 3 });
    return S.listAppeals().then(function (res) {
      renderInvitations(res.invitations);
      box.innerHTML = "";
      if (!res.items.length) {
        ui.renderState(box, { tone: "info", title: "No appeals yet", text: "When something goes wrong with an exam, a grade, a class or your account, choose New appeal." });
        return;
      }
      if (res.invitations.length) box.appendChild(el("h2", "apl-section-title", "My appeals"));
      var ul = el("ul", "apl-list");
      res.items.forEach(function (a) { ul.appendChild(appealItem(a)); });
      box.appendChild(ul);
    }, function (err) {
      region("invitations").innerHTML = "";
      fail(box, "Unable to load your appeals", err, loadList);
    });
  }

  function appealItem(a) {
    var li = el("li", "apl-item cut-frame");
    var h = el("h3", "apl-item__title");
    var link = el("a", null, a.summary || a.categoryLabel);
    link.href = "?ref=" + encodeURIComponent(a.reference);
    link.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); openDetail(a.reference);
    });
    h.appendChild(link);
    var handler = a.handledBy === "admin" ? "Super Admin" : a.teacherName || "Teacher";
    return add(li,
      add(el("div", "apl-item__top"), h, badge(a.status)),
      el("p", "apl-item__meta", [a.reference, KIND[a.kind], a.summary ? a.categoryLabel : "", classLine(a)].filter(Boolean).join(" · ")),
      a.latestResponse ? el("p", "apl-item__text", WHO[a.latestResponse.role] + ": " + a.latestResponse.body) : null,
      el("p", "apl-item__meta", "Submitted " + ui.formatDate(a.submittedAt) + " · Handled by " + handler +
        (a.resolvedAt ? " · Resolved " + ui.formatDate(a.resolvedAt) : "")));
  }

  function renderInvitations(list) {
    var box = region("invitations");
    box.innerHTML = "";
    if (!list.length) return;
    box.appendChild(el("h2", "apl-section-title", "Were you affected too?"));
    var ul = el("ul", "apl-list");
    list.forEach(function (v) {
      var li = el("li", "apl-item apl-item--ask cut-frame");
      function answer(yes, btn) {
        ui.hideAlert(alertEl);
        ui.setBusy(btn, true, "Saving");
        S.respondAppealInvitation(v.reference, yes).then(function () {
          say(yes ? "You are now part of appeal " + v.reference + "." : "Recorded: this did not affect you.");
          return loadList();
        }).then(function () { $("ap-list-title").focus(); }, function (err) {
          ui.setBusy(btn, false);
          ui.showAlert(alertEl, { title: "Unable to save your answer", message: ui.errorMessage(err) });
        });
      }
      var yes = button("Yes, I was affected", "btn--primary", function (b) { answer(true, b); });
      var no = button("No", "btn--ghost", function (b) { answer(false, b); });
      yes.setAttribute("aria-label", "Yes, I was affected: " + v.summary);
      no.setAttribute("aria-label", "No, I was not affected: " + v.summary);
      ul.appendChild(add(li,
        el("h3", "apl-item__title", v.summary),
        el("p", "apl-item__meta", [v.categoryLabel, v.subjectCode + " · " + v.section,
          v.representative ? "Sent by " + v.representative : "Sent by a classmate", CUI.relative(v.submittedAt)].join(" · ")),
        add(el("div", "apl-item__actions"), yes, no)));
    });
    box.appendChild(ul);
  }

  /* ---- new appeal --------------------------------------------------------- */

  var form = $("ap-form");
  var f = { category: $("ap-category"), cls: $("ap-class"), typed: $("ap-typed"), exam: $("ap-exam"), mates: $("ap-mates"), summary: $("ap-summary"),
            description: $("ap-description"), date: $("ap-date"), contact: $("ap-contact"), files: $("ap-files") };
  var options = null, matesByClass = {}, chosen = {}, picked = [];
  var attempt = null;          // { key, json }: the same request keeps its key on every retry
  var EXAM_CATEGORIES = ["examination", "quiz", "incorrect-grade", "missing-grade"];

  function kind() { return form.querySelector('[name="kind"]:checked').value; }
  function category() { return options.categories.filter(function (c) { return c.key === f.category.value; })[0] || null; }
  function selectedClass() { return options.classes.filter(function (c) { return c.classId === f.cls.value; })[0] || null; }
  function field(name, on) { form.querySelector('[data-field="' + name + '"]').hidden = !on; }
  function option(value, text) { var o = el("option", null, text); o.value = value; return o; }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }

  function openForm(preset) {
    show("form", "new" + (preset ? "=" + encodeURIComponent(preset) : ""), $("ap-form-title"));
    var box = region("form-state");
    form.hidden = true;
    ui.renderState(box, { tone: "busy", title: "Loading the form", text: "One moment…" });
    S.appealOptions().then(function (o) {
      options = o;
      box.innerHTML = "";
      var s = o.student;
      $("ap-me").textContent = "Sending as " + s.fullName + " · " + s.studentId + " · " + s.program + " · Year " + s.yearLevel + " · " + s.section;
      f.category.innerHTML = "";
      f.category.appendChild(option("", "Choose one"));
      o.categories.forEach(function (c) { f.category.appendChild(option(c.key, c.label)); });
      if (o.categories.some(function (c) { return c.key === preset; })) f.category.value = preset;
      if (!f.date.value) f.date.value = today();
      f.date.max = today();
      fillClasses();
      sync();
      form.hidden = false;
    }, function (err) { fail(box, "Unable to open the form", err, function () { openForm(preset); }); });
  }

  function fillClasses() {
    var old = f.cls.value;
    f.cls.innerHTML = "";
    f.cls.appendChild(option("", kind() === "individual" ? "Not about a class" : "Choose the class"));
    options.classes.forEach(function (c) {
      f.cls.appendChild(option(c.classId, c.subjectCode + " · " + c.subjectName + " · " + c.section + (c.closed ? " (closed)" : "")));
    });
    f.cls.value = old;
    if (f.cls.selectedIndex < 0) f.cls.value = "";
  }

  // Shows only the fields this appeal needs, and says who will receive it.
  function sync() {
    var c = category(), k = kind(), cls = selectedClass();
    $("ap-category-hint").textContent = c ? c.hint : "";
    $("ap-class-hint").textContent = cls ? (cls.teacherName || "") + " · " + cls.academicYear + " · " + (TERM[cls.semester] || cls.semester)
      : options.classes.length ? "" : "You are not enrolled in a class yet.";
    field("typed", !!c && c.key === "class-access" && k === "individual" && !cls);
    field("mates", k === "group" && !!cls);
    field("summary", k !== "individual");
    var exams = cls && c && EXAM_CATEGORIES.indexOf(c.key) !== -1 ? cls.exams : [];
    field("exam", exams.length > 0);
    var old = f.exam.value;
    f.exam.innerHTML = "";
    f.exam.appendChild(option("", "Not listed"));
    exams.forEach(function (x) { f.exam.appendChild(option(x.id, x.title)); });
    f.exam.value = old;
    if (f.exam.selectedIndex < 0) f.exam.value = "";
    if (k === "group" && cls) loadMates(cls.classId);
    $("ap-description-hint").textContent = k === "individual" ? "Never write a password or sign-in code here."
      : "Classmates who confirm can read this and see your evidence. Leave out private details.";
    var toTeacher = c && c.route === "teacher" && cls && !cls.closed;
    $("ap-route").textContent = !c ? "Choose a problem to see who will receive your appeal."
      : toTeacher ? "This goes to " + (cls.teacherName || "your teacher") + ", who can answer or pass it to the Super Admin."
        : "This goes directly to the Super Admin." + (c.key === "teacher-related" ? " Your teacher is not notified and cannot see it." : "");
  }

  function loadMates(classId) {
    var box = region("mates");
    if (box.dataset.classId === classId) return renderMates();
    box.dataset.classId = classId;
    chosen = {};
    var ready = matesByClass[classId] ? Promise.resolve(matesByClass[classId]) : S.appealClassmates(classId);
    box.textContent = "Loading classmates…";
    ready.then(function (list) {
      matesByClass[classId] = list;
      if (box.dataset.classId === classId) renderMates();
    }, function (err) {
      if (box.dataset.classId !== classId) return;
      box.dataset.classId = "";
      box.textContent = ui.errorMessage(err) + " ";
      box.appendChild(button("Try again", "btn--ghost", function () { loadMates(classId); }));
    });
  }

  function renderMates() {
    var box = region("mates"), list = matesByClass[box.dataset.classId];
    if (!list) return;
    var q = f.mates.value.trim().toLowerCase();
    var shown = list.filter(function (m) { return !q || m.name.toLowerCase().indexOf(q) !== -1; });
    box.innerHTML = "";
    if (!shown.length) box.textContent = list.length ? "No classmate with that name." : "No other student is enrolled in this class yet.";
    shown.forEach(function (m) {
      var label = el("label", "check"), cb = el("input");
      cb.type = "checkbox"; cb.checked = !!chosen[m.key];
      cb.addEventListener("change", function () {
        if (cb.checked) chosen[m.key] = true; else delete chosen[m.key];
        ui.setFieldError(f.mates, ""); countMates();
      });
      box.appendChild(add(label, cb, el("span", null, m.name)));
    });
    countMates();
  }
  function countMates() { $("ap-mates-count").textContent = Object.keys(chosen).length + " chosen"; }

  /* A list of chosen files with a remove button; used by the form and replies. */
  function filePicker(input, listEl, files) {
    function render() {
      listEl.innerHTML = "";
      files.forEach(function (x, i) {
        var rm = el("button", "link-btn", "Remove");
        rm.type = "button"; rm.setAttribute("aria-label", "Remove " + x.name);
        rm.addEventListener("click", function () { files.splice(i, 1); ui.setFieldError(input, ""); render(); input.focus(); });
        listEl.appendChild(add(el("li"), el("span", null, x.name), rm));
      });
    }
    input.addEventListener("change", function () {
      var error = "";
      Array.prototype.forEach.call(input.files, function (file) {
        var item = { name: file.name, blob: file }, problem = S.checkAppealFile(item);
        if (problem) error = problem.message;
        else if (files.length >= MAX_FILES) error = "You can attach up to " + MAX_FILES + " files at a time.";
        else files.push(item);
      });
      input.value = "";
      ui.setFieldError(input, error);
      render();
    });
    return render;
  }
  var renderPicked = filePicker(f.files, region("files"), picked);

  // Uploads one by one; resolves with the names that could not be attached.
  function uploadAll(appealId, messageId, files) {
    var failed = [];
    return files.reduce(function (chain, file) {
      return chain.then(function () {
        return S.uploadAppealFile(appealId, messageId, file, newKey("apf")).catch(function (err) { failed.push(file.name + ": " + ui.errorMessage(err)); });
      });
    }, Promise.resolve()).then(function () { return failed; });
  }

  f.category.addEventListener("change", function () { ui.setFieldError(f.category, ""); sync(); });
  f.cls.addEventListener("change", function () { ui.setFieldError(f.cls, ""); sync(); });
  f.mates.addEventListener("input", renderMates);
  f.mates.addEventListener("keydown", function (e) { if (e.key === "Enter") e.preventDefault(); });
  form.querySelectorAll('[name="kind"]').forEach(function (r) { r.addEventListener("change", function () { ui.setFieldError(f.cls, ""); fillClasses(); sync(); }); });
  function countText() { var n = f.description.value.trim().length; $("ap-description-count").textContent = n + " / 4000" + (n < 20 ? " · at least 20" : ""); }
  f.description.addEventListener("input", countText);
  countText();

  var tried = false;
  var checks = [
    { input: f.category, check: function (v) { return v ? "" : "Choose the kind of problem."; } },
    { input: f.cls, check: function (v) { return v || kind() === "individual" ? "" : "Choose the class that is affected."; } },
    { input: f.typed, check: function (v) { return form.querySelector('[data-field="typed"]').hidden || v.trim() ? "" : "Type the subject and section."; } },
    { input: f.summary, check: function (v) { return kind() === "individual" || v.trim().length >= 5 ? "" : "Write a one-line summary (at least 5 characters)."; } },
    { input: f.description, check: function (v) { return v.trim().length >= 20 ? "" : "Describe what happened in at least 20 characters."; } },
    { input: f.date, check: function (v) { return !v ? "Enter the date it happened." : v > today() ? "The date cannot be in the future." : ""; } },
  ];
  ui.liveValidate(checks, function () { return tried; });

  function payload(separate) {
    var k = kind(), typedOn = !form.querySelector('[data-field="typed"]').hidden;
    return {
      kind: k, category: f.category.value, classId: f.cls.value || null, examId: f.exam.value || null,
      unverifiedClass: typedOn ? f.typed.value.trim() : null,
      summary: k === "individual" ? null : f.summary.value.trim(),
      description: f.description.value.trim(), incidentDate: f.date.value, contactMethod: f.contact.value,
      classmates: k === "group" ? Object.keys(chosen).sort() : null, separate: !!separate,
    };
  }

  function send(separate) {
    var data = payload(separate), json = JSON.stringify(data);
    if (!attempt || attempt.json !== json) attempt = { key: newKey("apl"), json: json };
    data.idempotencyKey = attempt.key;
    var btn = $("ap-submit");
    ui.hideAlert(alertEl);
    ui.setBusy(btn, true, "Sending");
    S.submitAppeal(data).then(function (a) {
      return uploadAll(a.id, null, picked.slice()).then(function (failed) {
        ui.setBusy(btn, false);
        attempt = null; tried = false; chosen = {}; picked.length = 0;
        form.reset(); renderPicked(); countText(); region("mates").dataset.classId = "";
        openDetail(a.reference, { sent: true, failed: failed });
      });
    }).catch(function (err) {
      ui.setBusy(btn, false);
      if (err && err.code === "SIMILAR_OPEN") return similar(err);
      if (err && (err.code === "TIMEOUT" || err.code === "NETWORK")) {
        ui.showAlert(alertEl, { tone: "warning", title: "We could not confirm that it was sent", message: "Press Send appeal again. It will not be sent twice." });
        return;
      }
      ui.showAlert(alertEl, { title: "Your appeal was not sent", message: ui.errorMessage(err) });
    });
  }

  function similar(err) {
    ui.showAlert(alertEl, { tone: "warning", title: "There is already an open appeal", message: err.message });
    var ref = err.details && err.details.reference, section = kind() === "section";
    add(alertEl, add(el("div", "apl-item__actions"),
      button(section ? "See it in my appeals" : "Open that appeal", "btn--primary", function () {
        if (section || !ref) openList(true); else openDetail(ref);
      }),
      button("This is a different problem, send it", "btn--ghost", function () { send(true); })));
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if ($("ap-submit").disabled) return;
    tried = true;
    ui.hideAlert(alertEl);
    var errors = ui.validateFields(checks);
    var needMates = kind() === "group" && selectedClass() && !Object.keys(chosen).length ? "Choose at least one affected classmate." : "";
    ui.setFieldError(f.mates, needMates);
    if (needMates) errors.push({ input: f.mates, message: needMates });
    if (errors.length) { ui.showAlert(alertEl, { title: "Please fix the following", items: errors }); return; }
    send(false);
  });

  /* ---- one appeal ---------------------------------------------------------- */

  var opening = 0;
  function openDetail(reference, note) {
    var turn = ++opening, box = region("detail");
    show("detail", "ref=" + encodeURIComponent(reference));
    if (!note || !note.quiet) CUI.skeleton(box, { label: "Loading the appeal", count: 3 });
    return S.getAppeal(reference).then(function (a) {
      if (turn !== opening) return;
      renderDetail(box, a);
      if (note && note.failed && note.failed.length) {
        ui.showAlert(alertEl, { tone: "warning", title: (note.sent ? "Appeal sent" : "Message sent") + ", but some files were not attached",
          items: note.failed.map(function (m) { return { message: m }; }), message: "You can attach them to a reply below." });
      } else if (note && note.sent) {
        ui.showAlert(alertEl, { tone: "success", title: "Appeal " + a.reference + " sent",
          message: a.handledBy === "admin" ? "The Super Admin will review it." : (a.teacherName || "Your teacher") + " has been notified." });
      } else {
        box.querySelector("h1").focus();
      }
    }, function (err) {
      if (turn !== opening) return;
      fail(box, "Unable to open this appeal", err, function () { openDetail(reference); });
      box.appendChild(button("Back to my appeals", "btn--ghost", function () { openList(true); }));
    });
  }

  function fileLinks(files) {
    if (!files.length) return null;
    var ul = el("ul", "apl-files");
    ul.setAttribute("aria-label", "Files");
    files.forEach(function (file) {
      var b = el("button", "link-btn", file.name), note = el("span", "text-muted");
      b.type = "button"; b.setAttribute("aria-label", "Download " + file.name);
      note.setAttribute("role", "status");
      b.addEventListener("click", function () {
        b.disabled = true; note.textContent = "";
        S.getAppealFile(file).then(function (out) {
          var url = URL.createObjectURL(out.blob), a = document.createElement("a");
          a.href = url; a.download = out.name; a.hidden = true;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        }, function (err) { note.textContent = ui.errorMessage(err); }).then(function () { b.disabled = false; });
      });
      ul.appendChild(add(el("li"), b, note));
    });
    return ul;
  }

  function messageItem(who, mine, at, body, files, isPrivate) {
    var li = el("li", "apl-msg" + (mine ? " apl-msg--mine" : ""));
    var time = el("time", null, ui.formatDate(at));
    time.dateTime = at;
    return add(li, add(el("p", "apl-msg__meta"), el("strong", null, who), time, isPrivate ? el("span", null, "Only you and the Super Admin") : null),
      el("p", "apl-msg__body", body), fileLinks(files));
  }

  function renderDetail(box, a) {
    box.innerHTML = "";
    var filesOf = function (id) { return a.files.filter(function (x) { return (x.messageId || null) === id; }); };
    var title = el("h1", "cr-view-title", a.summary || a.categoryLabel);
    title.tabIndex = -1;
    box.appendChild(add(el("div", "cr-view-head"),
      add(el("div"), title, add(el("p", "page-head__sub"), document.createTextNode(a.reference + "  "), badge(a.status))),
      button("Back to my appeals", "btn--ghost", function () { openList(true); })));

    var main = el("div"), side = el("div", "apl-detail__side");
    var thread = el("ol", "apl-thread");
    thread.appendChild(messageItem(a.isSubmitter ? "You" : "Student representative", a.isSubmitter, a.submittedAt, a.description, filesOf(null), false));
    a.messages.forEach(function (m) {
      thread.appendChild(messageItem(m.mine ? "You" : WHO[m.role] || m.role, m.mine, m.at, m.body, filesOf(m.id), m.private));
    });
    add(main, el("h2", null, "Conversation"), thread);
    if (a.canReply) main.appendChild(replyForm(a));
    else if (a.canRequestReopen) main.appendChild(reopenForm(a));
    else if (a.reopenRequestedAt) main.appendChild(el("p", "notice cut-frame", "You asked for this appeal to be reopened on " + ui.formatDate(a.reopenRequestedAt) + ". The Super Admin decides."));
    else if (!a.isSubmitter) main.appendChild(el("p", "text-muted", "The student representative replies for everyone in this appeal."));

    var kv = el("dl", "kv cut-frame");
    [["Problem", a.categoryLabel], ["Affects", KIND[a.kind] + (a.confirmedCount ? " · " + a.confirmedCount + " confirmed" : "")], ["Class", classLine(a)],
     ["Examination", a.examTitle], ["Term", [a.academicYear, TERM[a.semester] || a.semester].filter(Boolean).join(" · ")],
     ["Happened on", dateOnly(a.incidentDate)], ["Handled by", a.handledBy === "admin" ? "Super Admin" : a.teacherName || "Teacher"],
     ["Contact", a.isSubmitter ? CONTACT[a.contactMethod] : ""]].forEach(function (r) {
      if (r[1]) add(kv, el("dt", null, r[0]), el("dd", null, r[1]));
    });
    add(side, add(el("div"), el("h2", null, "Details"), kv));
    if (a.isSubmitter) side.appendChild(eventsPanel(a));

    if (a.participants) {
      var people = el("ul", "apl-people");
      a.participants.forEach(function (p) {
        people.appendChild(add(el("li"), el("span", null, p.name + (p.isYou ? " (you)" : "")),
          el("span", "text-muted", { confirmed: "Confirmed", declined: "Not affected", invited: "Not answered" }[p.state])));
      });
      add(side, add(el("div"), el("h2", null, "Classmates"), people));
    }

    var tl = el("ol", "timeline");
    a.history.forEach(function (h, i) {
      var last = i === a.history.length - 1;
      var li = el("li", "timeline__item " + (last ? (h.status === "rejected" ? "is-rejected" : h.status === "resolved" || h.status === "approved" ? "is-approved" : "is-current") : "is-done"));
      if (last) li.setAttribute("aria-current", "step");
      tl.appendChild(add(li, el("p", "timeline__title", (STATUS[h.status] || [h.status])[0]), el("p", "timeline__meta", ui.formatDate(h.at)),
        h.note ? el("p", "timeline__note", h.note) : null));
    });
    add(side, add(el("div"), el("h2", null, "Progress"), tl));
    box.appendChild(add(el("div", "apl-detail"), main, side));
  }

  /* ---- recorded exam events attached to the appeal -------------------------
     The student may attach events the system recorded during their own
     examinations, so the teacher or Super Admin can look at them. A record is
     not proof of cheating; attaching one only asks for it to be reviewed. */
  function eventLine(v) {
    return add(el("li"), el("span", null, v.violationType + (v.repeat > 1 ? " ×" + v.repeat : "")),
      el("span", "text-muted", [v.examTitle, ui.formatDate(v.timestamp)].filter(Boolean).join(" · ")));
  }

  function eventsPanel(a) {
    var wrap = el("div", "apl-events"), list = el("div"), note = el("p", "text-muted"), attached = {};
    note.setAttribute("role", "status");
    add(wrap, el("h2", null, "Recorded exam events"), list, note);
    CUI.skeleton(list, { label: "Loading recorded events", count: 1 });

    function draw(events) {
      attached = {};
      list.innerHTML = "";
      events.forEach(function (v) { attached[v.id] = true; });
      if (!events.length) {
        list.appendChild(el("p", "text-muted", a.canReply
          ? "None attached. If this appeal is about something recorded during one of your exams, you can attach it."
          : "None attached."));
        return;
      }
      var ul = el("ul", "apl-people");
      ul.setAttribute("aria-label", "Attached recorded events");
      events.forEach(function (v) { ul.appendChild(eventLine(v)); });
      list.appendChild(ul);
    }

    function picker(openBtn) {
      openBtn.hidden = true;
      var box = el("div", "apl-events__pick"), chosen = {}, all = [];
      var exam = el("select", "input"), examLabel = el("label", "field__label", "Examination"), boxes = el("div", "apl-mates"), count = el("p", "text-muted");
      exam.id = "ap-ev-exam"; examLabel.htmlFor = exam.id;
      boxes.setAttribute("role", "group"); boxes.setAttribute("aria-label", "Your recorded events");
      count.setAttribute("aria-live", "polite");
      var save = button("Attach selected", "btn--primary", attach), cancel = button("Cancel", "btn--ghost", close);
      add(box, add(el("div", "field"), examLabel, add(el("div", "input-frame cut-frame cut-frame--sm"), exam)), boxes, count, add(el("div", "form-actions"), save, cancel));
      wrap.appendChild(box);
      CUI.skeleton(boxes, { label: "Loading your recorded events", count: 2 });

      function close() { box.remove(); openBtn.hidden = false; openBtn.focus(); }
      function tally() {
        var n = Object.keys(chosen).length;
        count.textContent = n + " chosen";
        save.disabled = n === 0;
      }
      function render() {
        boxes.innerHTML = "";
        var shown = all.filter(function (v) { return !exam.value || v.examTitle === exam.value; });
        if (!shown.length) boxes.textContent = all.length ? "No other recorded events for this examination." : "No events were recorded during your exams.";
        shown.forEach(function (v) {
          var label = el("label", "check"), cb = el("input");
          cb.type = "checkbox"; cb.checked = !!chosen[v.id];
          cb.addEventListener("change", function () {
            if (cb.checked && Object.keys(chosen).length >= 50) { cb.checked = false; count.textContent = "You can attach at most 50 events at a time."; return; }
            if (cb.checked) chosen[v.id] = true; else delete chosen[v.id];
            tally();
          });
          boxes.appendChild(add(label, cb, el("span", null, v.violationType + (v.repeat > 1 ? " ×" + v.repeat : "") + " · " + ui.formatDate(v.timestamp)
            + (v.detail ? " · " + v.detail : ""))));
        });
        tally();
      }

      S.listMyViolations().then(function (rows) {
        all = rows.filter(function (v) { return !attached[v.id]; });
        var titles = [];
        all.forEach(function (v) { if (v.examTitle && titles.indexOf(v.examTitle) === -1) titles.push(v.examTitle); });
        exam.appendChild(el("option", null, "All examinations")).value = "";
        titles.forEach(function (t) { exam.appendChild(el("option", null, t)).value = t; });
        exam.value = a.examTitle && titles.indexOf(a.examTitle) !== -1 ? a.examTitle : "";
        exam.addEventListener("change", render);
        render();
        exam.focus();
      }, function (err) {
        boxes.innerHTML = "";
        boxes.textContent = ui.errorMessage(err);
        save.disabled = true;
      });

      function attach(btn) {
        var ids = Object.keys(chosen).map(Number);
        if (!ids.length) return;
        ui.setBusy(btn, true, "Attaching");
        S.linkAppealViolations(a.reference, ids).then(function (r) {
          draw(Array.isArray(r.events) ? r.events : []);
          var msg = r.added === 1 ? "1 recorded event attached." : (r.added || 0) + " recorded events attached.";
          note.textContent = msg; say(msg);
          box.remove(); openBtn.hidden = false; openBtn.focus();
        }, function (err) {
          ui.setBusy(btn, false);
          count.textContent = ui.errorMessage(err);
        });
      }
    }

    S.appealViolations(a.reference).then(function (events) {
      draw(events);
      if (a.canReply) wrap.appendChild(button("Attach recorded events", "btn--ghost", picker));
    }, function (err) {
      list.innerHTML = "";
      note.textContent = ui.errorMessage(err);
    });
    return wrap;
  }

  function textBlock(id, label, rows, max) {
    var wrap = el("div", "field"), lab = el("label", "field__label", label), ta = el("textarea", "input input--textarea"), err = el("p", "field__error");
    lab.htmlFor = ta.id = id; ta.rows = rows; ta.maxLength = max; ta.setAttribute("aria-describedby", id + "-error");
    err.id = id + "-error"; err.hidden = true;
    add(wrap, lab, add(el("div", "field__glow"), add(el("div", "input-frame cut-frame cut-frame--sm"), ta)), err);
    return { wrap: wrap, input: ta };
  }

  function replyForm(a) {
    var fm = el("form", "apl-reply"), text = textBlock("ap-reply", a.status === "awaiting-student" ? "Send the information requested" : "Add a message", 4, 4000);
    fm.noValidate = true;
    var priv = null;
    add(fm, text.wrap);
    if (a.canReplyPrivately) {
      priv = el("input"); priv.type = "checkbox";
      fm.appendChild(add(el("label", "check"), priv, el("span", null, "Only the Super Admin can read this message")));
    }
    var files = [], input = el("input", "apl-file"), list = el("ul", "apl-files"), ferr = el("p", "field__error"), flabel = el("label", "field__label", "Files (optional)");
    input.type = "file"; input.multiple = true; input.accept = ".pdf,.png,.jpg,.jpeg,.docx"; input.id = "ap-reply-files"; flabel.htmlFor = input.id;
    input.setAttribute("aria-describedby", input.id + "-error"); ferr.id = input.id + "-error"; ferr.hidden = true;
    filePicker(input, list, files);
    var btn = el("button", "btn btn--primary", "Send message");
    btn.type = "submit";
    add(fm, add(el("div", "field"), flabel, input, list, ferr), add(el("div", "form-actions"), btn));
    var sent = null;
    fm.addEventListener("submit", function (e) {
      e.preventDefault();
      if (btn.disabled) return;
      var msg = text.input.value.trim(), isPrivate = !!(priv && priv.checked), json = JSON.stringify([msg, isPrivate]);
      ui.setFieldError(text.input, msg ? "" : "Write a message.");
      if (!msg) { text.input.focus(); return; }
      if (!sent || sent.json !== json) sent = { key: newKey("apr"), json: json };
      ui.hideAlert(alertEl);
      ui.setBusy(btn, true, "Sending");
      S.replyAppeal(a.reference, msg, isPrivate, sent.key).then(function (r) {
        return uploadAll(a.id, r.messageId, files);
      }).then(function (failed) {
        say("Message sent.");
        return openDetail(a.reference, { quiet: true, failed: failed });
      }, function (err) {
        ui.setBusy(btn, false);
        ui.showAlert(alertEl, { title: "Your message was not sent", message: ui.errorMessage(err) });
      });
    });
    return fm;
  }

  function reopenForm(a) {
    var fm = el("form", "apl-reply"), text = textBlock("ap-reopen", "Not solved? Ask to reopen it", 4, 2000);
    fm.noValidate = true;
    var btn = el("button", "btn btn--ghost", "Ask to reopen");
    btn.type = "submit";
    add(fm, text.wrap, add(el("div", "form-actions"), btn));
    fm.addEventListener("submit", function (e) {
      e.preventDefault();
      if (btn.disabled) return;
      var msg = text.input.value.trim(), bad = msg.length < 20 ? "Explain why in at least 20 characters." : "";
      ui.setFieldError(text.input, bad);
      if (bad) { text.input.focus(); return; }
      ui.hideAlert(alertEl);
      ui.setBusy(btn, true, "Sending");
      S.requestAppealReopen(a.reference, msg).then(function (out) {
        renderDetail(region("detail"), out);
        say("Your request was sent to the Super Admin.");
        region("detail").querySelector("h1").focus();
      }, function (err) {
        ui.setBusy(btn, false);
        ui.showAlert(alertEl, { title: "Your request was not sent", message: ui.errorMessage(err) });
      });
    });
    return fm;
  }

  /* ---- start ---------------------------------------------------------------- */

  ExamApp.shell.init("appeals").then(route, function (err) {
    ui.showAlert(alertEl, { title: "Unable to load your profile", message: ui.errorMessage(err), focus: false });
  });
})(window.ExamApp);
