/* ==========================================================================
   Mathematical solution editor (standalone, reusable).

     var ed = ExamApp.mathEditor.mount(container, {
       idPrefix:   "q-7",                 // unique per question on the page
       groups:     ["basic", "trig"],     // resolved symbol groups (see topic-symbols.js)
       value:      storedValue | null,    // math-answer.js v1 format
       solution:   "required" | "optional" | "off",
       final:      "required" | "optional" | "off",
       unitHint:   "N",                   // shown next to the unit box (optional)
       unitOptions:["N", "kN"],           // suggestions for the unit box (optional)
       describedBy:"q-7-prompt",          // id of the question text
       onChange:   function (value) {}    // every edit; the caller debounces/saves
     });
     ed.getValue()  ed.setValue(v)  ed.setGroups(g)  ed.focus()  ed.destroy()

   Students build each line with MathLive (structured input: fractions,
   roots, matrices… are real boxes, not typed code). Explanation lines are
   plain text. Only the symbols of the allowed groups appear in the toolbar,
   search and typed shortcuts; typing raw LaTeX commands (\ or Esc) is off.

   If MathLive fails to load, math lines fall back to plain text boxes and
   the student can keep working — nothing typed is lost.

   Depends on: math/symbol-catalog.js, math/math-answer.js, math/math-render.js,
               vendor/mathlive/mathlive.min.js (optional)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var CAT = ExamApp.mathCatalog;
  var ANS = ExamApp.mathAnswer;
  var REN = ExamApp.mathRender;
  var LIM = ANS.LIMITS;

  var configured = false;
  function mathLiveReady() {
    var ok = !!(window.MathfieldElement && window.customElements && window.customElements.get("math-field"));
    if (ok && !configured) {
      configured = true;
      try { window.MathfieldElement.soundsDirectory = null; } catch (e) { /* older builds */ }
    }
    return ok;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function button(label, cls, aria) {
    var b = el("button", cls, label);
    b.type = "button";
    if (aria) b.setAttribute("aria-label", aria);
    return b;
  }

  var uid = 0;

  function mount(container, options) {
    var o = options || {};
    var prefix = o.idPrefix || ("mx" + (++uid));
    var groups = CAT.normalizeGroups(o.groups);
    var solMode = o.solution || "required";
    var finMode = o.final || "optional";
    var useML = mathLiveReady();
    var silent = false;
    var lines = [];             // [{ k, li, field, isML, err }]
    var target = null;          // last focused input that receives symbols
    var lastDeleted = null;     // { index, k, v }
    var previewQueued = false;
    var lineSeq = 0;

    var root = el("div", "mx");
    root.setAttribute("data-math-editor", "");

    if (!useML) {
      var warn = el("p", "mx__fallback", "The math keyboard couldn't load. You can keep typing your solution as text; it is saved the same way.");
      warn.setAttribute("role", "status");
      root.appendChild(warn);
    }

    /* ---------------- toolbar ---------------- */
    var bar = el("div", "mx__toolbar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Math symbols for this question");
    var barTop = el("div", "mx__toolbar-top");
    var tabs = el("div", "mx__groups");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Symbol groups");
    var search = el("input", "mx__search input");
    search.type = "search";
    search.id = prefix + "-sym-search";
    search.placeholder = "Search symbols";
    search.setAttribute("aria-label", "Search this question's symbols");
    search.autocomplete = "off";
    search.spellcheck = false;
    barTop.appendChild(tabs);
    barTop.appendChild(search);
    var symBox = el("div", "mx__symbols");
    symBox.setAttribute("role", "toolbar");
    symBox.setAttribute("aria-label", "Symbols");
    var tip = el("p", "mx__tip");
    tip.id = prefix + "-sym-tip";
    bar.appendChild(barTop);
    bar.appendChild(symBox);
    bar.appendChild(tip);
    root.appendChild(bar);

    var activeGroup = "basic";

    function renderTabs() {
      tabs.innerHTML = "";
      groups.forEach(function (gid) {
        var g = CAT.group(gid);
        var b = button(g.label, "mx__group");
        b.setAttribute("aria-pressed", String(gid === activeGroup && !search.value.trim()));
        b.title = g.desc;
        b.addEventListener("click", function () { activeGroup = gid; search.value = ""; renderTabs(); renderSymbols(); });
        tabs.appendChild(b);
      });
    }

    function describe(sym) { return sym.name + (sym.desc ? ". " + sym.desc : ""); }

    function renderSymbols() {
      symBox.innerHTML = "";
      var q = search.value.trim();
      var list = q ? CAT.search(groups, q) : CAT.group(activeGroup).symbols;
      if (!list.length) {
        symBox.appendChild(el("p", "mx__none", "No symbol in this question's set matches “" + q + "”."));
        tip.textContent = "";
        return;
      }
      list.forEach(function (sym, i) {
        var b = button(sym.label, "mx__sym", describe(sym));
        b.title = describe(sym) + (sym.shortcut ? " Shortcut: type " + sym.shortcut : "");
        b.tabIndex = i === 0 ? 0 : -1;
        b.setAttribute("data-sym", sym.group + ":" + sym.id);
        b.addEventListener("mousedown", function (e) { e.preventDefault(); }); /* keep the caret in the field */
        b.addEventListener("click", function () { insertSymbol(sym); });
        b.addEventListener("focus", function () { showTip(sym); });
        b.addEventListener("mouseenter", function () { showTip(sym); });
        symBox.appendChild(b);
      });
      tip.textContent = "Pick a symbol to insert it where your cursor is.";
    }

    function showTip(sym) {
      tip.textContent = sym.name + (sym.desc ? " — " + sym.desc : "") + (sym.shortcut ? " (type “" + sym.shortcut + "”)" : "");
    }

    /* roving focus inside the symbol row */
    symBox.addEventListener("keydown", function (e) {
      var btns = Array.prototype.slice.call(symBox.querySelectorAll(".mx__sym"));
      var i = btns.indexOf(document.activeElement);
      if (i === -1) return;
      var n = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % btns.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + btns.length) % btns.length;
      else if (e.key === "Home") n = 0;
      else if (e.key === "End") n = btns.length - 1;
      if (n === null) return;
      e.preventDefault();
      btns[i].tabIndex = -1;
      btns[n].tabIndex = 0;
      btns[n].focus();
    });

    search.addEventListener("input", function () { renderTabs(); renderSymbols(); });
    search.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); var first = symBox.querySelector(".mx__sym"); if (first) first.click(); }
    });

    function insertSymbol(sym) {
      var t = target && document.body.contains(target) ? target : null;
      if (!t) {
        if (solMode !== "off") { if (!lines.length) addLine("m"); t = lines[lines.length - 1].field; }
        else if (finalField) t = finalField;
      }
      if (!t) return;
      if (t.tagName === "MATH-FIELD") {
        t.focus();
        try { t.insert(sym.latex, { selectionMode: "placeholder", focus: true, format: "latex" }); }
        catch (e) { t.executeCommand(["insert", sym.latex]); }
        return;
      }
      /* plain-text box: explanation line, or a math line without MathLive */
      var isText = t.getAttribute("data-kind") === "t";
      var ins = isText ? sym.text : sym.latex.replace(/#0|#\?/g, "");
      if (!ins) { announce(sym.name + " can only go in a math line."); t.focus(); return; }
      insertAtCaret(t, ins);
    }

    function insertAtCaret(input, text) {
      var s = input.selectionStart == null ? input.value.length : input.selectionStart;
      var e = input.selectionEnd == null ? s : input.selectionEnd;
      var max = input.maxLength > 0 ? input.maxLength : Infinity;
      if (input.value.length - (e - s) + text.length > max) { announce("This line is full."); return; }
      input.value = input.value.slice(0, s) + text + input.value.slice(e);
      input.setSelectionRange(s + text.length, s + text.length);
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    /* ---------------- solution lines ---------------- */
    var sol = null, list = null, addMath = null, addText = null, undoBar = null;
    if (solMode !== "off") {
      sol = el("section", "mx__solution");
      var solHead = el("div", "mx__head");
      var solTitle = el("h3", "mx__title", "Solution");
      solTitle.id = prefix + "-sol-title";
      solHead.appendChild(solTitle);
      solHead.appendChild(el("span", "mx__badge" + (solMode === "required" ? " mx__badge--req" : ""), solMode === "required" ? "Required" : "Optional"));
      sol.appendChild(solHead);
      var solHint = el("p", "mx__hint", "Show your process: what is given, the formula, the substitution and the computation. " +
        "Press Enter in a math line to start the next one. Use explanation lines for words.");
      solHint.id = prefix + "-sol-hint";
      sol.appendChild(solHint);
      sol.setAttribute("aria-labelledby", solTitle.id);
      list = el("ol", "mx__lines");
      sol.appendChild(list);
      var adds = el("div", "mx__add");
      addMath = button("+ Math line", "btn btn--ghost btn--sm");
      addText = button("+ Explanation", "btn btn--ghost btn--sm");
      addMath.addEventListener("click", function () { addLine("m", lines.length, true); });
      addText.addEventListener("click", function () { addLine("t", lines.length, true); });
      adds.appendChild(addMath);
      adds.appendChild(addText);
      sol.appendChild(adds);
      undoBar = el("div", "mx__undo");
      undoBar.hidden = true;
      sol.appendChild(undoBar);
      root.appendChild(sol);
    }

    function makeField(k, value, lineNo) {
      var f;
      if (k === "m" && useML) {
        f = document.createElement("math-field");
        f.className = "mx__mf";
        f.setAttribute("data-kind", "m");
        f._mxInitial = value || ""; /* applied once the field is on the page */
      } else {
        f = document.createElement("textarea");
        f.className = "mx__ta input" + (k === "m" ? " mx__ta--latex" : "");
        f.rows = 1;
        f.maxLength = k === "m" ? LIM.mathLine : LIM.textLine;
        f.value = value || "";
        f.setAttribute("data-kind", k);
        f.spellcheck = k === "t";
        if (k === "t") f.placeholder = "Explain this step in words";
      }
      f.id = prefix + "-l" + (++lineSeq);
      return f;
    }

    function configureMathField(f) {
      try {
        f.mathVirtualKeyboardPolicy = "manual";
        f.menuItems = [];
        f.popoverPolicy = "off";
        f.smartFence = true;
        f.inlineShortcuts = CAT.shortcutsFor(groups);
        var kb = f.keybindings;
        if (Array.isArray(kb)) {
          f.keybindings = kb.filter(function (b) {
            var insert = Array.isArray(b.command) ? b.command[0] === "insert" : /^insert/.test(String(b.command || ""));
            return !(insert && /alt|meta|ctrl|cmd/i.test(String(b.key || "")));
          });
        }
      } catch (e) { /* option names differ between MathLive versions: defaults are safe */ }
    }

    function guardRawLatex(f) {
      /* capture phase on the host runs before MathLive's own handler */
      f.addEventListener("keydown", function (e) {
        if (e.key === "\\" || e.key === "Escape") {
          e.stopPropagation();
          if (e.key === "\\") { e.preventDefault(); announce("Typing LaTeX commands is turned off. Use the symbol buttons above."); }
        }
      }, true);
    }

    function lineLabel(i, k) { return (k === "m" ? "Math line " : "Explanation line ") + (i + 1); }

    function addLine(k, index, focus, value) {
      if (lines.length >= LIM.lines) { announce("A solution can have at most " + LIM.lines + " lines."); return null; }
      if (index == null) index = lines.length;
      clearUndo();
      var li = el("li", "mx__line mx__line--" + (k === "m" ? "math" : "text"));
      var num = el("span", "mx__num");
      num.setAttribute("aria-hidden", "true");
      var box = el("div", "mx__field");
      var field = makeField(k, value);
      var err = el("p", "mx__line-error");
      err.id = field.id + "-err";
      err.hidden = true;
      var tools = el("div", "mx__line-tools");
      var kindBtn = button(k === "m" ? "Aa" : "∑", "mx__tool", k === "m" ? "Change to an explanation line" : "Change to a math line");
      kindBtn.title = k === "m" ? "Change to an explanation (text) line" : "Change to a math line";
      var up = button("↑", "mx__tool", "Move line up");
      var down = button("↓", "mx__tool", "Move line down");
      var del = button("✕", "mx__tool mx__tool--del", "Remove line");
      [kindBtn, up, down, del].forEach(function (b) { b.title = b.title || b.getAttribute("aria-label"); tools.appendChild(b); });
      box.appendChild(field);
      li.appendChild(num);
      li.appendChild(box);
      li.appendChild(tools);
      li.appendChild(err);
      var line = { k: k, li: li, field: field, err: err };
      if (index >= lines.length) list.appendChild(li); else list.insertBefore(li, lines[index].li);
      lines.splice(index, 0, line);
      wireField(line);
      if (field.tagName === "MATH-FIELD" && field._mxInitial) {
        var was = silent;
        silent = true;
        field.value = field._mxInitial;
        silent = was;
      }
      delete field._mxInitial;
      kindBtn.addEventListener("click", function () { switchKind(line); });
      up.addEventListener("click", function () { move(line, -1); });
      down.addEventListener("click", function () { move(line, 1); });
      del.addEventListener("click", function () { removeLine(line, true); });
      renumber();
      if (!silent) changed();
      if (focus) setTimeout(function () { field.focus(); }, 0);
      return line;
    }

    function wireField(line) {
      var f = line.field;
      f.addEventListener("focus", function () { target = f; });
      f.addEventListener("focusin", function () { target = f; });
      if (f.tagName === "MATH-FIELD") {
        configureMathField(f);
        guardRawLatex(f);
        f.addEventListener("input", function () { if (!silent) { validateLine(line); changed(); } });
        f.addEventListener("keydown", function (e) {
          if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            addLine("m", lines.indexOf(line) + 1, true);
          } else if (e.key === "Backspace" && isLineEmpty(line) && lines.length > 1) {
            e.preventDefault();
            var i = lines.indexOf(line);
            removeLine(line, false);
            var prev = lines[Math.max(0, i - 1)];
            if (prev) prev.field.focus();
          }
        });
        f.addEventListener("move-out", function (e) {
          var dir = e.detail && e.detail.direction;
          var i = lines.indexOf(line);
          var n = dir === "backward" || dir === "upward" ? lines[i - 1] : dir === "forward" || dir === "downward" ? lines[i + 1] : null;
          if (n) { e.preventDefault(); n.field.focus(); }
        });
      } else {
        f.addEventListener("input", function () { autoGrow(f); if (!silent) { validateLine(line); changed(); } });
        f.addEventListener("keydown", function (e) {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addLine("m", lines.indexOf(line) + 1, true); }
          else if (e.key === "Enter" && line.k === "m") { e.preventDefault(); addLine("m", lines.indexOf(line) + 1, true); }
        });
        autoGrow(f);
      }
    }

    function autoGrow(t) {
      t.style.height = "auto";
      t.style.height = Math.min(t.scrollHeight + 2, 320) + "px";
    }

    function valueOf(line) { return line.field.value || ""; }
    function isLineEmpty(line) { return line.k === "t" ? !valueOf(line).trim() : ANS.isBlankLatex(valueOf(line)); }

    function validateLine(line) {
      var msgs = [];
      if (line.k === "m") {
        var v = valueOf(line);
        if (v.length > LIM.mathLine) msgs.push("This line is too long.");
        REN.problems(v).forEach(function (p) { msgs.push("This line " + p + "."); });
        var outside = ANS.outsideCommands({ v: 1, lines: [{ k: "m", v: v }] }, groups);
        if (outside.length) msgs.push("Uses a symbol that isn't part of this question's set; your teacher will still see it.");
      }
      line.err.textContent = msgs.join(" ");
      line.err.hidden = !msgs.length;
      if (msgs.length) line.field.setAttribute("aria-describedby", line.err.id);
      else line.field.removeAttribute("aria-describedby");
    }

    function switchKind(line) {
      var i = lines.indexOf(line);
      var v = valueOf(line);
      var k = line.k === "m" ? "t" : "m";
      var conv = v;
      var ML = window.MathLive;
      try {
        if (ML && line.k === "m" && typeof ML.convertLatexToAsciiMath === "function") conv = ML.convertLatexToAsciiMath(v);
        else if (ML && k === "m" && typeof ML.convertAsciiMathToLatex === "function") conv = ML.convertAsciiMathToLatex(v);
      } catch (e) { conv = v; }
      silent = true;
      removeLine(line, false, true);
      var n = addLine(k, i, false, conv);
      silent = false;
      changed();
      if (n) n.field.focus();
      announce("Line " + (i + 1) + " is now " + (k === "m" ? "a math line." : "an explanation line."));
    }

    function move(line, d) {
      var i = lines.indexOf(line), j = i + d;
      if (j < 0 || j >= lines.length) return;
      lines.splice(i, 1);
      lines.splice(j, 0, line);
      if (d < 0) list.insertBefore(line.li, lines[j + 1].li);
      else if (j + 1 < lines.length) list.insertBefore(line.li, lines[j + 1].li);
      else list.appendChild(line.li);
      renumber();
      changed();
      line.li.querySelector(d < 0 ? "[aria-label='Move line up']" : "[aria-label='Move line down']").focus();
      announce("Moved to line " + (j + 1) + ".");
    }

    function removeLine(line, offerUndo, quiet) {
      var i = lines.indexOf(line);
      if (i === -1) return;
      var v = valueOf(line);
      lines.splice(i, 1);
      line.li.remove();
      if (target === line.field) target = null;
      renumber();
      if (offerUndo && v.trim()) {
        lastDeleted = { index: i, k: line.k, v: v };
        showUndo(i);
      }
      if (!lines.length && !quiet) addLine("m", 0, false);
      if (!quiet) changed();
      if (offerUndo) {
        var n = lines[Math.min(i, lines.length - 1)];
        if (n) n.field.focus();
      }
    }

    function showUndo(i) {
      undoBar.innerHTML = "";
      undoBar.appendChild(el("span", null, "Line " + (i + 1) + " removed."));
      var b = button("Undo", "btn btn--ghost btn--sm");
      b.addEventListener("click", function () {
        var d = lastDeleted;
        clearUndo();
        if (!d) return;
        if (lines.length === 1 && isLineEmpty(lines[0])) removeLine(lines[0], false, true);
        var n = addLine(d.k, Math.min(d.index, lines.length), true, d.v);
        if (n) validateLine(n);
        announce("Line restored.");
      });
      undoBar.appendChild(b);
      undoBar.hidden = false;
    }

    function clearUndo() { lastDeleted = null; if (undoBar) { undoBar.hidden = true; undoBar.innerHTML = ""; } }

    function renumber() {
      lines.forEach(function (l, i) {
        l.li.querySelector(".mx__num").textContent = String(i + 1);
        l.field.setAttribute("aria-label", lineLabel(i, l.k));
        var tools = l.li.querySelectorAll(".mx__tool");
        tools[1].disabled = i === 0;
        tools[2].disabled = i === lines.length - 1;
      });
      if (addMath) { addMath.disabled = lines.length >= LIM.lines; addText.disabled = lines.length >= LIM.lines; }
    }

    /* ---------------- final answer ---------------- */
    var finalField = null, unitInput = null, finalErr = null;
    if (finMode !== "off") {
      var fin = el("section", "mx__final");
      var fHead = el("div", "mx__head");
      var fTitle = el("h3", "mx__title", "Final answer");
      fTitle.id = prefix + "-fin-title";
      fHead.appendChild(fTitle);
      fHead.appendChild(el("span", "mx__badge" + (finMode === "required" ? " mx__badge--req" : ""), finMode === "required" ? "Required" : "Optional"));
      fin.appendChild(fHead);
      fin.setAttribute("aria-labelledby", fTitle.id);
      var row = el("div", "mx__final-row");
      var valBox = el("div", "mx__final-value");
      finalField = makeField("m", "");
      finalField.classList.add("mx__final-input");
      finalField.setAttribute("aria-label", "Final answer value");
      valBox.appendChild(finalField);
      row.appendChild(valBox);
      var unitWrap = el("div", "mx__unit");
      var uLabel = el("label", "mx__unit-label", "Unit");
      unitInput = el("input", "input mx__unit-input");
      unitInput.type = "text";
      unitInput.id = prefix + "-unit";
      unitInput.maxLength = LIM.unit;
      unitInput.autocomplete = "off";
      unitInput.spellcheck = false;
      unitInput.placeholder = o.unitHint ? o.unitHint : "e.g. N, m/s²";
      uLabel.htmlFor = unitInput.id;
      if (o.unitOptions && o.unitOptions.length) {
        var dl = el("datalist");
        dl.id = prefix + "-units";
        o.unitOptions.forEach(function (u) { var op = el("option"); op.value = u; dl.appendChild(op); });
        unitWrap.appendChild(dl);
        unitInput.setAttribute("list", dl.id);
      }
      unitWrap.appendChild(uLabel);
      unitWrap.appendChild(unitInput);
      row.appendChild(unitWrap);
      fin.appendChild(row);
      finalErr = el("p", "mx__line-error");
      finalErr.id = prefix + "-fin-err";
      finalErr.hidden = true;
      fin.appendChild(finalErr);
      fin.appendChild(el("p", "mx__hint", "Write only the result here (for example 24.5 or ⅓x³ + C). Put the unit in the Unit box." +
        (o.unitHint ? " This question expects the answer in " + o.unitHint + "." : "")));
      root.appendChild(fin);

      var finLine = { k: "m", field: finalField, err: finalErr };
      finalField.addEventListener("focus", function () { target = finalField; });
      finalField.addEventListener("focusin", function () { target = finalField; });
      if (finalField.tagName === "MATH-FIELD") {
        configureMathField(finalField);
        guardRawLatex(finalField);
        finalField.addEventListener("keydown", function (e) { if (e.key === "Enter") e.preventDefault(); });
      }
      finalField.addEventListener("input", function () { if (!silent) { validateLine(finLine); changed(); } });
      unitInput.addEventListener("input", function () { if (!silent) changed(); });
    }

    /* ---------------- preview ---------------- */
    var prev = el("details", "mx__preview");
    prev.open = true;
    var sum = el("summary", "mx__preview-title", "Preview — how your teacher will see it");
    prev.appendChild(sum);
    var prevBody = el("div", "mx__preview-body");
    prev.appendChild(prevBody);
    root.appendChild(prev);

    function queuePreview() {
      if (previewQueued) return;
      previewQueued = true;
      (window.requestAnimationFrame || setTimeout)(function () {
        previewQueued = false;
        prevBody.innerHTML = "";
        prevBody.appendChild(REN.solution(getValue(), { final: finMode !== "off", emptyText: solMode === "off" ? false : "Nothing written yet." }));
      });
    }

    /* ---------------- status / announcements ---------------- */
    var live = el("p", "mx__sr");
    live.setAttribute("role", "status");
    root.appendChild(live);
    function announce(msg) { live.textContent = ""; setTimeout(function () { live.textContent = msg; }, 30); }

    /* ---------------- value ---------------- */
    function getValue() {
      return {
        v: 1,
        lines: lines.map(function (l) { return { k: l.k, v: valueOf(l) }; }),
        final: { latex: finalField ? (finalField.value || "") : "", unit: unitInput ? unitInput.value.trim() : "" }
      };
    }

    function setValue(value) {
      var v = ANS.normalize(value);
      silent = true;
      clearUndo();
      if (list) {
        while (lines.length) { var l = lines.pop(); l.li.remove(); }
        (v.lines.length ? v.lines : [{ k: "m", v: "" }]).slice(0, LIM.lines).forEach(function (ln) { addLine(ln.k, lines.length, false, ln.v); });
      }
      if (finalField) { finalField.value = v.final.latex; }
      if (unitInput) unitInput.value = v.final.unit;
      silent = false;
      lines.forEach(validateLine);
      if (finalField) validateLine({ k: "m", field: finalField, err: finalErr });
      queuePreview();
    }

    function changed() {
      queuePreview();
      if (typeof o.onChange === "function") o.onChange(getValue());
    }

    function setGroups(g) {
      groups = CAT.normalizeGroups(g);
      if (groups.indexOf(activeGroup) === -1) activeGroup = "basic";
      renderTabs();
      renderSymbols();
      lines.forEach(function (l) { if (l.field.tagName === "MATH-FIELD") configureMathField(l.field); validateLine(l); });
      if (finalField && finalField.tagName === "MATH-FIELD") configureMathField(finalField);
    }

    if (o.describedBy) root.setAttribute("aria-describedby", o.describedBy);
    renderTabs();
    renderSymbols();
    container.appendChild(root);
    setValue(o.value);

    return {
      el: root,
      getValue: getValue,
      setValue: setValue,
      setGroups: setGroups,
      focus: function () { var f = lines[0] ? lines[0].field : finalField; if (f) f.focus(); },
      destroy: function () { root.remove(); lines = []; target = null; },
      usesMathLive: useML
    };
  }

  ExamApp.mathEditor = Object.freeze({ mount: mount, mathLiveReady: mathLiveReady });
})(window.ExamApp = window.ExamApp || {});
