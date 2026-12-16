// Phác thảo hiện trường: vẽ bằng ngón tay hoặc Apple Pencil lên hình mẫu 2D, lên ảnh hiện trường, hoặc nền lưới.
// Một ngón (hay bút) để vẽ; hai ngón để phóng to, thu nhỏ, dời hình như xem ảnh — chạm ngón thứ hai thì nét đang vẽ dở bị hủy.
// Nét vẽ lưu theo toạ độ của nền (không theo màn hình), nên phóng to không làm lệch. Lưu cả nét (JSON, có lực nhấn)
// và ảnh PNG đã ghép nền. Khi thấy Apple Pencil, tự chuyển sang "chỉ bút" để lòng bàn tay chạm màn hình không vẽ bậy.
import { VIEWBOX } from "./draw2d.js";
import { zoomable } from "./pan.js";

const PNG_SCALE = 4; // hình mẫu: PNG 1840 x 1240
const PALETTE = [["#000000", "Đen"], ["#ff3b30", "Đỏ"], ["#007aff", "Xanh"]];
const SIZES = [[2, "Mảnh"], [4, "Vừa"], [8, "Đậm"]];

/** Chuyển SVG mẫu (dùng class CSS của app) thành SVG tự đủ kiểu dáng, để vẽ được lên canvas. */
export function standaloneSvg(svg) {
  const [, , VW, VH] = VIEWBOX;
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

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Nền phác thảo: { img, frame: [x0, y0, W, H] (hệ toạ độ lưu nét), out: [w, h] (cỡ PNG) } */
async function background({ svg, image }) {
  if (image) {
    const url = URL.createObjectURL(image);
    const img = await loadImage(url);
    URL.revokeObjectURL(url);
    if (img) {
      const W = 1000, H = Math.round((1000 * img.naturalHeight) / img.naturalWidth);
      const k = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
      return { img, frame: [0, 0, W, H], out: [Math.round(img.naturalWidth * k), Math.round(img.naturalHeight * k)], kind: "photo" };
    }
  }
  const [VX, VY, VW, VH] = VIEWBOX;
  let img = null;
  if (svg) {
    const url = URL.createObjectURL(new Blob([standaloneSvg(svg)], { type: "image/svg+xml" }));
    img = await loadImage(url);
    URL.revokeObjectURL(url);
  }
  return { img, frame: [VX, VY, VW, VH], out: [VW * PNG_SCALE, VH * PNG_SCALE], kind: svg ? "template" : "grid" };
}

function paint(ctx, strokes, frame, k) {
  const [X0, Y0] = frame;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    const p = s.points.map(([x, y, w]) => [x - X0, y - Y0, w]);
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
 * Mở màn phác thảo toàn màn. onSave({ png: Blob, strokes: object }) khi bấm Lưu.
 * svg: SVG mẫu 2D (nền); image: Blob ảnh hiện trường (nền, ưu tiên hơn svg); không có cả hai: nền lưới.
 */
export async function openSketch({ svg, image, title, templateId, onSave }) {
  const bg = await background({ svg, image });
  const [, , FW, FH] = bg.frame;
  const ov = document.createElement("div");
  ov.className = "sketch";
  ov.innerHTML = `
    <div class="sk-bar"><button data-a="cancel">Hủy</button><b class="grow">${title}</b><button class="primary" data-a="save">Lưu</button></div>
    <div class="sk-tools">
      ${PALETTE.map(([c, n], i) => `<button data-c="${c}" aria-label="${n}" aria-pressed="${i === 1}"><i style="background:${c}"></i></button>`).join("")}
      ${SIZES.map(([w, n], i) => `<button data-w="${w}" aria-pressed="${i === 1}">${n}</button>`).join("")}
      <button data-a="undo">Hoàn tác</button><button data-a="clear">Xóa hết</button>
      <button data-a="pen" aria-pressed="false">Chỉ bút</button><button data-a="fit">Vừa khung</button>
    </div>
    <div class="sk-stage"><div class="sk-paper"><canvas></canvas></div></div>
    <div class="sk-hint"><small>Một ngón hoặc bút để vẽ · hai ngón để phóng, dời</small></div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = "hidden";
  const stage = ov.querySelector(".sk-stage"), paper = ov.querySelector(".sk-paper"), cv = ov.querySelector("canvas"), ctx = cv.getContext("2d");
  const strokes = [];
  let color = PALETTE[1][0], width = SIZES[1][0], penOnly = false, cur = null;

  function layout() {
    const r = stage.getBoundingClientRect();
    const fit = Math.min(r.width / FW, r.height / FH);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    paper.style.width = FW * fit + "px";
    paper.style.height = FH * fit + "px";
    paper.style.left = (r.width - FW * fit) / 2 + "px";
    paper.style.top = (r.height - FH * fit) / 2 + "px";
    cv.width = Math.round(FW * fit * dpr * 2); // vẽ dư độ phân giải để phóng to vẫn nét
    cv.height = Math.round(FH * fit * dpr * 2);
    draw();
  }
  function draw() {
    const k = cv.width / FW;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    if (bg.img) ctx.drawImage(bg.img, 0, 0, cv.width, cv.height);
    else { // lưới mờ khi không có nền
      ctx.strokeStyle = "#e4e4e4"; ctx.lineWidth = 1;
      for (let x = 10; x <= FW; x += 20) { ctx.beginPath(); ctx.moveTo(x * k, 0); ctx.lineTo(x * k, cv.height); ctx.stroke(); }
      for (let y = 4; y <= FH; y += 20) { ctx.beginPath(); ctx.moveTo(0, y * k); ctx.lineTo(cv.width, y * k); ctx.stroke(); }
    }
    paint(ctx, strokes, bg.frame, k);
  }
  const ro = new ResizeObserver(layout);
  ro.observe(stage);

  // toạ độ chạm -> hệ toạ độ của nền (getBoundingClientRect đã gồm phép phóng của khung)
  const pt = (e) => {
    const r = cv.getBoundingClientRect();
    const p = e.pointerType === "pen" && e.pressure > 0 ? 0.4 + e.pressure * 1.2 : 1;
    return [+((e.clientX - r.left) * (FW / r.width) + bg.frame[0]).toFixed(1),
      +((e.clientY - r.top) * (FH / r.height) + bg.frame[1]).toFixed(1), +p.toFixed(2)];
  };
  const setPen = (on) => { penOnly = on; ov.querySelector('[data-a="pen"]').setAttribute("aria-pressed", on); };
  const z = zoomable(stage, paper, {
    min: 1, max: 12,
    draw: {
      wants: (e) => {
        if (e.pointerType === "pen" && !penOnly) setPen(true);
        return !(penOnly && e.pointerType === "touch"); // chỉ bút: ngón tay một chạm thì dời hình
      },
      down: (e) => { cur = { id: e.pointerId, s: { color, width, tool: e.pointerType, points: [pt(e)] } }; strokes.push(cur.s); draw(); },
      move: (e) => {
        if (!cur || e.pointerId !== cur.id) return;
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ev of evs.length ? evs : [e]) cur.s.points.push(pt(ev));
        draw();
      },
      up: () => { cur = null; },
      cancel: () => { if (cur) { strokes.splice(strokes.indexOf(cur.s), 1); cur = null; draw(); } }, // ngón thứ hai: bỏ nét dở
    },
  });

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
    if (a === "fit") z.reset();
    if (a === "cancel" && (!strokes.length || confirm("Bỏ phác thảo này?"))) close();
    if (a === "save") {
      if (!strokes.length) return close();
      const out = document.createElement("canvas");
      [out.width, out.height] = bg.out;
      const o = out.getContext("2d");
      o.fillStyle = "#fff";
      o.fillRect(0, 0, out.width, out.height);
      if (bg.img) o.drawImage(bg.img, 0, 0, out.width, out.height);
      paint(o, strokes, bg.frame, out.width / FW);
      const png = await new Promise((res) => out.toBlob(res, "image/png"));
      close();
      onSave({ png, strokes: { viewBox: bg.frame, background: bg.kind, template: templateId || null, strokes } });
    }
  });
}
