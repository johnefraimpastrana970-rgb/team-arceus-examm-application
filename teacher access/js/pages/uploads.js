/* ==========================================================================
   TEACHER ACCESS — Examination Upload Center.
   Files are attached to one of the teacher's examinations. The page checks
   type and size for quick feedback; the SERVER re-checks the name, declared
   type, the file's first bytes and its size. A failed upload leaves no
   record. File content is fetched only after authorization and opened
   through a short-lived blob: URL (no public link to a private file).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var U = ExamApp.teacherConfig.uploads;
  var ACCEPT = Object.keys(U.accept);
  var LIMIT = U.maxBytes;
  var EXT_ACCEPT = ACCEPT.map(function (k) { return U.accept[k].ext.map(function (e) { return "." + e; }).join(","); }).join(",");

  function readFile(file, onProgress) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onprogress = function (e) { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      r.onload = function () { onProgress(1); resolve(r.result); };
      r.onerror = function () { reject({ code: "FILE_UNREADABLE", message: "The file could not be read. Nothing was uploaded." }); };
      r.readAsDataURL(file);
    });
  }

  function localCheck(file) {
    var ext = (file.name.split(".").pop() || "").toLowerCase();
    var rule = U.accept[file.type];
    if (!rule || rule.ext.indexOf(ext) === -1) return "This file type is not allowed. Allowed: " + ACCEPT.map(function (k) { return U.accept[k].label; }).join(", ") + ".";
    if (!file.size) return "The file is empty.";
    if (file.size > LIMIT) return "Files must be " + T.bytes(LIMIT) + " or smaller.";
    return null;
  }

  function dataUrlToBlobUrl(dataUrl) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
    var bin = atob(m[2]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([arr], { type: m[1] }));
  }

  /* Live (database) sign-in: choose what to upload. */
  function liveUploads(ctx) {
    var type = ["exam", "students"].indexOf(T.param("type")) !== -1 ? T.param("type") : "load";
    ctx.root.appendChild(T.pageHead("Upload Center", "Upload your load out to create your classes and schedules, your student masterlist to let students join, or files for your examinations."));
    ctx.root.appendChild(h("div", { class: "t-toolbar" }, T.chips([["load", "Upload load out / schedule"], ["students", "Student masterlist"], ["exam", "Exam files"]], type, function (v) {
      type = v; T.setParam("type", v === "load" ? "" : v); draw();
    }, "What to upload")));
    var box = h("div");
    ctx.root.appendChild(box);
    function draw() {
      box.innerHTML = "";
      if (type === "load") { box.appendChild(ExamApp.teacherLoadOut.panel(ctx)); return; }
      if (type === "students") {
        if (ExamApp.teacherStudentAccess) box.appendChild(ExamApp.teacherStudentAccess.panel(ctx));
        else T.empty(box, "Unable to load", "The student masterlist tool did not load. Reload the page.");
        return;
      }
      box.appendChild(h("p", { class: "field__hint" },
        "Files are stored privately in Supabase. Only you can open them; they are not shown to students."));
      examFiles(ctx, box, true);
    }
    draw();
  }

  T.page("uploads", function (ctx) {
    if (ctx.session && ctx.session.identitySession && ExamApp.teacherLoadOut) return liveUploads(ctx);
    ctx.root.appendChild(T.pageHead("Upload Center", "Attach reviewers, reference sheets and answer sheets to your examinations."));
    var canUpload = ExamApp.teacherPolicy.can(ctx.profile, "upload.manage");
    if (!canUpload) {
      var d0 = h("div"); T.empty(d0, "Permission required", "Your account cannot upload files. Request the permission in the Appeal Center."); ctx.root.appendChild(d0); return;
    }
    examFiles(ctx, ctx.root, false);
  });

  /* Upload a file to one examination + the list of uploaded files.
     live = Supabase Storage (the file is sent as is); otherwise the mock
     store, which keeps the file as a data URL in this browser. */
  function examFiles(ctx, root, live) {
    var exams = [];
    var examSel = T.field({ label: "Examination", type: "select", options: [["", "Loading…"]] });
    var fileInput = h("input", { type: "file", accept: EXT_ACCEPT, id: "upl-file", class: "t-file-input" });
    var fileErr = h("p", { class: "field__error", id: "upl-file-error", hidden: true });
    var progress = h("div", { class: "progress", hidden: true }, [
      h("div", { class: "progress__label" }, [h("span", { "data-label": "" }, "Reading file"), h("span", { "data-pct": "" }, "0%")]),
      h("div", { class: "progress__track" }, h("div", { class: "progress__bar" })),
    ]);
    var uploadBtn = T.btn("Upload", { primary: true, small: false, onClick: upload });
    var filterSel = T.field({ label: "Show files for", type: "select", options: [["", "All my examinations"]] });

    root.appendChild(T.section("Upload a file", h("div", { class: "stack" }, [
      examSel.wrap,
      h("div", { class: "field" }, [h("label", { class: "field__label", for: "upl-file" }, "File"), fileInput,
        h("p", { class: "field__hint" }, "PDF, PNG, JPEG or Word (.docx) · up to " + T.bytes(LIMIT) + "."), fileErr]),
      progress,
      h("div", { class: "t-row-actions" }, uploadBtn),
    ])));
    var listBox = h("div");
    root.appendChild(T.section("Files", h("div", null, [h("div", { class: "t-toolbar" }, filterSel.wrap), listBox])));

    var key = null;
    fileInput.addEventListener("change", function () { key = null; fileErr.hidden = true; fileInput.removeAttribute("aria-invalid"); });

    api.listExams(ctx.token).then(function (list) {
      exams = list.filter(function (e) { return e.status !== "archived"; });
      examSel.input.innerHTML = "";
      if (!exams.length) examSel.input.appendChild(h("option", { value: "" }, "No examinations yet — create one in the Examination Center"));
      list.forEach(function (e) {
        var label = (e.title || "Untitled examination") + " — " + e.subjectCode + " · " + e.section;
        if (e.status !== "archived") examSel.input.appendChild(h("option", { value: e.id }, label));
        filterSel.input.appendChild(h("option", { value: e.id }, label));
      });
      var want = T.param("exam");
      if (want) { examSel.input.value = want; filterSel.input.value = want; }
      loadList();
    }, function (err) { T.showError(ctx.alert, err); });
    filterSel.input.addEventListener("change", loadList);

    function setProgress(p, label) {
      progress.hidden = false;
      progress.querySelector(".progress__bar").style.width = Math.round(p * 100) + "%";
      progress.querySelector("[data-pct]").textContent = Math.round(p * 100) + "%";
      if (label) progress.querySelector("[data-label]").textContent = label;
    }

    function fail(msg) { fileErr.textContent = msg; fileErr.hidden = false; fileInput.setAttribute("aria-invalid", "true"); fileInput.focus(); }

    function upload() {
      var file = fileInput.files[0];
      if (!examSel.input.value) return fail("Choose an examination first.");
      if (!file) return fail("Choose a file.");
      var problem = localCheck(file);
      if (problem) return fail(problem);
      ui.setBusy(uploadBtn, true, "Uploading…");
      key = key || api.idempotencyKey("upl");      // same key if the teacher retries this file
      var read = live ? Promise.resolve(null) : readFile(file, function (p) { setProgress(p * 0.6, "Reading file"); });
      read.then(function (dataUrl) {
        setProgress(live ? 0.3 : 0.7, "Sending to the server");
        return api.uploadFile(ctx.token, examSel.input.value, { name: file.name, type: file.type, size: file.size, dataUrl: dataUrl, blob: file, idempotencyKey: key });
      }).then(function (u) {
        setProgress(1, "Uploaded");
        ui.setBusy(uploadBtn, false);
        T.announce(u.name + " uploaded.");
        fileInput.value = ""; key = null;
        setTimeout(function () { progress.hidden = true; }, 1200);
        loadList();
      }, function (err) {
        ui.setBusy(uploadBtn, false);
        progress.hidden = true;
        if (T.handleAuth(err)) return;
        if (!api.isRetryable(err)) key = null;
        fail(ui.errorMessage(err) + (api.isRetryable(err) || err.code === "UPLOAD_FAILED" ? " Press Upload to try again." : ""));
      });
    }

    function loadList() {
      T.loadRegion(listBox, "Loading files", function () {
        return api.listUploads(ctx.token, { examId: filterSel.input.value || undefined }).then(function (files) {
          listBox.innerHTML = "";
          if (!files.length) return T.empty(listBox, "No files", "Uploaded files appear here.");
          listBox.appendChild(T.table([
            { label: "File", render: function (f) { return f.name; } },
            { label: "Examination", render: function (f) { return h("span", null, [h("a", { href: T.links.examPreview(f.examId) }, f.examTitle), " · " + f.classLabel]); } },
            { label: "Size", num: true, render: function (f) { return T.bytes(f.size); } },
            { label: "Uploaded", render: function (f) { return ui.formatDate(f.uploadedAt); } },
            { label: "Scan", render: function (f) { return f.scan; } },
            { label: "Actions", render: function (f) {
              return h("div", { class: "t-row-actions" }, [
                f.previewable ? T.btn("Preview", { onClick: function () { open(f, true); }, aria: "Preview " + f.name }) : null,
                T.btn("Download", { onClick: function () { open(f, false); }, aria: "Download " + f.name }),
                T.btn("Replace", { onClick: function () { replace(f); }, aria: "Replace " + f.name }),
                T.btn("Remove", { danger: true, onClick: function () { remove(f); }, aria: "Remove " + f.name }),
              ]);
            } },
          ], files, { label: "Uploaded files" }));
        });
      });
    }

    function open(f, preview) {
      api.getUploadContent(ctx.token, f.id).then(function (c) {
        var url = c.blob ? URL.createObjectURL(c.blob) : dataUrlToBlobUrl(c.dataUrl);
        if (!preview) {
          var a = h("a", { href: url, download: c.name }); document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
          return;
        }
        var media = c.type.indexOf("image/") === 0 ? h("img", { src: url, alt: "Preview of " + c.name, class: "t-file-preview" })
          : h("iframe", { src: url, title: "Preview of " + c.name, class: "t-file-preview t-file-preview--doc" });
        T.dialog({ title: c.name, eyebrow: "Preview", xwide: true, body: media, onClose: function () { URL.revokeObjectURL(url); } });
      }, function (err) { T.showError(ctx.alert, err); });
    }

    function replace(f) {
      var inp = h("input", { type: "file", accept: EXT_ACCEPT, id: "rep-file" });
      var err = h("p", { class: "field__error", hidden: true });
      T.dialog({ title: "Replace " + f.name, eyebrow: "Upload Center", lead: "The old file is kept until the new one is confirmed by the server.",
        body: h("div", { class: "field" }, [h("label", { class: "field__label", for: "rep-file" }, "New file"), inp, err]),
        actions: [{ label: "Cancel" }, { label: "Replace", primary: true, onClick: function () {
          var file = inp.files[0];
          var p = !file ? "Choose a file." : localCheck(file);
          if (p) { err.textContent = p; err.hidden = false; return true; }
          return (live ? Promise.resolve(null) : readFile(file, function () {})).then(function (dataUrl) {
            return api.replaceUpload(ctx.token, f.id, { name: file.name, type: file.type, size: file.size, dataUrl: dataUrl, blob: file, baseVersion: f.version });
          }).then(function () { T.announce("File replaced."); loadList(); }, function (e) { if (e.code === "VERSION_CONFLICT") loadList(); throw e; });
        } }] });
    }

    function remove(f) {
      T.confirm({ title: "Remove " + f.name + "?", message: "The file is deleted from this examination. This cannot be undone.", confirmLabel: "Remove" }).then(function (y) {
        if (y) api.removeUpload(ctx.token, f.id).then(function () { T.announce("File removed."); loadList(); }, function (err) { T.showError(ctx.alert, err); });
      });
    }
  }
})(window.ExamApp);
