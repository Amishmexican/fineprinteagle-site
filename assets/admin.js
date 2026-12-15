/* Fine Print Eagle — admin dashboard. Talks to the Cloudflare Worker at window.FPE_TRACK_URL. */
(function () {
  "use strict";
  var API = (window.FPE_TRACK_URL || "").replace(/\/+$/, "");
  var TOKEN_KEY = "fpe_admin_token";
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var state = { range: "7d", tz: "America/Chicago", summary: null, signups: null, platforms: null, token: null };

  /* ---------- labels in plain English ---------- */
  var SOURCE_LABELS = {
    youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", google: "Google search",
    direct: "Direct (typed the address or a saved link)", other: "Other websites", "checklist link": "Checklist link (videos, emails)",
    "kit page": "Kit signup page", ig: "Instagram", yt: "YouTube", fb: "Facebook", tt: "TikTok",
  };
  var CLICK_LABELS = {
    follow_youtube: "Follow on YouTube", follow_instagram: "Follow on Instagram", follow_facebook: "Follow on Facebook",
    follow_tiktok: "Follow on TikTok", subscribe_youtube: "Subscribe on YouTube", watch_short: "Watch the video",
    checklist_cta: "Checklist button (after the 7 traps)", nav_checklist: "Free checklist (top menu)",
    footer_checklist: "Checklist link (footer)", footer_youtube: "YouTube (footer)", footer_instagram: "Instagram (footer)",
    footer_facebook: "Facebook (footer)", footer_tiktok: "TikTok (footer)", back_home: "Back home (404 page)",
    signup_submit: "Sent the signup form",
  };
  var DEVICE_LABELS = { phone: "Phones", tablet: "Tablets", desktop: "Computers" };
  var PAGE_LABELS = { "/": "Home page", "/privacy": "Privacy policy", "/privacy/": "Privacy policy", "/checklist": "Checklist redirect", "/checklist/": "Checklist redirect" };

  function sourceLabel(s) { s = (s || "direct").toString(); return SOURCE_LABELS[s.toLowerCase()] || cap(s); }
  function clickLabel(t) { return CLICK_LABELS[t] || cap(String(t || "").replace(/_/g, " ")); }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  // Number and date formatters are built once and reused: making a new one for every row and every chart bar is
  // the slowest part of drawing the dashboard. The output is exactly what toLocaleString gives.
  var NUM = new Intl.NumberFormat("en-US"), PCT1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  function n(v) { return NUM.format(Number(v || 0)); }
  function pct(r) { return r == null ? "–" : PCT1.format(Math.round(r * 1000) / 10) + "%"; }
  var regionNames = null;
  try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) {}
  function countryName(code) {
    try { return (regionNames && regionNames.of(code)) || code; } catch (e) { return code; }
  }
  var dateFormats = {};
  function dateFormat(opts) {
    var key = JSON.stringify(opts);
    return dateFormats[key] || (dateFormats[key] = new Intl.DateTimeFormat("en-US", opts));
  }
  // The 50 states plus Washington, D.C. (Puerto Rico counts as its own country in every source, so it's in the country lists.)
  var US_STATE_NAMES = {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
    DE: "Delaware", DC: "Washington, D.C.", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
    IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
    MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
    NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
    NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
    RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
    VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming"
  };
  function stateName(code) { return US_STATE_NAMES[code] || code; }
  function fmtDate(iso, opts) {
    if (!iso) return "–";
    try {
      var d = new Date(iso);
      if (isNaN(d)) return "Invalid Date"; // what toLocaleString says for a date it can't read
      return dateFormat(Object.assign({ timeZone: state.tz, month: "short", day: "numeric", year: "numeric" }, opts || {})).format(d);
    } catch (e) { return iso; }
  }
  function fmtDateTime(iso) { return fmtDate(iso, { hour: "numeric", minute: "2-digit" }); }

  /* ---------- token ---------- */
  function loadToken() {
    try {
      var raw = localStorage.getItem(TOKEN_KEY); if (!raw) return null;
      var t = JSON.parse(raw);
      if (!t.token || (t.expires_at && new Date(t.expires_at) < new Date())) { localStorage.removeItem(TOKEN_KEY); return null; }
      return t.token;
    } catch (e) { return null; }
  }
  function saveToken(token, expires) { try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: token, expires_at: expires })); } catch (e) {} }
  function clearToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} state.token = null; clearSummaryCache(); }

  /* ---------- API ---------- */
  function api(path, opts) {
    opts = opts || {};
    var headers = { "content-type": "application/json" };
    if (state.token) headers.authorization = "Bearer " + state.token;
    return fetch(API + path, { method: opts.method || "GET", headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, mode: "cors", credentials: "omit" })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) { var err = new Error(data.error || ("Request failed (" + res.status + ")")); err.status = res.status; err.data = data; throw err; }
          return data;
        });
      });
  }

  /* ---------- views ---------- */
  var loginEl = $("#login"), dashEl = $("#dash"), logoutBtn = $("#logout");
  var loginForm = $("#login-form"), loginMsg = $("#login-msg"), pwd = $("#password");

  function showLogin(message, ok) {
    dashEl.hidden = true; loginEl.hidden = false; logoutBtn.hidden = true;
    loginMsg.textContent = message || ""; loginMsg.classList.toggle("ok", !!ok);
    pwd.value = ""; setTimeout(function () { pwd.focus(); }, 0);
  }
  function showDash() { loginEl.hidden = true; dashEl.hidden = false; logoutBtn.hidden = false; }

  function notice(html, kind, retry) {
    var el = $("#notice");
    if (!html) { el.hidden = true; el.innerHTML = ""; return; }
    el.hidden = false; el.className = "notice" + (kind ? " " + kind : "");
    el.innerHTML = "<span>" + html + "</span>" + (retry ? '<button class="btn btn-ghost small" type="button" id="retry">Try again</button>' : "");
    if (retry) $("#retry").addEventListener("click", function () { loadAll(); });
  }

  if (!API) {
    showLogin("Not connected yet. The data service address is missing from assets/config.js, so there is nothing to show.");
    $("#login-btn").disabled = true;
  }

  loginForm.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!API) return;
    var card = loginForm; card.classList.add("is-busy"); loginMsg.textContent = ""; loginMsg.classList.remove("ok");
    api("/api/login", { method: "POST", body: { password: pwd.value } })
      .then(function (data) {
        state.token = data.token; saveToken(data.token, data.expires_at);
        showDash(); loadAll();
      })
      .catch(function (err) {
        var msg = "Something went wrong. Check the connection and try again.";
        if (err.status === 401) msg = "That password didn’t match. Try again.";
        else if (err.status === 429) { var m = Math.ceil((err.data && err.data.retry_after || 900) / 60); msg = "Too many tries. Wait about " + m + " minute" + (m === 1 ? "" : "s") + " and try again."; }
        else if (err.status === 503) msg = "The data service is not set up yet (no admin password configured).";
        else if (!err.status) msg = "Couldn’t reach the data service. Check the connection and try again.";
        loginMsg.textContent = msg; pwd.select();
      })
      .then(function () { card.classList.remove("is-busy"); });
  });

  logoutBtn.addEventListener("click", function () { clearToken(); showLogin("You are logged out.", true); });

  $$(".range button").forEach(function (b) {
    b.addEventListener("click", function () {
      $$(".range button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      state.range = b.getAttribute("data-range"); loadSummary();
    });
  });

  function unauthorized(err) {
    if (err && err.status === 401) { clearToken(); showLogin("Your session ended. Log in again."); return true; }
    return false;
  }

  function loadAll() {
    notice("");
    clearSummaryCache();
    loadSummary();
    loadSignups();
    loadPlatforms();
  }

  /* ---------- loading placeholders ---------- */
  // Shimmer bars; each entry is the bar's inline style ("" for a full-width bar).
  function skels(styles) {
    return styles.map(function (s) { return '<div class="skel"' + (s ? ' style="' + s + '"' : "") + "></div>"; }).join("");
  }
  // One placeholder card per app while its numbers load.
  function loadingCards(cls, tag, styles) {
    return PLATFORMS.map(function (p) {
      return '<article class="' + cls + '"><div class="channel-head"><' + tag + ' class="channel-name">' + esc(p.name) + "</" + tag + "></div>" + skels(styles) + "</article>";
    }).join("");
  }

  /* ---------- summary ---------- */
  var SUMMARY_LISTS = ["#trend", "#sources", "#clicks", "#devices", "#countries", "#us-states", "#pages"];
  function setLoading(on) {
    var area = $("#summary-area"); area.setAttribute("aria-busy", String(on)); area.classList.toggle("loading", on);
    if (on) {
      $$(".tile-num").forEach(function (el) { el.textContent = ""; });
      SUMMARY_LISTS.forEach(function (s) { $(s).innerHTML = skels(["", "width:70%", "width:85%"]); });
    }
  }

  // Each range's numbers are kept once loaded, and the other ranges are fetched quietly in the background after the
  // first one is on screen, so switching ranges shows the numbers at once. Numbers kept for more than a minute are
  // shown at once and then checked again; the page only redraws if they changed. Logging in or out, an ended
  // session, Try again and Refresh now all forget the kept numbers.
  var RANGES = ["today", "7d", "30d", "all"];
  var SUMMARY_FRESH_MS = 60 * 1000;
  var summaryCache = {}, summaryPending = {}, summaryGen = 0;
  function clearSummaryCache() { summaryCache = {}; summaryPending = {}; summaryGen++; }

  // One request per range at a time; an answer that arrives after the kept numbers were forgotten is not kept.
  function fetchSummary(range) {
    if (summaryPending[range]) return summaryPending[range];
    var gen = summaryGen;
    var req = api("/api/summary?range=" + encodeURIComponent(range)).then(function (data) {
      if (gen === summaryGen) { summaryCache[range] = { data: data, at: Date.now() }; delete summaryPending[range]; }
      return data;
    }, function (err) {
      if (gen === summaryGen) delete summaryPending[range];
      throw err;
    });
    summaryPending[range] = req;
    return req;
  }

  function showSummary(data) {
    state.summary = data; state.tz = data.timezone || state.tz;
    renderSummary(data); setLoading(false);
  }

  var summaryCall = 0; // only the latest loadSummary call draws its answer (a quicker, later pick wins)
  function loadSummary() {
    var range = state.range, call = ++summaryCall, kept = summaryCache[range];
    if (kept) {
      showSummary(kept.data);
      if (Date.now() - kept.at > SUMMARY_FRESH_MS) recheckSummary(range, kept.data, call);
      return Promise.resolve();
    }
    setLoading(true);
    return fetchSummary(range).then(function (data) {
      if (call !== summaryCall) return; // another range was picked meanwhile
      showSummary(data);
      prefetchSummaries();
    }).catch(function (err) {
      if (call !== summaryCall) return;
      setLoading(false);
      if (unauthorized(err)) return;
      $$(".tile-num").forEach(function (el) { el.textContent = "–"; });
      SUMMARY_LISTS.forEach(function (s) { $(s).innerHTML = ""; });
      notice("Couldn’t load the numbers. " + esc(err.status ? err.message : "The data service did not answer."), "error", true);
    });
  }

  // Kept numbers more than a minute old: fetch again and redraw only if something changed (else just the time line).
  function recheckSummary(range, old, call) {
    if (summaryPending[range]) return;
    var gen = summaryGen;
    var strip = function (d) { return JSON.stringify(Object.assign({}, d, { generated_at: null })); };
    fetchSummary(range).then(function (data) {
      if (call !== summaryCall) return;
      if (strip(data) === strip(old)) { state.summary = data; $("#updated").textContent = updatedLine(data); }
      else showSummary(data);
    }, function (err) { if (gen === summaryGen) unauthorized(err); });
  }

  // After the first range is on screen, fetch the others one at a time while the browser is idle.
  var prefetching = -1;
  function prefetchSummaries() {
    if (prefetching === summaryGen) return;
    var gen = prefetching = summaryGen;
    var idle = window.requestIdleCallback || function (fn) { return setTimeout(fn, 300); };
    (function next() {
      idle(function () {
        if (gen !== summaryGen) return;
        var range = RANGES.filter(function (r) { return !summaryCache[r] && !summaryPending[r]; })[0];
        if (!range) return;
        fetchSummary(range).then(next, function (err) { if (gen === summaryGen) unauthorized(err); });
      }, { timeout: 2000 });
    })();
  }

  var RANGE_WORDS = { today: "today", "7d": "in the last 7 days", "30d": "in the last 30 days", all: "since the start" };
  function updatedLine(d) {
    return "Counted " + RANGE_WORDS[d.range] + ". Updated " + fmtDateTime(d.generated_at) + " (" + (d.timezone === "America/Chicago" ? "Central time" : d.timezone) + ").";
  }

  function renderSummary(d) {
    var t = d.totals || {};
    $('[data-k="visitors"]').textContent = n(t.visitors);
    $('[data-k="pageviews"]').textContent = n(t.pageviews);
    $('[data-k="signups"]').textContent = n(t.signups);
    $('[data-k="rate"]').textContent = pct(t.rate);
    $("#updated").textContent = updatedLine(d);

    var empty = !t.pageviews && !t.signups;
    $("#empty").hidden = !empty; $("#tiles").hidden = empty; $("#charts").hidden = empty;
    var emptyP = $("#empty p");
    emptyP.innerHTML = d.range === "all"
      ? "Nothing has been counted yet. Share a short link, such as <strong>fineprinteagle.com/ig</strong>, and the numbers appear here within a minute."
      : "No visits " + RANGE_WORDS[d.range] + ". Try a longer range, or share a short link such as <strong>fineprinteagle.com/ig</strong>.";
    if (empty) return;

    renderTrend(d.trend, d);
    renderRows("#sources", d.by_source, function (r) {
      return { name: sourceLabel(r.source), sub: r.signups ? n(r.signups) + " signup" + (r.signups === 1 ? "" : "s") + (r.rate != null ? " · " + pct(r.rate) : "") : "no signups yet", value: r.visitors, unit: "visitor" };
    }, "No visits counted in this range.");
    renderRows("#clicks", d.clicks, function (r) { return { name: clickLabel(r.target), value: r.clicks, unit: "click" }; }, "No button taps in this range.");
    renderRows("#devices", d.devices, function (r) { return { name: DEVICE_LABELS[r.device] || cap(r.device), value: r.visitors, unit: "visitor" }; }, "Nothing yet.");
    renderRows("#countries", d.countries, function (r) { return { name: countryName(r.country), value: r.visitors, unit: "visitor" }; }, "Countries show up once the service runs on Cloudflare.");
    renderVisitorStates(d);
    renderRows("#pages", d.pages, function (r) { return { name: PAGE_LABELS[r.path] || r.path, value: r.pageviews, unit: "view" }; }, "Nothing yet.");
  }

  // Website visitors by US state (Cloudflare tells the data service the state; only US visits get one).
  function renderVisitorStates(d) {
    var us = d.us_states || { available: false, rows: [] }, hint = $("#us-states-hint");
    var empty;
    if (!us.available) empty = "US states show up after the next update to the data service.";
    else if (!us.us_visitors) empty = (d.countries && d.countries.length) ? "No visitors from the US " + RANGE_WORDS[d.range] + "." : "States show up once the service runs on Cloudflare.";
    else if (!us.with_state) empty = "No states yet for these US visits. States are counted from the latest update of the data service on.";
    hint.textContent = us.available && us.with_state && us.with_state < us.us_visitors
      ? "Visitors in the United States, by state. " + n(us.with_state) + " of " + n(us.us_visitors) + " US visitors have a known state."
      : "Visitors in the United States, by state.";
    renderRows("#us-states", empty ? [] : us.rows, function (r) { return { name: stateName(r.region), value: r.visitors, unit: "visitor" }; }, empty || "Nothing yet.", "Website visitors by US state");
  }

  // A ranked list with a proportional bar behind each number. map(r) gives name, sub, num, unit, bar and attr.
  function rowList(rows, map, cls, label) {
    var max = Math.max.apply(null, rows.map(function (r) { return map(r).bar || 0; })) || 1;
    return '<ol class="' + cls + '"' + (label ? ' aria-label="' + esc(label) + '"' : "") + ">" + rows.map(function (r) {
      var m = map(r); var w = Math.max(2, Math.round(((m.bar || 0) / max) * 100));
      return '<li class="row" style="--w:' + w + '%"' + (m.attr || "") + '><span class="name">' + esc(m.name) + (m.sub ? "<small>" + esc(m.sub) + "</small>" : "") +
        '</span><span class="num">' + esc(m.num) + (m.unit ? "<small>" + esc(m.unit) + "</small>" : "") + "</span></li>";
    }).join("") + "</ol>";
  }

  // Website lists: one count per row, such as "12 visitors".
  function renderRows(sel, rows, map, emptyText, label) {
    var el = $(sel); rows = rows || [];
    if (!rows.length) { el.innerHTML = '<p class="none">' + esc(emptyText) + "</p>"; return; }
    el.innerHTML = rowList(rows, function (r) {
      var m = map(r);
      return { name: m.name, sub: m.sub, num: n(m.value), unit: plural(m.value, m.unit), bar: m.value };
    }, "rows", label);
  }

  /* Bar chart: one series (visitors), gold, baseline, recessive grid, hover tooltip. */
  function renderTrend(trend, d) {
    var el = $("#trend"); var pts = (trend && trend.points) || []; var unit = trend && trend.unit;
    var series = [];
    if (unit === "hour") {
      var byHour = {}; pts.forEach(function (p) { byHour[p.bucket] = p; });
      for (var h = 0; h < 24; h++) series.push({ key: h, label: hourLabel(h), full: hourLabel(h) + " today", visitors: (byHour[h] || {}).visitors || 0, pageviews: (byHour[h] || {}).pageviews || 0 });
      $("#trend-hint").textContent = "Visitors per hour today.";
    } else {
      var byDay = {}; pts.forEach(function (p) { byDay[p.bucket] = p; });
      var days = [];
      if (d.since) { for (var day = d.since; day <= d.today; day = nextDay(day)) days.push(day); }
      else days = pts.map(function (p) { return p.bucket; });
      if (days.length > 60) days = days.slice(-60);
      var short = dateFormat({ timeZone: "UTC", month: "short", day: "numeric" }), long = dateFormat({ timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
      days.forEach(function (day) {
        var p = byDay[day] || {}; var dt = new Date(day + "T12:00:00Z");
        series.push({ key: day, label: short.format(dt), full: long.format(dt), visitors: p.visitors || 0, pageviews: p.pageviews || 0 });
      });
      $("#trend-hint").textContent = "Visitors per day" + (d.range === "all" && days.length > 1 ? ", last " + days.length + " days with visits." : ".");
    }
    el.setAttribute("aria-label", "Visitors per " + (unit === "hour" ? "hour" : "day") + ": " + series.filter(function (s) { return s.visitors; }).map(function (s) { return s.full + " " + s.visitors; }).join(", "));

    var W = trendWidth(), H = 220, padL = 34, padR = 8, padT = 18, padB = 28;
    trendDrawnWidth = W;
    var innerW = W - padL - padR, innerH = H - padT - padB;
    var max = Math.max(1, Math.max.apply(null, series.map(function (s) { return s.visitors; })));
    var step = niceStep(max); var top = Math.ceil(max / step) * step;
    var slot = innerW / Math.max(series.length, 1); var bw = Math.max(3, Math.min(28, slot - 2));
    var html = '<svg viewBox="0 0 ' + W + " " + H + '" width="' + W + '" height="' + H + '" aria-hidden="true">';
    html += '<g class="grid">';
    for (var v = 0; v <= top; v += step) {
      var y = padT + innerH - (v / top) * innerH;
      html += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y + '" y2="' + y + '"/>';
      html += '<text class="axis" x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="#b3a17b" font-size="12">' + v + "</text>";
    }
    html += "</g>";
    var peakIdx = -1, peak = 0; series.forEach(function (s, i) { if (s.visitors > peak) { peak = s.visitors; peakIdx = i; } });
    series.forEach(function (s, i) {
      var x = padL + i * slot + (slot - bw) / 2; var bh = (s.visitors / top) * innerH; var y = padT + innerH - bh;
      if (s.visitors) html += '<rect class="bar" data-i="' + i + '" x="' + x + '" y="' + y + '" width="' + bw + '" height="' + bh + '" rx="3"/>';
      html += '<rect class="bar-hit" data-i="' + i + '" x="' + (padL + i * slot) + '" y="' + padT + '" width="' + slot + '" height="' + innerH + '"/>';
      if (i === peakIdx && s.visitors) html += '<text class="peak" x="' + (x + bw / 2) + '" y="' + (y - 6) + '" text-anchor="middle">' + s.visitors + "</text>";
    });
    // X labels: space them by how wide they are, so they never overlap on a phone (e.g. "9 pm" / "11 pm").
    var labelW = Math.max.apply(null, series.map(function (s) { return String(s.label).length; })) * 6.6 + 10;
    var every = Math.max(1, Math.ceil(labelW / slot));
    if (unit === "hour") every = [1, 2, 3, 4, 6, 8, 12].filter(function (k) { return k >= every; })[0] || 12;
    series.forEach(function (s, i) {
      var isLast = i === series.length - 1;
      // Off-step labels are skipped; the last one is kept only when it has a full label's room after the previous one.
      if (i % every !== 0 && !(isLast && (i % every) * slot >= labelW)) return;
      html += '<text class="axis" x="' + (padL + i * slot + slot / 2) + '" y="' + (H - 8) + '" text-anchor="middle" fill="#b3a17b" font-size="12">' + esc(s.label) + "</text>";
    });
    html += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + (padT + innerH) + '" y2="' + (padT + innerH) + '" stroke="rgba(217,168,74,.5)"/>';
    html += "</svg>";
    el.innerHTML = html;

    var tip = $("#tooltip"), svg = el.querySelector("svg"), drawn = ++tipCharts;
    var bars = {}; $$(".bar", svg).forEach(function (b) { bars[b.getAttribute("data-i")] = b; });
    var hot = null; // the highlighted bar
    function show(i, target) {
      var s = series[i]; if (!s) return;
      // Read positions first (layout is already up to date at the start of a frame), then write.
      var r = target.getBoundingClientRect(), sr = svg.getBoundingClientRect();
      var bar = bars[i] || null;
      if (bar !== hot) { if (hot) hot.classList.remove("is-hot"); if (bar) bar.classList.add("is-hot"); hot = bar; }
      tip.hidden = false;
      if (tipShowing !== "trend" + drawn + ":" + i) {
        tip.innerHTML = "<strong>" + esc(s.full) + "</strong>" + n(s.visitors) + " visitor" + (s.visitors === 1 ? "" : "s") + " · " + n(s.pageviews) + " page view" + (s.pageviews === 1 ? "" : "s");
        tipShowing = "trend" + drawn + ":" + i;
      }
      tip.style.left = (r.left + r.width / 2) + "px"; tip.style.top = (padT / H * sr.height + sr.top) + "px";
    }
    function hide() { tip.hidden = true; tipShowing = null; if (hot) { hot.classList.remove("is-hot"); hot = null; } }
    function at(target) { var i = target.getAttribute && target.getAttribute("data-i"); if (i != null) show(+i, target); else hide(); }
    svg.addEventListener("mousemove", function (e) { var t = e.target; tipLater(function () { at(t); }); });
    svg.addEventListener("mouseleave", function () { tipNow(hide); });
    svg.addEventListener("click", function (e) { var t = e.target; tipNow(function () { var i = t.getAttribute && t.getAttribute("data-i"); if (i != null) show(+i, t); }); });
  }

  // The shared tooltip follows the pointer at most once per frame: a mouse fires many moves per frame, and each
  // update used to measure the page and walk every bar.
  var tipCharts = 0, tipShowing = null, tipJob = null, tipFrame = 0;
  function tipLater(job) { tipJob = job; if (!tipFrame) tipFrame = requestAnimationFrame(function () { tipFrame = 0; var j = tipJob; tipJob = null; if (j) j(); }); }
  function tipNow(job) { if (tipFrame) { cancelAnimationFrame(tipFrame); tipFrame = 0; } tipJob = null; job(); }

  function trendWidth() { return Math.max(280, Math.round($("#trend").clientWidth || 720)); }
  var resizeTimer, trendDrawnWidth = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      // Redraw only when the chart's width changed (a phone's address bar showing or hiding changes only the height).
      if (state.summary && !$("#charts").hidden && trendWidth() !== trendDrawnWidth) renderTrend(state.summary.trend, state.summary);
    }, 150);
  });
  function hourLabel(h) { return h === 0 ? "12 am" : h < 12 ? h + " am" : h === 12 ? "12 pm" : (h - 12) + " pm"; }
  function nextDay(day) { var d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
  function niceStep(max) { if (max <= 5) return 1; var p = Math.pow(10, Math.floor(Math.log10(max))); var f = max / p; return (f <= 2 ? 0.5 : f <= 5 ? 1 : 2) * p; }

  /* ---------- signups ---------- */
  function loadSignups() {
    var el = $("#signups"); el.innerHTML = skels(["", "width:80%"]);
    return api("/api/signups").then(function (data) { state.signups = data; renderSignups(data); }).catch(function (err) {
      if (unauthorized(err)) return;
      el.innerHTML = '<p class="none">Couldn’t load the signup list. ' + esc(err.status ? err.message : "The data service did not answer.") + "</p>";
    });
  }

  function pill(row) {
    var cls = row.confirmed === true ? "yes" : row.kit_state === "cancelled" || row.kit_state === "bounced" || row.kit_state === "complained" ? "off" : row.confirmed === false ? "no" : "unknown";
    return '<span class="pill ' + cls + '">' + esc(row.confirmed_label || "Unknown") + "</span>";
  }

  function renderSignups(data) {
    var rows = data.signups || []; var note = $("#kit-note"); var kit = data.kit || {};
    if (!kit.configured) { note.hidden = false; note.textContent = "Kit is not connected yet, so “Confirmed” shows Unknown. Add the KIT_API_KEY secret to the data service to see who confirmed, plus anyone who signed up on Kit’s own page."; }
    else if (kit.error) { note.hidden = false; note.textContent = "Kit did not answer just now (" + kit.error + ")" + (kit.stale ? "; showing the last copy from " + fmtDateTime(kit.fetched_at) + "." : "."); }
    else { note.hidden = false; note.textContent = "Kit list: " + n(kit.total_active) + " confirmed of " + n(kit.total) + " total, checked " + fmtDateTime(kit.fetched_at) + "."; }
    $("#signups-hint").textContent = rows.length ? n(rows.length) + " signup" + (rows.length === 1 ? "" : "s") + " so far, newest first. “Confirmed” means they clicked the link in Kit’s email." : "Everyone who asks for the checklist will appear here, newest first.";
    $("#copy-emails").disabled = $("#download-csv").disabled = !rows.length;
    if (!rows.length) { $("#signups").innerHTML = '<p class="none">No signups yet.</p>'; return; }
    $("#signups").innerHTML = '<table class="data"><thead><tr><th>Email</th><th>Signed up</th><th>Came from</th><th>Confirmed</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return "<tr><td class=\"email\">" + esc(r.email) + '</td><td class="date">' + esc(fmtDate(r.first_seen)) + '</td><td class="source">' + esc(sourceLabel(r.source)) + '</td><td class="confirmed">' + pill(r) + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  $("#copy-emails").addEventListener("click", function () {
    var rows = (state.signups && state.signups.signups) || []; var text = rows.map(function (r) { return r.email; }).join(", ");
    var btn = this; var done = function () { btn.textContent = "Copied " + rows.length + " email" + (rows.length === 1 ? "" : "s"); setTimeout(function () { btn.textContent = "Copy all emails"; }, 2200); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    else { fallbackCopy(text); done(); }
  });
  function fallbackCopy(text) { var ta = document.createElement("textarea"); ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.left = "-9999px"; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch (e) {} document.body.removeChild(ta); }

  $("#download-csv").addEventListener("click", function () {
    var rows = (state.signups && state.signups.signups) || [];
    var q = function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = ["email,signed_up,came_from,confirmed"].concat(rows.map(function (r) { return [r.email, fmtDate(r.first_seen), sourceLabel(r.source), r.confirmed_label || "Unknown"].map(q).join(","); }));
    var blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "fineprinteagle-signups-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  });

  /* ---------- Your channels (daily platform snapshots) ---------- */
  var PLATFORMS = [
    { id: "youtube", name: "YouTube", unit: "subscriber", posts: "Videos", views: "Views", app: "https://studio.youtube.com/channel/UCFMhokGvGqSnQUtdXCFwqlg/analytics",
      needs: "Needs a YouTube API key." },
    { id: "instagram", name: "Instagram", unit: "follower", posts: "Posts", views: "Post views", app: "https://www.instagram.com/accounts/insights/",
      needs: "Needs an Instagram access token from the Meta app." },
    { id: "facebook", name: "Facebook", unit: "follower", posts: "Reels", views: "Reel views", app: "https://business.facebook.com/latest/insights/overview",
      needs: "Needs the Page ID and a Page token from the Meta app." },
    { id: "tiktok", name: "TikTok", unit: "follower", posts: "Videos", views: "Views", app: "https://www.tiktok.com/tiktokstudio/analytics",
      needs: "Public numbers are switched off." },
  ];
  var PLATFORM_BY_ID = {}; PLATFORMS.forEach(function (p) { PLATFORM_BY_ID[p.id] = p; });
  function plural(v, word) { return word + (v === 1 ? "" : "s"); }
  function dayLabel(day) {
    var d = new Date(day + "T12:00:00Z");
    return isNaN(d) ? "Invalid Date" : dateFormat({ timeZone: "UTC", month: "short", day: "numeric" }).format(d);
  }
  function signed(v) { return (v > 0 ? "+" : v < 0 ? "−" : "±") + n(Math.abs(v)); }
  function minutes(sec) { var m = Math.max(1, Math.ceil(sec / 60)); return m + " minute" + (m === 1 ? "" : "s"); }

  function loadPlatforms() {
    var el = $("#channels"); el.setAttribute("aria-busy", "true");
    el.innerHTML = loadingCards("channel loading-card", "h3", ["width:50%;height:30px!important", "width:80%", "width:65%"]);
    $("#posts").innerHTML = skels(["", "width:80%"]);
    whereLoading();
    return api("/api/platforms").then(function (data) { state.platforms = data; renderPlatforms(data); }).catch(function (err) {
      if (unauthorized(err)) return;
      el.setAttribute("aria-busy", "false");
      el.innerHTML = PLATFORMS.map(function (p) { return offCard(p, "Couldn’t load", "The data service did not answer. Try again in a minute."); }).join("");
      $("#posts").innerHTML = '<p class="none">No post numbers right now.</p>';
      whereError();
    });
  }

  function appLink(meta) {
    return '<a class="open-app channel-app" href="' + esc(meta.app) + '" rel="noopener" target="_blank" aria-label="Open ' + esc(meta.name) + ' in its app">Open in app</a>';
  }
  function offCard(p, title, sub) {
    return '<article class="channel is-off" data-platform="' + p.id + '" data-state="off"><div class="channel-head"><h3 class="channel-name">' + esc(p.name) + "</h3></div>" +
      '<p class="off-title">' + esc(title) + '</p><p class="off-sub">' + esc(sub) + "</p>" + appLink(p) + "</article>";
  }

  function changeLine(ch, unitWord) {
    if (!ch) return null;
    var cls = ch.value > 0 ? "up" : ch.value < 0 ? "down" : "";
    var when = ch.partial ? "since " + dayLabel(ch.since) : "vs 7 days ago";
    return '<p class="change ' + cls + '"><b>' + signed(ch.value) + "</b> " + esc(unitWord ? unitWord + " " : "") + esc(when) + "</p>";
  }

  function sparkline(p, meta) {
    var pts = (p.series || []).filter(function (s) { return s.followers != null; });
    if (pts.length < 2) return "";
    var W = 200, H = 38, pad = 4;
    var t0 = Date.parse(pts[0].day + "T00:00:00Z"), t1 = Date.parse(pts[pts.length - 1].day + "T00:00:00Z");
    var span = Math.max(1, t1 - t0);
    var vals = pts.map(function (s) { return s.followers; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (hi === lo) { hi += 1; lo -= 1; }
    var xy = pts.map(function (s) {
      var x = pad + ((Date.parse(s.day + "T00:00:00Z") - t0) / span) * (W - pad * 2);
      var y = pad + (1 - (s.followers - lo) / (hi - lo)) * (H - pad * 2);
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    });
    var line = xy.map(function (q) { return q[0] + "," + q[1]; }).join(" ");
    var area = "M" + xy[0][0] + "," + (H - 1) + " L" + line.replace(/ /g, " L") + " L" + xy[xy.length - 1][0] + "," + (H - 1) + " Z";
    var last = xy[xy.length - 1];
    var hits = xy.map(function (q, i) {
      var left = i === 0 ? 0 : (xy[i - 1][0] + q[0]) / 2, right = i === xy.length - 1 ? W : (q[0] + xy[i + 1][0]) / 2;
      return '<rect class="hit" data-i="' + i + '" x="' + left + '" y="0" width="' + Math.max(1, right - left) + '" height="' + H + '"/>';
    }).join("");
    return '<svg class="spark" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" data-platform="' + p.id + '" role="img" aria-label="' +
      esc(meta.name + " " + meta.unit + "s per day: " + pts.map(function (s) { return dayLabel(s.day) + " " + s.followers; }).join(", ")) + '">' +
      '<path class="area" d="' + area + '"/><polyline class="line" points="' + line + '" vector-effect="non-scaling-stroke"/>' +
      '<circle class="end" cx="' + last[0] + '" cy="' + last[1] + '" r="3.5" vector-effect="non-scaling-stroke"/>' + hits + "</svg>";
  }

  function channelCard(p) {
    var meta = PLATFORM_BY_ID[p.id] || { id: p.id, name: cap(p.id), unit: "follower", posts: "Posts", views: "Views", app: "#", needs: "" };
    if (p.state === "not_connected") return offCard(meta, "Not connected yet", meta.needs);
    if (p.state === "pending") return offCard(meta, "Not connected yet", "Set up. Numbers arrive with the next check; tap Refresh now to check sooner.");
    if (p.state === "error" || !p.latest) {
      if (p.id === "tiktok") return offCard(meta, "Not connected yet", "TikTok isn’t sharing its public numbers with our server right now. Official access comes later.");
      return offCard(meta, "Not connected yet", "The last check didn’t work" + (p.last_error ? ": " + p.last_error : "."));
    }
    var L = p.latest, c7 = p.change_7d || {};
    var html = '<article class="channel" data-platform="' + p.id + '" data-state="ok"><div class="channel-head"><h3 class="channel-name">' + esc(meta.name) +
      "</h3></div>";
    html += '<p class="channel-num" data-k="followers">' + (L.followers == null ? "–" : n(L.followers)) + '</p><p class="channel-unit">' + esc(plural(L.followers, meta.unit)) + "</p>";
    html += changeLine(c7.followers) || '<p class="change">History starts ' + esc(dayLabel((p.series[0] || L).day)) + "</p>";
    html += sparkline(p, meta);
    var useLikes = L.total_views == null && L.total_likes != null;
    var bigLabel = useLikes ? "Likes" : meta.views, bigVal = useLikes ? L.total_likes : L.total_views;
    var bigCh = useLikes ? c7.total_likes : c7.total_views;
    html += '<dl class="channel-stats"><div><dt>' + esc(bigLabel) + '</dt><dd data-k="views">' + (bigVal == null ? "–" : n(bigVal)) +
      (bigCh ? "<small>" + esc(signed(bigCh.value)) + (bigCh.partial ? " since " + esc(dayLabel(bigCh.since)) : " in 7 days") + "</small>" : "") + "</dd></div>" +
      "<div><dt>" + esc(meta.posts) + '</dt><dd data-k="posts">' + (L.post_count == null ? "–" : n(L.post_count)) + "</dd></div></dl>";
    var notes = [];
    if (p.method === "public_profile") notes.push('<span class="pill unknown">Public numbers</span>may break if TikTok changes its page.');
    if (p.last_error) notes.push("Last check didn’t work (" + esc(p.last_error) + "); showing " + esc(dayLabel(L.day)) + ".");
    else if (L.day !== state.platforms.today) notes.push("Last updated " + esc(dayLabel(L.day)) + ".");
    if (p.token && p.token.expires_at) {
      var daysLeft = Math.floor((Date.parse(p.token.expires_at) - Date.now()) / 86400000);
      if (daysLeft < 10) notes.push("Access runs out " + esc(fmtDate(p.token.expires_at)) + ". Make a new token (see DEPLOY.md).");
    }
    if (notes.length) html += '<p class="channel-note">' + notes.join(" ") + "</p>";
    return html + appLink(meta) + "</article>";
  }

  function renderPlatforms(d) {
    var el = $("#channels"); el.setAttribute("aria-busy", "false");
    var list = d.platforms || [];
    el.innerHTML = list.map(channelCard).join("");
    bindSparks(el, list);
    renderWhere("countries", d.countries);
    renderWhere("states", d.us_states);

    var anyOn = list.some(function (p) { return p.state === "ok"; });
    var hint = "Followers and views on each app, checked every morning around 5 am Central.";
    if (d.last_run && d.last_run.at) hint += " Last check " + fmtDateTime(d.last_run.at) + ".";
    if (!anyOn) hint = "None of the apps are connected yet. Each card says what it needs; the steps are in the worker’s DEPLOY.md.";
    $("#channels-hint").textContent = hint;
    setRefreshButton(d.refresh_available_in || 0);

    var posts = d.top_posts || [];
    var hintEl = $("#posts-hint");
    if (!posts.length) {
      hintEl.textContent = "Most-viewed posts across the connected apps.";
      $("#posts").innerHTML = '<p class="none">' + (anyOn ? "No posts with numbers yet." : "Post numbers appear here once an app is connected.") + "</p>";
      return;
    }
    hintEl.textContent = "Most-viewed posts across the connected apps, from the latest check. “–” means the app doesn’t share that number.";
    var cell = function (v, unit) { return '<td class="num" data-unit="' + esc(v === 1 ? unit.replace(/s$/, "") : unit) + '">' + (v == null ? "–" : n(v)) + "</td>"; };
    $("#posts").innerHTML = '<table class="data posts"><thead><tr><th>Post</th><th>App</th><th class="num">Views</th><th class="num">Likes</th><th class="num">Comments</th><th>Posted</th></tr></thead><tbody>' +
      posts.map(function (r) {
        var meta = PLATFORM_BY_ID[r.platform] || { name: cap(r.platform) };
        var title = r.title || "(no caption)";
        var link = r.url ? '<a class="post-link" href="' + esc(r.url) + '" rel="noopener" target="_blank">' + esc(title) + "</a>" : esc(title);
        return '<tr data-platform="' + esc(r.platform) + '"><td class="post">' + link + '<small class="post-meta">' + esc(meta.name) + (r.published_at ? " · " + esc(fmtDate(r.published_at, { year: undefined })) : "") + "</small></td>" +
          '<td class="platform">' + esc(meta.name) + "</td>" + cell(r.views, "views") + cell(r.likes, "likes") + cell(r.comments, "comments") +
          '<td class="date">' + esc(r.published_at ? fmtDate(r.published_at) : "–") + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  function bindSparks(root, list) {
    var tip = $("#tooltip"), drawn = ++tipCharts;
    $$(".spark", root).forEach(function (svg) {
      var p = list.filter(function (x) { return x.id === svg.getAttribute("data-platform"); })[0];
      var meta = PLATFORM_BY_ID[p.id];
      var pts = (p.series || []).filter(function (s) { return s.followers != null; });
      function show(target) {
        var i = target.getAttribute && target.getAttribute("data-i"); if (i == null) return hide();
        var s = pts[+i]; if (!s) return;
        var r = svg.getBoundingClientRect(); var hit = target.getBoundingClientRect();
        tip.hidden = false;
        var key = "spark" + drawn + p.id + ":" + i;
        if (tipShowing !== key) { tip.innerHTML = "<strong>" + esc(dayLabel(s.day)) + "</strong>" + n(s.followers) + " " + esc(plural(s.followers, meta.unit)); tipShowing = key; }
        tip.style.left = (hit.left + hit.width / 2) + "px"; tip.style.top = r.top + "px";
      }
      function hide() { tip.hidden = true; tipShowing = null; }
      svg.addEventListener("mousemove", function (e) { var t = e.target; tipLater(function () { show(t); }); });
      svg.addEventListener("click", function (e) { var t = e.target; tipNow(function () { show(t); }); });
      svg.addEventListener("mouseleave", function () { tipNow(hide); });
    });
  }

  /* ---------- Where your followers are: countries per app, and the same narrowed to US states ---------- */
  // The two blocks share one card and one "all apps together" renderer; GEO holds what differs.
  var YT_RECONNECT = "YouTube’s permission was removed or ran out. Sign in again to bring the ";
  var GEO = {
    countries: {
      tag: "h3", box: "#where", all: "#where-all", apps: "#where-apps", hint: "#where-all-hint", more: "more_countries", one: "country", many: "countries",
      basis: { youtube: "Where your views come from, last 28 days", instagram: "Followers by country", facebook: "Page followers by country", tiktok: "Share of followers by country" },
      otherBasis: "Audience by country", footless: ["not_connected", "pending"], listed: "countries", noneTitle: "No countries yet",
      ytNeeds: "YouTube’s country report needs a one-time owner sign-in (see DEPLOY.md). Your other numbers aren’t affected.",
      ytEmpty: ["No countries yet", "YouTube hasn’t reported any countries for the last 28 days. It hides countries with only a few views."],
      tiktokPending: ["No entry yet", "Checked every Friday from TikTok Studio. The countries show up here after the first check."],
      defaultHint: "Your top countries across every app that shares them.",
      unavailable: "Country numbers aren’t switched on yet. They appear after the next update to the data service.",
      cantCombine: " shared countries but no follower count to weigh them by.",
      nothingYet: "Nothing to combine yet. This fills in as soon as one app shares its countries.",
      estimate: "An estimate: each app’s countries are weighted by how many followers it has, then added up. ",
      ytEstimate: "YouTube counts where views come from, because it doesn’t share subscribers by country. ",
      allLabel: "All apps together: estimated followers by country",
      empty: function (c, meta) {
        if (c.id === "tiktok") return ["No countries yet", "TikTok Studio had no country numbers at the last check."];
        return ["No countries yet", meta.name + " didn’t share any countries at the last check."];
      },
      row: function (c, r) {
        if (c.id === "tiktok") return { bar: r.share, num: sharePct(r.share), unit: "of followers" };
        if (c.id !== "youtube") return null;
        var bits = [];
        if (r.subs_gained) bits.push("+" + n(r.subs_gained) + " " + plural(r.subs_gained, "subscriber"));
        if (r.minutes != null) bits.push(n(r.minutes) + " " + plural(r.minutes, "minute") + " watched");
        return bits;
      },
      tail: function (c, unit) { return c.id === "tiktok" ? sharePct(c.more_share) : n(c.more_value) + " " + plural(c.more_value, unit); },
      notes: function (c, meta, notes) {
        if (c.id === "youtube") {
          notes.push("YouTube hides countries with only a few views, so these add up to less than your total.");
          if (c.subs_gained) notes.push(n(c.subs_gained) + " new " + plural(c.subs_gained, "subscriber") + " in these countries over the 28 days.");
        }
        if (c.id === "instagram" || c.id === "facebook") notes.push("Only followers whose country " + meta.name + " knows are counted.");
        if (c.id === "tiktok" && c.unlisted_share) notes.push("TikTok Studio lists only its top countries; the other " + sharePct(c.unlisted_share) + " aren’t broken down.");
      },
    },
    states: {
      tag: "h4", box: "#where-states", all: "#states-all", apps: "#states-apps", hint: "#states-all-hint", more: "more_states", one: "state", many: "states",
      basis: { youtube: "Where your US views come from, last 28 days", instagram: "US followers by state, from your top cities", facebook: "US Page followers by state, from your top cities", tiktok: "" },
      otherBasis: "Audience by state", footless: ["not_connected", "pending", "unsupported"], listed: "cities", noneTitle: "No US states yet",
      ytNeeds: "YouTube’s state report needs the same one-time owner sign-in as its country report (see DEPLOY.md). Your other numbers aren’t affected.",
      ytEmpty: ["No states yet", "YouTube hasn’t reported any US states for the last 28 days. It hides states with only a few views."],
      unsupported: "TikTok Studio shows countries only, not US states.",
      defaultHint: "Your top US states across every app that shares them.",
      unavailable: "US state numbers aren’t switched on yet. They appear after the next update to the data service.",
      cantCombine: " shared states, but there’s no follower count or US share to weigh them by yet.",
      nothingYet: "Nothing to combine yet. This fills in as soon as one app shares US states.",
      estimate: "An estimate: each app’s states are weighted by how many US followers it has (its followers times its share in the US), then added up. ",
      ytEstimate: "YouTube counts where US views come from. ",
      allLabel: "All apps together: estimated US followers by state",
      empty: function (c, meta, cities) {
        if (cities) return ["No US states yet", "None of your top " + n(cities.total) + " " + (cities.total === 1 ? "city" : "cities") + " on " + meta.name + " are in the US yet."];
        return ["No US states yet", meta.name + " didn’t share any cities at the last check."];
      },
      row: function (c, r) { return c.id === "youtube" ? (r.minutes != null ? [n(r.minutes) + " " + plural(r.minutes, "minute") + " watched"] : []) : null; },
      tail: function (c, unit) { return n(c.more_value) + " " + plural(c.more_value, unit); },
      notes: function (c, meta, notes, cities) {
        if (c.id === "youtube") notes.push("YouTube hides states with only a few views, so these add up to less than your US views.");
        if (cities) notes.push("Based on your top " + n(cities.total) + " " + (cities.total === 1 ? "city" : "cities") + " on " + meta.name + ", " + n(cities.in_us) + " of them in the US. Followers in smaller towns aren’t counted.");
      },
    },
  };
  function sharePct(s) {
    if (s == null) return "–";
    var v = s * 100;
    return (v > 0 && v < 1 ? "<1" : v >= 10 ? NUM.format(Math.round(v)) : NUM.format(Math.round(v * 10) / 10)) + "%";
  }
  function listNames(ids) {
    var names = ids.map(function (id) { return (PLATFORM_BY_ID[id] || { name: cap(id) }).name; });
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }
  function moreLine(count, K, tail) { return "+ " + n(count) + " more " + (count === 1 ? K.one : K.many) + " (" + tail + ")"; }

  function whereLoading() {
    ["states", "countries"].forEach(function (kind) {
      var K = GEO[kind];
      $(K.box).setAttribute("aria-busy", "true");
      $(K.all).innerHTML = skels(["", "width:75%", "width:55%"]);
      $(K.apps).innerHTML = loadingCards("channel where-card loading-card", K.tag, ["", "width:80%", "width:60%"]);
    });
  }

  function whereOffCard(meta, state, title, sub, extra, tag) {
    return '<article class="channel where-card is-off" data-platform="' + meta.id + '" data-state="' + esc(state) + '"><div class="channel-head"><' + tag + ' class="channel-name">' + esc(meta.name) + "</" + tag + "></div>" +
      '<p class="off-title">' + esc(title) + '</p><p class="off-sub">' + esc(sub) + "</p>" + (extra || "") + "</article>";
  }

  function whereError() {
    [["states", "state"], ["countries", "country"]].forEach(function (k) {
      var K = GEO[k[0]];
      $(K.box).setAttribute("aria-busy", "false");
      $(K.all).innerHTML = '<p class="none">Couldn’t load the ' + k[1] + " numbers. The data service did not answer.</p>";
      $(K.apps).innerHTML = PLATFORMS.map(function (p) { return whereOffCard(p, "off", "Couldn’t load", "The data service did not answer. Try again in a minute.", "", K.tag); }).join("");
    });
  }

  // One list of places with a proportional bar (same look as the website's Top countries).
  // Rows carry either a country code (r.country) or a US state code (r.region).
  function whereRows(rows, label, map) {
    return rowList(rows, function (r) {
      var m = map(r);
      return { name: r.region ? stateName(r.region) : countryName(r.country), sub: m.sub, num: m.num, unit: m.unit, bar: m.bar,
        attr: r.region ? ' data-region="' + esc(r.region) + '"' : ' data-country="' + esc(r.country) + '"' };
    }, "rows where-rows", label);
  }

  // One app's card in either block (kind is "countries" or "states").
  function whereCard(kind, c) {
    var K = GEO[kind];
    var meta = PLATFORM_BY_ID[c.id] || { id: c.id, name: cap(c.id) };
    var basis = Object.prototype.hasOwnProperty.call(K.basis, c.id) ? K.basis[c.id] : K.otherBasis;
    var unit = c.id === "youtube" ? "view" : "follower";
    var needs = c.id === "youtube" ? K.ytNeeds : c.id === "instagram" || c.id === "facebook" ? meta.needs : "";
    var f = c.followers, min = (state.platforms && state.platforms.countries && state.platforms.countries.min_followers) || 100;
    var have = f == null ? "" : " (you have " + n(f) + ")";
    var cities = kind === "states" && c.cities && c.cities.total ? c.cities : null;
    var when = checkedLine(c);
    var foot = when ? '<p class="where-checked">' + esc(when) + "</p>" : "";
    var off = function (title, sub) { return whereOffCard(meta, c.state, title, sub, K.footless.indexOf(c.state) < 0 ? foot : "", K.tag); };
    var things = K.many.charAt(0).toUpperCase() + K.many.slice(1);

    if (K.unsupported && c.state === "unsupported") return off("Not shared", K.unsupported);
    if (c.state === "not_connected") return off("Not connected yet", needs);
    if (c.state === "pending") {
      if (K.tiktokPending && c.id === "tiktok") return off(K.tiktokPending[0], K.tiktokPending[1]);
      return off("Not checked yet", "Set up. " + things + " arrive with the next morning check; tap Refresh now to check sooner.");
    }
    if (c.state === "below_threshold") {
      if (c.id === "instagram") return off("Not yet", "Instagram shares follower " + K.listed + " once you reach " + n(min) + " followers" + have + ".");
      return off("Not yet", "Facebook shares follower " + K.listed + " once your Page reaches " + n(min) + " followers" + have + ".");
    }
    if (c.state === "empty") {
      if (c.id === "youtube") return off(K.ytEmpty[0], K.ytEmpty[1]);
      if (c.id === "facebook" && !f) return off("No followers yet", things + " show up here once people follow the Page.");
      var e = K.empty(c, meta, cities);
      return off(e[0], e[1]);
    }
    var problem = c.state === "reconnect"
      ? YT_RECONNECT + K.one + " report back (steps in DEPLOY.md)."
      : c.state === "error" ? "The last check didn’t work" + (c.error ? ": " + c.error : ".") : "";
    if (!(c.rows && c.rows.length)) {
      if (!problem) return off(K.noneTitle, meta.name + " didn’t share any " + K.many + " at the last check.");
      return off(c.state === "reconnect" ? "Needs a new sign-in" : "Couldn’t check", problem);
    }

    var html = '<article class="channel where-card" data-platform="' + meta.id + '" data-state="' + esc(c.state) + '"><div class="channel-head"><' + K.tag + ' class="channel-name">' + esc(meta.name) +
      "</" + K.tag + '><p class="where-basis">' + esc(basis) + "</p></div>";
    if (problem) html += '<p class="where-alert" role="note">' + esc(problem + " Showing the list from " + dayLabel(c.day) + ".") + "</p>";
    html += whereRows(c.rows, meta.name + ": " + basis, function (r) {
      var special = K.row(c, r);
      if (special && !special.join) return special;
      var m = { bar: r.value, num: n(r.value), unit: plural(r.value, unit) + " · " + sharePct(r.share) };
      if (special) m.sub = special.join(" · ");
      return m;
    });
    if (c[K.more]) html += '<p class="where-more">' + moreLine(c[K.more], K, esc(K.tail(c, unit))) + "</p>";
    var notes = [];
    K.notes(c, meta, notes, cities);
    if (notes.length) html += '<p class="channel-note">' + esc(notes.join(" ")) + "</p>";
    return html + foot + "</article>";
  }

  function checkedLine(c) {
    if (c.id === "tiktok") {
      var day = c.day || c.span; if (!day) return "";
      var stale = state.platforms && state.platforms.today && day < shiftDayStr(state.platforms.today, -8);
      return "From TikTok Studio, checked " + dayLabel(day) + (stale ? ". Due for this week’s check." : ". Checked every Friday.");
    }
    var at = c.last_attempt_at || c.fetched_at;
    return at ? "Last checked " + fmtDateTime(at) + "." : "";
  }
  function shiftDayStr(day, delta) { var d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + delta); return d.toISOString().slice(0, 10); }

  // One block: the per-app cards and the "All apps together" estimate.
  function renderWhere(kind, data) {
    var K = GEO[kind];
    $(K.box).setAttribute("aria-busy", "false");
    var hint = $(K.hint), el = $(K.all);
    if (!data || !data.available) {
      if (kind === "states") hint.textContent = K.defaultHint;
      el.innerHTML = '<p class="none">' + K.unavailable + "</p>";
      $(K.apps).innerHTML = "";
      return;
    }
    var list = data.platforms || [];
    $(K.apps).innerHTML = list.map(function (c) { return whereCard(kind, c); }).join("");

    var all = data.combined || {}, rows = all.rows || [];
    var used = (all.based_on || []).map(function (b) { return b.id; });
    var withRows = list.filter(function (c) { return c.rows && c.rows.length; }).map(function (c) { return c.id; });
    var noStates = kind === "states" ? list.filter(function (c) { return c.state === "unsupported"; }).map(function (c) { return c.id; }) : [];
    var left = PLATFORMS.map(function (p) { return p.id; }).filter(function (id) { return used.indexOf(id) < 0 && noStates.indexOf(id) < 0; });
    if (!rows.length) {
      hint.textContent = K.defaultHint;
      el.innerHTML = '<p class="none">' + (withRows.length ? "Nothing to combine yet: " + esc(listNames(withRows)) + K.cantCombine : K.nothingYet) + "</p>";
      return;
    }
    hint.textContent = K.estimate + (used.indexOf("youtube") >= 0 ? K.ytEstimate : "") +
      "Based on " + listNames(used) + (left.length ? "; " + listNames(left) + " " + (left.length === 1 ? "isn’t" : "aren’t") + " included yet" : "") +
      (noStates.length ? (left.length ? "; " : ". ") + listNames(noStates) + " doesn’t share states." : ".");
    var html = whereRows(rows, K.allLabel, function (r) {
      var e = r.estimate; var about = e < 1 ? "under 1 follower" : "about " + n(Math.round(e)) + " " + plural(Math.round(e), "follower");
      return { bar: r.share, num: sharePct(r.share), unit: about };
    });
    var tails = [];
    if (all[K.more]) tails.push(moreLine(all[K.more], K, sharePct(all.more_share)));
    if (kind === "countries" && all.unknown_share) tails.push(sharePct(all.unknown_share) + " in countries the apps don’t list");
    if (tails.length) html += '<p class="where-more">' + esc(tails.join(" · ")) + "</p>";
    el.innerHTML = html;
  }

  var refreshTimer = null;
  function setRefreshButton(waitSec) {
    var btn = $("#refresh-platforms"); clearTimeout(refreshTimer);
    btn.disabled = false; btn.textContent = "Refresh now";
    btn.title = waitSec > 0 ? "Checked recently. Available again in " + minutes(waitSec) + "." : "Check every app now";
  }
  $("#refresh-platforms").addEventListener("click", function () {
    var btn = this; btn.disabled = true; btn.textContent = "Checking…";
    clearSummaryCache();
    api("/api/platforms/refresh", { method: "POST" }).then(function (data) {
      state.platforms = data; renderPlatforms(data);
      btn.textContent = "Checked just now"; refreshTimer = setTimeout(function () { setRefreshButton(600); }, 2500);
    }).catch(function (err) {
      if (unauthorized(err)) return;
      btn.disabled = false; btn.textContent = "Refresh now";
      if (err.status === 429) $("#channels-hint").textContent = "Checked a few minutes ago. You can refresh again in " + minutes((err.data && err.data.retry_after) || 600) + ".";
      else $("#channels-hint").textContent = "Couldn’t refresh just now. " + (err.status ? err.message : "The data service did not answer.");
    });
  });

  /* ---------- start ---------- */
  state.token = loadToken();
  if (API && state.token) { showDash(); loadAll(); }
  else if (API) showLogin("");
})();
