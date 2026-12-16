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

/** Đường gióng giữa hai điểm, đẩy ra ngoài một đoạn `off` theo pháp tuyến bên trái. */
function dimLine(p1, p2, off, d, at = 0.5) {
  if (!d) return "";
  const [x1, y1] = p1, [x2, y2] = p2;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
  const a = [x1 + nx * off, y1 + ny * off], b = [x2 + nx * off, y2 + ny * off];
  const mx = a[0] + (b[0] - a[0]) * at, my = a[1] + (b[1] - a[1]) * at; // vị trí nhãn dọc đường gióng
  const t = label(d);
  const w = Math.max(50, t.length * 10 + 16), h = 28;
  const ext = off ? `<line class="ext" x1="${x1}" y1="${y1}" x2="${a[0] + nx * 4}" y2="${a[1] + ny * 4}"/>
    <line class="ext" x1="${x2}" y1="${y2}" x2="${b[0] + nx * 4}" y2="${b[1] + ny * 4}"/>` : "";
  return `<g class="${cls(d)}" data-dim="${d.dim_id}" role="button" tabindex="0" aria-label="${d.label}: ${t}">
    ${ext}<line class="dl" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" marker-start="url(#tick)" marker-end="url(#tick)"/>
    <rect class="tag" x="${mx - w / 2}" y="${my - h / 2}" width="${w}" height="${h}"/>
    <text x="${mx}" y="${my + 5.5}" text-anchor="middle">${t}</text></g>`;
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
  const k = Math.min(250 / bw, 190 / bh), ox = 200 - ((Math.max(...xs) + Math.min(...xs)) / 2) * k, oy = 150 - ((Math.max(...ys) + Math.min(...ys)) / 2) * k;
  const S = pts.map(([x, y]) => [+(ox + x * k).toFixed(1), +(oy + y * k).toFixed(1)]);
  const c = [S.reduce((a, p) => a + p[0], 0) / n, S.reduce((a, p) => a + p[1], 0) / n];
  let outline = [];
  for (let i = 0; i < n; i++) {
    outline.push(S[i]);
    const arc = (geo.arcs || {})[vs[i] + vs[(i + 1) % n]];
    const sg = arc && v(arc.sagitta);
    if (sg) outline.push(...arcPoints(S[i], S[(i + 1) % n], (arc.inward ? 1 : -1) * Math.min(sg * k, 40), 10)); // màn hình lật Y: phía ngoài đổi dấu
  }
  const out = (p, q, off) => { // đẩy nhãn ra phía ngoài tâm hình
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len;
    const m = [(p[0] + q[0]) / 2 + nx * off, (p[1] + q[1]) / 2 + ny * off];
    return Math.hypot(m[0] - c[0], m[1] - c[1]) > Math.hypot((p[0] + q[0]) / 2 - c[0], (p[1] + q[1]) / 2 - c[1]) ? off : -off;
  };
  let body = `<polygon class="shape" points="${outline.map((p) => p.join(",")).join(" ")}"/>`;
  links.forEach(([i, j, id], idx) => {
    if (idx < n) body += dimLine(S[i], S[j], out(S[i], S[j], 22), dims[id]);
    else body += `<line class="diag" x1="${S[i][0]}" y1="${S[i][1]}" x2="${S[j][0]}" y2="${S[j][1]}"/>` + dimLine(S[i], S[j], 0, dims[id], idx % 2 ? 0.38 : 0.62);
  });
  for (const [name, arc] of Object.entries(geo.arcs || {})) {
    const i = vs.indexOf(name[0]), j = vs.indexOf(name[1]);
    if (i < 0 || j < 0) continue;
    const m = [(S[i][0] + S[j][0]) / 2, (S[i][1] + S[j][1]) / 2];
    body += dimLine([m[0] + (c[0] - m[0]) * 0.12, m[1] + (c[1] - m[1]) * 0.12], [m[0] + (c[0] - m[0]) * 0.42, m[1] + (c[1] - m[1]) * 0.42], 0, dims[arc.sagitta]); // độ võng: nhãn phía trong
  }
  S.forEach((p, i) => {
    const dx = p[0] - c[0], dy = p[1] - c[1], l = Math.hypot(dx, dy) || 1;
    body += `<text class="corner" x="${p[0] + (dx / l) * 16 - 5}" y="${p[1] + (dy / l) * 16 + 5}">${vs[i]}</text>`;
  });
  if (!scaled) body += `<text class="note" x="200" y="296" text-anchor="middle">Sơ đồ đỉnh (chưa đủ số để vẽ đúng hình)</text>`;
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
