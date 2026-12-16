// Trình duyệt dự án (Project Browser), tổ chức theo cách của Revit: hình chiếu 3D, mặt bằng theo tầng
// (tầng -> phòng -> cấu kiện trong phòng), mặt đứng, cấu kiện theo loại, vật liệu, hồ sơ ảnh.
// Mỗi dòng có ô màu trạng thái đo và số "đã đo/tổng". Chạm mũi tên để mở nhánh, chạm tên để mở hình chiếu.

import { elevationViews, roomOf } from "./views2d.js";

export const TYPE_LABEL = {
  building: "Tổng thể công trình", room: "Phòng / không gian", wall: "Tường", column: "Cột", beam: "Dầm", slab: "Sàn",
  stair: "Cầu thang", door: "Cửa đi", window: "Cửa sổ", balcony: "Ban công, lô gia", molding: "Phào chỉ, gờ chỉ",
  roof: "Mái", truss: "Vì kèo", foundation: "Nền, móng", other: "Cấu kiện khác",
};
export const PHOTO_CAT = {
  hien_trang: "Hiện trạng tổng quát", tiet_dien: "Tiết diện, profile", vat_lieu: "Vật liệu", hu_hong: "Hư hỏng, xuống cấp",
  chi_tiet: "Chi tiết cấu tạo", phac_thao: "Phác thảo hiện trường",
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Cây cấu kiện: { levels: [{lv, rooms: [{room, children}], loose: [els]}] } — dùng chung cho Trình duyệt và gói xuất. */
export function projectTree(data) {
  const rooms = data.elements.filter((e) => e.type === "room");
  const byRoom = new Map(rooms.map((r) => [r.id, []]));
  const loose = new Map(data.levels.map((l) => [l.id, []]));
  for (const e of data.elements) {
    if (e.type === "room") continue;
    const r = e.type === "building" ? null : roomOf(e, data, rooms);
    if (r && byRoom.has(r)) byRoom.get(r).push(e);
    else (loose.get(e.level) || loose.set(e.level, []).get(e.level)).push(e);
  }
  return {
    levels: data.levels.map((lv) => ({
      lv,
      rooms: rooms.filter((r) => r.level === lv.id).map((room) => ({ room, children: byRoom.get(room.id) })),
      loose: loose.get(lv.id) || [],
    })),
  };
}

export function renderBrowser(box, C) {
  const { S, elStatus } = C;
  if (!S.data) { box.innerHTML = ""; return; }
  const open = S.pbOpen;
  const r = S.route;
  const q = (S.pbQuery || "").trim().toLowerCase();
  const cur = (kind, id) => (r.view === kind && (id === undefined || r.id === id || r.level === id) ? " cur" : "");

  const sum = (els) => els.reduce((a, e) => { const s = elStatus(e); a.m += s.m; a.n += s.n; return a; }, { m: 0, n: 0 });
  const sq = (els) => { // trạng thái gộp của một nhóm
    const t = sum(els);
    return !t.n ? "s-none" : t.m === t.n ? "s-all" : els.some((e) => elStatus(e).cls === "s-bad") ? "s-bad" : t.m ? "s-part" : "s-none";
  };
  const node = (key, depth, label, { go, cls = "s-none", count = "", kids = "", curCls = "", icon = "" } = {}) => {
    const isOpen = open.has(key) || !!q;
    return `<div class="pb-node${isOpen ? " open" : ""}" style="--d:${depth}">
      <div class="pb-row${curCls}">${kids ? `<button class="tw" data-tg="${esc(key)}" aria-label="Mở nhánh" aria-expanded="${isOpen}">›</button>` : `<span class="tw-sp"></span>`}
        <button class="lk" ${go ? `data-go='${esc(JSON.stringify(go))}'` : `data-tg="${esc(key)}"`}>
          ${icon}<span class="bar ${cls}"></span><span class="nm">${label}</span><span class="count">${count}</span></button></div>
      ${kids && isOpen ? `<div class="pb-kids">${kids}</div>` : ""}</div>`;
  };
  const elNode = (e, depth, kids = "") => {
    const s = elStatus(e);
    return node("el:" + e.id, depth, esc(e.name), { go: { view: "element", id: e.id }, cls: s.cls, count: s.n ? `${s.m}/${s.n}` : "",
      curCls: cur("element", e.id), kids });
  };

  let html = `<div class="pb-head"><b>Trình duyệt dự án</b><small>${esc(S.data.project.code)} · ${esc(S.data.project.name)}</small>
    <input type="search" id="pb-q" placeholder="Tìm cấu kiện: tên hoặc mã" value="${esc(S.pbQuery || "")}"></div>`;

  if (q) {
    const hits = S.data.elements.filter((e) => `${e.id} ${e.name}`.toLowerCase().includes(q));
    html += `<div class="pb-tree">${hits.map((e) => elNode(e, 0)).join("") || `<p class="pad"><small>Không có cấu kiện khớp.</small></p>`}</div>`;
    box.innerHTML = html;
    return bind(box, C);
  }

  const tree = projectTree(S.data);
  const all = S.data.elements;
  let t = node("3d", 0, "Mô hình 3D", { go: { view: "v3d" }, cls: sq(all), count: (({ m, n }) => `${m}/${n}`)(sum(all)), curCls: cur("v3d") });

  // Mặt bằng
  const plans = tree.levels.map(({ lv, rooms, loose }) => {
    const els = all.filter((e) => e.level === lv.id && e.type !== "building");
    const roomRows = rooms.map(({ room, children }) => {
      const s = elStatus(room), grp = [room, ...children], tot = sum(grp);
      return node("room:" + room.id, 2, esc(room.name), { go: { view: "room", id: room.id }, cls: sq(grp), count: `${tot.m}/${tot.n}`,
        curCls: cur("room", room.id) + (s.n === 0 ? "" : ""),
        kids: [elNode(room, 3), ...children.map((c) => elNode(c, 3))].join("") });
    }).join("");
    const looseRows = loose.filter((e) => e.type !== "building").length
      ? node("loose:" + lv.id, 2, "Cấu kiện chung của tầng", { cls: sq(loose), count: (({ m, n }) => `${m}/${n}`)(sum(loose)),
        kids: loose.filter((e) => e.type !== "building").map((e) => elNode(e, 3)).join("") }) : "";
    const tot = sum(els);
    return node("lv:" + lv.id, 1, esc(lv.name), { go: { view: "plan", level: lv.id }, cls: sq(els), count: `${tot.m}/${tot.n}`,
      curCls: r.view === "plan" && r.level === lv.id ? " cur" : "", kids: roomRows + looseRows });
  }).join("");
  t += node("plans", 0, "Mặt bằng", { kids: plans });

  // Mặt đứng
  t += node("elevs", 0, "Mặt đứng", { kids: elevationViews(S.data).map((v) =>
    node("ev:" + v.id, 1, esc(v.name), { go: { view: "elev", id: v.id }, curCls: cur("elev", v.id) })).join("") });

  // Cấu kiện theo loại
  const types = [...new Set(all.map((e) => e.type))];
  t += node("types", 0, "Cấu kiện theo loại", { kids: types.map((ty) => {
    const els = all.filter((e) => e.type === ty), tot = sum(els);
    return node("ty:" + ty, 1, esc(TYPE_LABEL[ty] || ty), { cls: sq(els), count: `${tot.m}/${tot.n}`, kids: els.map((e) => elNode(e, 2)).join("") });
  }).join("") });

  // Vật liệu
  const mats = all.filter((e) => e.material);
  t += node("mats", 0, "Vật liệu", { go: { view: "materials" }, count: mats.length ? String(mats.length) : "", curCls: cur("materials"),
    kids: mats.map((e) => node("mat:" + e.id, 1, `${esc(e.material.name || "Chưa ghi tên")}<small>${esc(e.name)}</small>`,
      { go: { view: "element", id: e.id, tab: "mat" }, cls: (e.material.specs || []).some((x) => x.value) ? "s-all" : "s-none" })).join("") });

  // Hồ sơ ảnh
  const photos = S.files.filter((f) => f.kind === "photo" || f.kind === "sketch_png");
  const catOf = (f) => f.kind === "sketch_png" ? "phac_thao" : f.category || "hien_trang";
  t += node("photos", 0, "Hồ sơ ảnh", { count: photos.length ? String(photos.length) : "", go: { view: "photos" }, curCls: r.view === "photos" && !r.cat ? " cur" : "",
    kids: Object.entries(PHOTO_CAT).map(([k, v]) => {
      const n = photos.filter((f) => catOf(f) === k).length;
      return node("ph:" + k, 1, v, { go: { view: "photos", cat: k }, count: n ? String(n) : "", curCls: r.view === "photos" && r.cat === k ? " cur" : "" });
    }).join("") });

  // Kiểm tra, xuất
  t += node("qc", 0, "Kiểm tra và xuất hồ sơ", { kids: [
    node("qc:check", 1, "Kiểm tra sai số khép", { go: { view: "check" }, curCls: cur("check") }),
    node("qc:prog", 1, "Tiến độ đo", { go: { view: "progress" }, curCls: cur("progress") }),
    node("qc:exp", 1, "Xuất hồ sơ khảo sát", { go: { view: "export" }, curCls: cur("export") }),
  ].join("") });

  html += `<div class="pb-tree">${t}</div>`;
  box.innerHTML = html;
  bind(box, C);
}

function bind(box, C) {
  const { S } = C;
  const qi = box.querySelector("#pb-q");
  qi.oninput = () => {
    S.pbQuery = qi.value;
    const pos = qi.selectionStart;
    renderBrowser(box, C);
    const n = box.querySelector("#pb-q");
    n.focus();
    n.setSelectionRange(pos, pos);
  };
  box.querySelectorAll("[data-tg]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.tg;
    if (S.pbOpen.has(k)) S.pbOpen.delete(k); else S.pbOpen.add(k);
    C.savePbOpen();
    renderBrowser(box, C);
  }));
  box.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => {
    C.closeBrowserIfOverlay();
    C.go(JSON.parse(b.dataset.go));
  }));
}
