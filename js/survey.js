// Kiểm khép và tiến độ: bản JS của shared/survey.py (evaluate, large_deviations, progress).
// Phải cho cùng kết quả với bản Python; kiểm bằng khao-sat-phieu-do/tests/parity.mjs.

export const STATUS = { todo: "Chưa đo", done: "Đã đo", hidden: "Bị che", large_dev: "Sai lệch lớn" };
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
    default: return [];
  }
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
