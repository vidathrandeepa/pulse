const snapshotTime = new Date(2026, 11, 24, 14, 1).getTime();
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const state = (m) =>
  m.until > snapshotTime
    ? "Maintenance"
    : m.paused
      ? "Paused"
      : m.error
        ? "Probe error"
        : !m.log.length
          ? "Pending"
          : m.log.at(-1).ok
            ? "Up"
            : "Down";
const stamp = (t) => new Date(t).toLocaleString();
const rate = (log) =>
  log.length
    ? ((100 * log.filter((x) => x.ok).length) / log.length).toFixed(4) + "%"
    : "—";
let rows = [],
  incident = false,
  current = "",
  seq = 0;
let sample = false,
  editing = null,
  statusMode = false,
  page = 0,
  shown = [],
  notify = false;
const selected = new Set();
const examples = [
  "Website",
  "Checkout API",
  "Edge router",
  "Mail relay",
  "Documentation",
  "Customer portal",
  "Backup gateway",
  "Office VPN",
].map((name, i) => ({
  name,
  id: String(i),
  category: i % 2 ? "Production" : "Infrastructure",
  type: ["HTTP", "Service", "Ping"][i % 3],
  target: "node-" + (i + 1) + ".example.org",
  interval: 60,
  added: snapshotTime - i * 86400000,
  log: Array.from({ length: 96 }, (_, j) => {
    const ok = !((i === 1 && j > 89) || (i === 3 && j > 66 && j < 70));
    return {
      t: snapshotTime - (96 - j) * 60000,
      ok,
      ms: ok
        ? Math.round(15 + i * 9 + Math.sin(j + i) * 7 + ((j * 11 + i) % 13))
        : 7000,
      reason: ok ? "Success" : "Timeout",
    };
  }),
}));
let tag = "",
  writing = false,
  reading = false,
  online = false,
  expiry = 0;
function message(text = "", where = "notice") {
  const el = $(where);
  el.hidden = !text;
  el.textContent = text;
}
function controls() {
  for (const id of ["overview", "events", "statusPage"]) {
    const active =
      !dashboard &&
      id === (incident ? "events" : statusMode ? "statusPage" : "overview");
    $(id).classList.toggle("on", active);
    $(id).setAttribute("aria-pressed", String(active));
  }
  $("sort").hidden = incident;
  $("demo").disabled = true;
  $("add").disabled = sample || writing || !online;
  $("alerts").disabled = sample || !online;
  $("refresh").disabled = reading || sample || writing;
  $("download").disabled = !rows.some((m) => m.log.length);
  $("apply").disabled = !selected.size || writing || !online;
  $("dismiss").disabled = writing;
  for (const b of document.querySelectorAll(
    "[data-edit],[data-delete],[data-check],body:not(.sample) [data-pause],[data-new]",
  ))
    b.disabled = writing || !online || b.hasAttribute("data-locked");
}
async function load(){return false}
function bars(log) {
  const recent = log.slice(-32);
  return (
    '<div class="bars">' +
    "<i></i>".repeat(32 - recent.length) +
    recent
      .map(
        (x) =>
          '<i title="' +
          stamp(x.t) +
          " · " +
          esc(x.reason) +
          " · " +
          x.ms +
          ' ms" style="background:' +
          (x.ok ? "#26be90" : "#eb5670") +
          '"></i>',
      )
      .join("") +
    "</div>"
  );
}
function failures(m) {
  const out = [];
  let open;
  for (const x of m.log) {
    if (!x.ok && !open) {
      open = { ...x, m };
      out.push(open);
    }
    if (x.ok && open) {
      open.end = x.t;
      open = null;
    }
  }
  return out;
}
function render() {
  expiry = Math.min(...rows.map((m) => m.until).filter((t) => t > snapshotTime));
  const active = document.activeElement;
  const focusKey = ["open", "pause", "select"].find((k) => active?.dataset[k]);

  updateShell();
  const category = $("category"),
    chosen = category.value;
  const cats = [
    ...new Set(rows.map((m) => m.category || "Uncategorized")),
  ].sort();
  if (category.dataset.keys !== JSON.stringify(cats)) {
    category.replaceChildren(
      new Option("All categories", ""),
      ...cats.map((c) => new Option(c, c)),
    );
    category.dataset.keys = JSON.stringify(cats);
    category.value = cats.includes(chosen) ? chosen : "";
  }
  const visible = rows
    .filter(
      (m) =>
        !category.value || (m.category || "Uncategorized") === category.value,
    )
    .filter(
      (m) =>
        (m.name + " " + m.target)
          .toLowerCase()
          .includes($("search").value.toLowerCase()) &&
        ($("filter").selectedIndex === 0 || state(m) === $("filter").value),
    );
  const valid = new Set(visible.map((x) => x.id));
  for (const id of selected) if (!valid.has(id)) selected.delete(id);
  const cmp = [
    (a, b) => (b.added || 0) - (a.added || 0),
    (a, b) => a.name.localeCompare(b.name),
    (a, b) =>
      (a.log.length ? parseFloat(rate(a.log)) : 101) -
      (b.log.length ? parseFloat(rate(b.log)) : 101),
    (a, b) => Number(state(b) === "Down") - Number(state(a) === "Down"),
  ];
  visible.sort(cmp[$("sort").selectedIndex]);
  const size = Number($("size").value);
  page = Math.min(page, Math.max(0, Math.ceil(visible.length / size) - 1));
  shown = visible.slice(page * size, page * size + size);
  $("bulk").hidden = incident || statusMode;
  $("all").disabled = shown.length === 0;
  $("all").indeterminate =
    shown.some((m) => selected.has(m.id)) &&
    !shown.every((m) => selected.has(m.id));

  $("prev").disabled = !page;
  $("next").disabled = visible.length <= (page + 1) * size;
  $("count").textContent = "Total found: " + visible.length;
  $("pages").textContent = Math.max(1, Math.ceil(visible.length / size));
  if (document.activeElement !== $("pageNum")) $("pageNum").value = page + 1;
  $("pageNum").max = $("pages").textContent;
  $("all").hidden = incident || statusMode || !shown.length || sample;
  $("group").disabled = sample;
  $("sortBox").hidden = incident;
  $("all").checked = shown.length > 0 && shown.every((m) => selected.has(m.id));
  $("apply").disabled = !selected.size;
  $("apply").textContent = selected.size ? String(selected.size) : "➜";
  $("heading").textContent = incident
    ? "Incidents"
    : statusMode
      ? "Status Pages"
      : "Uptime Monitors";
  $("trail").textContent = dashboard ? "" : "  ›  " + $("heading").textContent;
  $("list").setAttribute(
    "aria-label",
    incident ? "Latest 200 incidents" : "Monitors",
  );
  const title = (m) =>
    '<button class="name" data-open="' +
    m.id +
    '">' +
    esc(m.name) +
    "<sub>" +
    esc(m.target) +
    (m.port ? " · " + m.port : "") +
    "</sub></button>";
  let html = shown
    .map((m) => {
      const last = m.log.at(-1),
        st = state(m),
        since = m.log.findLastIndex((x) => x.ok !== last?.ok) + 1;
      const duration = last ? age(m.log[since].t) : "—";
      const health = st === "Up" || st === "Down";
      return `<div class="row"><span><input type="checkbox" aria-label="Select ${esc(m.name)}" data-select="${m.id}" ${selected.has(m.id) ? "checked" : ""} ${sample ? "disabled" : ""}></span>
    ${title(m)}
    <span class="rate">${rate(m.log)}</span>
    <span class="kind">${m.type === "HTTP" ? "Website" : esc(m.type)}</span>
    <span class="duration ${st}">${health ? "<i>" + (last.ok ? "&#xf062;" : "&#xf063;") + "</i> " + duration : esc(st)}</span>
    <span class="added">${m.added ? new Date(m.added).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}</span>
    <span class="latest" title="${last ? stamp(last.t) : ""}">${m.checking ? "Checking…" : m.error ? esc(m.error) : last ? age(last.t) + " ago" : "Pending"}</span>
    <span class="contact">${notify && !sample ? "Browser" : "—"}</span>
    <span><em class="${st}">${health ? "Active" : esc(st)}</em></span>
    <span class="actionsCell"><button data-open="${m.id}" aria-label="View report"><i>&#xf080;</i></button>${sample ? "" : '<button data-pause="' + m.id + '" aria-label="' + (m.paused || m.until > snapshotTime ? "Resume" : "Pause") + '"><i>' + (m.paused || m.until > snapshotTime ? "&#xf04b;" : "&#xf04c;") + "</i></button>"}</span></div>`;
    })
    .join("");
  if (statusMode)
    html = cats
      .map((c) => {
        const group = visible.filter(
          (m) => (m.category || "Uncategorized") === c,
        );
        return group.length
          ? '<div class="group"><small>' +
              esc(c) +
              "</small>" +
              group
                .map(
                  (m) =>
                    "<section><b>" +
                    esc(m.name) +
                    "</b>" +
                    bars(m.log) +
                    '<em class="' +
                    state(m) +
                    '">' +
                    state(m) +
                    "</em></section>",
                )
                .join("") +
              "</div>"
          : "";
      })
      .join("");
  $("sort").disabled = incident;
  if (incident)
    html = visible
      .flatMap(failures)
      .sort((a, b) => b.t - a.t)
      .slice(0, 200)
      .map(
        (x) =>
          '<div class="record" style="padding:20px"><span>' +
          (x.end ? "Recovered" : "Unresolved") +
          "</span>" +
          title(x.m) +
          "<p>" +
          stamp(x.t) +
          " · " +
          esc(x.reason) +
          (x.end ? " → " + stamp(x.end) : "") +
          "</p></div>",
      )
      .join("");
  if (incident && html)
    html =
      '<p class="caption">Latest 200 incidents · Filters use current monitor status</p>' +
      html;
  const empty =
    '<div class="empty"><svg viewBox="0 0 180 65"><path d="M0 35H55L68 20L82 50L99 6L112 35H180" fill="none" stroke="#7255e8" stroke-width="3"/></svg><h2>' +
    (incident
      ? "No matching incidents"
      : rows.length
        ? "No matching monitors"
        : "Start your first check") +
    "</h2>" +
    (!incident && !rows.length
      ? "<p>Monitor a host with ICMP ping or check a website over HTTP.</p><button data-new>Set up a monitor</button>"
      : $("category").value || $("search").value || $("filter").selectedIndex
        ? "<button data-clear>Clear filters</button>"
        : "") +
    "</div>";
  const markup = html
    ? (!incident && !statusMode
        ? '<div class="row labels"><span></span><button data-order="1">Name</button><button data-order="2">Uptime</button><span>Type</span><button data-order="3">Up/Down <i>&#xf162;</i></button><button data-order="0">Added</button><span>Check</span><span>Contact</span><span>Status</span><span>Actions</span></div>'
        : "") + html
    : empty;
  if ($("list")._markup !== markup) {
    $("list").innerHTML = markup;
    $("list")._markup = markup;
    if (focusKey && active.dataset[focusKey])
      document
        .querySelector(
          "[data-" +
            focusKey +
            '="' +
            CSS.escape(active.dataset[focusKey]) +
            '"]',
        )
        ?.focus({ preventScroll: true });
  }
  if ($("detail").open) show(current);
  controls();
}
function show(id) {
  current = id;
  const m = rows.find((x) => x.id === id),
    d = $("detail");
  if (!m) {
    d.close();
    $("add").focus();
    return;
  }
  const vals = m.log.filter((x) => x.ok).map((x) => x.ms);
  const series = m.log.slice(-80),
    max = Math.max(1, ...series.filter((x) => x.ok).map((x) => x.ms));
  const chart =
    '<div class="chart">' +
    series
      .map(
        (x) =>
          '<i title="' +
          stamp(x.t) +
          " · " +
          x.ms +
          ' ms" style="height:' +
          (x.ok ? Math.max(3, (x.ms * 100) / max) : 100) +
          "%;background:" +
          (x.ok ? "#59aaf9" : "#f67081") +
          '"></i>',
      )
      .join("") +
    "</div>";
  const markup =
    '<section><h2 id="detailTitle">' +
    esc(m.name) +
    "</h2><button data-close aria-label=Close>✕</button></section><p>" +
    esc(m.error || m.type) +
    " · " +
    esc(m.target) +
    " · Every " +
    m.interval +
    " s</p><p>" +
    esc(m.category || "Uncategorized") +
    " · " +
    (m.timeout || 7) +
    "s timeout · " +
    (m.attempts || 1) +
    (m.attempts > 1 ? " tries" : " try") +
    (m.port ? " · Port " + m.port : "") +
    (m.until > snapshotTime ? " · Maintenance until " + stamp(m.until) : "") +
    "</p><p>" +
    esc(m.notes || "") +
    "</p>" +
    bars(m.log) +
    "<p>Response time · recent peak " +
    (series.some((x) => x.ok) ? max + " ms" : "—") +
    "</p>" +
    (series.length ? chart : "<p>Waiting for the first check.</p>") +
    "<p>" +
    rate(m.log) +
    " uptime · " +
    (vals.length
      ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) +
        " ms average"
      : "No successes") +
    '</p><section class="controls"><button data-edit>Edit</button><button class="primary" data-check ' +
    (m.paused || m.until > snapshotTime || m.checking
      ? "disabled data-locked"
      : "") +
    ">" +
    (m.checking ? "Checking…" : "Check now") +
    '</button><button class="alert" data-delete>Delete monitor</button></section><h3>Latest checks</h3>' +
    m.log
      .slice(-50)
      .reverse()
      .map(
        (x) =>
          '<div class="record"><span>' +
          x.ms +
          " ms</span>" +
          stamp(x.t) +
          "<sub>" +
          esc(x.reason) +
          "</sub></div>",
      )
      .join("");
  if (d._markup !== markup) {
    const focus = ["close", "check", "edit", "delete"].find((key) =>
      document.activeElement?.hasAttribute("data-" + key),
    );
    const top = d.open ? d.scrollTop : 0;
    d.innerHTML = markup;
    d._markup = markup;
    if (focus)
      d.querySelector("[data-" + focus + "]")?.focus({ preventScroll: true });
    d.scrollTop = top;
  }
  if (!d.open) {
    d.showModal();
    d.scrollTop = 0;
  }
  controls();
}
document.onclick = async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const a = b.dataset;
  if (a.open) show(a.open);
  if (a.order) {
    $("sort").selectedIndex = +a.order;
    $("sort").onchange();
  }

  if ("clear" in a) {
    $("search").value = "";
    $("category").value = "";
    $("filter").selectedIndex = 0;
    page = 0;
    selected.clear();
    render();
  }
  if ("close" in a) $("detail").close();
  if (a.pause && sample) return show(a.pause);
  if (a.pause) {
    const m = rows.find((x) => x.id === a.pause);
    load({
      action: "group",
      ids: [a.pause],
      minutes: m.paused || m.until > snapshotTime ? 0 : -1,
    });
  }
  if ("check" in a) {
    await load({ action: "check", id: current });
  }
  if ("delete" in a && confirm("Delete this monitor and its stored history?"))
    load({ action: "delete", id: current });
  if ("new" in a || b.id === "add" || "edit" in a) {
    const f = $("editor");
    editing = "edit" in a ? rows.find((m) => m.id === current) : null;
    message("", "invalid");
    f.reset();
    f.querySelector("details").open = false;
    if (editing) {
      $("detail").close();
      for (const el of f.elements)
        if (el.name && editing[el.name] != null) el.value = editing[el.name];
    }
    if (editing?.type === "Service") $("kind").value = "Ping";
    f.querySelector(".primary").textContent = editing
      ? "Save changes"
      : "Add Monitor";
    f.querySelector("h2").textContent = editing
      ? "Edit monitor"
      : "Add a new Uptime Monitor";
    for (const key of ["type", "port", "target"])
      f.elements[key].disabled = !!editing;
    $("kind").onchange();
    $("modal").showModal();
    $("modal").scrollTop = 0;
    (editing ? f.elements.namedItem("name") : $("kind")).focus({
      preventScroll: true,
    });
  }
  if (["events", "overview", "statusPage"].includes(b.id)) {
    dashboard = false;
    statusMode = b.id === "statusPage";
    $("statusPage").classList.toggle("on", statusMode);
    page = 0;
    selected.clear();
    incident = b.id === "events";
    $("heading").textContent = incident ? "Incidents" : "Uptime monitors";
    $("events").classList.toggle("on", incident);
    $("overview").classList.toggle("on", !incident && !statusMode);
    render();
  }
};
$("kind").onchange = () => {
  $("fields").hidden = !$("kind").value;
  $("editor").querySelector(".primary").hidden = $("fields").hidden;
  const ping = $("kind").value !== "HTTP";
  $("portRow").hidden = !ping;
  $("editor").elements.port.disabled = !!editing || $("portRow").hidden;
  $("target").type = ping ? "text" : "url";
  $("editor").elements.port.required = false;
  $("hint").textContent = ping ? "Hostname or IPv4 address" : "Website URL";
  $("target").placeholder = ping ? "127.0.0.1" : "https://example.com";
};
$("editor").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target,
    b = f.querySelector(".primary"),
    obj = Object.fromEntries(new FormData(f));
  if (writing) return;
  message("", "invalid");
  if (!obj.name.trim()) return message("Enter a monitor name.", "invalid");
  b.disabled = true;
  b.textContent = "Saving…";
  if (
    await load({
      ...obj,
      action: editing ? "edit" : "add",
      id: editing?.id,
      type:
        editing?.type ||
        (obj.type === "Ping" && obj.port ? "Service" : obj.type),
      port: editing?.port || Number(obj.port),
      attempts: +obj.attempts,
      timeout: +obj.timeout,
      interval: +obj.interval,
      target: editing?.target || obj.target.trim(),
    })
  ) {
    $("modal").close();
    f.reset();
    $("kind").onchange();
    $("category").value = "";
    $("sort").selectedIndex = 0;
    $("filter").selectedIndex = 0;
    $("search").value = "";
    $("overview").click();
  }
  b.disabled = false;
  b.textContent = editing ? "Save changes" : "Add Monitor";
};
$("filter").onchange =
  $("category").onchange =
  $("sort").onchange =
  $("search").oninput =
    () => {
      page = 0;
      selected.clear();
      render();
    };
$("dismiss").onclick = () => $("modal").close();
$("modal").oncancel = (e) => {
  if (writing) e.preventDefault();
};
$("refresh").onclick = () => load(null, true);
$("alerts").onclick = async () => {
  if (notify) {
    notify = false;
    $("alerts").lastChild.textContent = "Enable alerts";
    return;
  }
  if (
    !("Notification" in window) ||
    (await Notification.requestPermission()) !== "granted"
  )
    return alert("Allow desktop notifications in your browser first.");
  notify = !notify;
  $("alerts").lastChild.textContent = notify
    ? "Disable alerts"
    : "Enable alerts";
};
$("prev").onclick = () => {
  page--;
  render();
};
$("next").onclick = () => {
  page++;
  render();
};
$("list").onchange = (e) => {
  const id = e.target.dataset.select;
  if (id) {
    selected[e.target.checked ? "add" : "delete"](id);
    render();
  }
};
$("all").onchange = () => {
  shown.forEach((m) => selected[$("all").checked ? "add" : "delete"](m.id));
  render();
};
$("apply").onclick = async () => {
  if (!$("group").value) return message("Choose a group action first.");
  if (
    await load({
      action: "group",
      ids: [...selected],
      minutes: +$("group").value,
    })
  ) {
    selected.clear();
    render();
  }
};

$("download").onclick = () => {
  const quote = (x) =>
    '"' +
    String(x)
      .replace(/^[\s=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const csv = [
    "Monitor,Target,Type,UTC,Result,Milliseconds,Details",
    ...rows.flatMap((m) =>
      m.log.map((x) =>
        [
          m.name,
          m.target,
          m.type,
          new Date(x.t).toISOString(),
          x.ok ? "Up" : "Down",
          x.ms,
          x.reason,
        ]
          .map(quote)
          .join(","),
      ),
    ),
  ].join("\r\n");
  const a = document.createElement("a");
  a.download = sample ? "sample-checks.csv" : "checks.csv";
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
let dashboard = false;
function age(t) {
  const sec = Math.max(0, Math.floor((snapshotTime - t) / 1000));
  if (sec < 60) return sec + "sec";
  if (sec < 3600) return Math.floor(sec / 60) + "min " + (sec % 60) + "sec";
  return Math.floor(sec / 3600) + "hr " + Math.floor((sec % 3600) / 60) + "min";
}
function updateShell() {
  $("dash").hidden = !dashboard;
  document.querySelector("article").hidden = dashboard;
  $("dashboard").classList.toggle("on", dashboard);
  $("down").textContent = rows.filter((m) => state(m) === "Down").length || "";
  $("tip").hidden =
    dashboard ||
    sessionStorage.hideTip === "1" ||
    !rows.some((m) => m.type === "Ping");
  $("import").disabled = sample || writing || !online;
  if (!dashboard) return;
  const count = (s) => rows.filter((x) => state(x) === s).length;
  const stats = [
    [rows.length, count("Down"), "Total / Down"],
    [count("Up"), count("Paused"), "Online / Paused"],
    [count("Maintenance"), count("Probe error"), "Maintenance / Errors"],
    [
      rows.filter((x) => x.type === "Ping").length,
      rows.filter((x) => x.type === "HTTP").length,
      "Ping / Website",
    ],
  ];
  const latest = rows
    .flatMap(failures)
    .sort((a, b) => b.t - a.t)
    .slice(0, 5);
  $("dash").innerHTML =
    '<div class="tiles">' +
    stats
      .map(
        ([a, b, label], idx) =>
          `<button data-go="overview" class="${b && (idx === 0 || idx === 2) ? "bad" : ""}"><i>&#xf058;</i><strong>${a} / ${b}</strong>${label}<b>Uptime Monitors</b></button>`,
      )
      .join("") +
    '</div><div class="panels"><div><h2>◉ Account Overview</h2><section>Name<br><big>Local Operator</big><br>Time Zone<br><big>' +
    esc(Intl.DateTimeFormat().resolvedOptions().timeZone) +
    "</big><br>Data source<br><big>" +
    (sample ? "Sample inventory" : "Local probe") +
    '</big></section></div><div><h2>▦ Your Products</h2><section><button data-go="overview">Uptime Monitoring →</button><button data-go="statusPage">Status Pages →</button></section></div><div><h2>Latest Incidents</h2><section>' +
    (latest
      .map(
        (x) =>
          '<button data-open="' +
          x.m.id +
          '">' +
          esc(x.m.name) +
          " · " +
          (x.end ? "Recovered" : "Unresolved") +
          "</button>",
      )
      .join("") || "No incidents recorded.") +
    "</section></div><div><h2>Your Uptime Monitors</h2><section>" +
    rows
      .slice(0, 6)
      .map((m) => esc(m.name) + bars(m.log))
      .join("") +
    "</section></div></div>";
}
$("dashboard").onclick = () => {
  dashboard = true;
  incident = statusMode = false;
  render();
};
$("home").onclick = $("logo").onclick = () => $("dashboard").click();
$("bell").onclick = () => $("events").click();
$("size").onchange = () => {
  page = 0;
  render();
};
$("pageNum").onchange = () => {
  page = Math.max(0, Math.floor(+$("pageNum").value) - 1);
  $("pageNum").blur();
  render();
};
$("dismissTip").onclick = () => {
  sessionStorage.hideTip = "1";
  $("tip").hidden = true;
};
$("cancel").onclick = () => $("dismiss").click();
$("quick").onkeydown = (e) => {
  if (e.key === "Enter") {
    $("overview").click();
    $("search").value = e.target.value;
    $("search").oninput();
  }
};
$("find").onclick = () => $("search").focus();
$("cloud").onclick = () => $("download").click();
$("tune").onclick = () => {
  $("filter").closest("details").open = true;
  $("filter").focus();
};
$("theme").onclick = () => document.body.classList.toggle("light");
$("wide").onclick = () => document.body.classList.toggle("wide");
$("collapse").onclick = () => document.body.classList.toggle("compact");
$("menu").onclick = () => document.body.classList.toggle("fold");
document.addEventListener("click", (e) => {
  document.querySelectorAll(".tools details[open]").forEach((x) => {
    if (!x.contains(e.target) && !e.target.closest("#tune")) x.open = false;
  });
  const b = e.target.closest("[data-go]");
  if (b) $(b.dataset.go).click();
  if (e.target.closest(".menu button") && innerWidth < 900)
    document.body.classList.remove("fold");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape")
    document
      .querySelectorAll(".tools details")
      .forEach((d) => (d.open = false));
  if (e.key === "/" && !e.target.closest("input,select,dialog")) {
    e.preventDefault();
    $("overview").click();
    $("search").focus();
  }
});
function info(title, html) {
  $("infoTitle").textContent = title;
  $("copy").innerHTML = html;
  $("info").showModal();
}
$("exit").onclick = () => $("info").close();
for (const b of document.querySelectorAll("[data-hosted]"))
  b.onclick = () =>
    info(
      b.textContent.slice(1),
      "This hosted feature is unavailable in the local edition. No external account is connected.",
    );
$("docs").onclick =
  $("help").onclick =
  $("support").onclick =
  $("guide").onclick =
    () =>
      info(
        "Uptime Monitors",
        "<p>Choose Website for HTTP or HTTPS. For Ping/Service, leave the port blank to send an ICMP echo or specify one TCP service port. A firewall may block ICMP while the website remains reachable.</p><p>Click a monitor name for details. Up/Down shows the time since the first matching result in retained history. Check shows the last attempt. Uptime is the success rate of retained checks.</p><p>Use / to search. Export settings for a local JSON backup. External integrations are unavailable.</p>",
      );
$("account").onclick = () =>
  info(
    "Local Operator",
    "Single-user workspace · " +
      esc(Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
$("api").onclick = () =>
  info(
    "API & MCP",
    "<p>Live monitoring and API access are unavailable in this static demo.</p>",
  );
$("activity").onclick = () =>
  info(
    "Activity Log",
    rows
      .flatMap((m) => m.log.slice(-50).map((x) => ({ ...x, name: m.name })))
      .sort((a, b) => b.t - a.t)
      .slice(0, 50)
      .map(
        (x) =>
          "<p>" +
          stamp(x.t) +
          " · " +
          esc(x.name) +
          " · " +
          esc(x.reason) +
          "</p>",
      )
      .join("") || "No checks recorded.",
  );
$("changes").onclick = () =>
  info(
    "Changelog",
    "Classic edition · Dashboard, grouped actions, configurable page size, settings import and export, and service monitoring.",
  );
$("brand").onclick = () => {
  info(
    "White Label",
    '<label>Local product name<input id="brandName" maxlength="15"></label><button id="saveBrand">Save</button>',
  );
  $("brandName").value = $("wordmark").textContent;
  $("saveBrand").onclick = () => {
    localStorage.brand = $("brandName").value.trim() || "PulsePro";
    brandTitle();
    $("info").close();
  };
};
function brandTitle() {
  document.title = $("wordmark").textContent = localStorage.brand || "PulsePro";
}
brandTitle();
$("backup").onclick = () => {
  const list = rows.map(
    ({ name, target, port, category, type, interval, timeout, attempts }) => ({
      name,
      target,
      port,
      category,
      type,
      interval,
      timeout,
      attempts,
    }),
  );
  const a = document.createElement("a");
  a.download = "monitor-settings.json";
  a.href = URL.createObjectURL(new Blob([JSON.stringify(list, null, 2)]));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("import").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file || sample) return;
  try {
    if (file.size > 400000) throw Error("Settings file too large");
    const items = JSON.parse(await file.text());
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length + rows.length > 100
    )
      throw Error("Use a JSON settings export within the 100-monitor limit.");
    for (const {
      name,
      type,
      target,
      port,
      interval,
      category,
      attempts,
      timeout,
    } of items) {
      if (
        !confirm(
          "Add and start this authorized monitor?\n" +
            name +
            " · " +
            type +
            " · " +
            target +
            (port ? " port " + port : ""),
        )
      )
        break;
      if (
        !(await load({
          action: "add",
          name,
          type,
          target,
          port,
          interval,
          category,
          attempts,
          timeout,
        }))
      )
        break;
    }
  } catch (err) {
    message(err.message);
  }
};
sample=true;
document.body.classList.add("sample");
rows=examples;
$("sync").textContent="Demo · Sample data";
$("overview").click();
