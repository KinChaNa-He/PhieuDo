// Phiếu đo hiện trường. Một công trình = một file JSON nạp vào (theo shared/survey_schema.json);
// app không chứa dữ liệu công trình nào. Lưu ở IndexedDB, xuất ZIP mang về.

import * as db from "./db.js";
import { makeZip } from "./zip.js";
import { draw } from "./draw2d.js";
import { openSketch } from "./sketch.js";
import {
  STATUS, METHODS, CONFIDENCE, MEASURED_STATUS, num, unit, tolerance, evaluate, largeDeviation,
  largeDeviations, progress, constraintDims, fmt,
} from "./survey.js";

const APP_VERSION = "20261216-c4ff09ea";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const UNIT = { mm: "mm", mm_per_m: "mm/m", deg: "°", count: "" };

const S = { project: null, data: null, dims: {}, els: {}, templates: {}, route: { view: "home" }, history: [], files: [] };

// ------------------------------------------------------------------ khởi động

async function start() {
  const prefs = JSON.parse(localStorage.getItem("prefs") || "{}"); // chỉ lưu tùy chọn giao diện
  applyTheme(prefs.theme || "auto");
  document.documentElement.dataset.size = prefs.size || "normal";
  // Safari vẫn phóng cả trang khi chụm hai ngón dù viewport khóa; chỉ khung 3D và phác thảo được nhận cử chỉ này.
  for (const ev of ["gesturestart", "gesturechange"]) {
    document.addEventListener(ev, (e) => { if (!e.target.closest?.("#v3d-box, .sk-stage, .zoomable")) e.preventDefault(); }, { passive: false });
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((JSON.parse(localStorage.getItem("prefs") || "{}").theme || "auto") === "auto" && S.route.view === "v3d") render();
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

/** auto: theo máy; light / dark: ghi đè. */
function applyTheme(t) {
  if (t === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
}

function savePrefs(p) {
  const prefs = { ...JSON.parse(localStorage.getItem("prefs") || "{}"), ...p };
  localStorage.setItem("prefs", JSON.stringify(prefs));
}

function bind() {
  $("#nav").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-go]");
    if (b) go({ view: b.dataset.go }, true);
  });
  $("#btn-back").addEventListener("click", back);
  $("#btn-theme").addEventListener("click", () => {
    const t = isDark() ? "light" : "dark"; // nút nhanh: đổi sang chế độ ngược lại; về "Theo máy" ở màn công trình
    applyTheme(t);
    savePrefs({ theme: t });
    if (S.route.view === "v3d" || S.route.view === "home") render();
  });
  $("#file-json").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) await importJSON(await f.text(), f.name);
  });
  $("#sheet-backdrop").addEventListener("click", closeSheet);
  window.addEventListener("popstate", () => { if (!$("#sheet").hidden) closeSheet(); });
}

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
  index();
  localStorage.setItem("last-project", code);
  S.history = [];
  go({ view: "tree" });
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
  S.route = S.history.pop() || { view: S.data ? "tree" : "home" };
  render();
}

function render() {
  const v = S.route.view;
  const hasProject = !!S.data;
  $("#nav").hidden = !hasProject || v === "home";
  $("#btn-back").hidden = !(v === "element" || v === "home" && hasProject);
  for (const b of $("#nav").querySelectorAll("button")) b.classList.toggle("on", b.dataset.go === v);
  $("#subtitle").textContent = hasProject ? `${S.data.project.code} · ${S.data.project.name}` : "Chưa nạp công trình";
  if (S.v3d && v !== "v3d") { S.v3d.dispose(); S.v3d = null; } // giải phóng WebGL khi rời màn 3D
  const view = $("#view");
  ({ home: viewHome, tree: viewTree, v3d: view3D, element: viewElement, check: viewCheck, progress: viewProgress,
    export: viewExport }[v] || viewHome)(view);
}

// ------------------------------------------------------------------ màn hình: công trình

async function viewHome(view) {
  const list = await db.listProjects();
  const st = S.storage || {};
  const theme = JSON.parse(localStorage.getItem("prefs") || "{}").theme || "auto";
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

// ------------------------------------------------------------------ màn hình: cây cấu kiện

function elementDims(el) {
  const ids = new Set(Object.values(el.params || {}));
  S.data.dimensions.forEach((d) => d.element_id === el.id && ids.add(d.dim_id));
  return [...ids].map((i) => S.dims[i]).filter((d) => d && !d.datum);
}

function elStatus(el) {
  const ds = S.data.dimensions.filter((d) => d.element_id === el.id && !d.datum);
  const m = ds.filter((d) => MEASURED_STATUS.includes(d.status)).length;
  const cls = ds.some((d) => d.status === "large_dev") ? "s-bad" : !ds.length ? "s-none" : m === ds.length ? "s-all"
    : ds.some((d) => d.status === "hidden") && m === 0 ? "s-hidden" : m ? "s-part" : "s-none";
  return { m, n: ds.length, cls };
}

function viewTree(view) {
  const q = (S.route.q || "").toLowerCase();
  const match = (el) => !q || `${el.id} ${el.name}`.toLowerCase().includes(q);
  const open = S.openZones || (S.openZones = new Set());
  let html = `<input type="search" id="q" placeholder="Tìm cấu kiện: tên hoặc mã" value="${esc(S.route.q || "")}">`;
  for (const lv of S.data.levels) {
    const zones = S.data.zones.filter((z) => z.level === lv.id);
    const blocks = zones.map((z) => {
      const els = S.data.elements.filter((e) => e.zone === z.id && match(e));
      if (!els.length) return "";
      const done = els.reduce((s, e) => s + elStatus(e).m, 0), all = els.reduce((s, e) => s + elStatus(e).n, 0);
      return `<details class="zone" data-zone="${esc(z.id)}" ${open.has(z.id) || q ? "open" : ""}>
        <summary><span class="grow">${esc(z.name)}</span><span class="count">${done}/${all}</span></summary>
        ${els.map((e) => {
          const s = elStatus(e);
          return `<button class="el" data-el="${esc(e.id)}"><span class="bar ${s.cls}"></span>
            <span class="name">${esc(e.name)}<small>${esc(e.id)} · ${esc(S.templates[e.template]?.label || e.type)}</small></span>
            <span class="count">${s.m}/${s.n}</span></button>`;
        }).join("")}</details>`;
    }).join("");
    if (blocks.trim()) html += `<div class="level-title">${esc(lv.name)}</div>${blocks}`;
  }
  view.innerHTML = html;
  const qi = $("#q");
  qi.oninput = () => { S.route.q = qi.value; const pos = qi.selectionStart; viewTree(view); const n = $("#q"); n.focus(); n.setSelectionRange(pos, pos); };
  view.querySelectorAll("details.zone").forEach((d) => d.addEventListener("toggle", () => {
    if (d.open) open.add(d.dataset.zone); else open.delete(d.dataset.zone);
  }));
  view.querySelectorAll("[data-el]").forEach((b) => (b.onclick = () => go({ view: "element", id: b.dataset.el })));
}

// ------------------------------------------------------------------ màn hình: một cấu kiện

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
  const cs = S.data.constraints.filter((c) => constraintDims(c).some((i) => set.has(i)));
  const res = Object.fromEntries(evaluate(S.data, true).map((r) => [r.id, r]));
  return cs.map((c) => res[c.id]);
}

function resCard(r) {
  const state = r.ok === null ? `<span class="muted">chưa đủ số đo</span>` : r.ok ? `<span class="tag-ok">ĐẠT</span>` : `<span class="tag-bad">VƯỢT</span>`;
  return `<div class="card cell-block res ${r.ok === null ? "" : r.ok ? "ok" : "bad"}">
    <div class="head"><span>${esc(r.label)}</span>${state}</div>
    ${r.ok === null ? `<small>Còn thiếu: ${r.missing.map((i) => esc(S.dims[i]?.label || i)).join(", ")}</small>`
      : `<div>Lệch <b>${fmt(r.deviation)}</b> mm, cho phép ±${fmt(r.allowed)}</div><small>${esc(r.detail)}</small>`}</div>`;
}

function viewElement(view) {
  const el = S.els[S.route.id];
  if (!el) return back();
  const dims = elementDims(el);
  const { svg, placed } = draw(el, S.dims);
  const rest = dims.filter((d) => !placed.has(d.dim_id));
  const photos = S.files.filter((f) => f.element_id === el.id && !f.dim_id && f.kind === "photo");
  const sketches = S.files.filter((f) => f.element_id === el.id && f.kind === "sketch_png");
  const s = elStatus(el);
  view.innerHTML = `
    <div class="el-head"><div class="level-title">${esc(el.name)}</div>
      <p><small>${esc(el.id)} · ${esc(S.templates[el.template]?.label || el.type)} · đã đo ${s.m}/${s.n}</small></p></div>
    <div class="el-layout"><div class="left">
      ${svg ? `<div class="figure">${svg}</div>
        <p><small>Chạm vào số trên hình để nhập. Sơ đồ không theo tỷ lệ; số có dấu ~ là ước lượng.</small></p>`
        : `<p><small>Loại "${esc(S.templates[el.template]?.label || el.template)}" chưa có hình mẫu; nhập theo danh sách.</small></p>`}
      ${el.note ? `<p><small>${esc(el.note)}</small></p>` : ""}
      <div class="list" style="margin-top:14px">
        <button class="cell nav" id="btn-sketch"><span class="lbl">Phác thảo trên hình</span></button>
        <button class="cell nav" id="btn-3d"><span class="lbl">Xem vị trí trên mô hình 3D</span></button>
        <button class="cell nav" id="btn-el-photo"><span class="lbl">Chụp ảnh cấu kiện</span><span class="val">${photos.length}</span></button>
      </div>
      ${sketches.length ? `<h2>Phác thảo (${sketches.length})</h2><div class="thumbs" id="el-sketches"></div>` : ""}
      ${photos.length ? `<h2>Ảnh cấu kiện (${photos.length})</h2><div class="thumbs" id="el-thumbs"></div>` : ""}
    </div><div class="right">
      ${rest.length && svg ? `<h2>Kích thước ngoài hình</h2><div class="dims">${rest.map(dimRow).join("")}</div>` : ""}
      <h2>Tất cả kích thước (${dims.length})</h2><div class="dims">${dims.map(dimRow).join("")}</div>
      <h2>Kiểm tra khép</h2><div class="list">${constraintsFor(dims.map((d) => d.dim_id)).map(resCard).join("")
        || `<div class="cell"><span class="lbl muted">Không có ràng buộc.</span></div>`}</div>
    </div></div>`;
  view.querySelectorAll("[data-dim]").forEach((b) => {
    b.addEventListener("click", () => openSheet(b.dataset.dim));
    b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && openSheet(b.dataset.dim));
  });
  $("#btn-el-photo").onclick = () => takePhoto(el.id, null);
  $("#btn-3d").onclick = () => go({ view: "v3d", pick: el.id, level: el.level });
  $("#btn-sketch").onclick = () => openSketch({ svg, title: esc(el.name), templateId: el.template, onSave: (r) => saveSketch(el, r) });
  showThumbs($("#el-thumbs"), photos);
  showThumbs($("#el-sketches"), sketches);
}

async function saveSketch(el, { png, strokes }) {
  const n = S.files.filter((f) => f.element_id === el.id && f.kind === "sketch_png").length + 1;
  const stem = `sketches/${el.id}__${String(n).padStart(2, "0")}`;
  const t = localISO();
  for (const rec of [
    { kind: "sketch_png", name: stem + ".png", blob: png },
    { kind: "sketch_strokes", name: stem + ".json", blob: new Blob([JSON.stringify({ ...strokes, created_at: t })], { type: "application/json" }) },
  ]) {
    Object.assign(rec, { code: S.data.project.code, element_id: el.id, dim_id: null, taken_at: t });
    rec.id = await db.addFile(rec);
    S.files.push(rec);
  }
  await save();
  toast(`Đã lưu ghi chú ${stem.slice(9)}`);
  render();
}

function showThumbs(box, files) {
  if (!box) return;
  for (const f of files) {
    const img = document.createElement("img");
    const url = URL.createObjectURL(f.blob);
    img.src = url;
    img.alt = f.name;
    img.onclick = () => viewImage(f);
    box.appendChild(img);
  }
}

/** Xem ảnh hoặc ghi chú to toàn màn; chạm để đóng. */
function viewImage(f) {
  const ov = document.createElement("div");
  ov.className = "viewer";
  const url = URL.createObjectURL(f.blob);
  ov.innerHTML = `<img src="${url}" alt="${esc(f.name)}">`;
  ov.onclick = () => { URL.revokeObjectURL(url); ov.remove(); };
  document.body.appendChild(ov);
}

// ------------------------------------------------------------------ màn hình: 3D

async function view3D(view) {
  const st = S.v3dState || (S.v3dState = { level: null, containers: true });
  if (S.route.level !== undefined) { st.level = S.route.level; delete S.route.level; }
  view.innerHTML = `
    <div class="toolbar">
      <button data-lv="" aria-pressed="${!st.level}">Tất cả</button>
      ${S.data.levels.map((l) => `<button data-lv="${esc(l.id)}" aria-pressed="${st.level === l.id}">${esc(l.name)}</button>`).join("")}
      <button id="v3-box" aria-pressed="${st.containers}">Khối bao</button>
    </div>
    <div id="v3d-box"><p class="muted" style="padding:12px">Đang nạp 3D…</p></div>
    <div class="legend">${[["s-none", "Chưa đo"], ["s-part", "Đang đo"], ["s-all", "Đủ"], ["s-bad", "Sai lệch lớn"], ["s-hidden", "Bị che"]]
      .map(([k, t]) => `<span><i class="lg-${k}"></i>${t}</span>`).join("")}</div>
    <div id="v3d-info"><p><small>Kéo để xoay, hai ngón để phóng và dời. Chạm một khối để chọn.
      Khối mờ là tổng thể và phòng; tắt "Khối bao" để chạm các cấu kiện bên trong.</small></p></div>`;
  let mod;
  try {
    mod = await import("./view3d.js");
  } catch (e) {
    $("#v3d-box").innerHTML = `<p style="padding:12px">Không nạp được thư viện 3D: ${esc(e.message)}</p>`;
    return;
  }
  if (S.route.view !== "v3d" || !document.getElementById("v3d-box")) return; // đã rời màn này trong lúc nạp
  view.querySelectorAll(".legend i").forEach((i) => (i.style.background = mod.COLORS[i.className.slice(3)]));
  const box = $("#v3d-box");
  box.innerHTML = "";
  if (S.v3d) S.v3d.dispose();
  S.v3d = mod.mount(box, S.data, {
    statusOf: (id) => elStatus(S.els[id]).cls,
    dark: isDark(),
    onPick: (id) => info(id),
  });
  S.v3d.filter(st);
  const info = (id) => {
    S.route.pick = id;
    const el = S.els[id];
    const card = $("#v3d-info");
    if (!el) { card.innerHTML = ""; return; }
    const s = elStatus(el);
    card.innerHTML = `<div class="list"><button class="cell nav" id="v3-open"><span class="bar ${s.cls}"></span>
      <span class="lbl">${esc(el.name)}<small>${esc(el.id)} · ${esc(S.templates[el.template]?.label || el.type)} · đã đo ${s.m}/${s.n}</small></span>
      <span class="val">Mở</span></button></div>`;
    $("#v3-open").onclick = () => go({ view: "element", id });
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
    <div class="grid3" id="sh-reads">${[0, 1, 2].map((i) => `<label><small>Đo ${i + 1}${u ? " (" + u + ")" : ""}</small>
      <input class="big" inputmode="${unit(d) === "count" ? "numeric" : "decimal"}" enterkeyhint="done" autocomplete="off" data-i="${i}" value="${readings[i] ?? ""}"></label>`).join("")}</div>
    <div class="row" style="margin-top:8px"><span class="grow">Kết quả: <b id="sh-mean" style="font-size:1.3em">—</b> ${u}</span>
      <label class="row" style="gap:6px"><small>Sai số ±</small><input id="sh-tol" inputmode="decimal" style="width:90px" value="${num(d.measured) && num(d.tolerance) ? d.tolerance : ""}" placeholder="${S.data.settings.default_tolerance[method] ?? ""}"></label></div>
    <div class="methods" style="margin-top:8px">${Object.entries(METHODS).map(([k, v]) => `<button data-m="${k}" aria-pressed="${k === method}">${v}</button>`).join("")}</div>
    <div id="sh-live" style="margin-top:10px"></div>
    <label><small>Ghi chú</small><textarea id="sh-note" rows="2">${esc(d.note || "")}</textarea></label>
    <div class="thumbs" id="sh-thumbs" style="margin-top:8px"></div>
    <div class="grid2" style="margin-top:10px">
      <button id="sh-photo">Chụp ảnh</button>
      <button id="sh-hidden" ${d.status === "hidden" ? 'aria-pressed="true"' : ""}>Bị che</button>
    </div>
    <div class="grid2" style="margin-top:10px">
      <button id="sh-clear" class="danger">Xóa số đo</button>
      <button id="sh-save" class="primary">Lưu</button>
    </div>`;
  showThumbs($("#sh-thumbs"), S.files.filter((f) => f.dim_id === d.dim_id && f.kind === "photo"));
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
    const touched = S.data.constraints.filter((c) => constraintDims(c).includes(d.dim_id)).map((c) => c.id);
    for (const r of evaluate(data2, true).filter((r) => touched.includes(r.id))) {
      if (r.ok === false) msgs.push(["bad", `<b>${esc(r.label)}:</b> lệch ${fmt(r.deviation)} mm, cho phép ±${fmt(r.allowed)}. ${esc(r.detail)}`]);
      else if (r.ok) msgs.push(["ok", `<b>${esc(r.label)}:</b> khép, lệch ${fmt(r.deviation)} mm (±${fmt(r.allowed)}).`]);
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
  $("#sh-photo").onclick = () => takePhoto(d.element_id, d.dim_id, () => {
    const box = $("#sh-thumbs");
    box.innerHTML = "";
    showThumbs(box, S.files.filter((f) => f.dim_id === d.dim_id && f.kind === "photo"));
  });
  $("#sh-save").onclick = async () => {
    const { vals, mean } = current();
    d.note = $("#sh-note").value.trim();
    if (mean === null) {
      if (d.status === "hidden") { await save(); closeSheet(); render(); return; }
      return toast("Chưa có số đo");
    }
    Object.assign(d, { readings: vals, measured: mean, method, tolerance: tolNow(), measured_at: localISO() });
    d.status = largeDeviation(d, S.data) !== null ? "large_dev" : "done";
    await save();
    closeSheet();
    render();
    const bad = evaluate(S.data, true).filter((r) => r.ok === false && constraintDims(S.data.constraints.find((c) => c.id === r.id)).includes(d.dim_id));
    toast(bad.length ? `Đã lưu — ${bad.length} ràng buộc VƯỢT` : d.status === "large_dev" ? "Đã lưu — sai lệch lớn" : "Đã lưu");
  };
  $("#sh-hidden").onclick = async () => {
    Object.assign(d, { status: "hidden", measured: null, readings: [], method: null, measured_at: null, note: $("#sh-note").value.trim() });
    if (d._est_tol !== undefined) d.tolerance = d._est_tol;
    if (!d.note) d.note = "Bị che";
    await save(); closeSheet(); render(); toast("Đã đánh dấu bị che");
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

// ------------------------------------------------------------------ ảnh

function takePhoto(elementId, dimId, after) {
  const input = $("#file-photo");
  input.onchange = async () => {
    const f = input.files[0];
    input.value = "";
    if (!f) return;
    const blob = await shrink(f, 2560, 0.85).catch(() => f);
    const stem = `${elementId}__${dimId || "chung"}__`;
    const n = S.files.filter((x) => x.name.startsWith("photos/" + stem)).length + 1;
    const name = `photos/${stem}${String(n).padStart(2, "0")}.jpg`;
    const rec = { code: S.data.project.code, kind: "photo", name, element_id: elementId, dim_id: dimId, blob, taken_at: localISO() };
    rec.id = await db.addFile(rec);
    S.files.push(rec);
    if (dimId) (S.dims[dimId].photos ||= []).push(name);
    await save();
    toast(`Đã lưu ảnh ${name.slice(7)}`);
    if (after) after(); else render();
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

// ------------------------------------------------------------------ màn hình: kiểm khép

function viewCheck(view) {
  const only = S.route.estimates ? false : true;
  const res = evaluate(S.data, only);
  const order = (r) => (r.ok === false ? 0 : r.ok ? 2 : 1);
  res.sort((a, b) => order(a) - order(b));
  const bad = res.filter((r) => r.ok === false).length, ok = res.filter((r) => r.ok).length;
  const devs = largeDeviations(S.data);
  view.innerHTML = `
    <div class="toolbar"><button data-mode="m" aria-pressed="${only}">Chỉ số đo</button>
      <button data-mode="e" aria-pressed="${!only}">Đo + ước lượng</button></div>
    <p><small><b class="tag-bad">${bad} VƯỢT</b> · <b class="tag-ok">${ok} ĐẠT</b> · ${res.length - bad - ok} chưa đủ số</small></p>
    <h2>Ràng buộc (${res.length})</h2>
    <div class="list">${res.map(resCard).join("")}</div>
    <h2>Chênh lớn so với ước lượng (${devs.length})</h2>
    <div class="dims">${devs.map((x) => dimRow(S.dims[x.dim_id])).join("") || `<p class="muted">Không có.</p>`}</div>`;
  view.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { S.route.estimates = b.dataset.mode === "e"; render(); }));
  view.querySelectorAll("[data-dim]").forEach((b) => (b.onclick = () => openSheet(b.dataset.dim)));
}

// ------------------------------------------------------------------ màn hình: tiến độ

function viewProgress(view) {
  const pr = progress(S.data);
  const todoP1 = S.data.dimensions.filter((d) => d.priority === "P1" && !d.datum && !MEASURED_STATUS.includes(d.status));
  view.innerHTML = `<h2>Tiến độ theo mức ưu tiên</h2><div class="list">${Object.entries(pr).map(([k, v]) => `<div class="card">
      <div class="row"><span class="pri ${k}">${k}</span><span class="grow">${v.hidden ? `<small>${v.hidden} bị che</small>` : ""}</span>
        <span class="count">${v.measured}/${v.total} · ${v.pct}%</span></div>
      <div class="prog" aria-hidden="true"><i class="m" style="width:${v.total ? (100 * v.measured) / v.total : 0}%"></i>
      <i class="h" style="width:${v.total ? (100 * v.hidden) / v.total : 0}%"></i></div></div>`).join("")}</div>
    <h2>P1 chưa đo (${todoP1.length})</h2>
    <div class="dims">${todoP1.map((d) => dimRow(d)).join("") || `<p class="muted">Đã đo hết P1.</p>`}</div>`;
  view.querySelectorAll("[data-dim]").forEach((b) => (b.onclick = () => openSheet(b.dataset.dim)));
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
    <div style="margin-top:18px"><button class="primary" id="btn-zip" style="width:100%">Xuất gói ZIP</button></div>
    <p><small>Gói gồm hồ sơ <b>v${p.base_version + 1}_measured.json</b>, ảnh trong <b>photos/</b>,
      phác thảo trong <b>sketches/</b> (PNG + nét vẽ JSON) và <b>check.json</b>.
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
  return `${ph} ảnh, ${sk} ghi chú vẽ tay`;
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
  data.attachments = S.files.map((f) => {
    const a = { file: f.name, kind: f.kind, taken_at: f.taken_at };
    if (f.element_id) a.element_id = f.element_id;
    if (f.dim_id) a.dim_id = f.dim_id;
    return a;
  });
  return { n, data };
}

async function exportZip() {
  const { n, data } = buildExport();
  const check = { app: APP_VERSION, created_at: localISO(), constraints: evaluate(data, true), large_deviations: largeDeviations(data), progress: progress(data) };
  const files = [
    { name: `v${n}_measured.json`, data: JSON.stringify(data, null, 1) },
    { name: "check.json", data: JSON.stringify(check, null, 1) },
    ...S.files.map((f) => ({ name: f.name, data: f.blob })),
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

// Cho kiểm thử tự động: nạp hồ sơ từ chuỗi JSON.
window.__phieuDo = { importJSON, state: S, buildExport };

start();
