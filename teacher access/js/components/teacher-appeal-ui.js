/* ==========================================================================
   Shared pieces of the appeal pages: conversation, files, progress.
     ExamApp.teacherAppealUI   Teacher Portal: student-appeals.html, appeals.html
     ExamApp.makeAppealUI()    Central Management: appeals.html
   Server text is inserted with textContent.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var MAX_FILES = ExamApp.teacherConfig.appeals.maxFiles;
  var TERM = { first: "First semester", second: "Second semester", summer: "Summer" };
  var uid = 0;

  function dateOnly(s) {
    var p = String(s || "").split("-");
    return p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
  }
  function term(a) { return [a.academicYear, TERM[a.semester] || a.semester].filter(Boolean).join(" · "); }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }

  /* o: { api: uploadAppealFile, getAppealFile, idempotencyKey; checkFile(file) -> error|null;
          tags: { channel: "who can read it" }; status?: { key: label } } */
  function make(o) {
  var api = o.api, checkFile = o.checkFile, STATUS = o.status || T.STATUS;

  /* File input with a removable list. { wrap, files, clear } */
  function filePicker(label) {
    var files = [], id = "apl-files-" + (++uid);
    var input = h("input", { class: "apl-file", type: "file", id: id, multiple: true, accept: ".pdf,.png,.jpg,.jpeg,.docx", "aria-describedby": id + "-hint " + id + "-error" });
    var listEl = h("ul", { class: "apl-files" });
    function render() {
      listEl.innerHTML = "";
      files.forEach(function (x, i) {
        listEl.appendChild(h("li", null, [h("span", null, x.name), h("button", { type: "button", class: "link-btn", "aria-label": "Remove " + x.name,
          onclick: function () { files.splice(i, 1); ui.setFieldError(input, ""); render(); input.focus(); } }, "Remove")]));
      });
    }
    input.addEventListener("change", function () {
      var error = "";
      Array.prototype.forEach.call(input.files, function (file) {
        var item = { name: file.name, blob: file }, problem = checkFile(item);
        if (problem) error = problem.message;
        else if (files.length >= MAX_FILES) error = "You can attach up to " + MAX_FILES + " files at a time.";
        else files.push(item);
      });
      input.value = "";
      ui.setFieldError(input, error);
      render();
    });
    return { files: files, clear: function () { files.length = 0; render(); },
      wrap: h("div", { class: "field" }, [h("label", { class: "field__label", for: id }, label || "Files (optional)"), input, listEl,
        h("p", { class: "field__hint", id: id + "-hint" }, "PDF, PNG, JPEG or Word. 10 MB each, up to " + MAX_FILES + "."),
        h("p", { class: "field__error", id: id + "-error", hidden: true })]) };
  }

  // One by one; resolves with what could not be attached.
  function uploadAll(token, appealId, messageId, files) {
    var failed = [];
    return files.slice().reduce(function (chain, file) {
      return chain.then(function () {
        return api.uploadAppealFile(token, appealId, messageId, file, api.idempotencyKey("apf")).catch(function (err) {
          failed.push({ message: file.name + ": " + ui.errorMessage(err) });
        });
      });
    }, Promise.resolve()).then(function () { return failed; });
  }

  function fileLinks(token, files) {
    if (!files.length) return null;
    return h("ul", { class: "apl-files", "aria-label": "Files" }, files.map(function (file) {
      var note = h("span", { class: "text-muted", role: "status" });
      var b = h("button", { type: "button", class: "link-btn", "aria-label": "Download " + file.name, onclick: function () {
        b.disabled = true; note.textContent = "";
        api.getAppealFile(token, file).then(function (out) {
          var url = URL.createObjectURL(out.blob), a = h("a", { href: url, download: out.name, hidden: true });
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        }).catch(function (err) { note.textContent = ui.errorMessage(err); }).then(function () { b.disabled = false; });
      } }, file.name);
      return h("li", null, [b, note]);
    }));
  }

  function message(token, who, mine, at, body, files, channel) {
    var internal = o.tags[channel];
    return h("li", { class: "apl-msg" + (mine ? " apl-msg--mine" : "") + (internal ? " apl-msg--internal" : "") }, [
      h("p", { class: "apl-msg__meta" }, [h("strong", null, who), h("time", { datetime: at }, ui.formatDate(at)), internal ? h("span", { class: "apl-msg__tag" }, internal) : null]),
      h("p", { class: "apl-msg__body" }, body), fileLinks(token, files)]);
  }

  /* first: { who, mine } — the author of the appeal itself. nameOf(message) for the others. */
  function thread(token, a, first, nameOf) {
    function filesOf(id) { return a.files.filter(function (f) { return (f.messageId || null) === id; }); }
    return h("ol", { class: "apl-thread" }, [message(token, first.who, first.mine, a.submittedAt, a.description, filesOf(null), "shared")]
      .concat(a.messages.map(function (m) { return message(token, m.mine ? "You" : nameOf(m), m.mine, m.at, m.body, filesOf(m.id), m.channel); })));
  }

  var ACTOR = { teacher: "Teacher", admin: "Super Admin", student: "Student", system: "System" };
  function progress(a) {
    return h("div", null, [h("h2", null, "Progress"), T.timeline(a.history.map(function (x) {
      return { title: STATUS[x.status] || x.status, by: ACTOR[x.role], at: x.at, note: x.note };
    }))]);
  }

  function facts(title, pairs) {
    return h("div", null, [h("h2", null, title), T.kv(pairs.filter(function (p) { return p && p[1]; }))]);
  }

  /* Recorded exam events the student attached to the appeal.
     load() -> Promise of rows; link(row) -> href of the full report, or "". */
  function events(load, link) {
    var list = h("div", { class: "text-muted" }, "Loading recorded events…");
    load().then(function (rows) {
      list.innerHTML = ""; list.className = "";
      if (!rows.length) { list.appendChild(h("p", { class: "text-muted" }, "None attached.")); return; }
      list.appendChild(h("ul", { class: "apl-people", "aria-label": "Attached recorded events" }, rows.map(function (v) {
        var href = link ? link(v) : "", type = v.violationType + (v.repeat > 1 ? " ×" + v.repeat : "");
        var state = v.review ? v.review.label : v.maybeTechnical ? "Not reviewed · may be technical" : "Not reviewed";
        return h("li", null, [
          h("span", null, [href ? h("a", { href: href }, type) : type, " ",
            h("span", { class: "text-muted" }, [v.examTitle, ui.formatDate(v.timestamp), v.detail].filter(Boolean).join(" · "))]),
          h("span", { class: "text-muted" }, state)]);
      })));
    }, function (err) {
      list.innerHTML = "";
      list.appendChild(h("p", { class: "text-muted", role: "status" }, ui.errorMessage(err)));
    });
    return h("div", null, [h("h2", null, "Recorded exam events"), list]);
  }

  function failedFiles(alertEl, failed, text) {
    ui.showAlert(alertEl, { tone: "warning", title: "Saved, but some files were not attached", message: text || "You can attach them to another message.", items: failed });
    alertEl.hidden = false;
  }

  return Object.freeze({
    TERM: TERM, dateOnly: dateOnly, term: term, today: today, filePicker: filePicker, uploadAll: uploadAll,
    thread: thread, progress: progress, facts: facts, events: events, failedFiles: failedFiles,
  });
  }

  ExamApp.makeAppealUI = make;
  if (ExamApp.teacherApi) {
    ExamApp.teacherAppealUI = make({ api: ExamApp.teacherApi, checkFile: ExamApp.portalAcademicApi.teacher.checkAppealFile,
      tags: { teacher_note: "Internal: you and the Super Admin", teacher_admin: "You and the Super Admin" } });
  }
})(window.ExamApp);
