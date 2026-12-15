/* ==========================================================================
   Which subjects are math subjects.
   Math symbols and the "Math solution" question type are offered only in
   classes whose subject is a math subject, so other subjects never show
   them (requested 2026-12-15).
     ExamApp.mathSubject.is(subjectCode, subjectTitle) -> boolean
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  // Subject code: MATH101, MATH 1, CALC1, MAT01, MTH2, STAT1, TRIG, ALGEB, DIFFEQ ...
  // (also with ICCT's online "OL" prefix, e.g. OLMATH1)
  var CODE = /(^(OL|ONL)?|[^A-Z])(MATH|CALC|MAT|MTH|STAT|TRIG|ALG|ALGEB|GEOM|DIFFEQ|DIFEQ|NUMMET|DISCMATH)(\s*-?\s*[0-9]|$|[^A-Z])/i;
  // Subject title words.
  var TITLE = /\b(math|maths|mathematics|mathematical|calculus|pre-?calculus|algebra|trigonometry|geometry|statistics|probability|differential\s+equations?|numerical\s+(methods?|analysis)|discrete\s+structures?)\b/i;

  function is(code, title) {
    var c = String(code || "").trim();
    var t = String(title || "").trim();
    return (c !== "" && CODE.test(c)) || (t !== "" && TITLE.test(t));
  }

  ExamApp.mathSubject = Object.freeze({ is: is });
})(window.ExamApp = window.ExamApp || {});
