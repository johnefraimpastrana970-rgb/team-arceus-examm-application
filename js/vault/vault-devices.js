/* ==========================================================================
   Biometric Vault — device + credential management (submodules E + G).

   The list comes from the server for the signed-in student only. Removal
   asks for confirmation, then the SERVER requires a fresh Gmail code
   (REAUTH_REQUIRED → step-up dialog) before it revokes anything.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ui = ExamApp.ui;
  var vu = ExamApp.vaultUi;
  var vault = ExamApp.vault;

  var session = null;
  var alertEl = document.getElementById("page-alert");
  var listEl = document.getElementById("dv-list");
  var emptyEl = document.getElementById("dv-empty");
  var loading = document.getElementById("dv-loading");

  vu.renderNav("devices");
  ui.renderState(loading, { tone: "busy", title: "Loading devices", text: "Asking the vault…" });

  var ICON = {
    "platform": '<rect x="3" y="4" width="18" height="12"/><path d="M1 19h22"/><path d="M10 9.5a2 2 0 0 1 4 0v1.5"/>',
    "cross-platform": '<rect x="7" y="2" width="10" height="20"/><path d="M11 18h2"/>',
    "unknown": '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>',
  };

  function icon(type) {
    return '<svg class="device__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICON[type] || ICON.unknown) + "</svg>";
  }

  function backupText(c) {
    if (c.backupEligible === true) return c.backedUp ? "Synced passkey" : "Can sync";
    if (c.backupEligible === false) return "Device-bound";
    return "Not reported";
  }

  function lastUsed(c) {
    if (c.lastUsedAt) return vu.when(c.lastUsedAt);
    return c.lastAttemptAt ? "Never verified (last attempt " + vu.when(c.lastAttemptAt) + ")" : "Never";
  }

  function kvRow(dl, label, value) {
    var dt = document.createElement("dt"); dt.textContent = label;
    var dd = document.createElement("dd");
    if (value instanceof Node) dd.appendChild(value); else dd.textContent = value;
    dl.appendChild(dt); dl.appendChild(dd);
  }

  function deviceCard(c) {
    var li = document.createElement("li");
    li.className = "device cut-frame";
    li.innerHTML = '<div class="device__head">' + icon(c.authenticatorType) +
      '<div><p class="device__name"></p><p class="device__type"></p></div></div>' +
      '<dl class="kv cut-frame"></dl><div class="device__actions"></div>';
    li.querySelector(".device__name").textContent = c.deviceName;
    li.querySelector(".device__type").textContent = (vu.TYPE[c.authenticatorType] || "Passkey") + " · fingerprint / passkey";
    var dl = li.querySelector("dl");
    var st = vu.credentialStatus(c);
    kvRow(dl, "Status", vu.badge(st[0], st[1]));
    kvRow(dl, "Registered", vu.when(c.createdAt));
    kvRow(dl, "Last used", lastUsed(c));
    kvRow(dl, "Backup", backupText(c));
    if (c.source === "sign-in") kvRow(dl, "Added", "During sign-in");
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn--danger btn--sm";
    btn.textContent = "Remove";
    btn.setAttribute("aria-label", "Remove " + c.deviceName);
    btn.addEventListener("click", function () { removeCredential(c, btn); });
    li.querySelector(".device__actions").appendChild(btn);
    return li;
  }

  function cell(tr, label, content, sub) {
    var td = document.createElement("td");
    td.setAttribute("data-label", label);
    var wrap = document.createElement("div");
    if (content instanceof Node) wrap.appendChild(content); else wrap.textContent = content;
    if (sub) {
      var s = document.createElement("span");
      s.className = "cell-sub";
      if (sub instanceof Node) s.appendChild(sub); else s.textContent = sub;
      wrap.appendChild(s);
    }
    td.appendChild(wrap);
    tr.appendChild(td);
  }

  function renderTable(list) {
    var body = document.getElementById("cm-body");
    body.textContent = "";
    document.getElementById("cm-empty").hidden = list.length > 0;
    document.getElementById("cm-table").hidden = !list.length;
    list.forEach(function (c) {
      var tr = document.createElement("tr");
      var code = document.createElement("code");
      code.textContent = c.credentialIdShort;
      cell(tr, "Credential", c.deviceName, code);
      cell(tr, "Type", vu.TYPE[c.authenticatorType] || "Passkey", (c.transports || []).join(", ") || null);
      var st = vu.credentialStatus(c);
      var badges = document.createElement("span");
      badges.appendChild(vu.badge(st[0], st[1]));
      if (c.source === "seed") { badges.append(" "); badges.appendChild(vu.badge("mock", "Mock seed")); }
      cell(tr, "Status", badges);
      cell(tr, "Backup", backupText(c));
      cell(tr, "Registered", vu.when(c.createdAt));
      cell(tr, "Last used", c.lastUsedAt ? vu.when(c.lastUsedAt) : "Never verified");
      cell(tr, "Revocation", c.revocation ? vu.when(c.revocation.at) : "—",
        c.revocation ? (vu.REASON[c.revocation.reason] || c.revocation.reason) + " · by " + c.revocation.by : null);
      body.appendChild(tr);
    });
  }

  function render(list) {
    loading.hidden = true;
    var active = list.filter(function (c) { return c.status === "active"; });
    listEl.textContent = "";
    active.forEach(function (c) { listEl.appendChild(deviceCard(c)); });
    emptyEl.hidden = active.length > 0;
    if (!active.length) {
      ui.renderState(emptyEl, { tone: "info", title: "No active devices", text: "Biometric sign-in is optional. Register a fingerprint / passkey to add one, or keep using your Gmail code." });
    }
    renderTable(list);
  }

  function load() {
    return vault.listCredentials(session.token).then(render);
  }

  /* ---- revoke ------------------------------------------------------------------ */

  function reasonNode(c) {
    var wrap = document.createElement("div");
    wrap.innerHTML =
      "<p></p>" +
      '<div class="field"><label class="field__label" for="rv-reason">Reason</label>' +
      '<div class="field__glow"><div class="input-frame cut-frame cut-frame--sm">' +
      '<select class="input input--select" id="rv-reason">' +
        '<option value="no-longer-used">I no longer use this device</option>' +
        '<option value="replaced">I replaced this device</option>' +
        '<option value="lost-device">The device was lost or stolen</option>' +
        '<option value="compromised">I think it was used by someone else</option>' +
        '<option value="other">Other</option>' +
      "</select></div></div></div>" +
      '<p style="margin-top:var(--space-3)">You\'ll confirm with a Gmail code first if you haven\'t done so in the last few minutes.</p>';
    wrap.querySelector("p").textContent = "“" + c.deviceName + "” will immediately stop working for sign-in. The record stays in your history. You can register the device again later.";
    return wrap;
  }

  function removeCredential(c, btn) {
    ui.hideAlert(alertEl);
    var node = reasonNode(c);
    vu.confirmDialog({ title: "Remove this device?", node: node, confirmLabel: "Remove device", danger: true }).then(function (ok) {
      if (!ok) { btn.focus(); return; }
      var reason = node.querySelector("#rv-reason").value;
      ui.setBusy(btn, true, "Removing");
      return vu.withReauth(session, function () {
        return vault.revokeCredential(session.token, c.credentialId, reason);
      }).then(function (revoked) {
        ui.showAlert(alertEl, { tone: "success", title: "Device removed", message: "“" + revoked.deviceName + "” can no longer be used to sign in." });
        return load();
      });
    }).catch(function (err) {
      if (btn.isConnected) ui.setBusy(btn, false);
      if (vu.handleSessionError(err)) return;
      if (err && err.code === "REAUTH_CANCELLED") {
        ui.showAlert(alertEl, { tone: "info", title: "Nothing changed", message: err.message });
        return;
      }
      ui.showAlert(alertEl, { title: "Unable to remove device", message: ui.errorMessage(err) });
      load();
    });
  }

  ExamApp.shell.init("vault").then(function (ctx) {
    session = ctx.session;
    return load();
  }).catch(function (err) {
    if (vu.handleSessionError(err)) return;
    loading.hidden = true;
    ui.showAlert(alertEl, { title: "Unable to load devices", message: ui.errorMessage(err) });
  });
})(window.ExamApp);
