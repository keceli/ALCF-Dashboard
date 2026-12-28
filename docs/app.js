/* ALCF Dashboard: renders the snapshot written by collector/alcf_dashboard.py. */
(function () {
  "use strict";

  var DATA_URL = "data/dashboard.json";
  var SAMPLE_URL = "data/sample.json";
  var REFRESH_MS = 5 * 60 * 1000;
  var STALE_HOURS = 12;
  var STATE_ORDER = ["active", "queued", "held", "new", "unknown", "failed", "canceled", "completed"];

  var current = null;

  // ---------------------------------------------------------------- helpers

  function $(id) { return document.getElementById(id); }

  // Build DOM nodes; all text goes through textContent so data cannot inject HTML.
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (attrs[k] === null || attrs[k] === undefined) return;
        if (k === "text") el.textContent = attrs[k];
        else if (k === "class") el.className = attrs[k];
        else if (k === "style") el.setAttribute("style", attrs[k]);
        else el.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }

  function append(el, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(el, c); }); return; }
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function cssToken(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9_-]/g, ""); }

  function badge(value) { return h("span", { "class": "badge " + cssToken(value), text: value || "unknown" }); }

  // Colored in style.css: Aurora Intel blue, Polaris NVIDIA green, Crux AMD red.
  var MACHINES = ["aurora", "polaris", "sophia", "crux"];

  function machineKey(name) {
    var lower = String(name || "").toLowerCase();
    return MACHINES.filter(function (m) { return lower.indexOf(m) >= 0; })[0] || null;
  }

  // A machine or resource name behind a dot in its color; the name carries the identity.
  function machineLabel(name) {
    if (!name) return "–";
    var text = String(name);
    return h("span", { "class": "machine " + (machineKey(text) || "other"),
      text: cap(text) });
  }

  function cap(text) {
    text = String(text);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function fmtNumber(n, digits) {
    if (n === null || n === undefined || n === "") return "–";
    return Number(n).toLocaleString(undefined, { maximumFractionDigits: digits === undefined ? 1 : digits });
  }

  function fmtBytes(n) {
    if (n === null || n === undefined) return "–";
    var units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];
    var i = 0;
    n = Number(n);
    while (Math.abs(n) >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return n.toFixed(i === 0 ? 0 : 1) + " " + units[i];
  }

  function fmtAmount(n, unit) {
    if (unit === "bytes") return fmtBytes(n);
    if (unit === "node_hours") return fmtNumber(n, 0) + " node-h";
    return fmtNumber(n, 0) + (unit && unit !== "inodes" ? " " + unit : unit === "inodes" ? " files" : "");
  }

  function fmtDuration(s) {
    if (s === null || s === undefined) return "–";
    s = Math.round(Number(s));
    var d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60);
    var core = String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
    return d ? d + "d " + core : core;
  }

  function parseTime(t) {
    if (!t) return null;
    var d = new Date(t);
    return isNaN(d.getTime()) ? null : d;
  }

  function fmtTime(t) {
    var d = parseTime(t);
    if (!d) return t || "–";
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function fmtAgo(t) {
    var d = parseTime(t);
    if (!d) return "never";
    var s = Math.round((Date.now() - d.getTime()) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " d ago";
  }

  function pct(used, total) {
    if (!total || used === null || used === undefined) return null;
    return Math.max(0, (100 * Number(used)) / Number(total));
  }

  // Projects past their end keep their data under a placeholder quota (e.g. 1M).
  function fmtPct(p) { return p === null ? "–" : p >= 1000 ? ">999%" : p.toFixed(1) + "%"; }

  function bar(used, total, userUsed) {
    var p = pct(used, total);
    var level = p === null ? "" : p >= 90 ? " bad" : p >= 75 ? " warn" : "";
    var el = h("div", { "class": "bar" + level, title: p === null ? "no limit" : p.toFixed(1) + "% used" },
      h("span", { style: "width:" + Math.min(100, p || 0).toFixed(1) + "%" }));
    var up = pct(userUsed, total);
    if (up !== null) el.appendChild(h("span", { "class": "user", style: "width:" + Math.min(100, up).toFixed(1) + "%" }));
    return el;
  }

  function table(el, columns, rows, emptyText) {
    clear(el);
    if (!rows.length) {
      el.appendChild(h("tbody", null, h("tr", null, h("td", { "class": "empty", text: emptyText }))));
      return;
    }
    el.appendChild(h("thead", null, h("tr", null, columns.map(function (c) {
      return h("th", { "class": c.num ? "num" : null, text: c.title });
    }))));
    el.appendChild(h("tbody", null, rows.map(function (row) {
      return h("tr", null, columns.map(function (c) {
        var v = c.render(row);
        return h("td", { "class": c.num ? "num" : c.wrap ? "wrap" : null, title: c.tip ? c.tip(row) : null }, v);
      }));
    })));
  }

  // ------------------------------------------------------------ data model

  // The same job can be reported by the IRI API and by qstat over SSH; merge them.
  function mergeJobs(jobs) {
    var byKey = {};
    var order = [];
    jobs.forEach(function (job) {
      var key = (job.machine || "") + "/" + String(job.id).split(".")[0];
      if (!byKey[key]) { byKey[key] = Object.assign({ sources: [] }, job); order.push(key); }
      var merged = byKey[key];
      Object.keys(job).forEach(function (k) {
        if (merged[k] === null || merged[k] === undefined || merged[k] === "unknown") merged[k] = job[k];
      });
      if (merged.sources.indexOf(job.source) < 0) merged.sources.push(job.source);
    });
    return order.map(function (k) { return byKey[k]; });
  }

  function stateRank(state) {
    var i = STATE_ORDER.indexOf(state);
    return i < 0 ? STATE_ORDER.length : i;
  }

  function machinesOf(data) {
    var set = {};
    (data.jobs || []).forEach(function (j) { if (j.machine) set[j.machine] = true; });
    (data.quotas || []).forEach(function (q) { if (q.machine) set[q.machine] = true; });
    Object.keys(data.sources || {}).forEach(function (s) { if (s.indexOf("ssh:") === 0) set[s.slice(4)] = true; });
    MACHINES.forEach(function (m) { set[m] = true; });
    return Object.keys(set).sort();
  }

  function resourceFor(data, machine) {
    var found = null;
    (data.resources || []).forEach(function (r) {
      var name = String(r.name || "").toLowerCase();
      var compute = r.type === "compute" || (r.endpoints || []).indexOf("compute") >= 0;
      if (!found && name.indexOf(machine) >= 0 && compute) found = r;
    });
    (data.resources || []).forEach(function (r) {
      if (!found && String(r.name || "").toLowerCase() === machine) found = r;
    });
    return found;
  }

  // Quotas from SSH plus storage allocations reported by the IRI API.
  function quotaRows(data) {
    var rows = (data.quotas || []).map(function (q) {
      // /home differs between Aurora and the machines that share Polaris's filesystems.
      var fs = q.filesystem === "/home" ? "/home (" + (q.systems || [q.machine]).map(cap).join(", ") + ")"
        : q.filesystem;
      return { name: q.name, kind: q.scope || q.type, fs: q.pool ? fs + " (" + q.pool + ")" : fs,
        used: q.used_bytes, quota: q.quota_bytes, unit: "bytes", grace: q.grace, source: q.source };
    });
    (data.projects || []).forEach(function (p) {
      (p.allocations || []).forEach(function (a) {
        if (a.unit !== "bytes" && a.unit !== "inodes") return;
        rows.push({ name: p.name, kind: "project", fs: a.capability, used: a.usage,
          quota: a.allocation, unit: a.unit, grace: null, source: p.source });
      });
    });
    return rows;
  }

  // --------------------------------------------------------------- render

  function render(data, isSample) {
    current = data;
    data.jobs = mergeJobs(data.jobs || []);

    $("meta-user").textContent = data.user ? "User: " + data.user : "";
    $("meta-updated").textContent = "Snapshot: " + fmtTime(data.generated_at) + " (" + fmtAgo(data.generated_at) + ")";
    $("meta-updated").title = data.generated_at || "";

    var sources = data.sources || {};
    var names = Object.keys(sources).sort();
    var failing = names.filter(function (k) { return !sources[k].ok || (sources[k].errors || []).length; });
    var stale = names.filter(function (k) {
      var t = parseTime(sources[k].collected_at);
      return t && Date.now() - t.getTime() > STALE_HOURS * 3600 * 1000;
    });
    var notes = [];
    if (isSample) {
      notes.push("Showing sample data. Run collector/alcf_dashboard.py to generate docs/data/dashboard.json " +
        "(see README) and publish it to replace this demo.");
    } else {
      if (failing.length) notes.push("Some data sources reported errors: " + failing.join(", ") +
        ". Their data may be missing or stale — see Data sources below.");
      if (stale.length) notes.push("Not refreshed in over " + STALE_HOURS + " hours: " + stale.map(function (k) {
        return k + " (" + fmtAgo(sources[k].collected_at) + ")";
      }).join(", ") + ".");
    }
    var login = loginReminder(data);
    if (!isSample && login && login.banner) notes.unshift(login.banner);
    var banner = $("banner");
    banner.hidden = !notes.length;
    banner.textContent = notes.join(" ");

    renderSummary(data);
    renderSystems(data);
    renderEnvironments(data);
    renderJobFilters(data);
    renderJobs();
    renderProjects(data);
    renderQuotas(data);
    renderSources(data);
  }

  // When the IRI token stops working: ALCF rejects it once the Globus login
  // behind it is iri_login.days old.
  function loginReminder(data) {
    var login = data.iri_login;
    var expires = login && parseTime(login.expires);
    if (!expires) return null;
    var hours = (expires - Date.now()) / 36e5;
    var renew = "log out at app.globus.org/logout, then run `alcf-tokens login iri`";
    var level = hours <= 0 ? "bad" : hours <= 48 ? "warn" : null;
    return {
      level: level,
      value: hours <= 0 ? "expired" : hours < 48 ? Math.ceil(hours) + " h left" : Math.floor(hours / 24) + " days left",
      detail: (hours <= 0 ? "expired " : "log in again by ") + fmtTime(login.expires),
      banner: level ? "IRI login " + (hours <= 0 ? "expired " + fmtAgo(login.expires) :
        "expires " + fmtTime(login.expires)) + ": " + renew + "." : null
    };
  }

  function renderSummary(data) {
    var jobs = data.jobs;
    var count = function (s) { return jobs.filter(function (j) { return j.state === s; }).length; };
    var nodes = jobs.filter(function (j) { return j.state === "active"; })
      .reduce(function (a, j) { return a + (Number(j.nodes) || 0); }, 0);
    var compute = [];
    (data.projects || []).forEach(function (p) {
      (p.allocations || []).forEach(function (a) { if (a.unit === "node_hours") compute.push(a); });
    });
    var lowest = null;
    compute.forEach(function (a) {
      var left = Number(a.allocation) - Number(a.usage);
      if (a.allocation && (lowest === null || left / a.allocation < lowest.frac)) lowest = { a: a, left: left, frac: left / a.allocation };
    });
    var overQuota = {}, fullest = null;
    quotaRows(data).forEach(function (r) {
      var p = pct(r.used, r.quota);
      if (p === null) return;
      if (p > 100) overQuota[r.name + " on " + r.fs] = true;
      else if (fullest === null || p > fullest.p) fullest = { r: r, p: p };
    });
    var over = Object.keys(overQuota);

    var cards = [
      { label: "Running jobs", value: count("active"), detail: fmtNumber(nodes, 0) + " nodes in use" },
      { label: "Queued / held", value: count("queued") + count("held") + count("new"), detail: count("held") + " held" },
      { label: "Projects", value: (data.projects || []).length, detail: compute.length + " compute allocations" },
      lowest ? { label: "Lowest balance", value: Math.round(100 * lowest.frac) + "%",
        detail: fmtAmount(lowest.left, "node_hours") + " left on " + (lowest.a.capability || "?") } : null,
      over.length ? { label: "Over quota", value: over.length,
        detail: over.slice(0, 2).join(", ") + (over.length > 2 ? ", …" : "") } : null,
      fullest ? { label: "Fullest quota", value: Math.round(fullest.p) + "%",
        detail: fullest.r.name + " on " + fullest.r.fs } : null
    ];
    var login = loginReminder(data);
    if (login) cards.push({ label: "IRI login", value: login.value, detail: login.detail, level: login.level });
    var el = clear($("summary"));
    cards.forEach(function (c) {
      if (!c) return;
      el.appendChild(h("div", { "class": "card" + (c.level ? " " + c.level : "") },
        h("div", { "class": "label", text: c.label }),
        h("div", { "class": "value", text: String(c.value) }),
        h("div", { "class": "detail", text: c.detail })));
    });
  }

  function renderSystems(data) {
    var el = clear($("systems"));
    machinesOf(data).forEach(function (m) {
      var res = resourceFor(data, m);
      var jobs = data.jobs.filter(function (j) { return j.machine === m; });
      var running = jobs.filter(function (j) { return j.state === "active"; }).length;
      var queued = jobs.filter(function (j) { return ["queued", "held", "new"].indexOf(j.state) >= 0; }).length;
      var sources = data.sources || {};
      var ssh = sources["ssh:" + m];
      var collected = jobs.length || ssh || (sources["iri:jobs"] && sources["iri:jobs"].ok);
      el.appendChild(h("div", { "class": "card" + (machineKey(m) ? " machine-" + machineKey(m) : "") },
        h("div", { "class": "label" }, machineLabel(m)),
        h("div", null, res ? badge(res.status) : h("span", { "class": "muted", text: "status n/a" })),
        h("div", { "class": "detail", text: collected ? running + " running · " + queued + " queued" : "no job data" }),
        ssh ? h("div", { "class": "detail", text: "ssh: " + (ssh.ok ? "ok" : "failed") + " " + fmtAgo(ssh.collected_at) }) : null));
    });

    var inc = clear($("incidents"));
    (data.incidents || []).forEach(function (i) {
      inc.appendChild(h("div", { "class": "incident " + cssToken(i.status) },
        h("strong", { text: i.name || i.id }), " ", badge(i.status), " ",
        h("span", { "class": "muted", text: (i.type || "") + " · " + fmtTime(i.start) + " → " + (i.end ? fmtTime(i.end) : "ongoing") }),
        i.description ? h("div", { text: i.description }) : null));
    });
  }

  // Auto-update result -> semantic badge (green ok / grey in progress /
  // orange rolled back or kept the previous release / red failed).
  function statusBadge(result) {
    var cls = !result ? "unknown"
      : /(_ok|^ok$|no[-_]change|promoted)/i.test(result) ? "ok"
      : /^(building|verifying)$/i.test(result) ? "unknown"
      : /(roll|revert|kept)/i.test(result) ? "warn" : "bad";
    return h("span", { "class": "badge " + cls, text: result || "unknown" });
  }

  // "2254 passed, 32 skipped, 13 warnings in 527.91s (…)" -> "2254 passed, 32 skipped, 13 warnings"
  function shortPytest(s) {
    s = String(s || "").replace(/=+/g, "").trim();
    var i = s.indexOf(" in ");
    return i > 0 ? s.slice(0, i) : s;
  }

  function renderEnvironments(data) {
    var envs = data.environments || [];
    $("environments-section").hidden = !envs.length;
    var el = clear($("environments"));
    envs.forEach(function (e) {
      var mk = machineKey(e.machine) || machineKey(e.name);
      var versions = e.versions || {};
      var order = ["torch", "numpy", "python", "chemgraph", "iqc", "mace-torch", "tblite", "pyscf"];
      var seen = {};
      var names = order.filter(function (k) { seen[k] = 1; return versions[k]; })
        .concat(Object.keys(versions).filter(function (k) { return !seen[k]; }));
      var verRows = names.map(function (k) {
        return h("div", { "class": "ver" }, h("span", { text: k }), h("span", { text: versions[k] }));
      });
      var git = e.git || {};
      var gitParts = Object.keys(git).filter(function (k) { return git[k]; })
        .map(function (k) { return k + " " + git[k]; });
      var au = e.auto_update || {};
      var pytest = [au.chemgraph_pytest ? "ChemGraph: " + shortPytest(au.chemgraph_pytest) : null,
        au.iqc_pytest ? "IQC: " + shortPytest(au.iqc_pytest) : null].filter(Boolean).join(" · ");
      var when = e.generated_at || au.time;
      el.appendChild(h("div", { "class": "card env" + (mk ? " machine-" + mk : "") },
        h("div", { "class": "label" },
          h("span", { "class": "machine " + (mk || "other"),
            text: [e.name, e.machine && e.machine !== e.name ? cap(e.machine) : null]
              .filter(Boolean).join(" · ") || "env" }),
          au.result ? [" ", statusBadge(au.result)] : null),
        e.path ? h("div", { "class": "detail path" }, h("code", { text: e.path })) : null,
        e.backend ? h("div", { "class": "detail", text: "backend: " + e.backend +
          (e.manager ? " · " + e.manager : "") }) : null,
        verRows.length ? h("div", { "class": "detail vers" }, verRows) : null,
        gitParts.length ? h("div", { "class": "detail", text: "git: " + gitParts.join(" · ") }) : null,
        pytest ? h("div", { "class": "detail muted", text: pytest }) : null,
        au.pending ? h("div", { "class": "detail", text: "next release " + au.pending.release + ": " +
          au.pending.state + (au.pending.reason ? " (" + au.pending.reason + ")" : "") }) : null,
        when ? h("div", { "class": "detail muted", text: "updated " + fmtAgo(when),
          title: when }) : null));
    });
  }

  function renderJobFilters(data) {
    var fill = function (select, values) {
      var keep = select.value;
      while (select.options.length > 1) select.remove(1);
      values.forEach(function (v) { select.appendChild(h("option", { value: v, text: v })); });
      if (values.indexOf(keep) >= 0) select.value = keep;
    };
    fill($("filter-machine"), machinesOf(data));
    var states = {};
    data.jobs.forEach(function (j) { states[j.state] = true; });
    fill($("filter-state"), Object.keys(states).sort(function (a, b) { return stateRank(a) - stateRank(b); }));
  }

  function renderJobs() {
    if (!current) return;
    var machine = $("filter-machine").value;
    var state = $("filter-state").value;
    var text = $("filter-text").value.trim().toLowerCase();
    var rows = current.jobs.filter(function (j) {
      if (machine && j.machine !== machine) return false;
      if (state && j.state !== state) return false;
      if (text) {
        var hay = [j.id, j.name, j.project, j.queue, j.message].join(" ").toLowerCase();
        if (hay.indexOf(text) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      return stateRank(a.state) - stateRank(b.state) || String(a.machine).localeCompare(String(b.machine)) ||
        String(b.id).localeCompare(String(a.id), undefined, { numeric: true });
    });

    table($("jobs"), [
      { title: "Machine", render: function (j) { return machineLabel(j.machine); } },
      { title: "Job ID", render: function (j) { return j.id; } },
      { title: "Name", render: function (j) { return j.name || "–"; } },
      { title: "State", render: function (j) { return badge(j.state); }, tip: function (j) { return j.message; } },
      { title: "Project", render: function (j) { return j.project || "–"; } },
      { title: "Queue", render: function (j) { return j.queue || "–"; } },
      { title: "Nodes", num: true, render: function (j) { return fmtNumber(j.nodes, 0); } },
      { title: "Walltime", num: true, render: function (j) {
        return j.used_walltime_s !== null && j.used_walltime_s !== undefined ?
          fmtDuration(j.used_walltime_s) + " / " + fmtDuration(j.walltime_s) : fmtDuration(j.walltime_s);
      } },
      { title: "Submitted", render: function (j) { return fmtTime(j.submitted); } },
      { title: "Start", render: function (j) {
        return j.started ? fmtTime(j.started) : j.estimated_start ? "est. " + fmtTime(j.estimated_start) : "–";
      } },
      { title: "Comment", wrap: true, render: function (j) { return j.message || ""; } },
      { title: "Source", render: function (j) { return (j.sources || [j.source]).join(", "); } }
    ], rows, current.jobs.length ? "No jobs match the filters." : "No jobs.");
  }

  function renderProjects(data) {
    var el = clear($("projects"));
    var projects = (data.projects || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    if (!projects.length) {
      el.appendChild(h("p", { "class": "empty", text: "No project data (requires the IRI API)." }));
      return;
    }
    projects.forEach(function (p) {
      var t = h("table");
      var rows = (p.allocations || []).slice().sort(function (a, b) {
        return (a.unit === "node_hours" ? 0 : 1) - (b.unit === "node_hours" ? 0 : 1);
      });
      table(t, [
        { title: "Resource", render: function (a) { return machineLabel(a.capability); } },
        { title: "Used", num: true, render: function (a) { return fmtAmount(a.usage, a.unit); } },
        { title: "Allocation", num: true, render: function (a) { return fmtAmount(a.allocation, a.unit); } },
        { title: "Remaining", num: true, render: function (a) {
          return a.allocation ? fmtAmount(Number(a.allocation) - Number(a.usage), a.unit) : "–";
        } },
        { title: "", render: function (a) { return bar(a.usage, a.allocation, a.user_usage); },
          tip: function (a) { return "green: project usage, blue: your usage"; } },
        { title: "%", num: true, render: function (a) { return fmtPct(pct(a.usage, a.allocation)); } },
        { title: "Your usage", num: true, render: function (a) { return fmtAmount(a.user_usage, a.unit); } }
      ], rows, "No allocations.");
      el.appendChild(h("div", { "class": "project" },
        h("h3", { text: p.name || p.id }),
        p.description ? h("p", { "class": "desc", text: p.description }) : null,
        h("div", { "class": "table-wrap" }, t)));
    });
  }

  function renderQuotas(data) {
    var rows = quotaRows(data);
    // Home directories first, then by name and filesystem.
    rows.sort(function (a, b) {
      return (a.kind === "user" ? 0 : 1) - (b.kind === "user" ? 0 : 1) ||
        String(a.name).localeCompare(String(b.name)) || String(a.fs).localeCompare(String(b.fs));
    });
    table($("quotas"), [
      { title: "Name", render: function (r) { return r.name; } },
      { title: "Type", render: function (r) { return r.kind || "–"; } },
      { title: "Filesystem", render: function (r) { return r.fs || "–"; } },
      { title: "Used", num: true, render: function (r) { return fmtAmount(r.used, r.unit); } },
      { title: "Quota", num: true, render: function (r) { return r.quota ? fmtAmount(r.quota, r.unit) : "none"; } },
      { title: "", render: function (r) { return bar(r.used, r.quota); } },
      { title: "%", num: true, render: function (r) { return fmtPct(pct(r.used, r.quota)); } },
      { title: "Grace", render: function (r) { return r.grace || ""; } }
    ], rows, "No quota data.");
  }

  function renderSources(data) {
    var rows = Object.keys(data.sources || {}).sort().map(function (k) {
      return Object.assign({ name: k }, data.sources[k]);
    });
    table($("sources"), [
      { title: "Source", render: function (s) { return s.name; } },
      { title: "Status", render: function (s) { return badge(s.ok ? (s.errors && s.errors.length ? "warn" : "ok") : "bad"); } },
      { title: "Collected", render: function (s) { return fmtTime(s.collected_at) + " (" + fmtAgo(s.collected_at) + ")"; } },
      { title: "Last success", render: function (s) { return s.last_success ? fmtAgo(s.last_success) : "never"; } },
      { title: "Details", wrap: true, render: function (s) {
        return [s.error].concat(s.errors || []).filter(Boolean).join("; ") || "";
      } }
    ], rows, "No data sources recorded.");
  }

  // ----------------------------------------------------------------- load

  function fetchJson(url) {
    return fetch(url + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error(url + ": HTTP " + r.status);
      return r.json();
    });
  }

  function load() {
    // Only a missing snapshot falls back to the sample; render errors are reported.
    return fetchJson(DATA_URL)
      .then(function (d) { return [d, false]; }, function () {
        return fetchJson(SAMPLE_URL).then(function (d) { return [d, true]; });
      })
      .then(function (loaded) { render(loaded[0], loaded[1]); })
      .catch(function (err) {
        var banner = $("banner");
        banner.hidden = false;
        banner.textContent = "Could not load dashboard data: " + err.message;
      });
  }

  ["filter-machine", "filter-state"].forEach(function (id) { $(id).addEventListener("change", renderJobs); });
  $("filter-text").addEventListener("input", renderJobs);
  $("reload").addEventListener("click", load);
  load();
  setInterval(load, REFRESH_MS);
})();
