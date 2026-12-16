// Xem ảnh toàn màn như app Ảnh: chụm hai ngón để phóng, kéo để dời, vuốt ngang (khi chưa phóng) sang ảnh kế.
// Dưới ảnh: loại ảnh, chú thích, độ dài thước tham chiếu (ảnh tiết diện). Sửa là lưu ngay qua onEdit.

import { zoomable } from "./pan.js";
import { PHOTO_CAT } from "./browser.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function openViewer(files, index, { onEdit, onDelete, onSketch, label } = {}) {
  let i = index;
  const ov = document.createElement("div");
  ov.className = "viewer";
  ov.innerHTML = `
    <div class="vw-bar"><button data-a="close">Đóng</button><b class="grow vw-count"></b>
      ${onSketch ? `<button data-a="sketch">Vẽ lên ảnh</button>` : ""}${onDelete ? `<button data-a="del" class="danger">Xóa</button>` : ""}</div>
    <div class="vw-stage"><img alt=""></div>
    <div class="vw-info"></div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = "hidden";
  const stage = ov.querySelector(".vw-stage"), img = ov.querySelector("img"), info = ov.querySelector(".vw-info");
  const z = zoomable(stage, img, { min: 1, max: 10 });
  let url = null;

  function show() {
    const f = files[i];
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(f.blob);
    img.src = url;
    z.reset();
    ov.querySelector(".vw-count").textContent = `${i + 1} / ${files.length}`;
    const isPhoto = f.kind === "photo";
    info.innerHTML = `<small>${esc(label ? label(f) : f.name)}</small>
      ${isPhoto && onEdit ? `<div class="seg vw-cat">${Object.entries(PHOTO_CAT).filter(([k]) => k !== "phac_thao").map(([k, v]) =>
        `<button data-cat="${k}" aria-pressed="${(f.category || "hien_trang") === k}">${v}</button>`).join("")}</div>
      <input class="vw-cap" placeholder="Chú thích ảnh (vị trí, hướng chụp, nội dung)" value="${esc(f.caption || "")}">
      ${f.category === "tiet_dien" ? `<label class="row"><small class="grow">Độ dài thước tham chiếu trong ảnh (mm)</small>
        <input class="vw-ref" inputmode="decimal" style="width:110px" value="${f.scale_ref_mm ?? ""}"></label>` : ""}` : ""}`;
    info.querySelectorAll("[data-cat]").forEach((b) => (b.onclick = async () => { await onEdit(f, { category: b.dataset.cat }); show(); }));
    const cap = info.querySelector(".vw-cap");
    if (cap) cap.onchange = () => onEdit(f, { caption: cap.value.trim() });
    const ref = info.querySelector(".vw-ref");
    if (ref) ref.onchange = () => { const v = parseFloat(ref.value.replace(",", ".")); onEdit(f, { scale_ref_mm: Number.isFinite(v) ? v : null }); };
  }
  // vuốt ngang khi ảnh chưa phóng: sang ảnh kế
  let sw = null;
  stage.addEventListener("pointerdown", (e) => { sw = z.scale <= 1.01 && e.isPrimary ? [e.clientX, e.clientY] : null; });
  stage.addEventListener("pointerup", (e) => {
    if (!sw || z.scale > 1.01) return;
    const dx = e.clientX - sw[0], dy = e.clientY - sw[1];
    sw = null;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 80) { i = (i + (dx < 0 ? 1 : -1) + files.length) % files.length; show(); }
    else z.reset();
  });
  const close = () => { if (url) URL.revokeObjectURL(url); ov.remove(); document.body.style.overflow = ""; };
  ov.querySelector(".vw-bar").addEventListener("click", async (e) => {
    const a = e.target.closest("button")?.dataset.a;
    if (a === "close") close();
    if (a === "sketch") { const f = files[i]; close(); onSketch(f); }
    if (a === "del" && confirm("Xóa ảnh này khỏi hồ sơ?")) {
      await onDelete(files[i]);
      files.splice(i, 1);
      if (!files.length) return close();
      i = Math.min(i, files.length - 1);
      show();
    }
  });
  show();
}
