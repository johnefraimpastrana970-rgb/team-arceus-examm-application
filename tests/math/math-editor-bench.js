/* Test bench wiring (tests/math/math-editor.html). Not loaded by any portal page. */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.math-bench.v1";
  var $ = function (id) { return document.getElementById(id); };
  var editor = null;
  var approved = ["basic"];
  var lastReco = null;

  function list(s) { return String(s || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean); }

  function info() {
    var f = $("topic-form").elements;
    return { subject: f.subject.value, level: f.level.value, topics: list(f.topics.value), subtopics: list(f.subtopics.value),
      about: f.about.value, questions: [f.question.value] };
  }

  function showReco() {
    lastReco = ExamApp.mathTopics.recommend(info());
    var box = $("reco");
    box.innerHTML = "";
    var p = document.createElement("p");
    p.className = "text-muted";
    p.textContent = "Recommended groups are ticked. Review and change them, then the student toolbar updates.";
    box.appendChild(p);
    ExamApp.mathCatalog.groups.forEach(function (g) {
      var row = document.createElement("label");
      row.className = "bench__reco-item";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = g.id;
      cb.checked = lastReco.groups.indexOf(g.id) !== -1;
      cb.disabled = !!g.always;
      cb.addEventListener("change", applyApproval);
      var name = document.createElement("span");
      name.textContent = g.label;
      var why = document.createElement("small");
      why.textContent = (lastReco.reasons[g.id] || []).join(" · ") || g.desc;
      row.appendChild(cb);
      row.appendChild(name);
      row.appendChild(why);
      box.appendChild(row);
    });
    applyApproval();
  }

  function applyApproval() {
    approved = Array.prototype.slice.call($("reco").querySelectorAll("input:checked")).map(function (c) { return c.value; });
    if (editor) editor.setGroups(approved);
  }

  function showValue(v) {
    $("json").textContent = JSON.stringify(v, null, 2);
    var r = ExamApp.mathAnswer.validate(v);
    var outside = ExamApp.mathAnswer.outsideCommands(v, approved);
    $("valid").textContent = (r.ok ? "Valid." : "Invalid: " + r.errors.map(function (e) { return e.message; }).join(" ")) +
      (outside.length ? " Outside the approved set: \\" + outside.join(", \\") + "." : "");
  }

  function mountEditor(value) {
    var box = $("editor");
    if (editor) { value = value || editor.getValue(); editor.destroy(); }
    box.innerHTML = "";
    $("q-prompt").textContent = $("topic-form").elements.question.value;
    $("q-prompt").id = "q-prompt";
    var unit = $("opt-unit").value.trim();
    editor = ExamApp.mathEditor.mount(box, {
      idPrefix: "bench",
      groups: approved,
      value: value || null,
      solution: $("opt-solution").value,
      final: $("opt-final").value,
      unitHint: unit,
      unitOptions: unit ? [unit, "k" + unit] : [],
      describedBy: "q-prompt",
      onChange: showValue
    });
    showValue(editor.getValue());
    window.__bench = { editor: editor, approved: function () { return approved.slice(); } };
  }

  $("topic-form").addEventListener("submit", function (e) { e.preventDefault(); showReco(); });
  $("remount").addEventListener("click", function () { mountEditor(); });
  $("save").addEventListener("click", function () {
    try { localStorage.setItem(KEY, JSON.stringify(editor.getValue())); $("save-state").textContent = "Saved in this browser."; }
    catch (e) { $("save-state").textContent = "Couldn't save: " + e.message; }
  });
  $("restore").addEventListener("click", function () {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* blocked */ }
    if (!raw) { $("save-state").textContent = "Nothing saved yet."; return; }
    editor.setValue(JSON.parse(raw));
    showValue(editor.getValue());
    $("save-state").textContent = "Restored.";
  });
  $("clear").addEventListener("click", function () { editor.setValue(null); showValue(editor.getValue()); $("save-state").textContent = "Cleared."; });

  $("key-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target.elements;
    var answers = [f.answer.value].concat(f.variants.value.split("\n")).map(function (s) { return s.trim(); }).filter(Boolean);
    var tol = parseFloat(f.tol.value);
    var key = { answers: answers, unit: f.unit.value.trim(), unitRequired: f.unitRequired.checked,
      tolerance: isFinite(tol) && tol > 0 ? { rel: tol / 100 } : {}, sigFigs: parseInt(f.sig.value, 10) || 0 };
    var r = ExamApp.mathCheck.checkFinal(editor.getValue().final, key);
    var out = $("check-out");
    out.innerHTML = "";
    var st = document.createElement("span");
    st.className = "bench__status bench__status--" + r.status;
    st.textContent = r.status.toUpperCase();
    out.appendChild(st);
    var ul = document.createElement("ul");
    r.reasons.forEach(function (t) { var li = document.createElement("li"); li.textContent = t; ul.appendChild(li); });
    out.appendChild(ul);
    window.__lastCheck = r;
  });

  showReco();
  mountEditor();
})(window.ExamApp = window.ExamApp || {});
