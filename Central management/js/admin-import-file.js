/* ==========================================================================
   CENTRAL MANAGEMENT — read a masterlist file (CSV or XLSX) in the browser.

   Output only: a grid of TEXT cells per sheet, with spreadsheet line numbers.
   Nothing here decides what is valid — the database checks every row.

   XLSX is read without a library: the .xlsx zip is opened with the
   browser's built-in DecompressionStream. Safety limits:
     • file size (adminConfig.importMaxBytes), zip entry count, total
       unzipped size (adminConfig.importMaxUnzippedBytes) — zip-bomb guard
     • encrypted / ZIP64 / macro-enabled files are refused
     • formulas are NEVER evaluated: a formula cell gives its saved value
     • XML is read with a small scanner (no DTDs or external entities)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var MAX_ENTRIES = 2000;
  var MAX_COLS = 200;

  function fail(message) { return new ExamApp.ApiError("FILE_UNREADABLE", message); }
  /* Central Management passes its limits in adminConfig; other portals (the
     Teacher Upload Center) use these same defaults. */
  var DEFAULT_LIMITS = Object.freeze({ importMaxBytes: 5 * 1024 * 1024, importMaxUnzippedBytes: 40 * 1024 * 1024 });
  function cfg() { return ExamApp.adminConfig || DEFAULT_LIMITS; }

  /* ---- CSV -------------------------------------------------------------- */
  /* RFC 4180: quoted fields, "" escapes, commas/newlines inside quotes.
     Keeps the record number as the line (1 = header row). Delimiter: comma,
     or semicolon / tab when the first line clearly uses that instead. */
  function readCsvText(text) {
    text = String(text || "").replace(/^﻿/, "");
    var first = text.slice(0, text.search(/\r|\n|$/));
    var count = function (ch) { return first.split(ch).length - 1; };
    var delim = ",";
    if (count(";") > count(",") && count(";") >= count("\t")) delim = ";";
    else if (count("\t") > count(",")) delim = "\t";

    var rows = [], row = [], field = "", q = false, i = 0, c, line = 1;
    function endRow() {
      row.push(field); field = "";
      if (row.some(function (x) { return x.trim() !== ""; })) rows.push({ line: line, cells: row });
      row = []; line++;
    }
    while (i < text.length) {
      c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"' && field === "") q = true;
      else if (c === delim) { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        endRow();
      } else field += c;
      i++;
    }
    if (field !== "" || row.length) endRow();
    return rows;
  }

  /* ---- ZIP -------------------------------------------------------------- */
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }

  function zipEntries(bytes) {
    var end = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { end = i; break; }
    }
    if (end < 0) throw fail("This is not a valid .xlsx file. Open it in Excel and save it again, or save it as CSV.");
    var count = u16(bytes, end + 10), cdOffset = u32(bytes, end + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) throw fail("This .xlsx file is too large to read here. Save it as CSV instead.");
    if (count > MAX_ENTRIES) throw fail("This .xlsx file has too many parts to be a masterlist.");
    var out = {}, p = cdOffset, declared = 0, dec = new TextDecoder();
    for (var n = 0; n < count; n++) {
      if (u32(bytes, p) !== 0x02014b50) throw fail("This .xlsx file is damaged.");
      var flags = u16(bytes, p + 8), method = u16(bytes, p + 10);
      var csize = u32(bytes, p + 20), usize = u32(bytes, p + 24);
      var nlen = u16(bytes, p + 28), xlen = u16(bytes, p + 30), clen = u16(bytes, p + 32);
      var local = u32(bytes, p + 42);
      var name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
      if (flags & 1) throw fail("This .xlsx file is password-protected. Remove the password, or save it as CSV.");
      declared += usize;
      out[name] = { method: method, csize: csize, usize: usize, local: local };
      p += 46 + nlen + xlen + clen;
    }
    if (declared > cfg().importMaxUnzippedBytes) throw fail("This .xlsx file is too large once opened. Save only the masterlist sheet as CSV.");
    return out;
  }

  function readStream(stream, cap) {
    var reader = stream.getReader(), chunks = [], total = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return;
        total += r.value.length;
        if (total > cap) { reader.cancel(); throw fail("This .xlsx file is too large once opened. Save only the masterlist sheet as CSV."); }
        chunks.push(r.value);
        return pump();
      });
    }
    return pump().then(function () {
      var all = new Uint8Array(total), o = 0;
      chunks.forEach(function (c) { all.set(c, o); o += c.length; });
      return all;
    });
  }

  function unzipText(bytes, entry, budget) {
    if (u32(bytes, entry.local) !== 0x04034b50) return Promise.reject(fail("This .xlsx file is damaged."));
    var start = entry.local + 30 + u16(bytes, entry.local + 26) + u16(bytes, entry.local + 28);
    var data = bytes.subarray(start, start + entry.csize);
    var done;
    if (entry.method === 0) done = Promise.resolve(data);
    else if (entry.method === 8) {
      if (typeof DecompressionStream === "undefined") return Promise.reject(fail("This browser cannot open .xlsx files. Save the sheet as CSV, or use a current Chrome, Edge, Firefox or Safari."));
      done = readStream(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")), budget.left)
        .catch(function (e) { throw e instanceof ExamApp.ApiError ? e : fail("This .xlsx file is damaged."); });
    } else return Promise.reject(fail("This .xlsx file uses a compression this page cannot read. Save it as CSV."));
    return done.then(function (out) {
      budget.left -= out.length;
      if (budget.left < 0) throw fail("This .xlsx file is too large once opened. Save only the masterlist sheet as CSV.");
      return new TextDecoder().decode(out);
    });
  }

  /* ---- XML scanning (OOXML parts only) ---------------------------------- */
  function xmlText(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, function (m, e) {
      if (e[0] === "#") {
        var cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      }
      return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[e];
    }).replace(/_x([0-9A-Fa-f]{4})_/g, function (m, hx) { return String.fromCharCode(parseInt(hx, 16)); });
  }
  function attr(tag, name) {
    var m = new RegExp("\\s" + name + '="([^"]*)"').exec(tag);
    return m ? xmlText(m[1]) : null;
  }
  /* Text of an <si> / <is>: all <t> runs, skipping phonetic hints (<rPh>). */
  function runText(xml) {
    xml = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
    var out = "", re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m;
    while ((m = re.exec(xml))) out += xmlText(m[1]);
    return out;
  }
  function colIndex(ref) {
    var m = /^([A-Z]{1,3})/.exec(ref || ""), n = 0;
    if (!m) return -1;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  function numText(v) {
    var n = Number(v);
    if (!isFinite(n)) return v;
    if (Number.isInteger(n) && Math.abs(n) < 1e21) return n.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 0 });
    return String(Number(n.toPrecision(15)));   // Excel shows 15 significant digits
  }

  function readSheetXml(xml, shared) {
    var rows = [], rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, m, auto = 0, warned = { error: false };
    while ((m = rowRe.exec(xml))) {
      var r = attr(m[1], "r"), line = r ? parseInt(r, 10) : auto + 1;
      auto = line;
      if (!m[2]) continue;
      var cells = [], cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, c, next = 0;
      while ((c = cRe.exec(m[2]))) {
        var ref = attr(c[1], "r"), idx = ref ? colIndex(ref) : next;
        next = idx + 1;
        if (idx < 0 || idx >= MAX_COLS) continue;
        var t = attr(c[1], "t") || "n", inner = c[2] || "", val = "";
        var v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        if (t === "s") val = v ? (shared[parseInt(v[1], 10)] || "") : "";
        else if (t === "inlineStr") val = runText((/<is>([\s\S]*?)<\/is>/.exec(inner) || ["", ""])[1]);
        else if (t === "b") val = v ? (v[1] === "1" ? "TRUE" : "FALSE") : "";
        else if (t === "e") { val = ""; warned.error = true; }
        else if (t === "str") val = v ? xmlText(v[1]) : "";
        else val = v ? numText(xmlText(v[1])) : "";
        while (cells.length < idx) cells.push("");
        cells[idx] = val;
      }
      if (cells.some(function (x) { return String(x).trim() !== ""; })) rows.push({ line: line, cells: cells });
    }
    return { rows: rows, hadErrors: warned.error };
  }

  function readXlsx(buffer) {
    var bytes = new Uint8Array(buffer);
    var entries = zipEntries(bytes);
    if (entries["xl/vbaProject.bin"]) throw fail("Macro-enabled workbooks are not accepted. Save it as a normal .xlsx or CSV.");
    if (!entries["xl/workbook.xml"]) throw fail("This file is not an Excel workbook. Save it as .xlsx or CSV.");
    var budget = { left: cfg().importMaxUnzippedBytes };
    var get = function (name) { return entries[name] ? unzipText(bytes, entries[name], budget) : Promise.resolve(""); };

    return Promise.all([get("xl/workbook.xml"), get("xl/_rels/workbook.xml.rels"), get("xl/sharedStrings.xml")]).then(function (parts) {
      var rels = {}, m, re = /<Relationship\b([^>]*)\/?>/g;
      while ((m = re.exec(parts[1]))) {
        var target = attr(m[1], "Target") || "";
        target = target.charAt(0) === "/" ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
        rels[attr(m[1], "Id")] = target;
      }
      var shared = [], si = /<si>([\s\S]*?)<\/si>|<si\/>/g;
      while ((m = si.exec(parts[2]))) shared.push(m[1] ? runText(m[1]) : "");

      var sheets = [], sh = /<sheet\b([^>]*)\/?>/g;
      while ((m = sh.exec(parts[0]))) {
        var path = rels[attr(m[1], "r:id")];
        if (path && entries[path]) sheets.push({ name: attr(m[1], "name") || "Sheet", hidden: !!attr(m[1], "state") && attr(m[1], "state") !== "visible", path: path });
      }
      if (!sheets.length) throw fail("No worksheet was found in this workbook.");
      // Read sheets one after another so the unzip budget applies to all of them.
      var out = [];
      return sheets.reduce(function (p, s) {
        return p.then(function () {
          return get(s.path).then(function (xml) {
            var r = readSheetXml(xml, shared);
            out.push({ name: s.name, hidden: s.hidden, rows: r.rows, hadErrors: r.hadErrors });
          });
        });
      }, Promise.resolve()).then(function () { return out; });
    });
  }

  /* ---- entry point ------------------------------------------------------ */
  function sha256Hex(buffer) {
    if (!(window.crypto && crypto.subtle && crypto.subtle.digest)) return Promise.resolve("");
    return crypto.subtle.digest("SHA-256", buffer).then(function (d) {
      return Array.prototype.map.call(new Uint8Array(d), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    }, function () { return ""; });
  }

  /* file: a File. -> { fileName, type: "csv"|"xlsx", sha256, size, sheets: [{ name, hidden, rows: [{ line, cells }] }] } */
  function read(file) {
    if (!file) return Promise.reject(fail("Choose a file first."));
    var name = String(file.name || "");
    var ext = (/\.([a-z0-9]+)$/i.exec(name) || ["", ""])[1].toLowerCase();
    if (ext === "xls") return Promise.reject(fail("Old .xls files are not supported. Open it in Excel and save it as .xlsx or CSV."));
    if (ext === "xlsm") return Promise.reject(fail("Macro-enabled workbooks are not accepted. Save it as a normal .xlsx or CSV."));
    if (ext !== "csv" && ext !== "xlsx") return Promise.reject(fail("Choose a .csv or .xlsx file."));
    if (!file.size) return Promise.reject(fail("The file is empty."));
    if (file.size > cfg().importMaxBytes) return Promise.reject(fail("The file is larger than " + Math.round(cfg().importMaxBytes / 1048576) + " MB. Split it, or remove unused sheets."));
    return file.arrayBuffer().then(function (buffer) {
      return sha256Hex(buffer).then(function (hash) {
        var sheets;
        if (ext === "csv") {
          var text;
          try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
          catch (e) { text = new TextDecoder("windows-1252").decode(buffer); }   // older Excel "CSV" saves
          sheets = Promise.resolve([{ name: "CSV", hidden: false, rows: readCsvText(text), hadErrors: false }]);
        } else {
          sheets = readXlsx(buffer);
        }
        return sheets.then(function (list) {
          return { fileName: name, type: ext, sha256: hash, size: file.size, sheets: list };
        });
      });
    });
  }

  ExamApp.adminImportFile = Object.freeze({ read: read, readCsvText: readCsvText, _readXlsx: readXlsx });
})(window.ExamApp);
