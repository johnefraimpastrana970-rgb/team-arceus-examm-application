/* ==========================================================================
   TEACHER ACCESS — Announcement Center.
   Post to one or more of your own classes now, later (scheduled) or keep a
   draft. Scheduled announcements are published by the SERVER clock. Only
   drafts can be deleted; published ones are archived to keep the record.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var FILTERS = [["", "All"], ["published", "Published"], ["scheduled", "Scheduled"], ["draft", "Drafts"], ["archived", "Archived"]];

  T.page("announcements", function (ctx) {
    var filter = T.param("status");
    var all = [], classes = [];
    ctx.root.appendChild(T.pageHead("Announcements", "Examination notices for your classes.", [T.btn("New announcement", { primary: true, onClick: function () { compose(null); } })]));
    ctx.root.appendChild(T.chips(FILTERS, filter, function (v) { filter = v; T.setParam("status", v); draw(); }, "Status"));
    var box = h("div");
    ctx.root.appendChild(box);

    var live = !!(ctx.session && ctx.session.identitySession);
    function reload() {
      return T.loadRegion(box, "Loading announcements", function () {
        return Promise.all([api.listAnnouncements(ctx.token), api.listClasses(ctx.token)]).then(function (r) {
          all = r[0];
          // Live: only real, active classes can receive announcements.
          classes = live ? r[1].filter(function (c) { return c.classId && c.classStatus === "active" && c.assignmentStatus === "active"; }) : r[1];
          draw();
        });
      });
    }
    var exams = null;
    function examList() {
      if (!exams) exams = api.listExams(ctx.token).then(function (l) {
        return (l || []).filter(function (e) { return (e.status === "published" || e.status === "approved") && e.deadline && Date.parse(e.deadline) > Date.now(); });
      }, function () { exams = null; return []; });
      return exams;
    }

    function when(a) {
      if (a.status === "draft") return "Draft · not published";
      if (a.status === "scheduled") return "Publishes " + ui.formatDate(a.publishAt);
      if (a.status === "archived") return "Archived";
      return "Published " + T.relative(a.publishAt);
    }

    // Saves one stored file to the teacher's computer.
    function download(f, btn) {
      btn.disabled = true;
      api.getAnnouncementFile(ctx.token, f).then(function (out) {
        var url = URL.createObjectURL(out.blob);
        var link = h("a", { href: url, download: out.name, hidden: true });
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      }, function (err) { T.showError(ctx.alert, err, { title: "Could not open the file" }); })
        .then(function () { btn.disabled = false; });
    }

    function filesLine(a) {
      if (!a.attachments.length) return null;
      return h("p", { class: "text-muted t-ann__files" }, ["Attachments: "].concat(a.attachments.map(function (f, i) {
        var label = f.name + " (" + T.bytes(f.size) + ")";
        var part = f.path
          ? h("button", { type: "button", class: "link-btn", "aria-label": "Download " + f.name, onclick: function (e) { download(f, e.currentTarget); } }, label)
          : h("span", null, label);
        return i ? [", ", part] : part;
      }).reduce(function (all, x) { return all.concat(x); }, [])));
    }

    function draw() {
      box.innerHTML = "";
      var rows = all.filter(function (a) { return !filter || a.status === filter; });
      if (!rows.length) return T.empty(box, "No announcements", filter ? "Nothing with this status." : "Post your first announcement.");
      box.appendChild(h("ul", { class: "t-ann-list" }, rows.map(function (a) {
        var actions = [];
        if (a.status !== "archived") {
          actions.push(T.btn("Edit", { onClick: function () { compose(a); }, aria: "Edit " + a.title }));
          actions.push(T.btn(a.pinned ? "Unpin" : "Pin", { onClick: function () { act(api.setAnnouncementPinned(ctx.token, a.id, !a.pinned), a.pinned ? "Unpinned." : "Pinned."); } }));
          if (a.status === "draft") actions.push(T.btn("Delete", { danger: true, onClick: function () {
            T.confirm({ title: "Delete this draft?", message: a.title, confirmLabel: "Delete" }).then(function (y) { if (y) act(api.deleteAnnouncement(ctx.token, a.id), "Draft deleted."); });
          } }));
          else actions.push(T.btn("Archive", { danger: true, onClick: function () {
            T.confirm({ title: "Archive this announcement?", message: "Students no longer see it. The record is kept.", confirmLabel: "Archive" }).then(function (y) { if (y) act(api.archiveAnnouncement(ctx.token, a.id), "Archived."); });
          } }));
        }
        return h("li", { class: "t-ann cut-frame" + (a.pinned ? " is-pinned" : "") }, [
          h("div", { class: "t-ann__top" }, [h("p", { class: "cr-eyebrow" }, [a.pinned ? "Pinned · " : "", h("a", { href: T.links.cls(a.classId), class: "t-plain-link" }, a.classLabel)]), T.statusChip(a.status)]),
          h("h2", { class: "t-ann__title" }, a.title),
          h("p", { class: "t-ann__body" }, a.body),
          filesLine(a),
          h("p", { class: "text-muted t-ann__meta" }, when(a) + (a.status === "published" ? " · read by " + a.reads + " of " + a.recipients : "")),
          actions.length ? h("div", { class: "t-row-actions" }, actions) : null,
        ]);
      })));
    }

    function act(p, msg) { p.then(function () { T.announce(msg); reload(); }, function (err) { T.showError(ctx.alert, err); reload(); }); }

    function compose(a) {
      if (!a && !classes.length) return T.showError(ctx.alert, { message: "You have no active class to post to." }, { title: "No classes" });
      var title = T.field({ label: "Title", value: a ? a.title : "", maxlength: 150, required: true });
      var body = T.field({ label: "Message", type: "textarea", rows: 5, value: a ? a.body : "", maxlength: 5000, required: true });
      var count = h("p", { class: "field__hint t-ann__count", "aria-live": "off" });
      function upd() { count.textContent = body.input.value.length + " / 5000 characters"; }
      body.input.addEventListener("input", upd); upd();
      body.wrap.appendChild(count);
      var classBox = null, classInputs = [], classErr = null, starter = null;
      if (!a) {
        classBox = h("fieldset", { class: "t-class-pick" }, [h("legend", { class: "field__label" }, "Post to")]);
        var allBox = h("input", { type: "checkbox" });
        if (classes.length > 1) classBox.appendChild(h("label", { class: "check t-class-pick__all" }, [allBox, h("span", null, h("strong", null, "All my classes (" + classes.length + ")"))]));
        classes.forEach(function (c) {
          var i = h("input", { type: "checkbox", value: c.id });
          if (classes.length === 1 || c.id === T.param("class")) i.checked = true;
          i.addEventListener("change", function () { allBox.checked = classInputs.every(function (x) { return x.checked; }); });
          classInputs.push(i);
          classBox.appendChild(h("label", { class: "check" }, [i, h("span", null, c.subjectCode + " · " + c.section + (c.subjectTitle ? " — " + c.subjectTitle : ""))]));
        });
        allBox.addEventListener("change", function () { classInputs.forEach(function (x) { x.checked = allBox.checked; }); });
        classErr = h("p", { class: "field__error", role: "alert", hidden: true });
        classBox.appendChild(classErr);

        // Start from an examination: fills a reminder students can act on.
        starter = T.field({ label: "Start from (optional)", type: "select", options: [["", "Blank announcement"]],
          hint: "Pick a posted examination to fill in a reminder with its schedule and class." });
        examList().then(function (list) {
          list.forEach(function (e) { starter.input.appendChild(h("option", { value: e.id }, "Reminder: " + e.title + " — " + e.subjectCode + " · " + e.section)); });
          if (!list.length) starter.wrap.hidden = true;
          starter.input.addEventListener("change", function () {
            var e = list.filter(function (x) { return x.id === starter.input.value; })[0];
            if (!e) return;
            if (title.input.value.trim() || body.input.value.trim()) {
              if (!window.confirm("Replace the title and message with the reminder?")) { starter.input.value = ""; return; }
            }
            title.input.value = ("Reminder: " + e.title).slice(0, 150);
            body.input.value = [
              e.type + " for " + e.subjectCode + " · " + e.section + ".",
              "Opens: " + T.dayTime(e.availableAt),
              "Closes: " + T.dayTime(e.deadline),
              "Time limit: " + e.durationMinutes + " minutes · " + e.questionCount + " questions · " + e.totalPoints + " points.",
              e.codeRequired ? "You need the examination code I will share before it starts." : "",
              "Open it from Classwork in the class page. It runs in full screen: stay in the exam window until you submit, and use one display only.",
            ].filter(Boolean).join("\n");
            upd();
            classInputs.forEach(function (x) { x.checked = x.value === e.classId; });
            allBox.checked = classInputs.length === 1;
          });
        });
      }
      var published = a && a.status === "published";
      var mode = T.field({ label: "Publish", type: "select", options: [["now", "Now"], ["schedule", "At a later time"], ["draft", "Save as draft"]],
        value: a ? (a.status === "scheduled" ? "schedule" : a.status === "draft" ? "draft" : "now") : "now" });
      var at = T.field({ label: "Publish at", type: "datetime-local", value: a && a.publishAt ? T.toLocalInput(a.publishAt) : "" });
      var pin = T.field({ label: "Pin to the top of the class stream", type: "checkbox", value: a && a.pinned });
      var files = h("input", { type: "file", multiple: true, id: "ann-files", "aria-describedby": "ann-files-hint",
        accept: ".pdf,.png,.jpg,.jpeg,.docx,.pptx,.xlsx" });
      var keep = a ? a.attachments.slice() : [];
      var fileNote = h("p", { class: "field__hint", id: "ann-files-hint" },
        "Up to 5 files, 10 MB each: PDF, PNG, JPEG, Word, PowerPoint or Excel. Students in the class can download them." +
        (keep.length ? " Current: " + keep.map(function (f) { return f.name; }).join(", ") + ". Choosing new files replaces these." : ""));
      function syncMode() { at.wrap.hidden = mode.input.value !== "schedule"; }
      mode.input.addEventListener("change", syncMode); syncMode();
      if (published) { mode.wrap.hidden = true; at.wrap.hidden = true; }
      var key = api.idempotencyKey("ann");
      T.dialog({ title: a ? "Edit announcement" : "New announcement", eyebrow: a ? a.classLabel : "Announcement Center", wide: true,
        body: h("div", { class: "stack" }, [starter ? starter.wrap : null, classBox, title.wrap, body.wrap, mode.wrap, at.wrap, pin.wrap,
          h("div", { class: "field" }, [h("label", { class: "field__label", for: "ann-files" }, "Attachments"), files, fileNote]),
          published ? h("p", { class: "text-muted" }, "This announcement is already published; edits are visible to students immediately.") : null]),
        actions: [{ label: "Cancel" }, { label: a ? "Save" : "Post", primary: true, onClick: function () {
          [title.input, body.input, at.input].forEach(function (i) { ui.setFieldError(i, ""); });
          var picked = classInputs.filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
          // Clear, early answers instead of a server round trip.
          var bad = false;
          if (classErr) { classErr.hidden = !!picked.length; classErr.textContent = picked.length ? "" : "Choose at least one class."; if (!picked.length) bad = true; }
          if (!title.input.value.trim()) { ui.setFieldError(title.input, "Enter a title."); bad = true; }
          if (!body.input.value.trim()) { ui.setFieldError(body.input, "Write the message."); bad = true; }
          if (!published && mode.input.value === "schedule") {
            var when2 = Date.parse(T.fromLocalInput(at.input.value));
            if (!at.input.value || isNaN(when2)) { ui.setFieldError(at.input, "Choose when to publish."); bad = true; }
            else if (when2 <= Date.now()) { ui.setFieldError(at.input, "Choose a time in the future."); bad = true; }
          }
          if (bad) return Promise.reject(new ExamApp.ApiError("VALIDATION", "Check the highlighted fields."));
          var chosen = files.files.length > 0;
          if (chosen && files.files.length > 5) {
            ui.setFieldError(files, "Choose at most 5 files.");
            return Promise.reject(new ExamApp.ApiError("LIMIT", "An announcement can have up to 5 files."));
          }
          var att = chosen ? Array.prototype.map.call(files.files, function (f) { return { name: f.name, size: f.size, file: f }; }) : keep;
          var input = { id: a ? a.id : undefined, classIds: picked, title: title.input.value, body: body.input.value,
            publish: published ? "now" : mode.input.value, publishAt: T.fromLocalInput(at.input.value), pinned: pin.input.checked,
            attachments: att, replaceFileIds: chosen ? keep.map(function (f) { return f.id; }).filter(Boolean) : [],
            baseVersion: a ? a.version : undefined, idempotencyKey: key };
          ui.setFieldError(files, "");
          return api.saveAnnouncement(ctx.token, input).then(function (res) {
            var verb = published || a ? "Saved." : input.publish === "draft" ? "Saved as a draft." : input.publish === "schedule" ? "Scheduled for " + T.dayTime(input.publishAt) + "." : "Posted — students can see it now.";
            T.announce(res && res.length > 1 ? (input.publish === "draft" ? "Drafts saved for " : input.publish === "schedule" ? "Scheduled for " : "Posted to ") + res.length + " classes." : verb);
            reload();
          }, function (err) {
            key = api.idempotencyKey("ann");
            if (err.code === "ATTACHMENT_FAILED") {
              // The announcement exists (as a draft, or unchanged): close and show what happened.
              reload();
              T.showError(ctx.alert, err, { title: "File not attached" });
              return;
            }
            if (err.details && err.details.issues) err.details.issues.forEach(function (i) {
              var inp = { title: title.input, body: body.input, publishAt: at.input }[i.field];
              if (inp) ui.setFieldError(inp, i.message);
            });
            if (err.code === "VERSION_CONFLICT") reload();
            throw err;
          });
        } }] });
    }

    reload().then(function () { if (T.param("new") === "1") { T.setParam("new", ""); compose(null); } });
  });
})(window.ExamApp);
