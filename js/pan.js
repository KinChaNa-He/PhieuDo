// Phóng to, thu nhỏ, dời hình bằng hai ngón (như xem ảnh trên điện thoại), con lăn chuột trên máy tính.
// Một ngón: dời hình (mặc định) hoặc vẽ (khi có opts.draw). Khi ngón thứ hai chạm: hủy nét đang vẽ dở, chuyển sang phóng.
// Chạm không kéo vẫn thành "click" bình thường cho hình bên trong; sau khi kéo thì click bị chặn.

export function zoomable(box, content, opts = {}) {
  const min = opts.min ?? 0.5, max = opts.max ?? 16;
  let s = 1, tx = 0, ty = 0;
  const pts = new Map();
  let pinch = null, panFrom = null, moved = false, drawing = false;
  box.classList.add("zoomable");
  content.style.transformOrigin = "0 0";

  const apply = () => {
    content.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    opts.onChange?.({ s, tx, ty });
  };
  const rel = (e) => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  /** Điểm màn hình (client) -> toạ độ trong nội dung chưa phóng. */
  const toContent = (cx, cy) => { const r = box.getBoundingClientRect(); return [(cx - r.left - tx) / s, (cy - r.top - ty) / s]; };
  const zoomAt = (px, py, f) => {
    const ns = Math.min(max, Math.max(min, s * f));
    tx = px - ((px - tx) * ns) / s;
    ty = py - ((py - ty) * ns) / s;
    s = ns;
    apply();
  };

  box.addEventListener("pointerdown", (e) => {
    if (opts.accept && !opts.accept(e)) return;
    pts.set(e.pointerId, rel(e));
    try { box.setPointerCapture(e.pointerId); } catch { /* con trỏ giả lập hoặc đã nhả */ }
    moved = false;
    if (pts.size === 2) {
      if (drawing) { opts.draw.cancel(); drawing = false; }
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      panFrom = null;
    } else if (pts.size === 1) {
      if (opts.draw && opts.draw.wants(e)) { drawing = true; opts.draw.down(e); }
      else panFrom = rel(e);
    }
  });
  box.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = rel(e);
    pts.set(e.pointerId, p);
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      tx += m[0] - pinch.m[0];
      ty += m[1] - pinch.m[1];
      zoomAt(m[0], m[1], d / pinch.d);
      pinch = { d, m };
      moved = true;
    } else if (drawing) {
      opts.draw.move(e);
    } else if (panFrom) {
      const dx = p[0] - panFrom[0], dy = p[1] - panFrom[1];
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      tx += dx; ty += dy; panFrom = p;
      apply();
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (drawing && pts.size === 0) { opts.draw.up(e); drawing = false; }
    if (pts.size < 2) pinch = null;
    if (pts.size === 1) { panFrom = [...pts.values()][0]; }
    if (pts.size === 0) panFrom = null;
  };
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", (e) => { if (drawing) { opts.draw.cancel(); drawing = false; } up(e); });
  box.addEventListener("click", (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  box.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [px, py] = rel(e);
    zoomAt(px, py, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  return {
    reset() { s = 1; tx = 0; ty = 0; apply(); },
    zoom(f) { const r = box.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, f); },
    toContent,
    get scale() { return s; },
  };
}
