// Ghi chú vẽ tay trên bản 2D: ngón tay hoặc Apple Pencil. Lưu cả nét vẽ (JSON, toạ độ theo hệ của hình mẫu,
// có lực nhấn) lẫn ảnh PNG đã ghép nền. Khi thấy Apple Pencil, tự chuyển sang "chỉ bút"
// để lòng bàn tay chạm màn hình không vẽ bậy.
import { VIEWBOX } from "./draw2d.js";

const [VX, VY, VW, VH] = VIEWBOX, PNG_SCALE = 4; // PNG 1840 x 1240
const PALETTE = [["#000000", "Đen"], ["#ff3b30", "Đỏ"], ["#007aff", "Xanh"]];
const SIZES = [[2, "Mảnh"], [4, "Vừa"], [8, "Đậm"]];

/** Chuyển SVG mẫu (dùng class CSS của app) thành SVG tự đủ kiểu dáng, để vẽ được lên canvas. */
export function standaloneSvg(svg) {
  // Cùng nét mảnh với app.css (bản sáng); ảnh SVG không nạp được font ngoài nên dùng font hệ thống.
  const css = `text{font-family:-apple-system,"Segoe UI",Roboto,sans-serif}
    .shape{fill:none;stroke:#000;stroke-width:1.6}.wall{fill:#ececf0;stroke:#8e8e93;stroke-width:1;stroke-dasharray:5 4}
    .ground{stroke:#000;stroke-width:1;stroke-dasharray:2 4}.diag{stroke:#8e8e93;stroke-width:1;stroke-dasharray:7 5}
    .corner{font-weight:700;font-size:15px;fill:#000}.note{font-size:12px;fill:#8e8e93}.ext{stroke:#8e8e93;stroke-width:.75}
    .dl{stroke:currentColor;stroke-width:1.1}.dim .tag{fill:#fff;stroke:currentColor;stroke-width:1}
    .dim text{font-size:16px;font-weight:600;fill:currentColor}.st-todo,.st-none{color:#8e8e93}.st-done,.st-datum{color:#248a3d}
    .st-hidden{color:#8944ab}.st-large_dev{color:#d70015}.thin{fill:none;stroke:#000;stroke-width:1}`;
  return svg.replace(/<svg([^>]*)>/, `<svg$1 width="${VW * PNG_SCALE}" height="${VH * PNG_SCALE}"><style>${css}</style>`);
}

function svgImage(svg) {
  return new Promise((resolve) => {
    if (!svg) return resolve(null);
    const url = URL.createObjectURL(new Blob([standaloneSvg(svg)], { type: "image/svg+xml" }));
    const img = new Image();
    img.onload = () => { resolve(img); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve(null); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

function paint(ctx, strokes, k) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    const p = s.points.map(([x, y, w]) => [x - VX, y - VY, w]); // hệ hình mẫu -> pixel canvas (chia k)
    if (!p.length) continue;
    ctx.strokeStyle = s.color;
    if (p.length === 1) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(p[0][0] * k, p[0][1] * k, (s.width * p[0][2] * k) / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    for (let i = 1; i < p.length; i++) { // từng đoạn, độ dày theo lực nhấn
      ctx.lineWidth = s.width * ((p[i - 1][2] + p[i][2]) / 2) * k;
      ctx.beginPath();
      ctx.moveTo(p[i - 1][0] * k, p[i - 1][1] * k);
      ctx.lineTo(p[i][0] * k, p[i][1] * k);
      ctx.stroke();
    }
  }
}

/**
 * Mở màn hình vẽ toàn màn. onSave({ png: Blob, strokes: object }) khi bấm Lưu.
 * svg: chuỗi SVG mẫu 2D (hoặc null: nền lưới trắng). title: tên cấu kiện.
 */
export async function openSketch({ svg, title, templateId, onSave }) {
  const bg = await svgImage(svg);
  const ov = document.createElement("div");
  ov.className = "sketch";
  ov.innerHTML = `
    <div class="sk-bar"><button data-a="cancel">Hủy</button><b class="grow">${title}</b><button class="primary" data-a="save">Lưu</button></div>
    <div class="sk-tools">
      ${PALETTE.map(([c, n], i) => `<button data-c="${c}" aria-label="${n}" aria-pressed="${i === 1}"><i style="background:${c}"></i></button>`).join("")}
      ${SIZES.map(([w, n], i) => `<button data-w="${w}" aria-pressed="${i === 1}">${n}</button>`).join("")}
      <button data-a="undo">Hoàn tác</button><button data-a="clear">Xóa hết</button>
      <button data-a="pen" aria-pressed="false">Chỉ bút</button>
    </div>
    <div class="sk-stage"><canvas></canvas></div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = "hidden";
  const stage = ov.querySelector(".sk-stage"), cv = ov.querySelector("canvas"), ctx = cv.getContext("2d");
  const strokes = [];
  let color = PALETTE[1][0], width = SIZES[1][0], penOnly = false, cur = null, scale = 1;

  function layout() {
    const r = stage.getBoundingClientRect();
    scale = Math.min(r.width / VW, r.height / VH);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    cv.style.width = VW * scale + "px";
    cv.style.height = VH * scale + "px";
    cv.width = Math.round(VW * scale * dpr);
    cv.height = Math.round(VH * scale * dpr);
    draw();
  }
  function draw() {
    const k = cv.width / VW;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    if (bg) ctx.drawImage(bg, 0, 0, cv.width, cv.height);
    else { // lưới mờ khi không có hình mẫu
      ctx.strokeStyle = "#e4e4e4"; ctx.lineWidth = 1;
      for (let x = 10; x <= VW; x += 20) { ctx.beginPath(); ctx.moveTo(x * k, 0); ctx.lineTo(x * k, cv.height); ctx.stroke(); }
      for (let y = 4; y <= VH; y += 20) { ctx.beginPath(); ctx.moveTo(0, y * k); ctx.lineTo(cv.width, y * k); ctx.stroke(); }
    }
    paint(ctx, strokes, k);
  }
  const ro = new ResizeObserver(layout);
  ro.observe(stage);

  const pt = (e) => {
    const r = cv.getBoundingClientRect();
    const p = e.pointerType === "pen" && e.pressure > 0 ? 0.4 + e.pressure * 1.2 : 1;
    return [+((e.clientX - r.left) / scale + VX).toFixed(1), +((e.clientY - r.top) / scale + VY).toFixed(1), +p.toFixed(2)];
  };
  const setPen = (on) => { penOnly = on; ov.querySelector('[data-a="pen"]').setAttribute("aria-pressed", on); };
  cv.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "pen" && !penOnly) setPen(true);
    if (penOnly && e.pointerType === "touch") return;
    if (cur) return; // một nét một lúc
    cv.setPointerCapture(e.pointerId);
    cur = { id: e.pointerId, s: { color, width, tool: e.pointerType, points: [pt(e)] } };
    strokes.push(cur.s);
    draw();
  });
  cv.addEventListener("pointermove", (e) => {
    if (!cur || e.pointerId !== cur.id) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) cur.s.points.push(pt(ev));
    draw();
  });
  const end = (e) => { if (cur && e.pointerId === cur.id) cur = null; };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);

  const close = () => { ro.disconnect(); ov.remove(); document.body.style.overflow = ""; };
  ov.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.c) { color = b.dataset.c; ov.querySelectorAll("[data-c]").forEach((x) => x.setAttribute("aria-pressed", x === b)); }
    if (b.dataset.w) { width = +b.dataset.w; ov.querySelectorAll("[data-w]").forEach((x) => x.setAttribute("aria-pressed", x === b)); }
    const a = b.dataset.a;
    if (a === "undo") { strokes.pop(); draw(); }
    if (a === "clear" && strokes.length && confirm("Xóa hết nét vẽ?")) { strokes.length = 0; draw(); }
    if (a === "pen") setPen(!penOnly);
    if (a === "cancel" && (!strokes.length || confirm("Bỏ ghi chú này?"))) close();
    if (a === "save") {
      if (!strokes.length) return close();
      const out = document.createElement("canvas");
      out.width = VW * PNG_SCALE;
      out.height = VH * PNG_SCALE;
      const o = out.getContext("2d");
      o.fillStyle = "#fff";
      o.fillRect(0, 0, out.width, out.height);
      if (bg) o.drawImage(bg, 0, 0, out.width, out.height);
      paint(o, strokes, PNG_SCALE);
      const png = await new Promise((res) => out.toBlob(res, "image/png"));
      close();
      onSave({ png, strokes: { viewBox: VIEWBOX, template: templateId || null, strokes } });
    }
  });
}
