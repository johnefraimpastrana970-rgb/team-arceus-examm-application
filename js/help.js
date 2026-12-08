/* ==========================================================================
   Help controller — FAQ search filter.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var input = document.getElementById("faq-search");
  var count = document.getElementById("faq-count");
  var empty = document.getElementById("faq-empty");
  var faq = document.getElementById("faq");
  var items = Array.prototype.slice.call(faq.querySelectorAll("details"));
  var groups = Array.prototype.slice.call(faq.querySelectorAll("[data-group]"));

  function filter() {
    var q = input.value.trim().toLowerCase();
    var shown = 0;
    items.forEach(function (d) {
      var match = !q || d.textContent.toLowerCase().indexOf(q) !== -1;
      d.hidden = !match;
      if (match) shown++;
      if (q && match) d.open = true;
    });
    // Hide group headings with no visible questions.
    groups.forEach(function (g) {
      var el = g.nextElementSibling, any = false;
      while (el && !el.hasAttribute("data-group")) {
        if (el.tagName === "DETAILS" && !el.hidden) any = true;
        el = el.nextElementSibling;
      }
      g.hidden = !any;
    });
    empty.hidden = shown > 0;
    count.textContent = q ? shown + (shown === 1 ? " answer" : " answers") + " found" : "";
  }

  input.addEventListener("input", filter);

  ExamApp.shell.init("help").catch(function () { /* help content is static */ });
})(window.ExamApp);
