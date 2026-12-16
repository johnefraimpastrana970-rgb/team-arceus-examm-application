/* ==========================================================================
   Classroom UI — shared renderers used by the dashboard (classroom home)
   and the class page: class cards, exam cards, stream posts, and the
   Join Class / View Examination / confirm dialogs.

   Every value from the API is inserted with textContent or esc().
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var C = ExamApp.classroom;
  var ui = ExamApp.ui;
  var routes = ExamApp.config.routes;

  /* ---- small helpers ---------------------------------------------------- */

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function classUrl(classId, tab) {
    return routes.classroom + "?id=" + encodeURIComponent(classId) + (tab ? "#" + tab : "");
  }

  var rtf = typeof Intl.RelativeTimeFormat === "function" ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;

  function relative(isoStr) {
    var diff = Date.parse(isoStr) - Date.now();
    var abs = Math.abs(diff);
    var units = [["day", 864e5], ["hour", 36e5], ["minute", 6e4]];
    for (var i = 0; i < units.length; i++) {
      if (abs >= units[i][1] || units[i][0] === "minute") {
        var n = Math.round(diff / units[i][1]);
        if (!rtf) return ui.formatDate(isoStr);
        return rtf.format(n, units[i][0]);
      }
    }
    return ui.formatDate(isoStr);
  }

  function duration(min) {
    if (min < 60) return min + " min";
    var h = Math.floor(min / 60), m = min % 60;
    return h + " hr" + (h > 1 ? "s" : "") + (m ? " " + m + " min" : "");
  }

  var TONE_CLASS = { success: "badge--success", warning: "badge--warning", error: "badge--error", info: "badge--info", neutral: "" };

  function statusBadge(status) {
    var s = C.EXAM_STATUS[status] || { label: status, tone: "neutral" };
    var b = el("span", "badge " + (TONE_CLASS[s.tone] || ""), s.label);
    b.classList.add("cr-status");
    return b;
  }

  function demoBadge() {
    var b = el("span", "badge badge--mock", "Demo class");
    b.title = "Demonstration content — not a real class";
    return b;
  }

  var ICON = {
    announcement: '<path d="M4 10v4h3l6 4V6L7 10H4Z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
    exam:         '<rect x="5" y="3" width="14" height="18"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    notification: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    activity:     '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    search:       '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    plus:         '<path d="M12 5v14M5 12h14"/>',
    copy:         '<rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/>',
    user:         '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    calendar:     '<rect x="4" y="5" width="16" height="16"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    star:         '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>',
    monitor:      '<rect x="3" y="4" width="18" height="12"/><path d="M8 20h8M12 16v4"/>',
  };

  function icon(name, cls) {
    return '<svg class="' + (cls || "cr-icon") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON[name] || "") + "</svg>";
  }

  var POST_LABEL = { announcement: "Announcement", exam: "Examination", notification: "Instructor notice", activity: "Activity" };

  /* ---- banner ----------------------------------------------------------- */

  function banner(c, opts) {
    opts = opts || {};
    var b = el("div", "cr-banner cr-banner--" + (c.theme || "orange") + (opts.large ? " cr-banner--lg" : ""));
    b.innerHTML = '<span class="cr-banner__glyph" aria-hidden="true">' + esc(c.glyph || "Σ") + "</span>" +
      '<span class="cr-banner__grid" aria-hidden="true"></span>';
    if (c.demo) {
      var r = el("span", "cr-banner__ribbon", "Demo");
      r.setAttribute("aria-hidden", "true");
      b.appendChild(r);
    }
    return b;
  }

  /* ---- class card --------------------------------------------------------
     opts.onRestore(summary) → adds a Restore button (archived view).        */
  function classCard(c, opts) {
    opts = opts || {};
    var card = el("article", "cr-card fade-in");
    card.appendChild(banner(c));

    var head = el("div", "cr-card__head");
    var h = el("h3", "cr-card__title");
    var a = el("a", "cr-card__link", c.title);
    a.href = classUrl(c.id);
    h.appendChild(a);
    head.appendChild(h);
    head.appendChild(el("p", "cr-card__section", c.subjectCode + " · " + c.section));
    card.appendChild(head);

    var body = el("div", "cr-card__body");
    var inst = el("p", "cr-card__instructor");
    inst.innerHTML = icon("user", "cr-icon cr-icon--sm");
    inst.appendChild(document.createTextNode(c.instructorName));
    body.appendChild(inst);
    body.appendChild(el("p", "cr-card__desc", c.description));
    card.appendChild(body);

    var foot = el("div", "cr-card__foot");
    var badges = el("div", "cr-card__badges");
    if (c.demo) badges.appendChild(demoBadge());
    if (c.archived) badges.appendChild(el("span", "badge", "Archived"));
    foot.appendChild(badges);

    if (c.nextExam && !c.archived) {
      var next = el("p", "cr-card__next");
      var lbl = c.nextExam.status === "upcoming" ? "Opens " + relative(c.nextExam.availableAt) : "Due " + relative(c.nextExam.deadline);
      next.appendChild(el("strong", null, lbl + ": "));
      next.appendChild(document.createTextNode(c.nextExam.title));
      foot.appendChild(next);
    } else if (!c.archived && c.academicOnly) {
      foot.appendChild(el("p", "cr-card__next text-muted", "Open the class to see its examinations."));
    } else if (!c.archived) {
      foot.appendChild(el("p", "cr-card__next text-muted", "No open examinations."));
    }

    if (opts.onRestore) {
      var btn = el("button", "btn btn--ghost btn--sm cr-card__action", "Restore");
      btn.type = "button";
      btn.setAttribute("aria-label", "Restore " + c.title + " to My Classes");
      btn.addEventListener("click", function () { opts.onRestore(c, btn); });
      foot.appendChild(btn);
    }
    card.appendChild(foot);
    return card;
  }

  /* ---- exam card ---------------------------------------------------------
     opts.onView(exam) → handler for "View examination".
     opts.showClass   → include the class link (dashboard lists).           */
  function examCard(x, opts) {
    opts = opts || {};
    var card = el("article", "cr-exam cut-frame fade-in cr-exam--" + x.status);

    var top = el("div", "cr-exam__top");
    top.appendChild(el("span", "cr-exam__type", x.type));
    var badges = el("span", "cr-exam__badges");
    badges.appendChild(statusBadge(x.status));
    if (x.demo) badges.appendChild(el("span", "badge badge--mock", "Demo"));
    top.appendChild(badges);
    card.appendChild(top);

    card.appendChild(el("h3", "cr-exam__title", x.title));

    var dl = el("dl", "cr-exam__meta");
    function row(k, v) { dl.appendChild(el("dt", null, k)); var dd = el("dd"); if (typeof v === "string") dd.textContent = v; else dd.appendChild(v); dl.appendChild(dd); }
    if (opts.showClass) {
      var link = el("a", null, x.subjectCode + " · " + x.subject);
      link.href = classUrl(x.classId, "classwork");
      row("Subject", link);
    } else {
      row("Subject", x.subjectCode + " · " + x.subject);
    }
    row("Instructor", x.instructor);
    row("Schedule", ui.formatDate(x.availableAt));
    row("Deadline", ui.formatDate(x.deadline));
    row("Duration", duration(x.durationMinutes) + " · " + x.questionCount + " questions");
    row("Attempts", x.attemptsUsed + " of " + x.attemptsAllowed + " used");
    if (x.result) row("Score", x.result.score + " / " + x.result.total + " (" + x.result.percentage + "%)");
    card.appendChild(dl);

    var foot = el("div", "cr-exam__foot");
    foot.appendChild(el("p", "cr-exam__when", whenLine(x)));
    var actions = el("div", "cr-exam__actions");
    if (x.canStart && opts.allowTake !== false) {
      var take = el("a", "btn btn--primary btn--sm", x.status === "in-progress" ? "Resume" : "Take");
      take.href = examTakeUrl(x.id);
      take.setAttribute("aria-label", (x.status === "in-progress" ? "Resume " : "Take ") + x.title);
      actions.appendChild(take);
    }
    var btn = el("button", "btn btn--ghost btn--sm", "View examination");
    btn.type = "button";
    btn.setAttribute("aria-label", "View examination: " + x.title);
    btn.addEventListener("click", function () { if (opts.onView) opts.onView(x, btn); });
    actions.appendChild(btn);
    foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }

  function examTakeUrl(examId) { return routes.examTake + "?exam=" + encodeURIComponent(examId); }

  /* ---- loading placeholder (student pages only) -------------------------
     Replaces the box's content with grey placeholder shapes. The wrapper is
     the live status (aria-busy + hidden label), so it goes away as soon as the
     page renders real content into the box. opts: { label, kind: "rows" | "cards", count } */
  function skeleton(box, opts) {
    opts = opts || {};
    var kind = opts.kind === "cards" ? "cards" : "rows";
    var wrap = el("div", "cr-skel cr-skel--" + kind);
    wrap.setAttribute("role", "status");
    wrap.setAttribute("aria-busy", "true");
    wrap.appendChild(el("span", "visually-hidden", opts.label || "Loading…"));
    for (var i = 0; i < (opts.count || 3); i++) {
      var item = el("div", "cr-skel__item");
      item.setAttribute("aria-hidden", "true");
      item.appendChild(el("span", "cr-skel__line cr-skel__line--short"));
      item.appendChild(el("span", "cr-skel__line"));
      if (kind === "cards") item.appendChild(el("span", "cr-skel__line cr-skel__line--mid"));
      wrap.appendChild(item);
    }
    box.innerHTML = "";
    box.appendChild(wrap);
  }

  function whenLine(x) {
    var a = x.activeAttempt;
    switch (x.status) {
      case "upcoming":    return "Opens " + relative(x.availableAt);
      case "available":   return x.hasSubmission ? "Submitted · retake closes " + relative(x.deadline) : "Closes " + relative(x.deadline);
      case "in-progress": return "Started " + relative(a ? a.startedAt : x.availableAt) + " · time ends " + relative(a ? a.endsAt : x.deadline);
      case "submitted":   return (x.lastSubmitReason === "timeout" ? "Auto-submitted " : "Submitted ") + relative(x.lastSubmittedAt || x.deadline) + " · awaiting results";
      case "released":    return "Results released " + relative(x.result.releasedAt);
      case "expired":     return "Closed " + relative(x.deadline) + " · not taken";
      default:            return "";
    }
  }

  function fileSize(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return Math.round(n / 1024) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  /* ---- stream post -------------------------------------------------------
     opts.onViewExam(examId) ; opts.showClass → class name + link.         */
  function postItem(p, opts) {
    opts = opts || {};
    var li = el("li", "cr-post cut-frame fade-in cr-post--" + p.type);
    var ic = el("div", "cr-post__icon");
    ic.innerHTML = icon(p.type);
    li.appendChild(ic);

    var main = el("div", "cr-post__main");
    var meta = el("p", "cr-post__meta");
    meta.appendChild(el("span", "cr-post__kind", POST_LABEL[p.type] || p.type));
    if (opts.showClass) {
      var a = el("a", "cr-post__class", p.subjectCode);
      a.href = classUrl(p.classId);
      meta.appendChild(a);
    }
    var time = el("time", null, relative(p.postedAt));
    time.dateTime = p.postedAt;
    time.title = ui.formatDate(p.postedAt);
    meta.appendChild(time);
    main.appendChild(meta);

    if (p.pinned && !opts.showClass) meta.appendChild(el("span", "badge", "Pinned"));
    if (p.read === false) meta.appendChild(el("span", "badge", "New"));
    main.appendChild(el("h3", "cr-post__title", p.title));
    main.appendChild(el("p", "cr-post__body", p.body));
    main.appendChild(el("p", "cr-post__author", p.author));

    // Attachments (live announcements): each downloads through a server-checked call.
    var files = (p.attachments || []).filter(function (f) { return f && typeof f.download === "function"; });
    if (files.length) {
      var list = el("ul", "cr-post__files");
      list.setAttribute("aria-label", "Attachments");
      files.forEach(function (f) {
        var li = el("li");
        var b = el("button", "link-btn", f.name + (f.size ? " (" + fileSize(f.size) + ")" : ""));
        b.type = "button";
        b.setAttribute("aria-label", "Download " + f.name);
        var note = el("span", "cr-post__file-error text-muted");
        note.setAttribute("role", "status");
        b.addEventListener("click", function () {
          b.disabled = true; note.textContent = "";
          f.download().then(function (out) {
            var url = URL.createObjectURL(out.blob);
            var a = document.createElement("a");
            a.href = url; a.download = out.name; a.hidden = true;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
          }, function (err) {
            note.textContent = " " + ui.errorMessage(err);
          }).then(function () { b.disabled = false; });
        });
        li.appendChild(b);
        li.appendChild(note);
        list.appendChild(li);
      });
      main.appendChild(list);
    }

    if (p.examId && opts.onViewExam) {
      var btn = el("button", "link-btn cr-post__exam", "View examination");
      btn.type = "button";
      btn.addEventListener("click", function () { opts.onViewExam(p.examId, btn); });
      main.appendChild(btn);
    }
    li.appendChild(main);
    return li;
  }

  /* ---- dialogs ---------------------------------------------------------- */

  function makeDialog(id, labelId) {
    var d = el("dialog", "cr-dialog");
    d.id = id;
    d.setAttribute("aria-labelledby", labelId);
    document.body.appendChild(d);
    // Click on the backdrop closes it.
    d.addEventListener("click", function (e) { if (e.target === d) d.close(); });
    return d;
  }

  function openDialog(d, returnFocus) {
    d._returnFocus = returnFocus || document.activeElement;
    if (!d.open) d.showModal();
  }

  function wireReturnFocus(d) {
    d.addEventListener("close", function () {
      var f = d._returnFocus;
      d._returnFocus = null;
      if (f && document.contains(f) && typeof f.focus === "function") f.focus();
    });
  }

  /* View Examination ------------------------------------------------------ */

  var examDialog = null;

  function statusNote(x) {
    var a = x.activeAttempt;
    switch (x.status) {
      case "upcoming":    return "This examination opens on " + ui.formatDate(x.availableAt) + " and closes on " + ui.formatDate(x.deadline) + ".";
      case "available":   return "Open now until " + ui.formatDate(x.deadline) + ". Once started, you have " + duration(x.durationMinutes) + " to finish (or until the deadline, whichever comes first).";
      case "in-progress": return "Your attempt started " + ui.formatDate(a.startedAt) + ". The timer keeps running; time ends " + ui.formatDate(a.endsAt) + ".";
      case "submitted":   return (x.lastSubmitReason === "timeout" ? "Automatically submitted when time ended on " : "Submitted on ") + ui.formatDate(x.lastSubmittedAt) + ". Results appear in My Results after your instructor releases them.";
      case "released":    return "Results released " + ui.formatDate(x.result.releasedAt) + ". Score: " + x.result.score + " / " + x.result.total + " (" + x.result.percentage + "%).";
      case "expired":     return "The deadline passed on " + ui.formatDate(x.deadline) + " without an attempt.";
      default:            return "";
    }
  }

  function renderExamDetail(body, x, opts) {
    body.innerHTML = "";
    var head = el("div", "cr-dialog__head");
    head.appendChild(el("p", "cr-dialog__eyebrow", x.type + " · " + x.subjectCode));
    var h = el("h2", "cr-dialog__title", x.title);
    h.id = "cr-exam-title";
    h.tabIndex = -1;
    head.appendChild(h);
    var badges = el("div", "cr-exam__badges");
    badges.appendChild(statusBadge(x.status));
    if (x.demo) badges.appendChild(el("span", "badge badge--mock", "Demo examination"));
    head.appendChild(badges);
    body.appendChild(head);

    var note = el("div", "notice cut-frame cr-dialog__note");
    note.appendChild(el("p", null, statusNote(x)));
    body.appendChild(note);

    var kv = el("dl", "kv cut-frame");
    var toolNames = x.tools.map(function (t) { return C.TOOLS[t] || t; });
    [["Subject", x.subjectCode + " · " + x.subject], ["Section", x.section], ["Instructor", x.instructor],
     ["Type", x.type], ["Opens", ui.formatDate(x.availableAt)], ["Deadline", ui.formatDate(x.deadline)],
     ["Duration", duration(x.durationMinutes)], ["Questions", x.questionCount + " · " + x.totalPoints + " points"],
     ["Attempts", x.attemptsUsed + " of " + x.attemptsAllowed + " used"],
     ["Identity check", x.verificationRequired ? "Gmail code before starting" : "Not required"],
     ["Allowed tools", toolNames.length ? toolNames.join(", ") : "None"]].forEach(function (r) {
      kv.appendChild(el("dt", null, r[0]));
      kv.appendChild(el("dd", null, r[1]));
    });
    body.appendChild(kv);
    if (x.questionTypes && x.questionTypes.length) {
      var qt = el("p", "text-muted cr-dialog__types");
      qt.textContent = "Question types: " + x.questionTypes.map(function (t) { return C.QUESTION_TYPES[t] || t; }).join(", ") + ".";
      body.appendChild(qt);
    }

    if (x.coverage && x.coverage.length) {
      body.appendChild(el("h3", "section-title cr-dialog__sub", "Coverage"));
      var ul = el("ul", "cr-list");
      x.coverage.forEach(function (c) { ul.appendChild(el("li", null, c)); });
      body.appendChild(ul);
    }
    if (x.instructions && x.instructions.length) {
      body.appendChild(el("h3", "section-title cr-dialog__sub", "Instructions"));
      var ol = el("ol", "cr-list");
      x.instructions.forEach(function (c) { ol.appendChild(el("li", null, c)); });
      body.appendChild(ol);
    }

    if (x.startBlock && x.status !== "released" && x.status !== "submitted" && x.status !== "expired") {
      var blk = el("p", "cr-dialog__block");
      blk.textContent = x.startBlock.message;
      body.appendChild(blk);
    }

    var actions = el("div", "form-actions cr-dialog__actions");
    if (opts.showClassLink) {
      var a = el("a", "btn btn--ghost", "Open class");
      a.href = classUrl(x.classId, "classwork");
      actions.appendChild(a);
    }
    if (x.status === "released") {
      var r = el("a", "btn btn--ghost", "View result");
      r.href = routes.results + "#" + encodeURIComponent(x.id);
      actions.appendChild(r);
    }
    var close = el("button", "btn " + (x.canStart ? "btn--ghost" : "btn--primary"), "Close");
    close.type = "button";
    close.addEventListener("click", function () { examDialog.close(); });
    actions.appendChild(close);
    if (x.canStart) {
      var take = el("a", "btn btn--primary", x.status === "in-progress" ? "Resume examination" : "Take examination");
      take.href = examTakeUrl(x.id);
      actions.appendChild(take);
    }
    body.appendChild(actions);
    h.focus();
  }

  function loadExam(body, token, examId, opts) {
    ui.renderState(body, { tone: "busy", title: "Loading examination", text: "Fetching the schedule and instructions…" });
    C.getExam(token, examId).then(function (x) {
      renderExamDetail(body, x, opts);
    }).catch(function (err) {
      ui.renderState(body, { tone: "error", title: "Unable to load examination", text: ui.errorMessage(err) });
      var actions = el("div", "form-actions cr-dialog__actions");
      var retry = el("button", "btn btn--ghost", "Try again");
      retry.type = "button";
      retry.addEventListener("click", function () { loadExam(body, token, examId, opts); });
      var close = el("button", "btn btn--primary", "Close");
      close.type = "button";
      close.addEventListener("click", function () { examDialog.close(); });
      actions.appendChild(retry);
      actions.appendChild(close);
      body.appendChild(actions);
      retry.focus();
    });
  }

  function openExam(token, examId, opts, trigger) {
    if (!examDialog) {
      examDialog = makeDialog("cr-exam-dialog", "cr-exam-title");
      examDialog.classList.add("cr-dialog--wide");
      examDialog.innerHTML = '<div class="cr-dialog__body"></div>';
      wireReturnFocus(examDialog);
    }
    var body = examDialog.querySelector(".cr-dialog__body");
    openDialog(examDialog, trigger);
    loadExam(body, token, examId, opts || {});
  }

  /* Join Class -------------------------------------------------------------- */

  var joinDialog = null;

  function buildJoin() {
    var d = makeDialog("cr-join-dialog", "cr-join-title");
    d.innerHTML =
      '<div class="cr-dialog__body">' +
        '<div class="cr-dialog__head">' +
          '<p class="cr-dialog__eyebrow">Classroom</p>' +
          '<h2 class="cr-dialog__title" id="cr-join-title" tabindex="-1">Join a class</h2>' +
        "</div>" +
        '<div class="alert cut-frame" id="cr-join-alert" role="alert" tabindex="-1" hidden></div>' +

        '<form data-step="code" novalidate>' +
          '<p class="text-muted cr-dialog__lead">Enter the class code your instructor gave you. Spaces and hyphens are ignored.</p>' +
          '<div class="field">' +
            '<label class="field__label" for="cr-join-code">Class code</label>' +
            '<div class="field__glow"><div class="input-frame cut-frame cut-frame--sm">' +
              '<input class="input cr-code-input" id="cr-join-code" name="code" type="text" inputmode="text" autocomplete="off" ' +
                'autocapitalize="characters" spellcheck="false" maxlength="20" placeholder="e.g. ABCD1234" aria-describedby="cr-join-code-hint cr-join-code-error">' +
            "</div></div>" +
            '<p class="field__hint" id="cr-join-code-hint">6–12 letters or numbers.</p>' +
            '<p class="field__error" id="cr-join-code-error" hidden></p>' +
            '<p class="cr-join__exists" hidden></p>' +
          "</div>" +
          '<div class="form-actions cr-dialog__actions">' +
            '<button class="btn btn--ghost" type="button" data-close>Cancel</button>' +
            '<button class="btn btn--primary" type="submit" data-find>Find class</button>' +
          "</div>" +
        "</form>" +

        '<div data-step="preview" hidden>' +
          '<h3 class="section-title" data-step-focus tabindex="-1">Is this the right class?</h3>' +
          '<div class="cr-join__preview"></div>' +
          '<p class="text-muted cr-dialog__lead">Joining adds this class to your dashboard. Your instructor will see you in the class list.</p>' +
          '<div class="form-actions cr-dialog__actions">' +
            '<button class="btn btn--ghost" type="button" data-back>Back</button>' +
            '<button class="btn btn--primary" type="button" data-join>Join class</button>' +
          "</div>" +
        "</div>" +

        '<div data-step="done" hidden>' +
          '<div class="cr-join__done"></div>' +
          '<div class="form-actions cr-dialog__actions">' +
            '<button class="btn btn--ghost" type="button" data-close>Done</button>' +
            '<a class="btn btn--primary" data-open-class href="#">Open class</a>' +
          "</div>" +
        "</div>" +
      "</div>";
    wireReturnFocus(d);
    return d;
  }

  /* Listeners are attached once; each opening sets joinCtx. */
  var joinCtx = { token: null, opts: {} };

  function wireJoin(d) {
    var root = d.querySelector(".cr-dialog__body");
    var form = d.querySelector('[data-step="code"]');
    var input = d.querySelector("#cr-join-code");
    var findBtn = d.querySelector("[data-find]");
    var joinBtn = d.querySelector("[data-join]");
    var exists = d.querySelector(".cr-join__exists");
    var alertEl = d.querySelector("#cr-join-alert");
    var KNOWN = {
      CODE_FORMAT: 1, CLASS_NOT_FOUND: 1, ALREADY_ENROLLED: 1, JOIN_RATE_LIMITED: 1,
      INVALID_CLASS_CODE: 1, NOT_ELIGIBLE: 1, STUDENT_SESSION_INVALID: 1, NO_CLASS_ACCESS: 1,
    };

    /* No access: say so and let the student email the instructor to appeal. */
    function showNoAccess(info) {
      ui.setFieldError(input, "Sorry, you don't have access to this class.");
      exists.innerHTML = "";
      exists.hidden = false;
      var email = info && typeof info.teacherEmail === "string" && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(info.teacherEmail)
        ? info.teacherEmail : "";
      var who = info && info.teacherName ? info.teacherName : "your instructor";
      var cls = info && info.subjectCode ? info.subjectCode + (info.subjectName ? " – " + info.subjectName : "") + (info.section ? " (" + info.section + ")" : "") : "this class";
      exists.appendChild(el("span", null, "You are not on the class list for " + cls + ". "));
      if (!email) {
        exists.appendChild(el("span", null, "Ask " + who + " to add you."));
        return;
      }
      var subject = "Class access request – " + (info.subjectCode || "class") + (info.section ? " · " + info.section : "");
      var body = "Good day, " + who + ".\n\n" +
        "I would like to ask for access to your class " + cls + ". I could not join it with the class code because I am not on the class list.\n\n" +
        "Student ID: " + (info.studentId || "") + "\nName: " + (info.studentName || "") + "\n\nThank you.";
      exists.appendChild(el("span", null, "Ask " + who + " for access: "));
      var gmail = el("a", null, "Email your instructor in Gmail");
      gmail.href = "https://mail.google.com/mail/?view=cm&fs=1&to=" + encodeURIComponent(email) +
        "&su=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
      gmail.target = "_blank";
      gmail.rel = "noopener noreferrer";
      exists.appendChild(gmail);
      exists.appendChild(el("span", null, " · "));
      var mail = el("a", null, "use another email app");
      mail.href = "mailto:" + encodeURIComponent(email) + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
      exists.appendChild(mail);
      exists.appendChild(el("span", null, " (" + email + ")"));
    }

    function showCodeError(message, enrolled) {
      ui.setFieldError(input, message);
      exists.innerHTML = "";
      exists.hidden = !enrolled;
      if (enrolled) {
        var a = el("a", null, enrolled.archived ? "Go to Archived classes" : "Open the class");
        a.href = enrolled.archived ? routes.archived : classUrl(enrolled.classId);
        a.addEventListener("click", function () { d.close(); });
        exists.appendChild(a);
      }
    }

    function handleCodeFailure(err) {
      ui.showStep(root, "code", false);
      if (err.code === "NO_CLASS_ACCESS") showNoAccess(err.details);
      else showCodeError(err.message, err.code === "ALREADY_ENROLLED" ? err.details : null);
      input.focus();
    }

    d.querySelectorAll("[data-close]").forEach(function (b) {
      b.addEventListener("click", function () { d.close(); });
    });

    input.addEventListener("input", function () {
      if (input.getAttribute("aria-invalid")) showCodeError("");
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (findBtn.getAttribute("aria-busy") === "true") return;
      ui.hideAlert(alertEl);
      var msg = C.codeError(input.value);
      if (msg) { showCodeError(msg); input.focus(); return; }
      showCodeError("");
      ui.setBusy(findBtn, true, "Checking code");
      C.findClassByCode(joinCtx.token, input.value).then(function (p) {
        renderPreview(d.querySelector(".cr-join__preview"), p);
        ui.showStep(root, "preview");
      }).catch(function (err) {
        if (KNOWN[err && err.code]) handleCodeFailure(err);
        else ui.showAlert(alertEl, { title: "Unable to check the code", message: ui.errorMessage(err) });
      }).then(function () { ui.setBusy(findBtn, false); });
    });

    d.querySelector("[data-back]").addEventListener("click", function () {
      ui.hideAlert(alertEl);
      ui.showStep(root, "code", false);
      input.focus();
    });

    joinBtn.addEventListener("click", function () {
      if (joinBtn.getAttribute("aria-busy") === "true") return;
      ui.hideAlert(alertEl);
      ui.setBusy(joinBtn, true, "Joining");
      C.joinClass(joinCtx.token, input.value).then(function (summary) {
        ui.renderState(d.querySelector(".cr-join__done"), { tone: "success", title: "You joined " + summary.title,
          text: summary.subjectCode + " · " + summary.section + " is now on your dashboard." });
        var open = d.querySelector("[data-open-class]");
        open.hidden = false;
        open.href = classUrl(summary.id);
        ui.showStep(root, "done", false);
        if (open.hidden) d.querySelector("[data-close]").focus();
        else open.focus();
        if (joinCtx.opts.onJoined) joinCtx.opts.onJoined(summary);
      }).catch(function (err) {
        if (KNOWN[err && err.code]) handleCodeFailure(err);
        else ui.showAlert(alertEl, { title: "Unable to join", message: ui.errorMessage(err) });
      }).then(function () { ui.setBusy(joinBtn, false); });
    });

    d._reset = function () {
      ui.hideAlert(alertEl);
      input.value = "";
      showCodeError("");
      ui.showStep(root, "code", false);
    };
  }

  function openJoin(token, opts, trigger) {
    if (!joinDialog) {
      joinDialog = buildJoin();
      wireJoin(joinDialog);
    }
    joinCtx.token = token;
    joinCtx.opts = opts || {};
    joinDialog._reset();
    openDialog(joinDialog, trigger);
    joinDialog.querySelector("#cr-join-code").focus();
  }

  function renderPreview(box, p) {
    box.innerHTML = "";
    var card = el("div", "cr-preview cut-frame");
    card.appendChild(banner(p));
    var inner = el("div", "cr-preview__body");
    var t = el("p", "cr-preview__title", p.title);
    inner.appendChild(t);
    var kv = el("dl", "cr-exam__meta");
    [["Subject code", p.subjectCode], ["Section", p.section], ["Instructor", p.instructorName], ["Members", String(p.memberCount)]]
      .forEach(function (r) { kv.appendChild(el("dt", null, r[0])); kv.appendChild(el("dd", null, r[1])); });
    inner.appendChild(kv);
    inner.appendChild(el("p", "text-muted", p.description));
    if (p.academicOnly) inner.appendChild(el("p", "text-muted", "Enrollment eligibility is verified against the official academic record."));
    if (p.demo) { var b = el("p"); b.appendChild(demoBadge()); inner.appendChild(b); }
    card.appendChild(inner);
    box.appendChild(card);
  }

  /* Confirm ------------------------------------------------------------------
     confirm({ title, text, confirmLabel, danger }) -> Promise<boolean>       */
  var confirmDialog = null;

  function confirm(opts, trigger) {
    if (!confirmDialog) {
      confirmDialog = makeDialog("cr-confirm-dialog", "cr-confirm-title");
      confirmDialog.innerHTML =
        '<div class="cr-dialog__body">' +
          '<h2 class="cr-dialog__title" id="cr-confirm-title"></h2>' +
          '<p class="text-muted cr-dialog__lead" data-text></p>' +
          '<div class="form-actions cr-dialog__actions">' +
            '<button class="btn btn--ghost" type="button" data-no>Cancel</button>' +
            '<button class="btn" type="button" data-yes></button>' +
          "</div>" +
        "</div>";
      wireReturnFocus(confirmDialog);
    }
    var d = confirmDialog;
    d.querySelector("#cr-confirm-title").textContent = opts.title;
    d.querySelector("[data-text]").textContent = opts.text || "";
    var yes = d.querySelector("[data-yes]");
    yes.textContent = opts.confirmLabel || "Confirm";
    yes.className = "btn " + (opts.danger ? "btn--danger" : "btn--primary");
    return new Promise(function (resolve) {
      var answer = false;
      function done() { d.removeEventListener("close", done); resolve(answer); }
      d.querySelector("[data-no]").onclick = function () { d.close(); };
      yes.onclick = function () { answer = true; d.close(); };
      d.addEventListener("close", done);
      openDialog(d, trigger);
      d.querySelector("[data-no]").focus();
    });
  }

  /* ---- rich content: text, MathML, code, diagrams -------------------------
     Content comes from the server. MathML is rebuilt through a whitelist
     (no attributes except safe presentation ones, no foreign elements);
     diagrams are shown as <img> from a data: URL, so SVG never runs as
     live markup in the page.                                               */
  var MATH_TAGS = ["math", "mi", "mn", "mo", "ms", "mtext", "mspace", "mrow", "mfrac", "msqrt", "mroot", "msup", "msub",
    "msubsup", "munder", "mover", "munderover", "mtable", "mtr", "mtd", "mstyle", "mpadded", "mphantom", "menclose", "semantics", "annotation"];
  var MATH_ATTRS = ["mathvariant", "display", "stretchy", "fence", "separator", "lspace", "rspace", "width", "linethickness", "notation", "accent", "columnalign"];
  var MATHML_NS = "http://www.w3.org/1998/Math/MathML";

  function sanitizeMath(markup) {
    var doc = new DOMParser().parseFromString("<root xmlns=\"" + MATHML_NS + "\">" + String(markup || "").replace(/<math>/g, "<math xmlns=\"" + MATHML_NS + "\">") + "</root>", "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return null;
    function copy(node) {
      if (node.nodeType === 3) return document.createTextNode(node.nodeValue);
      if (node.nodeType !== 1) return null;
      var tag = node.localName;
      if (MATH_TAGS.indexOf(tag) === -1) return null;
      var out = document.createElementNS(MATHML_NS, tag);
      for (var i = 0; i < node.attributes.length; i++) {
        var a = node.attributes[i];
        if (MATH_ATTRS.indexOf(a.localName) !== -1 && /^[\w.\s%-]*$/.test(a.value)) out.setAttribute(a.localName, a.value);
      }
      for (var c = node.firstChild; c; c = c.nextSibling) { var k = copy(c); if (k) out.appendChild(k); }
      return out;
    }
    var root = doc.documentElement;
    var frag = document.createDocumentFragment();
    for (var n = root.firstChild; n; n = n.nextSibling) { var k = copy(n); if (k) frag.appendChild(k); }
    return frag;
  }

  function mathNode(markup, fallback) {
    var span = el("span", "cr-math");
    var frag = sanitizeMath(markup);
    if (frag && frag.childNodes.length) span.appendChild(frag);
    else span.textContent = fallback || "";
    return span;
  }

  function svgImage(svg, alt) {
    var img = document.createElement("img");
    img.className = "cr-figure__img";
    img.alt = alt || "";
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(String(svg || ""));
    return img;
  }

  /* blocks: [{t:"text",v}, {t:"math",v}, {t:"code",lang,v}, {t:"image",svg,alt}] */
  function renderBlocks(blocks) {
    var wrap = el("div", "cr-blocks");
    var para = null;
    (blocks || []).forEach(function (b) {
      if (b.t === "text" || b.t === "math") {
        if (!para) { para = el("p", "cr-blocks__p"); wrap.appendChild(para); }
        if (b.t === "text") para.appendChild(document.createTextNode((para.childNodes.length ? " " : "") + b.v + " "));
        else para.appendChild(mathNode(b.v));
        return;
      }
      para = null;
      if (b.t === "code") {
        var pre = el("pre", "cr-code-block");
        pre.setAttribute("data-lang", b.lang || "code");
        pre.setAttribute("tabindex", "0");
        pre.appendChild(el("code", null, b.v));
        wrap.appendChild(pre);
      } else if (b.t === "image") {
        var fig = el("figure", "cr-figure");
        if (typeof b.src === "string") {
          // Teacher's picture (live): only an inline PNG / JPEG is ever shown.
          if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(b.src)) return;
          var img = document.createElement("img");
          img.className = "cr-figure__img";
          img.alt = b.alt || "Figure for this question";
          img.src = b.src;
          img.draggable = false;
          fig.appendChild(img);
        } else {
          fig.appendChild(svgImage(b.svg, b.alt));
        }
        if (b.alt) fig.appendChild(el("figcaption", "cr-figure__cap", b.alt));
        wrap.appendChild(fig);
      }
    });
    return wrap;
  }

  /* ---- calendar event row (dashboard + calendar agenda) ------------------ */

  var EVENT_TYPES = {
    "exam-opens":   { label: "Exam opens",   cls: "exam" },
    "exam-due":     { label: "Exam deadline", cls: "due" },
    "class":        { label: "Class session", cls: "class" },
    "announcement": { label: "Announcement", cls: "announce" },
    "academic":     { label: "Academic event", cls: "academic" },
  };

  var fmtDay = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
  var fmtTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

  function eventWhen(e) {
    if (e.allDay) {
      var s = new Date(e.start), en = new Date(e.end);
      return fmtDay.format(s) + (en.toDateString() !== s.toDateString() ? " – " + fmtDay.format(en) : "") + " · all day";
    }
    return fmtDay.format(new Date(e.start)) + " · " + fmtTime.format(new Date(e.start)) + (e.end ? "–" + fmtTime.format(new Date(e.end)) : "");
  }

  function eventHref(e) {
    if (e.examId) return classUrl(e.classId, "classwork");
    if (e.classId) return classUrl(e.classId, e.type === "announcement" ? "stream" : "about");
    return null;
  }

  function eventItem(e, opts) {
    opts = opts || {};
    var t = EVENT_TYPES[e.type] || { label: e.type, cls: "other" };
    var li = el("li", "cr-agenda__item cr-agenda__item--" + t.cls);
    var main = el(opts.onSelect ? "button" : "div", "cr-agenda__main");
    if (opts.onSelect) { main.type = "button"; main.addEventListener("click", function () { opts.onSelect(e, main); }); }
    var meta = el("p", "cr-agenda__meta");
    meta.appendChild(el("span", "cr-agenda__type", t.label));
    meta.appendChild(document.createTextNode(eventWhen(e)));
    main.appendChild(meta);
    main.appendChild(el("p", "cr-agenda__title", e.title));
    if (e.location) main.appendChild(el("p", "cr-agenda__loc", e.location));
    li.appendChild(main);
    if (!opts.onSelect) {
      var href = eventHref(e);
      if (href) { var a = el("a", "cr-agenda__link", e.examId ? "View" : "Open"); a.href = href; a.setAttribute("aria-label", (e.examId ? "View " : "Open ") + e.title); li.appendChild(a); }
    }
    return li;
  }

  /* ---- notification row ---------------------------------------------------- */

  /* Examination notices (see notificationsFor in the mock) and appeal updates. */
  var NOTE_ICON = { appeal: "activity", "exam-date": "calendar", "special-exam": "star", "f2f-lab": "monitor" };
  var NOTE_LABEL = { appeal: "Appeal", "exam-date": "Possible exam date", "special-exam": "Special examination", "f2f-lab": "Face-to-face · computer lab" };

  /* opts: { token, compact, onChange(n) } — opening marks it read first. */
  function notificationItem(n, opts) {
    opts = opts || {};
    var li = el("li", "cr-note" + (n.read ? "" : " is-unread"));
    li.dataset.id = n.id;
    var ic = el("span", "cr-note__icon cr-note__icon--" + n.type);
    ic.innerHTML = icon(NOTE_ICON[n.type] || "notification");
    li.appendChild(ic);

    var href = linkFor(n.link);
    var body = el(href ? "a" : "div", "cr-note__body");
    if (href) {
      body.href = href;
      body.addEventListener("click", function (ev) {
        if (n.read || !opts.token) return;
        ev.preventDefault();
        C.markNotificationsRead(opts.token, [n.id]).catch(function () {}).then(function () { window.location.href = href; });
      });
    }
    var meta = el("p", "cr-note__meta");
    meta.appendChild(el("span", "cr-note__kind", NOTE_LABEL[n.type] || "Notice"));
    var tm = el("time", null, relative(n.at));
    tm.dateTime = n.at; tm.title = ui.formatDate(n.at);
    meta.appendChild(tm);
    if (!n.read) meta.appendChild(el("span", "visually-hidden", "Unread"));
    body.appendChild(meta);
    body.appendChild(el("p", "cr-note__title", n.title));
    if (n.body && !opts.compact) body.appendChild(el("p", "cr-note__text", n.body));
    li.appendChild(body);

    if (!opts.compact && !n.read && opts.token) {
      var mark = el("button", "link-btn cr-note__mark", "Mark as read");
      mark.type = "button";
      mark.setAttribute("aria-label", "Mark as read: " + n.title);
      mark.addEventListener("click", function () {
        mark.disabled = true;
        C.markNotificationsRead(opts.token, [n.id]).then(function () {
          n.read = true;
          li.classList.remove("is-unread");
          mark.remove();
          if (opts.onChange) opts.onChange(n);
        }).catch(function () { mark.disabled = false; });
      });
      li.appendChild(mark);
    }
    return li;
  }

  /* Where a notification / activity link points. */
  function linkFor(link) {
    if (!link) return null;
    if (link.kind === "appeal") return routes.appeals + (link.reference ? "?ref=" + encodeURIComponent(link.reference) : "");
    if (link.kind === "posted") return routes.answerExam + (link.postId ? "?post=" + encodeURIComponent(link.postId) : "");
    if (link.kind === "class" && link.classId) return classUrl(link.classId);
    if (link.kind === "exam" && link.classId) return classUrl(link.classId, "classwork");
    if (link.kind === "exam") return routes.exams;
    if (link.kind === "results") return routes.results + (link.examId ? "#" + encodeURIComponent(link.examId) : "");
    return null;
  }

  /* One-shot message carried to the next page (e.g. after leaving a class). */
  var FLASH_KEY = "icct-exam.classroom.flash";
  function setFlash(msg) { try { sessionStorage.setItem(FLASH_KEY, JSON.stringify(msg)); } catch (e) { /* ignore */ } }
  function takeFlash() {
    try {
      var raw = sessionStorage.getItem(FLASH_KEY);
      sessionStorage.removeItem(FLASH_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  ExamApp.classroomUI = Object.freeze({
    esc: esc,
    el: el,
    icon: icon,
    classUrl: classUrl,
    relative: relative,
    duration: duration,
    statusBadge: statusBadge,
    demoBadge: demoBadge,
    banner: banner,
    classCard: classCard,
    examCard: examCard,
    postItem: postItem,
    openExam: openExam,
    openJoin: openJoin,
    examTakeUrl: examTakeUrl,
    skeleton: skeleton,
    whenLine: whenLine,
    renderBlocks: renderBlocks,
    mathNode: mathNode,
    linkFor: linkFor,
    eventItem: eventItem,
    eventWhen: eventWhen,
    eventHref: eventHref,
    EVENT_TYPES: EVENT_TYPES,
    notificationItem: notificationItem,
    makeDialog: makeDialog,
    openDialog: openDialog,
    wireReturnFocus: wireReturnFocus,
    confirm: confirm,
    setFlash: setFlash,
    takeFlash: takeFlash,
  });
})(window.ExamApp);
