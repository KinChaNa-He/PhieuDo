// Kiểm tra sai số khép và tiến độ: bản JS của shared/survey.py (evaluate, large_deviations, progress).
// Phải cho cùng kết quả với bản Python; kiểm bằng khao-sat-phieu-do/tests/parity.mjs.

export const STATUS = { todo: "Chưa đo", done: "Đã đo", hidden: "Không tiếp cận được", large_dev: "Sai lệch lớn" };
export const METHODS = { laser: "Laser", tape: "Thước dây", diagonal: "Đo chéo", derived: "Suy ra" };
export const CONFIDENCE = { drawing: "bản vẽ", photo: "ảnh", measured: "đo cũ", derived: "suy ra", none: "chưa có" };
export const MEASURED_STATUS = ["done", "large_dev"];
const ESTIMATE_TOL = { drawing: 10, measured: 5 };

export const num = (v) => typeof v === "number" && Number.isFinite(v);
export const unit = (d) => d.unit || "mm";

export function tolerance(d, data) {
  if (d.datum || unit(d) === "count") return 0; // quy ước, hoặc số đếm: không có sai số đo
  if (num(d.tolerance)) return d.tolerance;
  if (d.measured !== null && d.measured !== undefined) return data.settings.default_tolerance[d.method] || null;
  if (d.confidence === "derived") return data.settings.default_tolerance.derived;
  return ESTIMATE_TOL[d.confidence] ?? null;
}

export function value(d, data, measuredOnly = false) {
  if (d.datum && num(d.estimated)) return [d.estimated, 0, "đo"]; // quy ước, đúng theo định nghĩa
  if (num(d.measured)) return [d.measured, tolerance(d, data) || 0, "đo"];
  if (!measuredOnly && num(d.estimated)) return [d.estimated, tolerance(d, data) || 0, "ước lượng"];
  return null;
}

export function part(text) {
  const [name, k] = String(text).split("*");
  return [name.trim(), k !== undefined && k.trim() !== "" ? parseFloat(k) : 1];
}

const rss = (xs) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0));
const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

export function quadBD(ab, bc, cd, da, ac) {
  const apex = (r1, r2, base, sign) => {
    const x = (r1 * r1 - r2 * r2 + base * base) / (2 * base);
    const h2 = r1 * r1 - x * x;
    return h2 < 0 ? null : [x, sign * Math.sqrt(h2)];
  };
  if (ac <= 0) return null;
  const b = apex(ab, bc, ac, 1), d = apex(da, cd, ac, -1);
  if (!b || !d) return null;
  const A = [0, 0], C = [ac, 0];
  const ang = (p, q, r) => {
    const v1 = [p[0] - q[0], p[1] - q[1]], v2 = [r[0] - q[0], r[1] - q[1]];
    const c = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
    return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
  };
  const angles = { A: ang(d, A, b), B: ang(A, b, C), C: ang(b, C, d), D: ang(C, d, A) };
  return [Math.hypot(b[0] - d[0], b[1] - d[1]), angles];
}

function spread(f, vals, tols) {
  const base = f(...vals);
  if (base === null) return 0;
  const out = [];
  tols.forEach((t, i) => {
    if (!t) return;
    const v = [...vals];
    v[i] += t;
    const moved = f(...v);
    out.push(Math.abs((moved !== null ? moved : base) - base));
  });
  return rss(out);
}

function basis(used) {
  const kinds = new Set(used.filter(Boolean).map((u) => u[2]));
  if (kinds.size === 1 && kinds.has("đo")) return "đo";
  if (kinds.size === 1 && kinds.has("ước lượng")) return "ước lượng";
  return "trộn";
}

/** Các dim_id mà một ràng buộc dùng tới. */
export function constraintDims(c) {
  switch (c.type) {
    case "sum": return [c.total, ...c.parts.map((p) => part(p)[0])];
    case "stair": return [c.riser, c.count, ...c.rise];
    case "quad": return ["ab", "bc", "cd", "da", "ac", "bd"].map((k) => c[k]);
    case "rect_diagonal": return [c.a, c.b, c.diagonal];
    case "equal": return [...c.dims];
    case "circle": return [c.perimeter, c.diameter];
    case "polygon": return [];  // cần data: dùng constraintDimsIn
    default: return [];
  }
}


// ---------------------------------------------------------------- đa giác (giống survey.py)

export function polyLinks(geo) {
  const vs = geo.vertices, n = vs.length;
  const idx = Object.fromEntries(vs.map((v, i) => [v, i]));
  const out = (geo.edges || []).slice(0, n).map((dim, i) => [i, (i + 1) % n, dim, vs[i] + vs[(i + 1) % n]]);
  for (const dg of geo.diagonals || []) {
    if (dg.from in idx && dg.to in idx) out.push([idx[dg.from], idx[dg.to], dg.dim, dg.from + dg.to]);
  }
  return out;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** [pos | null, used, lỗi | null] — đỉnh 0 ở gốc, cạnh 0-1 dọc +X, ngược chiều kim đồng hồ. */
export function solvePolygon(n, links, vals) {
  const pos = new Array(n).fill(null);
  const used = [];
  const base = links.findIndex(([i, j], k) => ((i === 0 && j === 1) || (i === 1 && j === 0)) && vals[k] !== null && vals[k] !== undefined);
  if (base < 0 || vals[base] <= 0) return [null, used, null];
  pos[0] = [0, 0]; pos[1] = [vals[base], 0];
  used.push(base);
  let grew = true;
  while (grew) {
    grew = false;
    for (let v = 0; v < n; v++) {
      if (pos[v] !== null) continue;
      const cand = [];
      links.forEach(([i, j], k) => {
        if (vals[k] === null || vals[k] === undefined) return;
        const o = i === v ? j : j === v ? i : null;
        if (o !== null && pos[o] !== null) cand.push([o, k]);
      });
      cand.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const pick = [], seen = new Set();
      for (const [o, k] of cand) if (!seen.has(o)) { seen.add(o); pick.push([o, k]); }
      if (pick.length < 2) continue;
      const [[p, kp], [q, kq]] = pick;
      const P = pos[p], Q = pos[q];
      const d = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
      const rp = vals[kp], rq = vals[kq];
      if (d <= 0) return [null, used, "hai đỉnh trùng nhau"];
      const x = (rp * rp - rq * rq + d * d) / (2 * d);
      const h2 = rp * rp - x * x;
      if (h2 < 0) return [null, used, `tam giác dựng từ ${links[kp][3]} và ${links[kq][3]} không khép (tổng hai cạnh nhỏ hơn cạnh thứ ba)`];
      const h = Math.sqrt(h2);
      const ex = [(Q[0] - P[0]) / d, (Q[1] - P[1]) / d], ey = [-ex[1], ex[0]];
      const c1 = [P[0] + x * ex[0] + h * ey[0], P[1] + x * ex[1] + h * ey[1]];
      const c2 = [P[0] + x * ex[0] - h * ey[0], P[1] + x * ex[1] - h * ey[1]];
      const area = (c) => {
        const tri = [[p, P], [q, Q], [v, c]].sort((a, b) => a[0] - b[0]);
        return cross(tri[0][1], tri[1][1], tri[2][1]);
      };
      pos[v] = area(c1) >= area(c2) ? c1 : c2;
      used.push(kp, kq);
      grew = true;
      break;
    }
  }
  if (pos.some((p) => p === null)) return [null, used, null];
  return [pos, used, null];
}

export function polyAngles(pos) {
  const n = pos.length;
  return pos.map((b, i) => {
    const a = pos[(i - 1 + n) % n], c = pos[(i + 1) % n];
    const u = [a[0] - b[0], a[1] - b[1]], w = [c[0] - b[0], c[1] - b[1]];
    const ang = (Math.atan2(w[0] * u[1] - w[1] * u[0], w[0] * u[0] + w[1] * u[1]) * 180) / Math.PI;
    return ((ang % 360) + 360) % 360;
  });
}

export const polyArea = (pos) => 0.5 * pos.reduce((s, p, i) => { const q = pos[(i - 1 + pos.length) % pos.length]; return s + q[0] * p[1] - p[0] * q[1]; }, 0);

/** Điểm trung gian của cung qua P, Q với độ võng s (dương: bên phải hướng P->Q). */
export function arcPoints(P, Q, s, segments = 8) {
  const c = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
  if (!s || c <= 0) return [];
  const a = Math.min(Math.abs(s), c / 2);
  const ux = (Q[0] - P[0]) / c, uy = (Q[1] - P[1]) / c, sg = s > 0 ? 1 : -1;
  const nx = uy * sg, ny = -ux * sg;
  const R = (c * c / 4 + a * a) / (2 * a);
  const out = [];
  for (let t = 1; t < segments; t++) {
    const x = (c * t) / segments;
    const h = Math.sqrt(Math.max(R * R - (x - c / 2) ** 2, 0)) - (R - a);
    out.push([P[0] + ux * x + nx * h, P[1] + uy * x + ny * h]);
  }
  return out;
}

/** Đường bao theo crs: {outline, vertices: {A: [x, y]}, local} hoặc {why}. */
export function polygonOutline(el, data, measuredOnly = false, segments = 8) {
  const geo = el.geometry;
  if (!geo) return { why: "không có geometry" };
  const dims = Object.fromEntries(data.dimensions.map((d) => [d.dim_id, d]));
  const links = polyLinks(geo);
  const vals = links.map((k) => { const v = dims[k[2]] ? value(dims[k[2]], data, measuredOnly) : null; return v ? v[0] : null; });
  const [pos, , err] = solvePolygon(geo.vertices.length, links, vals);
  if (!pos) return { why: err || "chưa đủ số để dựng đa giác" };
  const rot = ((geo.place.rotation_deg || 0) * Math.PI) / 180, cr = Math.cos(rot), sr = Math.sin(rot);
  const W = pos.map(([x, y]) => [geo.place.x + x * cr - y * sr, geo.place.y + x * sr + y * cr]);
  const vs = geo.vertices, n = W.length, out = [];
  for (let i = 0; i < n; i++) {
    out.push(W[i]);
    const arc = (geo.arcs || {})[vs[i] + vs[(i + 1) % n]];
    if (arc && dims[arc.sagitta]) {
      const s = value(dims[arc.sagitta], data, measuredOnly);
      if (s) out.push(...arcPoints(W[i], W[(i + 1) % n], arc.inward ? -s[0] : s[0], segments));
    }
  }
  return { outline: out, vertices: Object.fromEntries(vs.map((v, i) => [v, W[i]])), local: pos };
}

function evalPolygon(c, data, dims, measuredOnly, r) {
  const el = (data.elements || []).find((e) => e.id === c.element);
  const geo = el && el.geometry;
  if (!geo) { r.detail = `cấu kiện '${c.element}' không có geometry đa giác`; return; }
  const vs = geo.vertices, n = vs.length, links = polyLinks(geo);
  const got = links.map((k) => (dims[k[2]] ? value(dims[k[2]], data, measuredOnly) : null));
  const missing = links.filter((_, k) => got[k] === null).map((k) => k[2]);
  const vals = got.map((g) => (g ? g[0] : null));
  const [pos, used, err] = solvePolygon(n, links, vals);
  const present = got.filter(Boolean);
  if (err) { Object.assign(r, { ok: false, basis: basis(present), detail: err + ": kiểm lại số" }); return; }
  if (!pos) {
    r.missing = missing;
    if (!missing.length) r.detail = `chưa đủ cạnh/chéo để dựng hình: cần ${n} cạnh + ${n - 3} chéo chia tam giác`;
    return;
  }
  const angles = polyAngles(pos);
  r.angles = Object.fromEntries(vs.map((v, i) => [v, round(angles[i], 2)]));
  const shape = vs.map((v, i) => `${v} ${angles[i].toFixed(2)}°`).join(", ") + `; diện tích ${(polyArea(pos) / 1e6).toFixed(2)} m²`;
  const checks = links.map((_, k) => k).filter((k) => vals[k] !== null && !used.includes(k));
  if (!checks.length) {
    r.missing = missing;
    r.detail = "dựng được hình nhưng chưa có số dư để kiểm khép (đo thêm một đường chéo); góc " + shape;
    return;
  }
  const usedIdx = [...new Set(used)].sort((a, b) => a - b);
  const predict = (k) => (...uv) => {
    const v2 = [...vals];
    usedIdx.forEach((i, t) => { v2[i] = uv[t]; });
    const [p2, , e2] = solvePolygon(n, links, v2);
    if (!p2 || e2) return null;
    const [i, j] = links[k];
    return Math.hypot(p2[i][0] - p2[j][0], p2[i][1] - p2[j][1]);
  };
  const rows = checks.map((k) => {
    const [i, j] = links[k];
    const pred = Math.hypot(pos[i][0] - pos[j][0], pos[i][1] - pos[j][1]);
    const dev = vals[k] - pred;
    let allowed = rss([got[k][1], spread(predict(k), usedIdx.map((u) => vals[u]), usedIdx.map((u) => got[u][1]))]);
    if (num(c.tolerance)) allowed = c.tolerance;
    return [k, pred, dev, allowed];
  });
  const score = (t) => (t[3] > 0 ? Math.abs(t[2]) / t[3] : Math.abs(t[2]) > 1e-9 ? Infinity : 0);
  const worst = rows.reduce((a, b) => (score(b) > score(a) ? b : a));
  Object.assign(r, { ok: rows.every((t) => Math.abs(t[2]) <= t[3] + 1e-9), deviation: round(worst[2], 1), allowed: round(worst[3], 1),
    basis: basis(present), missing: [] });
  r.detail = rows.map(([k, p]) => `${links[k][3]} tính từ tam giác hóa ${fmt(p)}, ghi ${fmt(vals[k])}`).join("; ") + "; góc " + shape;
}

/** Như constraintDims nhưng đọc được ràng buộc đa giác (dim nằm trong geometry của cấu kiện). */
export function constraintDimsIn(c, data) {
  if (c.type !== "polygon") return constraintDims(c);
  const el = (data.elements || []).find((e) => e.id === c.element);
  return el && el.geometry ? polyLinks(el.geometry).map((k) => k[2]) : [];
}

export function evaluate(data, measuredOnly = false) {
  const dims = Object.fromEntries(data.dimensions.map((d) => [d.dim_id, d]));
  const results = [];
  for (const c of data.constraints || []) {
    const r = { id: c.id, type: c.type, label: c.label || "", ok: null, deviation: null, allowed: null,
      basis: null, missing: [], detail: "" };
    results.push(r);
    const get = (i) => {
      const v = dims[i] ? value(dims[i], data, measuredOnly) : null;
      if (v === null) r.missing.push(i);
      return v;
    };
    let dev, allowed, used;
    if (c.type === "sum") {
      const total = get(c.total);
      const parts = c.parts.map((p) => { const [n, k] = part(p); return [get(n), k]; });
      used = [total, ...parts.map((p) => p[0])];
      if (r.missing.length) continue;
      const got = parts.reduce((s, [p, k]) => s + p[0] * k, 0);
      dev = got - total[0];
      allowed = rss([total[1], ...parts.map(([p, k]) => Math.abs(k) * p[1])]);
      r.detail = `tổng các phần ${fmt(got)}, tổng ghi ${fmt(total[0])}`;
    } else if (c.type === "stair") {
      const riser = get(c.riser), count = get(c.count);
      const rise = c.rise.map(get);
      used = [riser, count, ...rise];
      if (r.missing.length) continue;
      const want = rise.length === 1 ? rise[0][0] : rise[1][0] - rise[0][0];
      const n = Math.round(count[0]);
      const got = n * riser[0];
      dev = got - want;
      allowed = rss([n * riser[1], ...rise.map((x) => x[1])]);
      r.detail = n ? `${n} bậc × ${fmt(riser[0])} = ${fmt(got)}, chênh cốt ${fmt(want)}; chiều cao bậc đúng ra ${(want / n).toFixed(1)}`
        : "số bậc bằng 0";
    } else if (c.type === "quad") {
      const vs = ["ab", "bc", "cd", "da", "ac"].map((k) => get(c[k]));
      const bd = get(c.bd);
      used = [...vs, bd];
      if (r.missing.length) continue;
      const solved = quadBD(...vs.map((v) => v[0]));
      if (!solved) {
        Object.assign(r, { ok: false, basis: basis(used), detail: "4 cạnh và chéo AC không dựng được tứ giác: kiểm lại số" });
        continue;
      }
      const [pred, angles] = solved;
      dev = bd[0] - pred;
      allowed = rss([bd[1], spread((...a) => { const s = quadBD(...a); return s ? s[0] : null; }, vs.map((v) => v[0]), vs.map((v) => v[1]))]);
      r.angles = Object.fromEntries(Object.entries(angles).map(([k, a]) => [k, round(a, 2)]));
      r.detail = `chéo BD tính từ 4 cạnh + AC = ${fmt(pred)}, ghi ${fmt(bd[0])}; góc ` +
        Object.entries(angles).map(([k, a]) => `${k} ${a.toFixed(2)}°`).join(", ");
    } else if (c.type === "rect_diagonal") {
      const a = get(c.a), b = get(c.b), dg = get(c.diagonal);
      used = [a, b, dg];
      if (r.missing.length) continue;
      const pred = Math.hypot(a[0], b[0]);
      dev = dg[0] - pred;
      allowed = rss([dg[1], (a[1] * a[0]) / pred, (b[1] * b[0]) / pred]);
      const cosg = (a[0] ** 2 + b[0] ** 2 - dg[0] ** 2) / (2 * a[0] * b[0]);
      const g = (Math.acos(Math.max(-1, Math.min(1, cosg))) * 180) / Math.PI;
      r.angles = { goc: round(g, 2) };
      r.detail = `chéo vuông góc phải là ${fmt(pred)}, ghi ${fmt(dg[0])}; góc giữa hai cạnh ${g.toFixed(2)}°`;
    } else if (c.type === "equal") {
      const vs = c.dims.map(get);
      used = vs;
      if (r.missing.length) continue;
      const cmp = (x, y) => x[0] - y[0] || x[1] - y[1];
      const sorted = [...vs].sort(cmp);
      const lo = sorted[0], hi = sorted[sorted.length - 1];
      dev = hi[0] - lo[0];
      allowed = rss([hi[1], lo[1]]);
      r.detail = `lớn nhất ${fmt(hi[0])}, nhỏ nhất ${fmt(lo[0])}`;
    } else if (c.type === "polygon") {
      evalPolygon(c, data, dims, measuredOnly, r);
      continue;
    } else if (c.type === "circle") {
      const p = get(c.perimeter), d = get(c.diameter);
      used = [p, d];
      if (r.missing.length) continue;
      const pred = p[0] / Math.PI;
      dev = d[0] - pred;
      allowed = rss([d[1], p[1] / Math.PI]);
      r.detail = `chu vi ${fmt(p[0])} -> đường kính ${pred.toFixed(0)}, ghi ${fmt(d[0])} (giả định tiết diện tròn)`;
    } else {
      r.detail = `chưa biết loại ràng buộc '${c.type}'`;
      continue;
    }
    if (num(c.tolerance)) allowed = c.tolerance;
    Object.assign(r, { ok: Math.abs(dev) <= allowed + 1e-9, deviation: round(dev, 1), allowed: round(allowed, 1), basis: basis(used) });
  }
  return results;
}

export function largeDeviation(d, data) {
  const s = data.settings, e = d.estimated, m = d.measured;
  if (unit(d) !== "mm" || !num(e) || !num(m)) return null;
  const diff = m - e;
  return Math.abs(diff) > s.large_dev_mm && Math.abs(diff) > s.large_dev_pct * Math.abs(e) ? round(diff, 1) : null;
}

export function largeDeviations(data) {
  return data.dimensions.flatMap((d) => {
    const diff = largeDeviation(d, data);
    return diff === null ? [] : [{ dim_id: d.dim_id, label: d.label, estimated: d.estimated, measured: d.measured, diff, status: d.status }];
  });
}

export function progress(data) {
  const out = {};
  for (const p of ["P1", "P2", "P3"]) {
    const rows = data.dimensions.filter((d) => d.priority === p && !d.datum);
    const done = rows.filter((d) => MEASURED_STATUS.includes(d.status)).length;
    const hidden = rows.filter((d) => d.status === "hidden").length;
    out[p] = { total: rows.length, measured: done, hidden, pct: rows.length ? round((100 * done) / rows.length, 1) : 100 };
  }
  return out;
}

export function fmt(v) {
  if (!num(v)) return "?";
  const s = String(Math.round(Math.abs(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (v < 0 && Math.round(Math.abs(v)) !== 0 ? "-" : "") + s;
}
