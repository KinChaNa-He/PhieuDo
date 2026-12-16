// Mẫu 2D có tham số theo loại cấu kiện. Không chiếu từ 3D: mỗi mẫu là một hình vẽ sơ đồ,
// đường gióng mang data-dim = dim_id để chạm vào mở ô nhập số. Tỷ lệ hình không theo số đo.

import { fmt, num, polyLinks, solvePolygon, arcPoints } from "./survey.js";

const W = 400, H = 300;

function label(d) {
  if (!d) return "—";
  if (num(d.measured)) return fmt(d.measured);
  if (d.datum) return fmt(d.estimated);
  if (num(d.estimated)) return "~" + fmt(d.estimated);
  return "?";
}

function cls(d) {
  return d ? `dim st-${d.datum ? "datum" : d.status}` : "dim st-none";
}

const tagW = (t) => Math.max(50, t.length * 10 + 16);

/** Điểm trên đường gióng đẩy ra `off` theo pháp tuyến bên trái của p1→p2, tại tỷ lệ `at`. */
function offsetPt(p1, p2, off, at) {
  const [x1, y1] = p1, [x2, y2] = p2;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
  return [x1 + (x2 - x1) * at + nx * off, y1 + (y2 - y1) * at + ny * off];
}

/**
 * Đường gióng giữa hai điểm, đẩy ra ngoài một đoạn `off` theo pháp tuyến bên trái.
 * lab (tùy chọn) = { x, y, w, h, text, sm, ang, lead }: nhãn do bộ xếp nhãn chọn (ang: xoay dọc đường kích thước,
 * lead: điểm kéo đường dẫn tới nhãn); không có thì đặt nằm ngang tại `at`.
 */
function dimLine(p1, p2, off, d, at = 0.5, lab = null) {
  if (!d) return "";
  const [x1, y1] = p1, [x2, y2] = p2;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
  const a = [x1 + nx * off, y1 + ny * off], b = [x2 + nx * off, y2 + ny * off];
  const t = label(d);
  if (!lab) lab = { x: a[0] + (b[0] - a[0]) * at, y: a[1] + (b[1] - a[1]) * at, w: tagW(t), h: 28, text: t };
  const ext = off ? `<line class="ext" x1="${x1}" y1="${y1}" x2="${a[0] + nx * 4}" y2="${a[1] + ny * 4}"/>
    <line class="ext" x1="${x2}" y1="${y2}" x2="${b[0] + nx * 4}" y2="${b[1] + ny * 4}"/>` : "";
  return `<g class="${cls(d)}${lab.sm ? " sm" : ""}" data-dim="${d.dim_id}" role="button" tabindex="0" aria-label="${d.label}: ${t}">
    ${ext}<line class="dl" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" marker-start="url(#tick)" marker-end="url(#tick)"/>
    ${lab.lead ? `<line class="ext" x1="${lab.lead[0]}" y1="${lab.lead[1]}" x2="${lab.x}" y2="${lab.y}"/>` : ""}
    <g${lab.ang ? ` transform="rotate(${lab.ang.toFixed(1)} ${lab.x.toFixed(1)} ${lab.y.toFixed(1)})"` : ""}>
    <rect class="tag" x="${(lab.x - lab.w / 2).toFixed(1)}" y="${(lab.y - lab.h / 2).toFixed(1)}" width="${lab.w}" height="${lab.h}"/>
    <text x="${lab.x.toFixed(1)}" y="${(lab.y + lab.h * 0.2).toFixed(1)}" text-anchor="middle">${lab.text}</text></g></g>`;
}

/* ---------- Xếp nhãn tránh chồng ---------- */
// Mỗi nhãn là một hình chữ nhật có hướng (tâm x,y; trục u theo góc ang; nửa rộng hw, nửa cao hh, có 1 đơn vị đệm).
function obb(x, y, w, h, ang = 0) {
  const r = (ang * Math.PI) / 180;
  return { x, y, ux: Math.cos(r), uy: Math.sin(r), hw: w / 2 + 1, hh: h / 2 + 1 };
}
/** Hai hình chữ nhật có hướng cắt nhau (định lý trục tách). */
function obbHit(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [ax, ay] of [[a.ux, a.uy], [-a.uy, a.ux], [b.ux, b.uy], [-b.uy, b.ux]]) {
    const ra = a.hw * Math.abs(a.ux * ax + a.uy * ay) + a.hh * Math.abs(-a.uy * ax + a.ux * ay);
    const rb = b.hw * Math.abs(b.ux * ax + b.uy * ay) + b.hh * Math.abs(-b.uy * ax + b.ux * ay);
    if (Math.abs(dx * ax + dy * ay) >= ra + rb) return false;
  }
  return true;
}
function obbInView(o, v) {
  const ex = o.hw * Math.abs(o.ux) + o.hh * Math.abs(o.uy), ey = o.hw * Math.abs(o.uy) + o.hh * Math.abs(o.ux);
  return o.x - ex >= v[0] && o.y - ey >= v[1] && o.x + ex <= v[0] + v[2] && o.y + ey <= v[1] + v[3];
}

/** Góc đọc được của đoạn p→q (độ, trong khoảng (-90, 90]) để chữ không lộn ngược. */
function readAngle(p, q) {
  let a = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
  if (a > 90) a -= 180;
  if (a <= -90) a += 180;
  return Math.abs(a) < 0.5 ? 0 : a;
}

/**
 * Đặt lần lượt từng nhãn (theo thứ tự ưu tiên của mảng) vào ứng viên đầu tiên không đè nhãn đã đặt hay chướng ngại.
 * Hết chỗ thì thử cỡ chữ nhỏ, rồi dạng gọn (it.short, ví dụ tên cạnh "AC"); vẫn hết thì lấy chỗ đè ít nhãn nhất.
 * it = { text, short?, h, sm?, ang?, cands: [{ x, y, ang?, ... }] } -> gán it.lab = { x, y, w, h, text, sm, ang, cand }.
 */
function placeLabels(items, obstacles, view) {
  const done = obstacles.slice();
  for (const it of items) {
    let best = null, bestCost = Infinity;
    // Bậc thử: số cỡ chữ thường -> số cỡ chữ nhỏ -> tên cạnh (dạng gọn)
    const tiers = [{ text: it.text, sm: !!it.sm, h: it.h }];
    if (!it.sm) tiers.push({ text: it.text, sm: true, h: it.h - 4 });
    if (it.short) tiers.push({ text: it.short, sm: false, h: it.h, short: true });
    for (const tr of tiers) {
      const w = tr.short ? Math.max(34, tr.text.length * 10 + 12) : tr.sm ? Math.max(38, tr.text.length * 8.5 + 12) : tagW(tr.text);
      for (const c of it.cands) {
        const ang = c.ang ?? it.ang ?? 0, o = obb(c.x, c.y, w, tr.h, ang);
        if (!obbInView(o, view)) continue;
        const cost = done.reduce((n, q) => n + (obbHit(o, q) ? 1 : 0), 0);
        if (cost < bestCost) { bestCost = cost; best = { x: c.x, y: c.y, w, h: tr.h, text: tr.text, sm: tr.sm, ang, cand: c, o }; }
        if (cost === 0) break;
      }
      if (bestCost === 0) break;
    }
    if (!best) {
      const c = it.cands[0], w = tagW(it.text), ang = c.ang ?? it.ang ?? 0;
      best = { x: c.x, y: c.y, w, h: it.h, text: it.text, sm: it.sm, ang, cand: c, o: obb(c.x, c.y, w, it.h, ang) };
    }
    it.lab = best;
    done.push(best.o);
  }
}

/** Khung hiển thị: hình vẽ trong 0..W x 0..H, chừa lề cho nhãn kích thước thò ra ngoài. Màn vẽ tay dùng cùng khung. */
export const VIEWBOX = [-30, -4, W + 60, H + 10];

function svg(body, title) {
  return `<svg class="draw" viewBox="${VIEWBOX.join(" ")}" xmlns="http://www.w3.org/2000/svg" aria-label="${title}">
    <defs><marker id="tick" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" orient="auto">
      <line x1="2" y1="9" x2="8" y2="1" stroke="currentColor" stroke-width="1.4"/></marker></defs>${body}</svg>`;
}

const P = (el, dims, key) => (el.params && el.params[key] ? dims[el.params[key]] : null);

function placed(el, keys) {
  return new Set(keys.map((k) => el.params?.[k]).filter(Boolean));
}

/** Phòng đa giác: dựng hình theo số (đo, thiếu thì ước lượng) bằng tam giác hóa; chưa đủ số thì vẽ đa giác đều sơ đồ. */
function polygonTemplate(el, dims) {
  const geo = el.geometry;
  if (!geo) return { svg: null, placed: new Set() };
  const vs = geo.vertices, n = vs.length, links = polyLinks(geo);
  const v = (id) => { const d = dims[id]; return d ? (num(d.measured) ? d.measured : num(d.estimated) ? d.estimated : null) : null; };
  const [pos] = solvePolygon(n, links, links.map((k) => v(k[2])));
  let pts, scaled = !!pos;
  if (pos) pts = pos.map(([x, y]) => [x, -y]); // trục Y màn hình hướng xuống
  else pts = vs.map((_, i) => [Math.cos(Math.PI / 2 + (2 * Math.PI * i) / n), -Math.sin(Math.PI / 2 + (2 * Math.PI * i) / n)]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const bw = Math.max(...xs) - Math.min(...xs) || 1, bh = Math.max(...ys) - Math.min(...ys) || 1;
  // Hình chiếm gần hết khung (chừa ~40 đơn vị mỗi phía cho nhãn cạnh nằm ngoài)
  const hasArcs = Object.keys(geo.arcs || {}).length > 0, k = Math.min(300 / bw, (hasArcs ? 196 : 222) / bh), ox = 215 - ((Math.max(...xs) + Math.min(...xs)) / 2) * k, oy = 151 - ((Math.max(...ys) + Math.min(...ys)) / 2) * k;
  const S = pts.map(([x, y]) => [+(ox + x * k).toFixed(1), +(oy + y * k).toFixed(1)]);
  const c = [S.reduce((a, p) => a + p[0], 0) / n, S.reduce((a, p) => a + p[1], 0) / n];
  let outline = [];
  for (let i = 0; i < n; i++) {
    outline.push(S[i]);
    const arc = (geo.arcs || {})[vs[i] + vs[(i + 1) % n]];
    const sg = arc && v(arc.sagitta);
    if (sg) outline.push(...arcPoints(S[i], S[(i + 1) % n], (arc.inward ? 1 : -1) * Math.min(sg * k, 40), 10)); // màn hình lật Y: phía ngoài đổi dấu
  }
  const bulgeOut = (i, j) => { // cung lồi ra ngoài thì đường kích thước cạnh phải nằm ngoài đỉnh cung
    const arc = (geo.arcs || {})[vs[i] + vs[j]], sg = arc && !arc.inward && v(arc.sagitta);
    return sg ? Math.min(sg * k, 40) : 0;
  };
  const outSign = (p, q) => { // dấu pháp tuyến trái để đường gióng nằm phía ngoài tâm hình
    const m = offsetPt(p, q, 1, 0.5);
    return Math.hypot(m[0] - c[0], m[1] - c[1]) > Math.hypot((p[0] + q[0]) / 2 - c[0], (p[1] + q[1]) / 2 - c[1]) ? 1 : -1;
  };
  // Ký hiệu đỉnh: đặt trước, làm chướng ngại cho nhãn
  const corners = S.map((p, i) => {
    const dx = p[0] - c[0], dy = p[1] - c[1], l = Math.hypot(dx, dy) || 1;
    return { x: p[0] + (dx / l) * 16, y: p[1] + (dy / l) * 16, t: vs[i] };
  });
  const obstacles = corners.map((q) => obb(q.x, q.y, 16, 18));

  // Nhãn cần đặt, theo thứ tự ưu tiên: cạnh -> độ võng cung -> đường chéo (dài trước)
  const items = [];
  links.forEach(([i, j, id], idx) => {
    const d = dims[id];
    if (!d) return;
    const pair = vs[i] + vs[j];
    if (idx < n) {
      const sg = outSign(S[i], S[j]), cands = [];
      const bo = bulgeOut(i, j);
      for (const off of [18 + bo, 32 + bo, 46 + bo]) for (const at of [0.5, 0.36, 0.64]) {
        const [x, y] = offsetPt(S[i], S[j], sg * off, at);
        cands.push({ x, y, off: sg * off });
      }
      items.push({ kind: "edge", i, j, d, text: label(d), short: pair, h: 24, ang: readAngle(S[i], S[j]), cands });
    } else {
      const cands = [0.5, 0.58, 0.42, 0.66, 0.34, 0.74, 0.26, 0.8, 0.2, 0.86, 0.14, 0.9, 0.1].map((at) => {
        const [x, y] = offsetPt(S[i], S[j], 0, at);
        return { x, y };
      });
      items.push({ kind: "diag", i, j, d, text: label(d), short: pair, h: 24, ang: readAngle(S[i], S[j]), len: Math.hypot(S[j][0] - S[i][0], S[j][1] - S[i][1]), cands });
    }
  });
  const order = { edge: 0, arc: 1, diag: 2 }; // độ võng cần nằm sát cung; nhãn chéo trượt được dọc đường chéo
  // Độ võng: nhiều cung có thể dùng chung một kích thước (trống tròn đều: 1 số cho cả 8 cung).
  // Mỗi kích thước chỉ ghi số một lần, ở cung còn chỗ trống; các cung khác chỉ có vạch đánh dấu.
  const arcGroups = new Map();
  for (const [name, arc] of Object.entries(geo.arcs || {})) {
    const i = vs.indexOf(name[0]), j = vs.indexOf(name[1]), d = dims[arc.sagitta];
    if (i < 0 || j < 0 || !d) continue;
    if (!arcGroups.has(arc.sagitta)) arcGroups.set(arc.sagitta, { d, arcs: [] });
    arcGroups.get(arc.sagitta).arcs.push({ i, j, m: [(S[i][0] + S[j][0]) / 2, (S[i][1] + S[j][1]) / 2], inward: !!arc.inward });
  }
  for (const { d, arcs } of arcGroups.values()) {
    const outC = [], inC = [];
    for (const off of [44, 56]) for (const at of [0.5, 0.38, 0.62]) for (const a of arcs) { // ngoài hình, sau nhãn chiều dài cạnh
      const [x, y] = offsetPt(S[a.i], S[a.j], outSign(S[a.i], S[a.j]) * (off + bulgeOut(a.i, a.j)), at);
      outC.push({ x, y, ang: readAngle(S[a.i], S[a.j]), outside: true, arc: a });
    }
    for (const dist of [18, 28, 38, 50, 62]) for (const side of [0, -14, 14, -26, 26]) for (const a of arcs) { // phía trong, dọc tia vào tâm
      const ux = c[0] - a.m[0], uy = c[1] - a.m[1], ul = Math.hypot(ux, uy) || 1;
      inC.push({ x: a.m[0] + (ux / ul) * dist - (uy / ul) * side, y: a.m[1] + (uy / ul) * dist + (ux / ul) * side, ang: 0, arc: a });
    }
    items.push({ kind: "arc", d, arcs, text: label(d), short: null, h: 22, sm: true, cands: outC.concat(inC) });
  }
  items.sort((a, b) => order[a.kind] - order[b.kind] || (b.len || 0) - (a.len || 0));
  placeLabels(items, obstacles, VIEWBOX);

  let body = `<polygon class="shape" points="${outline.map((p) => p.join(",")).join(" ")}"/>`;
  for (const it of items.filter((x) => x.kind === "diag")) {
    body += `<line class="diag" x1="${S[it.i][0]}" y1="${S[it.i][1]}" x2="${S[it.j][0]}" y2="${S[it.j][1]}"/>`;
  }
  for (const it of items) {
    if (it.kind === "edge") body += dimLine(S[it.i], S[it.j], it.lab.cand.off, it.d, 0.5, it.lab);
    else if (it.kind === "diag") body += dimLine(S[it.i], S[it.j], 0, it.d, 0.5, it.lab);
    else { // độ võng: vạch từ trung điểm dây cung tới đỉnh cung ở mọi cung; số ghi một lần
      const b = Math.min(v(it.d.dim_id) * k, 40) || 0, chosen = it.lab.cand.arc;
      for (const a of it.arcs) {
        const ux = c[0] - a.m[0], uy = c[1] - a.m[1], ul = Math.hypot(ux, uy) || 1, sgn = a.inward ? 1 : -1;
        const apex = [+(a.m[0] + (ux / ul) * b * sgn).toFixed(1), +(a.m[1] + (uy / ul) * b * sgn).toFixed(1)];
        if (a === chosen) body += dimLine(a.m, apex, 0, it.d, 0.5, { ...it.lab, lead: it.lab.cand.outside ? null : a.m }); // nhãn ngoài: thẳng hàng với cạnh, không cần đường dẫn
        else body += `<g class="${cls(it.d)}" data-dim="${it.d.dim_id}" role="button" tabindex="0" aria-label="${it.d.label}: ${label(it.d)}">
          <line class="dl" x1="${a.m[0]}" y1="${a.m[1]}" x2="${apex[0]}" y2="${apex[1]}" marker-start="url(#tick)" marker-end="url(#tick)"/></g>`;
      }
    }
  }
  for (const q of corners) body += `<text class="corner" x="${(q.x - 5).toFixed(1)}" y="${(q.y + 5).toFixed(1)}">${q.t}</text>`;
  if (!scaled) body += `<text class="note" x="215" y="300" text-anchor="middle">Sơ đồ đỉnh (chưa đủ số để vẽ đúng hình)</text>`;
  const ids = links.map((k) => k[2]).concat(Object.values(geo.arcs || {}).map((a) => a.sagitta));
  return { svg: svg(body, "Mặt bằng phòng đa giác"), placed: new Set(ids) };
}

const TEMPLATES = {
  room_polygon: polygonTemplate,
  room(el, dims, names = ["ab", "bc", "cd", "da", "ac", "bd"], corners = ["A", "B", "C", "D"]) {
    const A = [90, 235], B = [310, 235], C = [310, 65], D = [90, 65];
    const g = (k) => P(el, dims, k);
    const body = `<polygon class="shape" points="${[A, B, C, D].map((p) => p.join(",")).join(" ")}"/>
      <line class="diag" x1="${A[0]}" y1="${A[1]}" x2="${C[0]}" y2="${C[1]}"/>
      <line class="diag" x1="${B[0]}" y1="${B[1]}" x2="${D[0]}" y2="${D[1]}"/>
      ${[A, B, C, D].map((p, i) => `<text class="corner" x="${p[0] + (i % 3 ? 10 : -22)}" y="${p[1] + (i < 2 ? 22 : -10)}">${corners[i]}</text>`).join("")}
      ${dimLine(B, A, -34, g(names[0]))}${dimLine(C, B, -34, g(names[1]))}${dimLine(D, C, -34, g(names[2]))}${dimLine(A, D, -34, g(names[3]))}
      ${dimLine([A[0] + 40, A[1] - 31], [C[0] - 40, C[1] + 31], 0, g(names[4]), 0.1)}
      ${dimLine([B[0] - 40, B[1] - 31], [D[0] + 40, D[1] + 31], 0, g(names[5]), 0.1)}`;
    return { svg: svg(body, "Mặt bằng"), placed: placed(el, names) };
  },
  building(el, dims) {
    const r = TEMPLATES.room(el, dims, ["length", "width", null, null, "diag_1", "diag_2"], ["A1", "A4", "B4", "B1"]);
    return r;
  },
  wall(el, dims) {
    const body = `<rect class="shape" x="40" y="60" width="280" height="170"/>
      <line class="ground" x1="10" y1="230" x2="370" y2="230"/>
      ${dimLine([40, 230], [320, 230], 36, P(el, dims, "length"))}
      ${dimLine([320, 230], [320, 60], 36, P(el, dims, "height"))}`;
    return { svg: svg(body, "Mặt đứng tường"), placed: placed(el, ["length", "height"]) };
  },
  door(el, dims) {
    const body = `<rect class="wall" x="30" y="40" width="340" height="210"/>
      <rect class="shape" x="150" y="95" width="120" height="155"/>
      <line class="ground" x1="20" y1="250" x2="380" y2="250"/>
      ${dimLine([150, 95], [270, 95], -30, P(el, dims, "width"))}
      ${dimLine([270, 250], [270, 95], 40, P(el, dims, "height"))}
      ${dimLine([30, 250], [150, 250], 28, P(el, dims, "offset"))}`;
    return { svg: svg(body, "Mặt đứng cửa đi"), placed: placed(el, ["width", "height", "offset"]) };
  },
  window(el, dims) {
    const body = `<rect class="wall" x="30" y="30" width="340" height="230"/>
      <rect class="shape" x="150" y="70" width="120" height="110"/>
      <line class="ground" x1="20" y1="260" x2="380" y2="260"/>
      ${dimLine([150, 70], [270, 70], -28, P(el, dims, "width"))}
      ${dimLine([150, 70], [150, 180], 40, P(el, dims, "height"))}
      ${dimLine([270, 260], [270, 180], 44, P(el, dims, "sill"))}
      ${dimLine([30, 260], [150, 260], 24, P(el, dims, "offset"))}`;
    return { svg: svg(body, "Mặt đứng cửa sổ"), placed: placed(el, ["width", "height", "sill", "offset"]) };
  },
  column(el, dims) {
    const round = el.params?.diameter || el.params?.perimeter;
    const sec = round
      ? `<circle class="shape" cx="120" cy="150" r="65"/>${dimLine([55, 150], [185, 150], 0, P(el, dims, "diameter"))}`
      : `<rect class="shape" x="60" y="90" width="120" height="120"/>
         ${dimLine([60, 210], [180, 210], 30, P(el, dims, "width"))}${dimLine([180, 210], [180, 90], 30, P(el, dims, "depth"))}`;
    const body = `${sec}<text class="note" x="120" y="270" text-anchor="middle">Tiết diện</text>
      <rect class="shape" x="270" y="30" width="44" height="225"/><line class="ground" x1="240" y1="255" x2="390" y2="255"/>
      ${dimLine([314, 255], [314, 30], 36, P(el, dims, "height"))}`;
    return { svg: svg(body, "Cột"), placed: placed(el, round ? ["diameter", "height"] : ["width", "depth", "height"]) };
  },
  stair(el, dims) {
    const n = 6, x0 = 60, y0 = 250, tw = 38, rh = 30;
    let pts = `${x0},${y0}`;
    for (let i = 0; i < n; i++) pts += ` ${x0 + i * tw},${y0 - (i + 1) * rh} ${x0 + (i + 1) * tw},${y0 - (i + 1) * rh}`;
    pts += ` ${x0 + n * tw},${y0}`;
    const body = `<polygon class="shape" points="${pts}"/><line class="ground" x1="30" y1="${y0}" x2="380" y2="${y0}"/>
      ${dimLine([x0, y0], [x0, y0 - rh], -34, P(el, dims, "riser"))}
      ${dimLine([x0 + tw, y0 - 2 * rh], [x0 + 2 * tw, y0 - 2 * rh], -40, P(el, dims, "tread"))}
      ${dimLine([x0 + n * tw, y0], [x0 + n * tw, y0 - n * rh], 44, P(el, dims, "rise_total"))}
      ${dimLine([x0, y0], [x0 + n * tw, y0], 30, P(el, dims, "run_total"))}`;
    return { svg: svg(body, "Mặt cắt cầu thang"), placed: placed(el, ["riser", "tread", "rise_total", "run_total"]) };
  },
  // Quy ước dimLine: đường đi sang phải -> off dương là xuống; đi lên -> off dương là sang phải.
  molding(el, dims) {
    const prof = "120,232 150,232 150,206 186,206 186,176 232,176 232,140 300,140 300,102 120,84";
    const body = `<line class="ground" x1="120" y1="20" x2="120" y2="285"/>
      <rect class="wall" x="40" y="20" width="80" height="265"/>
      <polygon class="shape" points="${prof}"/>
      <text class="note" x="80" y="275" text-anchor="middle">Tường</text>
      ${dimLine([120, 232], [120, 84], -44, P(el, dims, "height"))}
      ${dimLine([120, 232], [300, 232], 32, P(el, dims, "projection"))}`;
    return { svg: svg(body, "Tiết diện phào"), placed: placed(el, ["height", "projection"]) };
  },
  balcony(el, dims) {
    const body = `<rect class="wall" x="60" y="20" width="50" height="260"/>
      <rect class="shape" x="110" y="200" width="210" height="18"/>
      <polyline class="shape" points="318,200 318,110 300,110"/>
      <line class="ground" x1="110" y1="200" x2="110" y2="110"/>
      <text class="note" x="85" y="275" text-anchor="middle">Tường</text>
      ${dimLine([110, 218], [320, 218], 32, P(el, dims, "projection"))}
      ${dimLine([320, 218], [320, 200], 34, P(el, dims, "slab_thickness"))}
      ${dimLine([320, 200], [320, 110], 40, P(el, dims, "rail_height"), 0.5)}`;
    return { svg: svg(body, "Mặt cắt ban công"), placed: placed(el, ["projection", "slab_thickness", "rail_height"]) };
  },
  slab(el, dims) {
    const body = `<rect class="shape" x="30" y="130" width="340" height="40"/>
      <line class="ground" x1="30" y1="130" x2="370" y2="130"/>
      ${dimLine([200, 130], [200, 170], 0, P(el, dims, "thickness"))}`;
    return { svg: svg(body, "Mặt cắt sàn"), placed: placed(el, ["thickness"]) };
  },
  beam(el, dims) {
    const body = `<rect class="shape" x="90" y="110" width="240" height="40"/>
      <rect class="shape" x="90" y="150" width="22" height="120"/><rect class="shape" x="308" y="150" width="22" height="120"/>
      <line class="ground" x1="40" y1="270" x2="370" y2="270"/>
      ${dimLine([112, 205], [308, 205], 0, P(el, dims, "span"))}
      ${dimLine([90, 110], [90, 150], 40, P(el, dims, "height"))}`;
    return { svg: svg(body, "Mặt đứng dầm"), placed: placed(el, ["span", "height"]) };
  },
  truss(el, dims) {
    // Bộ vì: 2 cột cái (x 150, 250), 2 cột quân (x 60, 340), kèo lên nóc (200, 40), xà nối cột cái.
    const body = `<line class="ground" x1="20" y1="250" x2="380" y2="250"/>
      <polyline class="shape" points="30,190 60,170 150,110 200,40 250,110 340,170 370,190"/>
      <line class="shape" x1="150" y1="250" x2="150" y2="110"/><line class="shape" x1="250" y1="250" x2="250" y2="110"/>
      <line class="shape" x1="60" y1="250" x2="60" y2="170"/><line class="shape" x1="340" y1="250" x2="340" y2="170"/>
      <line class="shape" x1="150" y1="125" x2="250" y2="125"/>
      ${dimLine([150, 250], [250, 250], 34, P(el, dims, "span"))}
      ${dimLine([60, 250], [150, 250], 34, P(el, dims, "span_side"), 0.3)}
      ${dimLine([272, 110], [272, 40], 0, P(el, dims, "rise"))}
      ${dimLine([150, 250], [150, 125], 0, P(el, dims, "column_main_h"), 0.55)}
      ${dimLine([340, 250], [340, 170], 0, P(el, dims, "column_side_h"), 0.5)}`;
    return { svg: svg(body, "Bộ vì kèo"), placed: placed(el, ["span", "span_side", "rise", "column_main_h", "column_side_h"]) };
  },
  roof(el, dims) {
    const pitched = el.params?.ridge_level || el.params?.pitch || el.params?.curve_rise;
    const body = pitched
      ? `<path class="shape" d="M30,205 Q60,200 95,185 L200,60 L305,185 Q340,200 370,205"/>
         <line class="shape" x1="95" y1="185" x2="95" y2="280"/><line class="shape" x1="305" y1="185" x2="305" y2="280"/>
         <line class="ground" x1="20" y1="280" x2="380" y2="280"/>
         ${dimLine([30, 222], [95, 222], 18, P(el, dims, "overhang"))}`
      : `<rect class="shape" x="40" y="200" width="300" height="16"/><rect class="shape" x="300" y="130" width="18" height="70"/>
         <line class="shape" x1="300" y1="216" x2="300" y2="280"/><text class="note" x="170" y="190" text-anchor="middle">Sàn mái</text>
         ${dimLine([318, 200], [318, 130], 34, P(el, dims, "parapet_height"))}`;
    return { svg: svg(body, "Mặt cắt mái"), placed: placed(el, pitched ? ["overhang"] : ["parapet_height"]) };
  },
};

/** Vẽ mẫu của cấu kiện. Trả về { svg | null, placed: Set(dim_id đã đặt trên hình) }. */
export function draw(el, dims) {
  const f = TEMPLATES[el.template];
  if (!f) return { svg: null, placed: new Set() };
  return f(el, dims);
}

export const DRAWN_TEMPLATES = Object.keys(TEMPLATES);
