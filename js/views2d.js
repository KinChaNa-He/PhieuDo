// Hình chiếu 2D vẽ đúng tỷ lệ từ hồ sơ: mặt bằng tầng, mặt bằng phòng, mặt đứng.
// Đơn vị bản vẽ = mm của hệ quy chiếu (X, Y mặt bằng; Z cao độ). Mỗi cấu kiện là một hình mang data-el,
// tô màu theo trạng thái đo (class s-*), để chạm vào mở cấu kiện.
// Phần tử nào có geometry đa giác thì vẽ theo đường bao đã tam giác hóa (số đo, thiếu thì ước lượng).

import { fmt, num, polygonOutline, value } from "./survey.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CONTAINER = new Set(["building", "room"]);
// Thứ tự vẽ mặt bằng: dưới cùng là sàn và phòng, trên cùng là ô cửa và cột
const PLAN_ORDER = { slab: 0, roof: 0, balcony: 1, room: 2, stair: 3, wall: 4, molding: 4, beam: 5, column: 6, door: 7, window: 7 };

/** Đường bao mặt bằng (mm) của cấu kiện: đa giác nếu có geometry dựng được, không thì hình chữ nhật của khối bao. */
export function footprint(el, data) {
  if (el.geometry) {
    const o = polygonOutline(el, data, false, 10);
    if (o.outline) return { pts: o.outline, vertices: o.vertices, poly: true };
  }
  if (!el.box) return null;
  const [x0, y0] = el.box.min, [x1, y1] = el.box.max;
  return { pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], poly: false };
}

function bounds(ptsList, pad) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pts of ptsList) for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!Number.isFinite(x0)) return null;
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/** Thước tỷ lệ: chọn độ dài tròn (0,5 / 1 / 2 / 5 / 10 m) khoảng 1/5 bề rộng hình. */
function scaleBar(x, y, span, k) {
  const target = span / 5;
  const nice = [500, 1000, 2000, 5000, 10000, 20000, 50000].find((v) => v >= target) || 50000;
  const h = 4 * k;
  const segs = [0, 1, 2, 3, 4].map((i) => `<rect x="${x + (i * nice) / 4}" y="${y}" width="${nice / 4}" height="${h}" class="${i % 2 ? "sb-w" : "sb-b"}"/>`).join("");
  return `<g class="scalebar">${segs}<text x="${x}" y="${y + h + 14 * k}" class="ax">0</text>
    <text x="${x + nice}" y="${y + h + 14 * k}" class="ax" text-anchor="end">${nice >= 1000 ? nice / 1000 + " m" : nice + " mm"}</text></g>`;
}

/** Mũi tên chỉ hướng Bắc. northDeg: góc của hướng Bắc so với trục +X, ngược chiều kim đồng hồ (mặt bằng). */
function northArrow(cx, cy, r, northDeg) {
  // trên màn hình trục Y hướng xuống: góc mặt bằng a -> vector (cos a, -sin a)
  const a = ((northDeg ?? 90) * Math.PI) / 180, ux = Math.cos(a), uy = -Math.sin(a), px = -uy, py = ux;
  const tip = [cx + ux * r, cy + uy * r], l = [cx - ux * r * 0.6 + px * r * 0.45, cy - uy * r * 0.6 + py * r * 0.45];
  const rr = [cx - ux * r * 0.6 - px * r * 0.45, cy - uy * r * 0.6 - py * r * 0.45], m = [cx - ux * r * 0.25, cy - uy * r * 0.25];
  return `<g class="north"><circle cx="${cx}" cy="${cy}" r="${r * 1.15}" class="n-ring"/>
    <polygon points="${[tip, l, m].map((p) => p.join(",")).join(" ")}" class="n-fill"/>
    <polygon points="${[tip, rr, m].map((p) => p.join(",")).join(" ")}" class="n-line"/>
    <text x="${cx + ux * r * 1.55}" y="${cy + uy * r * 1.55 + r * 0.28}" text-anchor="middle" class="n-txt">B</text></g>`;
}

function pathOf(pts, tx) {
  return "M" + pts.map((p) => tx(p).map((v) => v.toFixed(1)).join(",")).join("L") + "Z";
}

/** Phần tử thuộc tầng: cùng level, hoặc khối bao cắt qua khoảng cao độ của tầng (cột, cầu thang thông tầng). */
function onLevel(el, levelId) {
  return el.level === levelId;
}

/**
 * Mặt bằng tầng. opts.statusOf(id) -> "s-*"; opts.focus: id phòng để làm nổi; opts.only: Set id giới hạn hình vẽ.
 * Trả về chuỗi SVG.
 */
export function planSvg(data, levelId, { statusOf, focus = null, only = null, labels = true } = {}) {
  const els = data.elements.filter((e) => e.type !== "building" && onLevel(e, levelId) && (!only || only.has(e.id)));
  const items = els.map((e) => ({ e, f: footprint(e, data) })).filter((x) => x.f);
  const bld = data.elements.find((e) => e.type === "building");
  const bf = bld && !only ? footprint(bld, data) : null;
  const b = bounds(items.map((x) => x.f.pts).concat(bf ? [bf.pts] : []), 900);
  if (!b) return `<p class="pad"><small>Tầng này chưa có cấu kiện nào có khối bao.</small></p>`;
  const [x0, y0, x1, y1] = b, W = x1 - x0, H = y1 - y0;
  const tx = ([x, y]) => [x - x0, y1 - y]; // trục Y mặt bằng hướng lên
  const k = Math.max(W, H) / 700; // cỡ chữ, nét theo khổ hình
  items.sort((a, c) => (PLAN_ORDER[a.e.type] ?? 3) - (PLAN_ORDER[c.e.type] ?? 3));
  let body = "";
  if (bf) body += `<path d="${pathOf(bf.pts, tx)}" class="p-bld"/>`;
  for (const { e, f } of items) {
    const st = statusOf ? statusOf(e.id) : "s-none";
    const cls = `pe t-${e.type} ${st}${focus && e.id === focus ? " focus" : ""}${focus && e.id !== focus && e.type === "room" ? " dim-out" : ""}`;
    if (e.type === "column" && e.params?.diameter && !f.poly) {
      const [cx, cy] = tx([(f.pts[0][0] + f.pts[2][0]) / 2, (f.pts[0][1] + f.pts[2][1]) / 2]);
      const r = Math.min(f.pts[2][0] - f.pts[0][0], f.pts[2][1] - f.pts[0][1]) / 2;
      body += `<circle cx="${cx}" cy="${cy}" r="${r}" class="${cls}" data-el="${esc(e.id)}"><title>${esc(e.name)}</title></circle>`;
      continue;
    }
    body += `<path d="${pathOf(f.pts, tx)}" class="${cls}" data-el="${esc(e.id)}"><title>${esc(e.name)}</title></path>`;
    if (e.type === "stair") { // vạch bậc
      const [ax, ay] = tx(f.pts[0]), [bx, by] = tx(f.pts[2]);
      const along = Math.abs(bx - ax) >= Math.abs(by - ay), n = 10;
      for (let i = 1; i < n; i++) {
        body += along ? `<line x1="${ax + ((bx - ax) * i) / n}" y1="${ay}" x2="${ax + ((bx - ax) * i) / n}" y2="${by}" class="p-tread"/>`
          : `<line x1="${ax}" y1="${ay + ((by - ay) * i) / n}" x2="${bx}" y2="${ay + ((by - ay) * i) / n}" class="p-tread"/>`;
      }
    }
    if (f.vertices && (focus === e.id || only)) { // ký hiệu đỉnh đa giác
      for (const [v, p] of Object.entries(f.vertices)) {
        const [vx, vy] = tx(p);
        body += `<circle cx="${vx}" cy="${vy}" r="${3.5 * k}" class="p-vtx"/><text x="${vx + 6 * k}" y="${vy - 6 * k}" class="p-vtxt">${v}</text>`;
      }
    }
  }
  if (labels) {
    for (const { e, f } of items.filter((x) => x.e.type === "room")) {
      const cx = f.pts.reduce((s, p) => s + p[0], 0) / f.pts.length, cy = f.pts.reduce((s, p) => s + p[1], 0) / f.pts.length;
      const [lx, ly] = tx([cx, cy]);
      body += `<text x="${lx}" y="${ly}" class="p-name" text-anchor="middle">${esc(e.name)}</text>`;
    }
  }
  const north = northArrow(W - 46 * k, 46 * k, 24 * k, data.crs?.north_deg);
  const sb = scaleBar(30 * k, H - 40 * k, W, k);
  return `<svg class="v2d plan" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" xmlns="http://www.w3.org/2000/svg"
    style="--k:${k}" preserveAspectRatio="xMidYMid meet">${body}${north}${sb}</svg>`;
}

/** Hướng nhìn của mặt đứng: trục ngang của hình theo trục mặt bằng, và độ sâu (gần người nhìn = nhỏ). */
const SIDES = {
  "-y": { h: ([x]) => x, depth: (b) => b.min[1], near: (bb) => bb.min[1], name: "nhìn từ phía -Y" },
  "+y": { h: ([x]) => -x, depth: (b) => -b.max[1], near: (bb) => -bb.max[1], name: "nhìn từ phía +Y" },
  "-x": { h: ([, y]) => -y, depth: (b) => b.min[0], near: (bb) => bb.min[0], name: "nhìn từ phía -X" },
  "+x": { h: ([, y]) => y, depth: (b) => -b.max[0], near: (bb) => -bb.max[0], name: "nhìn từ phía +X" },
};

export function elevationViews(data) {
  const v = data.views?.elevations;
  if (v?.length) return v;
  return [["-x", "Mặt đứng phía -X"], ["+x", "Mặt đứng phía +X"], ["-y", "Mặt đứng phía -Y"], ["+y", "Mặt đứng phía +Y"]]
    .map(([side, name]) => ({ id: "MD" + side, name, side }));
}

/** Kích thước ngang/đứng của cấu kiện để ghi trên mặt đứng: lấy tham số tên width/length và height. */
function elevDims(el, dims) {
  const p = el.params || {};
  const hk = ["width", "length"].find((k) => p[k] && dims[p[k]]);
  const vk = ["height"].find((k) => p[k] && dims[p[k]]);
  return { h: hk ? dims[p[hk]] : null, v: vk ? dims[p[vk]] : null };
}

function dimText(d) {
  if (num(d.measured)) return fmt(d.measured);
  if (num(d.estimated)) return "~" + fmt(d.estimated);
  return "?";
}

/**
 * Mặt đứng. Vẽ mọi cấu kiện có khối bao theo thứ tự xa -> gần (che khuất kiểu họa sĩ), ô cửa và phào vẽ sau tường.
 * Cấu kiện đã đo (kể cả đo ở mặt bằng) tô màu trạng thái; kích thước đã đo vẽ nét liền, ước lượng nét đứt có "~".
 * opts.pins: [{x, y, id, severity}] toạ độ mm trong hệ hình chiếu (x ngang từ mép trái hình, y = cao độ Z).
 */
export function elevationSvg(data, view, { statusOf, focus = null, pins = [], showDims = true } = {}) {
  const S = SIDES[view.side] || SIDES["-y"];
  const dims = Object.fromEntries(data.dimensions.map((d) => [d.dim_id, d]));
  const listed = view.elements?.length ? new Set(view.elements) : null;
  const items = [];
  for (const e of data.elements) {
    if (!e.box || CONTAINER.has(e.type) || (listed && !listed.has(e.id))) continue;
    const f = footprint(e, data);
    const hs = f.pts.map((p) => S.h(p));
    items.push({ e, h0: Math.min(...hs), h1: Math.max(...hs), z0: e.box.min[2], z1: e.box.max[2], d: S.near(e.box) });
  }
  if (!items.length) return { svg: `<p class="pad"><small>Chưa có cấu kiện nào để chiếu.</small></p>`, frame: null };
  const pad = 1200;
  const H0 = Math.min(...items.map((i) => i.h0)) - pad, H1 = Math.max(...items.map((i) => i.h1)) + pad;
  const Z0 = Math.min(...items.map((i) => i.z0)) - pad, Z1 = Math.max(...items.map((i) => i.z1)) + pad * 0.6;
  const W = H1 - H0, Ht = Z1 - Z0, k = Math.max(W, Ht) / 700;
  const tx = (h, z) => [h - H0, Z1 - z];
  const late = { door: 2, window: 2, molding: 3, column: 1, balcony: 1 };
  items.sort((a, b) => b.d - a.d || (late[a.e.type] || 0) - (late[b.e.type] || 0));
  let body = "";
  const [gx0, gy] = tx(H0, items.reduce((m, i) => Math.min(m, i.z0), Infinity));
  body += `<line x1="${gx0}" y1="${gy}" x2="${W}" y2="${gy}" class="e-ground"/>`;
  for (const it of items) {
    const st = statusOf ? statusOf(it.e.id) : "s-none";
    const [x, y] = tx(it.h0, it.z1);
    const w = it.h1 - it.h0, h = it.z1 - it.z0;
    const cls = `pe t-${it.e.type} ${st}${focus && it.e.id === focus ? " focus" : ""}`;
    if (it.e.type === "column" && it.e.params?.diameter) {
      body += `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="${cls}" data-el="${esc(it.e.id)}"><title>${esc(it.e.name)}</title></rect>`;
    } else {
      body += `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="${cls}" data-el="${esc(it.e.id)}"><title>${esc(it.e.name)}</title></rect>`;
    }
    if (it.e.type === "window") body += `<line x1="${x + w / 2}" y1="${y}" x2="${x + w / 2}" y2="${y + h}" class="e-mullion"/>`;
  }
  if (showDims) {
    const shown = items.filter((i) => ["door", "window", "column", "molding"].includes(i.e.type) || focus === i.e.id);
    for (const it of shown) {
      const { h: dh, v: dv } = elevDims(it.e, dims);
      const [x, y] = tx(it.h0, it.z1), w = it.h1 - it.h0, h = it.z1 - it.z0;
      if (dh) {
        const yy = y - 14 * k, cls = `e-dim ${num(dh.measured) ? "m" : "e"}`;
        body += `<g class="${cls}" data-dim="${esc(dh.dim_id)}"><line x1="${x}" y1="${yy}" x2="${x + w}" y2="${yy}"/>
          <line x1="${x}" y1="${yy - 5 * k}" x2="${x}" y2="${yy + 5 * k}"/><line x1="${x + w}" y1="${yy - 5 * k}" x2="${x + w}" y2="${yy + 5 * k}"/>
          <text x="${x + w / 2}" y="${yy - 5 * k}" text-anchor="middle">${dimText(dh)}</text></g>`;
      }
      if (dv && it.e.type !== "molding") {
        const xx = x + w + 12 * k, cls = `e-dim ${num(dv.measured) ? "m" : "e"}`;
        body += `<g class="${cls}" data-dim="${esc(dv.dim_id)}"><line x1="${xx}" y1="${y}" x2="${xx}" y2="${y + h}"/>
          <line x1="${xx - 5 * k}" y1="${y}" x2="${xx + 5 * k}" y2="${y}"/><line x1="${xx - 5 * k}" y1="${y + h}" x2="${xx + 5 * k}" y2="${y + h}"/>
          <text x="${xx + 5 * k}" y="${y + h / 2}" class="vt" transform="rotate(-90 ${xx + 5 * k} ${y + h / 2})" text-anchor="middle">${dimText(dv)}</text></g>`;
      }
    }
    // cao độ các tầng ở mép trái
    for (const lv of data.levels) {
      const d = dims[lv.elevation_dim];
      const v = d ? value(d, data) : null;
      if (!v) continue;
      const [, ly] = tx(H0, v[0]);
      body += `<g class="e-level"><line x1="0" y1="${ly}" x2="${pad * 0.7}" y2="${ly}"/>
        <text x="4" y="${ly - 4 * k}">${esc(lv.name)} ${v[0] >= 0 ? "+" : ""}${(v[0] / 1000).toFixed(3).replace(".", ",")}</text></g>`;
    }
  }
  for (const p of pins) {
    const [px, py] = [p.x - H0 + 0, Z1 - p.y];
    body += `<g class="pin sev${p.severity || 1}" data-damage="${esc(p.id)}" data-el="${esc(p.el)}"><circle cx="${px}" cy="${py}" r="${9 * k}"/>
      <text x="${px}" y="${py + 4 * k}" text-anchor="middle">!</text></g>`;
  }
  const sb = scaleBar(30 * k, Ht - 30 * k, W, k);
  return {
    svg: `<svg class="v2d elev" viewBox="0 0 ${W.toFixed(0)} ${Ht.toFixed(0)}" xmlns="http://www.w3.org/2000/svg" style="--k:${k}">${body}${sb}</svg>`,
    // khung để đổi toạ độ chạm (px của viewBox) sang toạ độ hình chiếu mm khi ghim hư hỏng
    frame: { H0, Z1, W, Ht },
  };
}

/** Các mặt đứng có chứa cấu kiện (để mở đúng mặt đứng khi ghim hư hỏng). */
export function viewsWith(data, elId) {
  const el = data.elements.find((e) => e.id === elId);
  if (!el?.box) return [];
  const bld = data.elements.find((e) => e.type === "building")?.box;
  return elevationViews(data).filter((v) => {
    if (v.elements?.length) return v.elements.includes(elId);
    if (!bld) return true;
    const t = 600; // cấu kiện nằm sát mặt ngoài phía đó
    return { "-x": el.box.min[0] <= bld.min[0] + t, "+x": el.box.max[0] >= bld.max[0] - t,
      "-y": el.box.min[1] <= bld.min[1] + t, "+y": el.box.max[1] >= bld.max[1] - t }[v.side];
  });
}

/** Phòng chứa cấu kiện: parent khai báo, không thì phòng cùng tầng chứa tâm khối bao (phòng nhỏ nhất). */
export function roomOf(el, data, rooms) {
  if (el.parent) {
    const p = data.elements.find((e) => e.id === el.parent);
    if (p?.type === "room") return p.id;
    if (p) return roomOf(p, data, rooms);
  }
  if (!el.box || el.type === "room" || el.type === "building") return null;
  const cx = (el.box.min[0] + el.box.max[0]) / 2, cy = (el.box.min[1] + el.box.max[1]) / 2;
  let best = null, area = Infinity;
  for (const r of rooms) {
    if (r.level !== el.level) continue;
    const f = footprint(r, data);
    if (!f || !inside([cx, cy], f.pts)) continue;
    const a = Math.abs(f.pts.reduce((s, p, i) => { const q = f.pts[(i + 1) % f.pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    if (a < area) { area = a; best = r.id; }
  }
  return best;
}

function inside([x, y], pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
