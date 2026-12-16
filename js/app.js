// Phiếu đo hiện trường. Một công trình = một file JSON nạp vào (theo shared/survey_schema.json);
// app không chứa dữ liệu công trình nào. Lưu ở IndexedDB, xuất ZIP mang về.
// Bố cục: mô hình 3D là màn chính; Trình duyệt dự án (cột phải trên iPad, khung trượt trên iPhone)
// dẫn tới mặt bằng tầng, phòng, mặt đứng và trang cấu kiện.

import * as db from "./db.js";
import { makeZip } from "./zip.js";
import { openSketch } from "./sketch.js";
import { renderBrowser, projectTree, TYPE_LABEL, PHOTO_CAT } from "./browser.js";
import { planSvg, elevationSvg, elevationViews } from "./views2d.js";
import { zoomable } from "./pan.js";
import { openViewer } from "./viewer.js";
import { viewElement, DAMAGE, SEVERITY } from "./element.js";
import {
  STATUS, METHODS, CONFIDENCE, MEASURED_STATUS, num, unit, evaluate, largeDeviation,
  largeDeviations, progress, constraintDimsIn, fmt,
} from "./survey.js";

const APP_VERSION = "20261217-22a6fbe8";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const UNIT = { mm: "mm", mm_per_m: "mm/m", deg: "°", count: "" };
const WIDE = () => matchMedia("(min-width: 900px)").matches;

const S = { project: null, data: null, dims: {}, els: {}, templates: {}, route: { view: "home" }, history: [], files: [],
  pbOpen: new Set(), pbQuery: "", thumbs: new Map() };

// ------------------------------------------------------------------ khởi động

async function start() {
  const prefs = getPrefs();
  applyTheme(prefs.theme || "auto");
  document.documentElement.dataset.size = prefs.size || "normal";
  // Safari vẫn phóng cả trang khi chụm hai ngón dù viewport khóa; chỉ khung 3D, hình chiếu, ảnh, phác thảo nhận cử chỉ này.
  for (const ev of ["gesturestart", "gesturechange"]) {
    document.addEventListener(ev, (e) => { if (!e.target.closest?.("#v3d-box, .mini3d, .zoomable, .sk-stage")) e.preventDefault(); }, { passive: false });
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((getPrefs().theme || "auto") === "auto" && S.route.view === "v3d") render();
  });
  try {
    S.templates = (await (await fetch("templates.json")).json()).templates;
  } catch { S.templates = {}; }
  bind();
  registerSW();
  S.storage = await db.persist().catch(() => ({ persisted: false }));
  const last = localStorage.getItem("last-project");
  if (last && (await db.getProject(last))) await openProject(last);
  else render();
  setInterval(checkReminder, 60_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && checkReminder());
}

const getPrefs = () => JSON.parse(localStorage.getItem("prefs") || "{}");
function savePrefs(p) { localStorage.setItem("prefs", JSON.stringify({ ...getPrefs(), ...p })); }

/** auto: theo máy; light / dark: ghi đè. */
function applyTheme(t) {
  if (t === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
}

function bind() {
  $("#nav").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.go === "pb") return toggleBrowser();
    go({ view: b.dataset.go }, true);
  });
  $("#btn-back").addEventListener("click", back);
  $("#btn-pb").addEventListener("click", toggleBrowser);
  $("#pb-backdrop").addEventListener("click", () => document.body.classList.remove("pb-show"));
  $("#btn-theme").addEventListener("click", () => {
    const t = isDark() ? "light" : "dark"; // nút nhanh: đổi sang chế độ ngược lại; về "Theo máy" ở màn công trình
    applyTheme(t);
    savePrefs({ theme: t });
    render();
  });
  $("#file-json").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) await importJSON(await f.text(), f.name);
  });
  $("#sheet-backdrop").addEventListener("click", closeSheet);
  window.addEventListener("popstate", () => { if (!$("#sheet").hidden) closeSheet(); });
  matchMedia("(min-width: 900px)").addEventListener("change", layoutBrowser);
}

// ------------------------------------------------------------------ Trình duyệt dự án

function layoutBrowser() {
  const on = !!S.data && S.route.view !== "home";
  document.body.classList.toggle("has-pb", on);
  document.body.classList.toggle("pb-open", on && WIDE() && getPrefs().pb !== false);
  if (!on || WIDE()) document.body.classList.remove("pb-show");
}

function toggleBrowser() {
  if (!S.data) return;
  if (WIDE()) { savePrefs({ pb: getPrefs().pb === false }); layoutBrowser(); }
  else document.body.classList.toggle("pb-show");
}

const C = {
  S, esc, go: (r) => go(r), back: () => back(), elStatus, elementDims, dimRow, constraintsFor, resCard, openSheet, takePhoto,
  save: () => save(), toast, thumbUrl, openPhotos, sketch: (el, o) => sketchFor(el, o), mini3d, nextDim,
  closeBrowserIfOverlay: () => document.body.classList.remove("pb-show"),
  savePbOpen: () => S.data && localStorage.setItem("pb-open:" + S.data.project.code, JSON.stringify([...S.pbOpen])),
};

// ------------------------------------------------------------------ dữ liệu

function index() {
  S.dims = Object.fromEntries(S.data.dimensions.map((d) => [d.dim_id, d]));
  S.els = Object.fromEntries(S.data.elements.map((e) => [e.id, e]));
}

function basicCheck(data) {
  const need = ["project", "version", "crs", "settings", "levels", "zones", "elements", "dimensions", "constraints"];
  const miss = need.filter((k) => !(k in data));
  if (miss.length) return `File thiếu mục: ${miss.join(", ")}. Đây có phải hồ sơ khảo sát (survey_schema) không?`;
  if (data.crs.units !== "mm") return "Hồ sơ phải dùng đơn vị mm.";
  const ids = new Set(data.elements.map((e) => e.id));
  const bad = data.dimensions.filter((d) => !ids.has(d.element_id)).map((d) => d.dim_id);
  if (bad.length) return `Kích thước trỏ tới cấu kiện không có: ${bad.slice(0, 5).join(", ")}`;
  return null;
}

async function importJSON(text, filename) {
  let data;
  try { data = JSON.parse(text); } catch { return toast("File không phải JSON hợp lệ"); }
  const err = basicCheck(data);
  if (err) return alert(err);
  const code = data.project.code;
  const old = await db.getProject(code);
  if (old) {
    const ok = confirm(`Máy đã có công trình ${code}` + (old.dirty ? " với số đo CHƯA XUẤT" : "") +
      `.\n\nThay bằng file ${filename}? Số đo và ảnh đang có của ${code} sẽ bị xóa khỏi máy.`);
    if (!ok) return;
    await db.deleteProject(code);
  }
  const now = new Date().toISOString();
  const base = data.version.stage === "estimate" ? data.version.n : (data.version.n - 1);
  await db.putProject({ code, data, base_version: Math.max(0, base), source_file: filename, loaded_at: now, updated_at: now,
    exported_at: null, dirty: false, changes: 0 });
  toast(`Đã nạp ${code}`);
  await openProject(code);
}

async function openProject(code) {
  S.project = await db.getProject(code);
  S.data = S.project.data;
  S.files = await db.listFiles(code);
  for (const u of S.thumbs.values()) URL.revokeObjectURL(u);
  S.thumbs.clear();
  index();
  localStorage.setItem("last-project", code);
  S.pbOpen = new Set(JSON.parse(localStorage.getItem("pb-open:" + code) || '["plans","lv:' + (S.data.levels[0]?.id || "") + '","elevs"]'));
  S.history = [];
  go({ view: "v3d" }, true);
  checkReminder();
}

async function save() {
  S.project.data = S.data;
  S.project.dirty = true;
  S.project.changes = (S.project.changes || 0) + 1;
  S.project.updated_at = new Date().toISOString();
  await db.putProject(S.project);
}

// ------------------------------------------------------------------ điều hướng

function go(route, fromNav = false) {
  if (fromNav) S.history = [];
  else S.history.push(S.route);
  S.route = route;
  render();
  window.scrollTo(0, 0);
}

function back() {
  S.route = S.history.pop() || { view: S.data ? "v3d" : "home" };
  render();
}

function render() {
  const v = S.route.view;
  const hasProject = !!S.data;
  $("#nav").hidden = !hasProject || v === "home";
  $("#btn-pb").hidden = !hasProject || v === "home";
  $("#btn-back").hidden = !(S.history.length || (v === "home" && hasProject));
  for (const b of $("#nav").querySelectorAll("button[data-go]")) b.classList.toggle("on", b.dataset.go === v);
  $("#subtitle").textContent = hasProject ? `${S.data.project.code} · ${S.data.project.name}` : "Chưa nạp công trình";
  if (S.v3d && v !== "v3d") { S.v3d.dispose(); S.v3d = null; } // giải phóng WebGL khi rời màn 3D
  if (S.mini) { S.mini.dispose(); S.mini = null; }
  layoutBrowser();
  const view = $("#view");
  view.className = "v-" + v;
  ({ home: viewHome, v3d: view3D, plan: viewPlan, room: viewRoom, elev: viewElev, element: (x) => viewElement(x, C),
    materials: viewMaterials, photos: viewPhotos, check: viewCheck, progress: viewProgress, export: viewExport }[v] || viewHome)(view);
  if (hasProject && v !== "home") renderBrowser($("#pb"), C);
}

// ------------------------------------------------------------------ màn hình: công trình

async function viewHome(view) {
  const list = await db.listProjects();
  const st = S.storage || {};
  const theme = getPrefs().theme || "auto";
  view.innerHTML = `
    <h2>Công trình trên máy này</h2>
    <div class="list">${list.map((p) => {
      const pr = progress(p.data);
      return `<button class="cell nav" data-open="${esc(p.code)}">
        <span class="lbl">${esc(p.data.project.name)}<small>${esc(p.code)} · P1 ${pr.P1.measured}/${pr.P1.total}
        ${p.dirty ? " · có số đo chưa xuất" : ""}</small></span></button>`;
    }).join("")}
      <button class="cell" id="btn-load"><span class="lbl">Nạp hồ sơ khảo sát (JSON)…</span></button></div>
    ${list.length ? "" : `<p><small>Nạp file <b>v0_estimate.json</b> do Claude chuẩn bị (gửi qua AirDrop, Tệp, Zalo…).</small></p>`}
    <h2>Giao diện</h2>
    <div class="list">
      <div class="cell"><span class="lbl">Chế độ hiển thị</span>
        <span class="seg">${[["auto", "Theo máy"], ["light", "Sáng"], ["dark", "Tối"]].map(([k, t]) =>
          `<button data-theme-set="${k}" aria-pressed="${theme === k}">${t}</button>`).join("")}</span></div>
      <div class="cell"><span class="lbl">Cỡ chữ</span>
        <span class="seg">${[["normal", "Chuẩn"], ["large", "Lớn"]].map(([k, t]) =>
          `<button data-size-set="${k}" aria-pressed="${(document.documentElement.dataset.size || "normal") === k}">${t}</button>`).join("")}</span></div>
    </div>
    <h2>Bộ nhớ</h2>
    <div class="list"><div class="cell"><span class="lbl">${st.persisted ? "Lưu trữ lâu dài" : "Chưa được lưu trữ lâu dài"}
      <small>${st.persisted ? "Trình duyệt không tự xóa dữ liệu khảo sát." :
        "Trên iPhone/iPad: Chia sẻ → Thêm vào Màn hình chính, rồi mở app từ biểu tượng đó."}</small></span>
      <span class="val">${num(st.usage) ? `${(st.usage / 1048576).toFixed(1)} MB` : ""}</span></div></div>
    <p><small>Phiên bản ${APP_VERSION}</small></p>`;
  $("#btn-load").onclick = () => $("#file-json").click();
  view.querySelectorAll("[data-theme-set]").forEach((b) => (b.onclick = () => {
    applyTheme(b.dataset.themeSet);
    savePrefs({ theme: b.dataset.themeSet });
    render();
  }));
  view.querySelectorAll("[data-size-set]").forEach((b) => (b.onclick = () => {
    document.documentElement.dataset.size = b.dataset.sizeSet;
    savePrefs({ size: b.dataset.sizeSet });
    render();
  }));
  view.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => openProject(b.dataset.open)));
}

// ------------------------------------------------------------------ trạng thái đo

function elementDims(el) {
  const ids = new Set(Object.values(el.params || {}));
  S.data.dimensions.forEach((d) => d.element_id === el.id && ids.add(d.dim_id));
  if (el.geometry) { // cạnh, chéo, độ võng của đa giác
    for (const id of el.geometry.edges || []) ids.add(id);
    for (const d of el.geometry.diagonals || []) ids.add(d.dim);
    for (const a of Object.values(el.geometry.arcs || {})) ids.add(a.sagitta);
  }
  return [...ids].map((i) => S.dims[i]).filter((d) => d && !d.datum);
}

function elStatus(el) {
  const ds = S.data.dimensions.filter((d) => d.element_id === el.id && !d.datum);
  const m = ds.filter((d) => MEASURED_STATUS.includes(d.status)).length;
  const cls = ds.some((d) => d.status === "large_dev") ? "s-bad" : !ds.length ? "s-none" : m === ds.length ? "s-all"
    : ds.some((d) => d.status === "hidden") && m === 0 ? "s-hidden" : m ? "s-part" : "s-none";
  return { m, n: ds.length, cls };
}

const statusOf = (id) => (S.els[id] ? elStatus(S.els[id]).cls : "s-none");

function legend() {
  return `<div class="legend">${[["s-none", "Chưa đo"], ["s-part", "Đang đo"], ["s-all", "Đã đo đủ"], ["s-bad", "Sai lệch lớn"], ["s-hidden", "Không tiếp cận được"]]
    .map(([k, t]) => `<span><i class="bar ${k}"></i>${t}</span>`).join("")}</div>`;
}

/** "Đo tiếp": kích thước chưa đo có ưu tiên cao nhất trong phạm vi (cấu kiện / phòng / tầng / cả công trình). */
function nextDim({ element = null, room = null, level = null } = {}) {
  const entry = room ? projectTree(S.data).levels.flatMap((l) => l.rooms).find((r) => r.room.id === room) : null;
  const inScope = (d) => {
    const el = S.els[d.element_id];
    if (!el) return false;
    if (element) return el.id === element;
    if (entry) return el.id === room || entry.children.some((c) => c.id === el.id);
    if (level) return el.level === level;
    return true;
  };
  const pr = { P1: 0, P2: 1, P3: 2 };
  const todo = S.data.dimensions.filter((d) => !d.datum && d.status === "todo" && inScope(d))
    .sort((a, b) => pr[a.priority] - pr[b.priority] || a.element_id.localeCompare(b.element_id));
  if (!todo.length) return toast("Đã đo hết các kích thước trong phạm vi này");
  const d = todo[0];
  if (S.route.view !== "element" || S.route.id !== d.element_id) go({ view: "element", id: d.element_id, tab: "dims" });
  openSheet(d.dim_id);
}

// ------------------------------------------------------------------ màn hình: mô hình 3D (màn chính)

async function view3D(view) {
  const st = S.v3dState || (S.v3dState = { level: null, containers: true });
  if (S.route.level !== undefined) { st.level = S.route.level; delete S.route.level; }
  view.innerHTML = `
    <div class="toolbar">
      <button data-lv="" aria-pressed="${!st.level}">Tất cả</button>
      ${S.data.levels.map((l) => `<button data-lv="${esc(l.id)}" aria-pressed="${st.level === l.id}">${esc(l.name)}</button>`).join("")}
      <button id="v3-box" aria-pressed="${st.containers}">Khối bao</button>
      <button id="v3-next">Đo tiếp</button>
    </div>
    <div id="v3d-box"><p class="muted" style="padding:12px">Đang nạp mô hình 3D…</p></div>
    ${legend()}
    <div id="v3d-info"><p><small>Kéo để xoay, hai ngón để phóng và dời. Chạm một khối để chọn.
      Khối mờ là tổng thể công trình và phòng; tắt "Khối bao" để chạm các cấu kiện bên trong.</small></p></div>`;
  $("#v3-next").onclick = () => nextDim({ level: st.level });
  let mod;
  try {
    mod = await import("./view3d.js");
  } catch (e) {
    $("#v3d-box").innerHTML = `<p style="padding:12px">Không nạp được thư viện 3D: ${esc(e.message)}</p>`;
    return;
  }
  if (S.route.view !== "v3d" || !document.getElementById("v3d-box")) return; // đã rời màn này trong lúc nạp
  const box = $("#v3d-box");
  box.innerHTML = "";
  if (S.v3d) S.v3d.dispose();
  S.v3d = mod.mount(box, S.data, { statusOf, dark: isDark(), onPick: (id) => info(id) });
  S.v3d.filter(st);
  if (S.route.highlight) S.v3d.highlight(S.route.highlight);
  const info = (id) => {
    S.route.pick = id;
    const el = S.els[id];
    const card = $("#v3d-info");
    if (!el) { card.innerHTML = ""; return; }
    const s = elStatus(el);
    card.innerHTML = `<div class="list"><button class="cell nav" id="v3-open"><span class="bar ${s.cls}"></span>
      <span class="lbl">${esc(el.name)}<small>${esc(el.id)} · ${esc(TYPE_LABEL[el.type] || el.type)} · đã đo ${s.m}/${s.n}</small></span>
      <span class="val">Mở</span></button>
      ${el.type === "room" ? `<button class="cell nav" id="v3-room"><span class="lbl">Mặt bằng phòng và cấu kiện trong phòng</span></button>` : ""}
      <button class="cell nav" id="v3-plan"><span class="lbl">Mặt bằng ${esc(S.data.levels.find((l) => l.id === el.level)?.name || "")}</span></button></div>`;
    $("#v3-open").onclick = () => go({ view: "element", id });
    $("#v3-plan").onclick = () => go({ view: "plan", level: el.level, focus: id });
    if ($("#v3-room")) $("#v3-room").onclick = () => go({ view: "room", id });
  };
  if (S.route.pick) { S.v3d.select(S.route.pick); info(S.route.pick); }
  view.querySelectorAll("[data-lv]").forEach((b) => (b.onclick = () => {
    st.level = b.dataset.lv || null;
    view.querySelectorAll("[data-lv]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    S.v3d.filter(st);
  }));
  $("#v3-box").onclick = (e) => {
    st.containers = !st.containers;
    e.currentTarget.setAttribute("aria-pressed", st.containers);
    S.v3d.filter(st);
  };
}

/** Khung 3D nhỏ chỉ có một cấu kiện (thẻ Hình học). */
async function mini3d(box, el) {
  if (!el.box) { box.innerHTML = `<p class="pad"><small>Cấu kiện chưa có khối bao.</small></p>`; return; }
  try {
    const mod = await import("./view3d.js");
    if (!box.isConnected) return;
    box.innerHTML = "";
    if (S.mini) S.mini.dispose();
    S.mini = mod.mount(box, S.data, { statusOf, dark: isDark(), onPick: () => {} });
    S.mini.isolate(new Set([el.id]));
  } catch (e) {
    box.innerHTML = `<p class="pad"><small>Không nạp được 3D: ${esc(e.message)}</small></p>`;
  }
}

// ------------------------------------------------------------------ màn hình: mặt bằng, phòng, mặt đứng

/** Gắn hình chiếu vào khung phóng được; chạm cấu kiện để mở. */
function mountDrawing(box, svg, onEl) {
  box.innerHTML = `<div class="zcontent">${svg}</div>`;
  const z = zoomable(box, box.firstElementChild, { min: 0.6, max: 20 });
  box.addEventListener("click", (e) => {
    const d = e.target.closest("[data-dim]");
    if (d) return openSheet(d.dataset.dim);
    const t = e.target.closest("[data-el]");
    if (t) onEl(t.dataset.el, e);
  });
  return z;
}

function viewPlan(view) {
  const lv = S.route.level || S.data.levels[0]?.id;
  const lvName = S.data.levels.find((l) => l.id === lv)?.name || lv;
  view.innerHTML = `
    <div class="toolbar">${S.data.levels.map((l) => `<button data-lv="${esc(l.id)}" aria-pressed="${l.id === lv}">${esc(l.name)}</button>`).join("")}</div>
    <div class="vh"><b>Mặt bằng ${esc(lvName)}</b><span class="grow"></span>
      <button id="pl-fit">Vừa khung</button><button id="pl-3d">3D</button><button id="pl-next">Đo tiếp</button></div>
    <div class="drawing" id="pl-box"></div>${legend()}
    <p><small>Chạm phòng để xem mặt bằng phòng và cấu kiện bên trong; chạm cấu kiện để mở. Hai ngón để phóng, dời.
      Hình vẽ theo khối bao và đường bao đa giác của hồ sơ, đúng tỷ lệ.</small></p>`;
  const z = mountDrawing($("#pl-box"), planSvg(S.data, lv, { statusOf, focus: S.route.focus }), (id) => {
    const el = S.els[id];
    go(el.type === "room" ? { view: "room", id } : { view: "element", id });
  });
  view.querySelectorAll("[data-lv]").forEach((b) => (b.onclick = () => { S.route = { view: "plan", level: b.dataset.lv }; render(); }));
  $("#pl-fit").onclick = () => z.reset();
  $("#pl-3d").onclick = () => go({ view: "v3d", level: lv });
  $("#pl-next").onclick = () => nextDim({ level: lv });
}

function viewRoom(view) {
  const room = S.els[S.route.id];
  if (!room) return back();
  const entry = projectTree(S.data).levels.flatMap((l) => l.rooms).find((r) => r.room.id === room.id);
  const kids = entry ? entry.children : [];
  const only = new Set([room.id, ...kids.map((k) => k.id)]);
  const s = elStatus(room);
  view.innerHTML = `
    <div class="el-head"><div class="level-title">${esc(room.name)}</div>
      <p><small>${esc(room.id)} · ${esc(S.data.levels.find((l) => l.id === room.level)?.name || "")} · ${kids.length} cấu kiện trong phòng</small></p></div>
    <div class="vh"><b>Mặt bằng phòng</b><span class="grow"></span><button id="rm-fit">Vừa khung</button><button id="rm-3d">Xem trên 3D</button></div>
    <div class="drawing short" id="rm-box"></div>
    <div class="pad" style="margin-top:10px"><button id="rm-next" class="primary" style="width:100%">Đo tiếp trong phòng</button></div>
    <h2>Kích thước của phòng</h2>
    <div class="list"><button class="cell nav" data-el="${esc(room.id)}"><span class="bar ${s.cls}"></span>
      <span class="lbl">${esc(room.name)}<small>Cạnh, đường chéo, chiều cao thông thủy · ${esc(S.templates[room.template]?.label || "")}</small></span>
      <span class="val">${s.m}/${s.n}</span></button></div>
    <h2>Cấu kiện trong phòng (${kids.length})</h2>
    <div class="list">${kids.map((e) => { const k = elStatus(e); return `<button class="cell nav" data-el="${esc(e.id)}"><span class="bar ${k.cls}"></span>
      <span class="lbl">${esc(e.name)}<small>${esc(e.id)} · ${esc(TYPE_LABEL[e.type] || e.type)}</small></span><span class="val">${k.m}/${k.n}</span></button>`; }).join("")
      || `<div class="cell"><span class="lbl muted">Chưa gán cấu kiện nào vào phòng này.</span></div>`}</div>`;
  const z = mountDrawing($("#rm-box"), planSvg(S.data, room.level, { statusOf, focus: room.id, only, labels: false }), (id) => go({ view: "element", id }));
  $("#rm-fit").onclick = () => z.reset();
  $("#rm-3d").onclick = () => go({ view: "v3d", level: room.level, highlight: room.id, pick: room.id });
  $("#rm-next").onclick = () => nextDim({ room: room.id });
  view.querySelectorAll(".list [data-el]").forEach((b) => (b.onclick = () => go({ view: "element", id: b.dataset.el })));
}

function damagePins(viewId) {
  const pins = [];
  for (const e of S.data.elements) for (const d of e.damages || []) if (d.pin?.view === viewId) pins.push({ ...d.pin, id: d.id, el: e.id, severity: d.severity });
  return pins;
}

function viewElev(view) {
  const views = elevationViews(S.data);
  const v = views.find((x) => x.id === S.route.id) || views[0];
  const pinFor = S.route.pin ? (S.els[S.route.focus]?.damages || []).find((d) => d.id === S.route.pin) : null;
  view.innerHTML = `
    <div class="toolbar">${views.map((x) => `<button data-ev="${esc(x.id)}" aria-pressed="${x.id === v.id}">${esc(x.name)}</button>`).join("")}</div>
    ${pinFor ? `<div class="banner warn" style="margin:0 0 8px"><span>Chạm vào vị trí của hư hỏng <b>${esc(pinFor.id)}</b> trên mặt đứng để ghim.</span>
      <button id="ev-cancel">Hủy</button></div>` : ""}
    <div class="vh"><b>${esc(v.name)}</b><span class="grow"></span><button id="ev-fit">Vừa khung</button></div>
    <div class="drawing" id="ev-box"></div>${legend()}
    <p><small>Màu theo trạng thái đo của cấu kiện, kể cả kích thước đã nhập ở mặt bằng hay trang cấu kiện.
      Kích thước đã đo vẽ nét liền; nét đứt có dấu ~ là ước lượng. Dấu ! là hư hỏng đã ghim.</small></p>`;
  const { svg, frame } = elevationSvg(S.data, v, { statusOf, focus: S.route.focus, pins: damagePins(v.id) });
  const box = $("#ev-box");
  if (pinFor && frame) { // chế độ ghim: bắt chạm trước khi hình mở cấu kiện
    box.addEventListener("click", async (e) => {
      e.stopPropagation();
      const svgEl = box.querySelector("svg");
      const pt = svgEl.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svgEl.getScreenCTM().inverse());
      pinFor.pin = { view: v.id, x: Math.round(p.x + frame.H0), y: Math.round(frame.Z1 - p.y) };
      await save();
      toast(`Đã ghim ${pinFor.id} lên ${v.name}`);
      S.route = { view: "elev", id: v.id, focus: S.route.focus };
      render();
    }, true);
  }
  const z = mountDrawing(box, svg, (id, e) => {
    const pin = e.target.closest("[data-damage]");
    go({ view: "element", id, tab: pin ? "dmg" : undefined });
  });
  if (pinFor) $("#ev-cancel").onclick = () => { S.route = { view: "elev", id: v.id, focus: S.route.focus }; render(); };
  view.querySelectorAll("[data-ev]").forEach((b) => (b.onclick = () => { S.route = { view: "elev", id: b.dataset.ev, focus: S.route.focus, pin: S.route.pin }; render(); }));
  $("#ev-fit").onclick = () => z.reset();
}

// ------------------------------------------------------------------ màn hình: vật liệu, hồ sơ ảnh

function viewMaterials(view) {
  const els = S.data.elements.filter((e) => e.material);
  view.innerHTML = `<h2>Vật liệu theo cấu kiện (${els.length})</h2>
    <div class="list">${els.map((e) => {
      const m = e.material, filled = (m.specs || []).filter((x) => x.value).length;
      const ph = S.files.filter((f) => f.element_id === e.id && f.category === "vat_lieu").length;
      return `<button class="cell nav" data-el="${esc(e.id)}"><span class="bar ${filled ? "s-all" : "s-none"}"></span>
        <span class="lbl">${esc(m.name || "Chưa ghi tên vật liệu")}<small>${esc(e.name)} · ${filled}/${(m.specs || []).length} quy cách · ${ph} ảnh</small></span></button>`;
    }).join("") || `<div class="cell"><span class="lbl muted">Chưa có cấu kiện nào khai mục vật liệu. Mở cấu kiện, thẻ Vật liệu để thêm.</span></div>`}</div>`;
  view.querySelectorAll("[data-el]").forEach((b) => (b.onclick = () => go({ view: "element", id: b.dataset.el, tab: "mat" })));
}

function viewPhotos(view) {
  const cat = S.route.cat || null;
  const catOf = (f) => (f.kind === "sketch_png" ? "phac_thao" : f.category || "hien_trang");
  const files = S.files.filter((f) => (f.kind === "photo" || f.kind === "sketch_png") && (!cat || catOf(f) === cat));
  const groups = new Map();
  for (const f of files) (groups.get(f.element_id) || groups.set(f.element_id, []).get(f.element_id)).push(f);
  view.innerHTML = `<div class="toolbar"><button data-cat="" aria-pressed="${!cat}">Tất cả</button>
      ${Object.entries(PHOTO_CAT).map(([k, t]) => `<button data-cat="${k}" aria-pressed="${k === cat}">${t}</button>`).join("")}</div>
    ${[...groups.entries()].map(([id, fs]) => `<h2>${esc(S.els[id]?.name || id || "Chưa gán cấu kiện")} <small>(${fs.length})</small></h2>
      <div class="pgrid">${fs.map((f) => `<button class="ph" data-fid="${f.id}"><img alt="" src="${thumbUrl(f)}"><small>${esc(PHOTO_CAT[catOf(f)])}${f.caption ? " · " + esc(f.caption) : ""}</small></button>`).join("")}</div>`).join("")
      || `<p><small>Chưa có ảnh trong mục này.</small></p>`}`;
  view.querySelectorAll("[data-cat]").forEach((b) => (b.onclick = () => { S.route = { view: "photos", cat: b.dataset.cat || null }; render(); }));
  view.querySelectorAll("[data-fid]").forEach((b) => (b.onclick = () => {
    const f = files.find((x) => String(x.id) === b.dataset.fid);
    const same = groups.get(f.element_id);
    openPhotos(same, same.indexOf(f));
  }));
}

// ------------------------------------------------------------------ hàng kích thước, kiểm khép

function valueText(d) {
  const u = UNIT[unit(d)] ?? "";
  if (num(d.measured)) return `${fmt(d.measured)} ${u}`;
  if (num(d.estimated)) return `~${fmt(d.estimated)} ${u}`;
  return "chưa có";
}

function dimRow(d) {
  const sc = { done: "s-all", large_dev: "s-bad", hidden: "s-hidden" }[d.status] || "s-none";
  return `<button class="dimrow st-${d.status}" data-dim="${esc(d.dim_id)}">
    <span class="bar ${sc}"></span><span class="pri ${d.priority}">${d.priority}</span>
    <span class="lbl">${esc(d.label)}<small>${esc(d.dim_id)} · ${STATUS[d.status]}${d.photos?.length ? ` · ${d.photos.length} ảnh` : ""}</small></span>
    <span class="val">${valueText(d)}</span></button>`;
}

function constraintsFor(ids) {
  const set = new Set(ids);
  const cs = S.data.constraints.filter((c) => constraintDimsIn(c, S.data).some((i) => set.has(i)));
  const res = Object.fromEntries(evaluate(S.data, true).map((r) => [r.id, r]));
  return cs.map((c) => res[c.id]);
}

function resCard(r) {
  const state = r.ok === null ? `<span class="muted">chưa đủ số đo</span>` : r.ok ? `<span class="tag-ok">ĐẠT</span>` : `<span class="tag-bad">VƯỢT</span>`;
  return `<div class="card cell-block res ${r.ok === null ? "" : r.ok ? "ok" : "bad"}">
    <div class="head"><span>${esc(r.label)}</span>${state}</div>
    ${r.ok === null ? `<small>${r.missing.length ? "Còn thiếu: " + r.missing.map((i) => esc(S.dims[i]?.label || i)).join(", ") : esc(r.detail || "")}</small>`
      : `<div>Sai số khép <b>${fmt(r.deviation)}</b> mm, cho phép ±${fmt(r.allowed)}</div><small>${esc(r.detail)}</small>`}</div>`;
}

// ------------------------------------------------------------------ phác thảo

function sketchFor(el, opts) {
  openSketch({ ...opts, title: esc(opts.title || el.name), onSave: (r) => saveSketch(el, r, opts) });
}

async function saveSketch(el, { png, strokes }, opts = {}) {
  const n = S.files.filter((f) => f.element_id === el.id && f.kind === "sketch_png").length + 1;
  const stem = `sketches/${el.id}__phac-thao__${String(n).padStart(2, "0")}`;
  const t = localISO();
  for (const rec of [
    { kind: "sketch_png", name: stem + ".png", blob: png },
    { kind: "sketch_strokes", name: stem + ".json", blob: new Blob([JSON.stringify({ ...strokes, created_at: t })], { type: "application/json" }) },
  ]) {
    Object.assign(rec, { code: S.data.project.code, element_id: el.id, dim_id: null, taken_at: t, category: "phac_thao",
      caption: opts.caption || "", base: opts.baseName || null });
    rec.id = await db.addFile(rec);
    S.files.push(rec);
  }
  await save();
  toast(`Đã lưu phác thảo ${n}`);
  render();
}

// ------------------------------------------------------------------ ảnh

function thumbUrl(f) {
  if (!S.thumbs.has(f.id)) S.thumbs.set(f.id, URL.createObjectURL(f.blob));
  return S.thumbs.get(f.id);
}

function openPhotos(files, idx) {
  openViewer([...files], Math.max(0, idx), {
    label: (f) => `${S.els[f.element_id]?.name || ""}${f.dim_id ? " · " + (S.dims[f.dim_id]?.label || f.dim_id) : ""} · ${f.taken_at?.slice(0, 16).replace("T", " ") || ""}`,
    onEdit: async (f, patch) => { Object.assign(f, patch); await db.putFile(f); await save(); },
    onDelete: async (f) => {
      await db.deleteFile(f.id);
      S.files = S.files.filter((x) => x.id !== f.id);
      for (const d of S.data.dimensions) if (d.photos?.includes(f.name)) d.photos = d.photos.filter((x) => x !== f.name);
      for (const e of S.data.elements) {
        if (e.material?.photos) e.material.photos = e.material.photos.filter((x) => x !== f.name);
        if (e.notes?.photos) e.notes.photos = e.notes.photos.filter((x) => x !== f.name);
        for (const d of e.damages || []) if (d.photos) d.photos = d.photos.filter((x) => x !== f.name);
      }
      await save();
      setTimeout(render, 0);
    },
    onSketch: async (f) => { // vẽ ghi chú thẳng lên ảnh hiện trường
      const el = S.els[f.element_id];
      if (el) sketchFor(el, { image: f.blob, title: `${el.name} — trên ảnh`, baseName: f.name, caption: `Phác thảo trên ảnh ${f.name.split("/").pop()}` });
    },
  });
}

/**
 * Chụp hoặc chọn ảnh. opts: { elementId, dimId, category, multiple, damageId, after }.
 * Ảnh tiết diện: hỏi độ dài thước tham chiếu để chặng hiệu chỉnh dựng profile.
 */
function takePhoto(o) {
  const input = $("#file-photo");
  input.multiple = !!o.multiple;
  if (o.multiple) input.removeAttribute("capture"); else input.setAttribute("capture", "environment");
  input.onchange = async () => {
    const list = [...input.files];
    input.value = "";
    if (!list.length) return;
    let ref = null;
    if (o.category === "tiet_dien") {
      const v = parseFloat(String(prompt("Độ dài thước (vật chuẩn) đặt trong ảnh, mm. Bỏ trống nếu không có:") || "").replace(",", "."));
      ref = Number.isFinite(v) ? v : null;
    }
    const cat = o.category || "hien_trang";
    for (const f of list) {
      const blob = await shrink(f, 2560, 0.85).catch(() => f);
      const stem = `${o.elementId}__${o.dimId || cat.replace("_", "-")}__`;
      const n = S.files.filter((x) => x.name.startsWith("photos/" + stem)).length + 1;
      const name = `photos/${stem}${String(n).padStart(2, "0")}.jpg`;
      const rec = { code: S.data.project.code, kind: "photo", name, element_id: o.elementId, dim_id: o.dimId || null, blob, taken_at: localISO(),
        category: cat, caption: "", damage_id: o.damageId || null, scale_ref_mm: ref };
      rec.id = await db.addFile(rec);
      S.files.push(rec);
      if (o.dimId) (S.dims[o.dimId].photos ||= []).push(name);
    }
    await save();
    toast(list.length > 1 ? `Đã lưu ${list.length} ảnh` : "Đã lưu ảnh");
    if (o.after) o.after(); else render();
  };
  input.click();
}

/** Thu nhỏ ảnh về cạnh dài tối đa `max` px, JPEG. Giữ đúng chiều xoay (createImageBitmap theo EXIF). */
async function shrink(file, max, q) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/jpeg", q));
}

// ------------------------------------------------------------------ ô nhập số

function openSheet(dimId) {
  const d = S.dims[dimId];
  if (!d) return;
  if (d.datum) return toast("Giá trị quy ước của hệ quy chiếu, không cần đo");
  const el = S.els[d.element_id];
  const u = UNIT[unit(d)] ?? "";
  const readings = d.readings?.length ? [...d.readings] : num(d.measured) ? [d.measured] : [];
  let method = d.method || (d.category === "diagonal" ? "diagonal" : unit(d) === "count" ? "tape" : "laser");
  const sheet = $("#sheet");
  const est = num(d.estimated) ? `${fmt(d.estimated)}${num(d.tolerance) && !num(d.measured) ? " ±" + fmt(d.tolerance) : ""} ${u} (${CONFIDENCE[d.confidence]})` : "chưa có";
  sheet.innerHTML = `<div class="grab"></div>
    <div class="row"><div class="grow"><b style="font-size:1.15em">${esc(d.label)}</b>
      <small class="muted" style="display:block">${esc(el?.name || d.element_id)} · ${esc(d.dim_id)} · <span class="pri ${d.priority}">${d.priority}</span></small></div>
      <button class="icon" id="sh-close" aria-label="Đóng">✕</button></div>
    <div class="card"><b>Mốc đo:</b> ${esc(d.ref)}<br><b>Ước lượng:</b> ${esc(est)}
      ${d.estimate_source ? `<br><small class="muted">${esc(d.estimate_source)}</small>` : ""}</div>
    <div class="grid3" id="sh-reads">${[0, 1, 2].map((i) => `<label><small>Lần đo ${i + 1}${u ? " (" + u + ")" : ""}</small>
      <input class="big" inputmode="${unit(d) === "count" ? "numeric" : "decimal"}" enterkeyhint="done" autocomplete="off" data-i="${i}" value="${readings[i] ?? ""}"></label>`).join("")}</div>
    <div class="row" style="margin-top:8px"><span class="grow">Giá trị đo: <b id="sh-mean" style="font-size:1.3em">—</b> ${u}</span>
      <label class="row" style="gap:6px"><small>Sai số ±</small><input id="sh-tol" inputmode="decimal" style="width:90px" value="${num(d.measured) && num(d.tolerance) ? d.tolerance : ""}" placeholder="${S.data.settings.default_tolerance[method] ?? ""}"></label></div>
    <div class="methods" style="margin-top:8px">${Object.entries(METHODS).map(([k, v]) => `<button data-m="${k}" aria-pressed="${k === method}">${v}</button>`).join("")}</div>
    <div id="sh-live" style="margin-top:10px"></div>
    <label><small>Ghi chú</small><textarea id="sh-note" rows="2">${esc(d.note || "")}</textarea></label>
    <div class="thumbs" id="sh-thumbs" style="margin-top:8px"></div>
    <div class="grid2" style="margin-top:10px">
      <button id="sh-photo">Chụp ảnh vị trí đo</button>
      <button id="sh-hidden" ${d.status === "hidden" ? 'aria-pressed="true"' : ""}>Không tiếp cận được</button>
    </div>
    <div class="grid2" style="margin-top:10px">
      <button id="sh-clear" class="danger">Xóa số đo</button>
      <button id="sh-save" class="primary">Lưu</button>
    </div>
    <div class="grid2"><button id="sh-next" style="grid-column: span 2">Lưu và đo tiếp</button></div>`;
  const thumbs = () => {
    const box = $("#sh-thumbs");
    const fs = S.files.filter((f) => f.dim_id === d.dim_id && f.kind === "photo");
    box.innerHTML = fs.map((f) => `<img src="${thumbUrl(f)}" data-fid="${f.id}" alt="">`).join("");
    box.querySelectorAll("img").forEach((img) => (img.onclick = () => openPhotos(fs, fs.findIndex((x) => String(x.id) === img.dataset.fid))));
  };
  thumbs();
  $("#sheet-backdrop").hidden = false;
  sheet.hidden = false;
  history.pushState({ sheet: 1 }, "");

  const inputs = [...sheet.querySelectorAll("#sh-reads input")];
  const parse = (s) => { const v = parseFloat(String(s).replace(",", ".").replace(/\s/g, "")); return Number.isFinite(v) ? v : null; };
  const current = () => {
    const vals = inputs.map((i) => parse(i.value)).filter((v) => v !== null);
    if (!vals.length) return { vals, mean: null };
    let mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    mean = unit(d) === "count" ? Math.round(mean) : Math.round(mean * 10) / 10;
    return { vals, mean };
  };
  const tolNow = () => parse($("#sh-tol").value) ?? S.data.settings.default_tolerance[method];

  const live = () => {
    const { vals, mean } = current();
    $("#sh-mean").textContent = mean === null ? "—" : fmt1(mean);
    const box = $("#sh-live");
    if (mean === null) { box.innerHTML = ""; return; }
    const msgs = [];
    const spreadV = vals.length > 1 ? Math.max(...vals) - Math.min(...vals) : 0;
    if (spreadV > 2 * tolNow()) msgs.push(["bad", `Các lần đo chênh ${fmt(spreadV)} ${u}, quá 2 lần sai số: đo thêm một lần.`]);
    const trial = { ...d, measured: mean, method, tolerance: tolNow(), status: "done" };
    const diff = largeDeviation(trial, S.data);
    if (diff !== null) msgs.push(["bad", `Chênh ${diff > 0 ? "+" : ""}${fmt(diff)} mm so với ước lượng. Kiểm lại mốc đo; đúng thì vẫn lưu, sẽ đánh dấu "Sai lệch lớn".`]);
    const data2 = { ...S.data, dimensions: S.data.dimensions.map((x) => (x.dim_id === d.dim_id ? trial : x)) };
    const touched = S.data.constraints.filter((c) => constraintDimsIn(c, S.data).includes(d.dim_id)).map((c) => c.id);
    for (const r of evaluate(data2, true).filter((r) => touched.includes(r.id))) {
      if (r.ok === false) msgs.push(["bad", `<b>${esc(r.label)}:</b> sai số khép ${fmt(r.deviation)} mm, cho phép ±${fmt(r.allowed)}. ${esc(r.detail)}`]);
      else if (r.ok) msgs.push(["ok", `<b>${esc(r.label)}:</b> khép, sai số ${fmt(r.deviation)} mm (±${fmt(r.allowed)}).`]);
    }
    box.innerHTML = msgs.map(([k, t]) => `<div class="live ${k}" style="margin-top:6px">${t}</div>`).join("");
  };
  inputs.forEach((i) => i.addEventListener("input", live));
  $("#sh-tol").addEventListener("input", live);
  sheet.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => {
    method = b.dataset.m;
    sheet.querySelectorAll("[data-m]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    $("#sh-tol").placeholder = S.data.settings.default_tolerance[method] ?? "";
    live();
  }));
  live();
  if (!readings.length) setTimeout(() => inputs[0].focus(), 250);

  $("#sh-close").onclick = closeSheet;
  $("#sh-photo").onclick = () => takePhoto({ elementId: d.element_id, dimId: d.dim_id, category: "hien_trang", after: thumbs });
  const commit = async () => {
    const { vals, mean } = current();
    d.note = $("#sh-note").value.trim();
    if (mean === null) {
      if (d.status === "hidden") { await save(); return true; }
      toast("Chưa có số đo");
      return false;
    }
    Object.assign(d, { readings: vals, measured: mean, method, tolerance: tolNow(), measured_at: localISO() });
    d.status = largeDeviation(d, S.data) !== null ? "large_dev" : "done";
    await save();
    return true;
  };
  $("#sh-save").onclick = async () => {
    if (!(await commit())) return;
    closeSheet();
    render();
    const bad = evaluate(S.data, true).filter((r) => r.ok === false && constraintDimsIn(S.data.constraints.find((c) => c.id === r.id), S.data).includes(d.dim_id));
    toast(bad.length ? `Đã lưu — ${bad.length} ràng buộc VƯỢT sai số khép` : d.status === "large_dev" ? "Đã lưu — sai lệch lớn" : "Đã lưu");
  };
  $("#sh-next").onclick = async () => {
    if (!(await commit())) return;
    closeSheet();
    render();
    setTimeout(() => nextDim({ element: d.element_id }), 50);
  };
  $("#sh-hidden").onclick = async () => {
    Object.assign(d, { status: "hidden", measured: null, readings: [], method: null, measured_at: null, note: $("#sh-note").value.trim() });
    if (d._est_tol !== undefined) d.tolerance = d._est_tol;
    if (!d.note) d.note = "Không tiếp cận được";
    await save(); closeSheet(); render(); toast("Đã đánh dấu không tiếp cận được");
  };
  $("#sh-clear").onclick = async () => {
    if (num(d.measured) && !confirm("Xóa số đo của kích thước này?")) return;
    Object.assign(d, { status: "todo", measured: null, readings: [], method: null, measured_at: null });
    if (d._est_tol !== undefined) d.tolerance = d._est_tol;
    await save(); closeSheet(); render(); toast("Đã xóa số đo");
  };
  // Giữ sai số của ước lượng để trả lại khi xóa số đo.
  if (!num(d.measured) && d._est_tol === undefined) d._est_tol = d.tolerance ?? null;
}

/** Số có một chữ số thập phân, dấu chấm hàng nghìn, dấu phẩy thập phân: 3.812,5 */
function fmt1(v) {
  const [i, f] = Math.abs(v).toFixed(1).split(".");
  return (v < 0 ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (f !== "0" ? "," + f : "");
}

function closeSheet() {
  $("#sheet").hidden = true;
  $("#sheet-backdrop").hidden = true;
  if (history.state?.sheet) history.back();
}

function localISO(t = new Date()) {
  const off = -t.getTimezoneOffset(), sign = off >= 0 ? "+" : "-";
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}` +
    `${sign}${p(off / 60)}:${p(off % 60)}`;
}

// ------------------------------------------------------------------ màn hình: kiểm tra sai số khép

function viewCheck(view) {
  const only = S.route.estimates ? false : true;
  const res = evaluate(S.data, only);
  const order = (r) => (r.ok === false ? 0 : r.ok ? 2 : 1);
  res.sort((a, b) => order(a) - order(b));
  const bad = res.filter((r) => r.ok === false).length, ok = res.filter((r) => r.ok).length;
  const devs = largeDeviations(S.data);
  view.innerHTML = `
    <div class="toolbar"><button data-mode="m" aria-pressed="${only}">Chỉ số đo</button>
      <button data-mode="e" aria-pressed="${!only}">Số đo + ước lượng</button></div>
    <p><small><b class="tag-bad">${bad} VƯỢT</b> · <b class="tag-ok">${ok} ĐẠT</b> · ${res.length - bad - ok} chưa đủ số</small></p>
    <h2>Ràng buộc hình học (${res.length})</h2>
    <div class="list">${res.map(resCard).join("")}</div>
    <h2>Sai lệch lớn so với ước lượng (${devs.length})</h2>
    <div class="dims">${devs.map((x) => dimRow(S.dims[x.dim_id])).join("") || `<p class="muted">Không có.</p>`}</div>`;
  view.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { S.route.estimates = b.dataset.mode === "e"; render(); }));
  view.querySelectorAll("[data-dim]").forEach((b) => (b.onclick = () => openSheet(b.dataset.dim)));
}

// ------------------------------------------------------------------ màn hình: tiến độ

function viewProgress(view) {
  const pr = progress(S.data);
  const todoP1 = S.data.dimensions.filter((d) => d.priority === "P1" && !d.datum && !MEASURED_STATUS.includes(d.status));
  const dmg = S.data.elements.reduce((n, e) => n + (e.damages || []).length, 0);
  const mats = S.data.elements.filter((e) => e.material?.name).length;
  view.innerHTML = `<h2>Tiến độ theo mức ưu tiên</h2><div class="list">${Object.entries(pr).map(([k, v]) => `<div class="card">
      <div class="row"><span class="pri ${k}">${k}</span><span class="grow">${v.hidden ? `<small>${v.hidden} không tiếp cận được</small>` : ""}</span>
        <span class="count">${v.measured}/${v.total} · ${v.pct}%</span></div>
      <div class="prog" aria-hidden="true"><i class="m" style="width:${v.total ? (100 * v.measured) / v.total : 0}%"></i>
      <i class="h" style="width:${v.total ? (100 * v.hidden) / v.total : 0}%"></i></div></div>`).join("")}</div>
    <h2>Hồ sơ kèm theo</h2><div class="list">
      <div class="cell"><span class="lbl">Ảnh, phác thảo</span><span class="val">${countFiles()}</span></div>
      <div class="cell"><span class="lbl">Vật liệu đã ghi</span><span class="val">${mats}</span></div>
      <div class="cell"><span class="lbl">Hư hỏng đã ghi nhận</span><span class="val">${dmg}</span></div></div>
    <div class="pad" style="margin-top:12px"><button id="pg-next" class="primary" style="width:100%">Đo tiếp kích thước ưu tiên</button></div>
    <h2>P1 chưa đo (${todoP1.length})</h2>
    <div class="dims">${todoP1.map((d) => dimRow(d)).join("") || `<p class="muted">Đã đo hết P1.</p>`}</div>`;
  view.querySelectorAll("[data-dim]").forEach((b) => (b.onclick = () => openSheet(b.dataset.dim)));
  $("#pg-next").onclick = () => nextDim();
}

// ------------------------------------------------------------------ màn hình: xuất

function viewExport(view) {
  const p = S.project;
  const since = p.exported_at ? `Lần xuất gần nhất: ${new Date(p.exported_at).toLocaleString("vi-VN")}` : "Chưa xuất lần nào.";
  view.innerHTML = `
    <h2>Dữ liệu khảo sát</h2>
    <div class="list">
      <div class="cell"><span class="lbl">${p.dirty ? `${p.changes} thay đổi chưa xuất` : "Không có thay đổi mới"}<small>${since}</small></span></div>
      <div class="cell"><span class="lbl">Tệp đính kèm</span><span class="val">${countFiles()}</span></div>
      <div class="cell"><span class="lbl">Hồ sơ nguồn</span><span class="val">${esc(p.source_file || "")}</span></div>
    </div>
    <div style="margin-top:18px"><button class="primary" id="btn-zip" style="width:100%">Xuất hồ sơ khảo sát (ZIP)</button></div>
    <p><small>Gói gồm hồ sơ <b>v${p.base_version + 1}_measured.json</b>, <b>check.json</b>, mục lục <b>index.html</b> (mở trên máy tính)
      và các thư mục ảnh xếp theo cây Trình duyệt dự án: tầng → phòng → cấu kiện → hiện trạng, tiết diện, vật liệu, hư hỏng, phác thảo.
      Chọn "Lưu vào Tệp" hoặc AirDrop về máy tính. Dữ liệu vẫn còn trong app sau khi xuất.</small></p>
    <h2>Công trình</h2>
    <div class="list"><button class="cell nav" id="btn-home"><span class="lbl">Danh sách công trình trên máy</span></button>
      <button class="cell" id="btn-load2"><span class="lbl">Nạp hồ sơ khảo sát (JSON)…</span></button></div>
    <h2></h2>
    <div class="list"><button class="cell danger" id="btn-del"><span class="lbl">Xóa ${esc(p.code)} khỏi máy</span></button></div>`;
  $("#btn-zip").onclick = exportZip;
  $("#btn-home").onclick = () => go({ view: "home" });
  $("#btn-load2").onclick = () => $("#file-json").click();
  $("#btn-del").onclick = async () => {
    const warn = p.dirty ? "\n\nCÓ SỐ ĐO CHƯA XUẤT — sẽ mất hẳn." : "";
    if (!confirm(`Xóa ${p.code} cùng ${countFiles()} khỏi máy này? Không hoàn tác được.${warn}`)) return;
    await db.deleteProject(p.code);
    localStorage.removeItem("last-project");
    S.project = S.data = null;
    S.history = [];
    S.route = { view: "home" };
    render();
  };
}

function countFiles() {
  const ph = S.files.filter((f) => f.kind === "photo").length, sk = S.files.filter((f) => f.kind === "sketch_png").length;
  return `${ph} ảnh, ${sk} phác thảo`;
}

// ------------------------------------------------------------------ gói xuất theo cây Trình duyệt dự án

/** Tên thư mục không dấu, an toàn cho Windows: "Phòng khách" -> "Phong-khach". */
export function slug(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "khac";
}

const CAT_DIR = { hien_trang: "hien-trang", tiet_dien: "tiet-dien", vat_lieu: "vat-lieu", hu_hong: "hu-hong", chi_tiet: "chi-tiet", phac_thao: "phac-thao" };

/** Thư mục của từng cấu kiện trong gói: NN_Tang/<phong>/<cau-kien>/ ; cấu kiện chung của tầng vào _Chung. */
function elementFolders(data) {
  const map = {};
  const tree = projectTree(data);
  tree.levels.forEach(({ lv, rooms, loose }, i) => {
    const L = `${String(i + 1).padStart(2, "0")}_${slug(lv.name)}`;
    for (const { room, children } of rooms) {
      const R = `${L}/${room.id}_${slug(room.name)}`;
      map[room.id] = R;
      for (const c of children) map[c.id] = `${R}/${c.id}_${slug(c.name)}`;
    }
    for (const e of loose) map[e.id] = e.type === "building" ? `00_Tong-the/${e.id}_${slug(e.name)}` : `${L}/_Chung/${e.id}_${slug(e.name)}`;
  });
  return map;
}

function buildExport() {
  const base = S.project.base_version;
  const n = base + 1;
  const data = JSON.parse(JSON.stringify(S.data, (k, v) => (k === "_est_tol" ? undefined : v)));
  const pr = progress(data);
  data.version = { n, stage: "measured" };
  data.history = (data.history || []).filter((h) => !(h.n === n && h.stage === "measured" && String(h.by).startsWith("phieu-do")));
  data.history.push({ n, stage: "measured", date: localISO(), by: `phieu-do ${APP_VERSION}`,
    summary: `Đo hiện trường: P1 ${pr.P1.measured}/${pr.P1.total}, P2 ${pr.P2.measured}/${pr.P2.total}, P3 ${pr.P3.measured}/${pr.P3.total}; ${countFiles()}` });
  // đường dẫn trong gói: theo cây Trình duyệt dự án
  const folders = elementFolders(data);
  const path = {};
  for (const f of S.files) {
    const cat = f.kind === "photo" ? (f.category || "hien_trang") : "phac_thao";
    const dir = (folders[f.element_id] || "_Khac") + "/" + CAT_DIR[cat];
    path[f.name] = `${dir}/${f.name.split("/").pop()}`;
  }
  const re = (arr) => (arr || []).map((x) => path[x] || x);
  for (const d of data.dimensions) if (d.photos) d.photos = re(d.photos);
  for (const e of data.elements) {
    if (e.material) e.material.photos = re(S.files.filter((f) => f.element_id === e.id && f.category === "vat_lieu").map((f) => f.name));
    if (e.notes) e.notes.photos = re(e.notes.photos);
    for (const dm of e.damages || []) dm.photos = re(S.files.filter((f) => f.damage_id === dm.id).map((f) => f.name));
  }
  data.attachments = S.files.map((f) => {
    const a = { file: path[f.name], kind: f.kind, taken_at: f.taken_at, category: f.kind === "photo" ? (f.category || "hien_trang") : "phac_thao" };
    if (f.element_id) a.element_id = f.element_id;
    if (f.dim_id) a.dim_id = f.dim_id;
    if (f.damage_id) a.damage_id = f.damage_id;
    if (num(f.scale_ref_mm)) a.scale_ref_mm = f.scale_ref_mm;
    if (f.caption) a.caption = f.caption;
    return a;
  });
  return { n, data, path };
}

/** Mục lục ảnh mở trên máy tính: cây tầng → phòng → cấu kiện, ảnh thu nhỏ, vật liệu, hư hỏng. */
function indexHtml(data, n) {
  const byEl = new Map();
  for (const a of data.attachments) (byEl.get(a.element_id) || byEl.set(a.element_id, []).get(a.element_id)).push(a);
  const tree = projectTree(data);
  const block = (e) => {
    const atts = byEl.get(e.id) || [];
    const m = e.material, dm = e.damages || [];
    if (!atts.length && !m?.name && !dm.length && !e.notes?.text) return "";
    return `<section><h4>${esc(e.name)} <small>${esc(e.id)}</small></h4>
      ${e.notes?.text ? `<p>${esc(e.notes.text)}</p>` : ""}
      ${m?.name ? `<table><tr><th colspan="2">Vật liệu: ${esc(m.name)}</th></tr>${(m.specs || []).map((x) => `<tr><td>${esc(x.label)}</td><td>${esc(x.value)}</td></tr>`).join("")}</table>` : ""}
      ${dm.length ? `<table><tr><th>Hư hỏng</th><th>Mức độ</th><th>Vị trí</th><th>Kích thước</th><th>Mô tả</th></tr>${dm.map((x) =>
        `<tr><td>${esc(x.id)} ${esc(DAMAGE[x.type] || x.type)}</td><td>${esc(SEVERITY[x.severity])}</td><td>${esc(x.location)}</td><td>${esc(x.size)}</td><td>${esc(x.note)}</td></tr>`).join("")}</table>` : ""}
      <div class="g">${atts.filter((a) => a.kind !== "sketch_strokes").map((a) => `<a href="${encodeURI(a.file)}"><img src="${encodeURI(a.file)}" loading="lazy">
        <span>${esc(PHOTO_CAT[a.category] || "")}${a.caption ? " · " + esc(a.caption) : ""}</span></a>`).join("")}</div></section>`;
  };
  let body = "";
  const bld = data.elements.find((e) => e.type === "building");
  if (bld) body += block(bld);
  for (const { lv, rooms, loose } of tree.levels) {
    body += `<h2>${esc(lv.name)}</h2>`;
    for (const { room, children } of rooms) body += `<h3>${esc(room.name)}</h3>` + block(room) + children.map(block).join("");
    const lo = loose.filter((e) => e.type !== "building").map(block).join("");
    if (lo) body += `<h3>Cấu kiện chung của tầng</h3>${lo}`;
  }
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(data.project.code)} v${n} — hồ sơ ảnh khảo sát</title>
<style>body{font:15px/1.4 -apple-system,"Segoe UI",sans-serif;margin:24px;max-width:1100px}h2{border-bottom:1px solid #ccc;padding-bottom:4px;margin-top:32px}
h4{margin:18px 0 6px}small{color:#777;font-weight:400}.g{display:flex;flex-wrap:wrap;gap:8px}.g a{width:180px;font-size:12px;color:#333;text-decoration:none}
.g img{width:180px;height:135px;object-fit:cover;display:block;background:#eee}table{border-collapse:collapse;margin:6px 0;font-size:13px}
td,th{border:1px solid #ddd;padding:3px 8px;text-align:left}th{background:#f4f4f4}</style></head><body>
<h1>${esc(data.project.name)} <small>${esc(data.project.code)} · hồ sơ đo v${n}</small></h1>
<p>Mục lục ảnh, phác thảo, vật liệu và hư hỏng theo cây Trình duyệt dự án. Số đo đầy đủ trong <code>v${n}_measured.json</code>.</p>${body}</body></html>`;
}

async function exportZip() {
  const { n, data, path } = buildExport();
  const check = { app: APP_VERSION, created_at: localISO(), constraints: evaluate(data, true), large_deviations: largeDeviations(data), progress: progress(data) };
  const files = [
    { name: `v${n}_measured.json`, data: JSON.stringify(data, null, 1) },
    { name: "check.json", data: JSON.stringify(check, null, 1) },
    { name: "index.html", data: indexHtml(data, n) },
    ...S.files.map((f) => ({ name: path[f.name], data: f.blob })),
  ];
  const zip = await makeZip(files);
  const stamp = localISO().slice(0, 16).replace(/[-:T]/g, "");
  const name = `${data.project.code}_v${n}_measured_${stamp}.zip`;
  const file = new File([zip], name, { type: "application/zip" });
  let shared = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); shared = true; }
    catch (e) { if (e.name === "AbortError") return toast("Đã hủy xuất"); }
  }
  if (!shared) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(zip);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  Object.assign(S.project, { exported_at: new Date().toISOString(), dirty: false, changes: 0 });
  await db.putProject(S.project);
  clearBanner("remind");
  toast(`Đã xuất ${name} (${(zip.size / 1048576).toFixed(1)} MB)`);
  render();
}

// ------------------------------------------------------------------ nhắc xuất, thông báo, cập nhật app

function checkReminder() {
  if (!S.project?.dirty) return clearBanner("remind");
  const mins = S.data.settings.export_reminder_min || 30;
  const from = new Date(S.project.exported_at || S.project.loaded_at).getTime();
  const passed = Math.floor((Date.now() - from) / 60000);
  if (passed >= mins) banner("remind", "warn", `Đã ${passed} phút chưa xuất, ${S.project.changes} thay đổi.`, "Xuất ZIP", exportZip);
}

function banner(id, kind, text, action, fn) {
  let b = document.getElementById("bn-" + id);
  if (!b) {
    b = document.createElement("div");
    b.id = "bn-" + id;
    $("#banners").appendChild(b);
  }
  b.className = `banner ${kind}`;
  b.innerHTML = `<span>${text}</span>${action ? `<button>${action}</button>` : ""}<button class="icon" aria-label="Ẩn">✕</button>`;
  const [act, close] = b.querySelectorAll("button").length === 2 ? b.querySelectorAll("button") : [null, b.querySelector("button")];
  if (act) act.onclick = fn;
  close.onclick = () => b.remove();
}

function clearBanner(id) {
  document.getElementById("bn-" + id)?.remove();
}

let toastTimer;
function toast(t) {
  const el = $("#toast");
  el.textContent = t;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const ask = (w) => banner("update", "info", "Có bản app mới.", "Cập nhật", () => w.postMessage("skip-waiting"));
    if (reg.waiting) ask(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w?.addEventListener("statechange", () => w.state === "installed" && navigator.serviceWorker.controller && ask(w));
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

// Cho kiểm thử tự động: nạp hồ sơ, xem gói xuất.
window.__phieuDo = { importJSON, state: S, buildExport, exportIndex: () => { const r = buildExport(); return indexHtml(r.data, r.n); } };

start();
