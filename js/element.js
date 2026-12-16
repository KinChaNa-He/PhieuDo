// Trang cấu kiện: thanh chuyển Hình học | Số đo | Ảnh | Vật liệu | Hư hỏng | Ghi chú.
// Mọi thay đổi ghi thẳng vào hồ sơ (S.data) rồi lưu IndexedDB qua C.save().

import { draw } from "./draw2d.js";
import { PHOTO_CAT, TYPE_LABEL } from "./browser.js";
import { viewsWith } from "./views2d.js";

const TABS = [["geo", "Hình học"], ["dims", "Số đo"], ["photo", "Ảnh"], ["mat", "Vật liệu"], ["dmg", "Hư hỏng"], ["note", "Ghi chú"]];
export const DAMAGE = { nut: "Nứt", tham: "Thấm, ẩm", muc: "Mục, mối mọt", bong_troc: "Bong tróc lớp hoàn thiện", ri_set: "Gỉ sét cốt thép, chi tiết kim loại",
  bien_dang: "Biến dạng, võng, nghiêng", reu_moc: "Rêu mốc, thực vật bám", mat_chi_tiet: "Mất, vỡ chi tiết", khac: "Khác" };
export const SEVERITY = { 1: "Nhẹ", 2: "Trung bình", 3: "Nặng" };
// Quy cách gợi ý theo loại cấu kiện (chỉ là nhãn, giá trị do người khảo sát ghi)
const SPEC_HINT = {
  slab: ["Loại vật liệu (gỗ, gạch, đá…)", "Quy cách thanh, viên (dài × rộng × dày)", "Kiểu lát", "Lớp hoàn thiện", "Tình trạng"],
  wall: ["Kết cấu tường (gạch, đá, gỗ…)", "Quy cách viên gạch", "Vữa xây, vữa trát", "Lớp hoàn thiện, màu sơn", "Tình trạng"],
  door: ["Vật liệu khung, cánh", "Kiểu cánh (pano, chớp, kính)", "Phụ kiện (bản lề, khóa)", "Lớp hoàn thiện", "Tình trạng"],
  window: ["Vật liệu khung, cánh", "Kiểu cánh (chớp, kính, song sắt)", "Phụ kiện", "Lớp hoàn thiện", "Tình trạng"],
  column: ["Vật liệu", "Tiết diện, chân tảng", "Lớp hoàn thiện", "Tình trạng"],
  molding: ["Vật liệu (vữa, đá, gỗ)", "Profile, số gờ", "Lớp hoàn thiện", "Tình trạng"],
  roof: ["Vật liệu lợp", "Quy cách viên ngói, tấm lợp", "Kết cấu đỡ", "Tình trạng"],
};

export function viewElement(view, C) {
  const { S, esc } = C;
  const el = S.els[S.route.id];
  if (!el) return C.back();
  const tab = S.route.tab || "geo";
  const s = C.elStatus(el);
  const filesOf = (pred) => S.files.filter((f) => f.element_id === el.id && pred(f));
  const counts = { dims: `${s.m}/${s.n}`, photo: filesOf((f) => f.kind === "photo").length || "", dmg: (el.damages || []).length || "",
    mat: el.material?.name ? "✓" : "", note: el.notes?.text || filesOf((f) => f.kind === "sketch_png").length ? "✓" : "" };
  view.innerHTML = `
    <div class="el-head"><div class="level-title">${esc(el.name)}</div>
      <p><small>${esc(el.id)} · ${esc(TYPE_LABEL[el.type] || el.type)} · ${esc(S.templates[el.template]?.label || el.template || "")}</small></p></div>
    <div class="tabs" role="tablist">${TABS.map(([k, t]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${t}${counts[k] ? `<small>${counts[k]}</small>` : ""}</button>`).join("")}</div>
    <div id="el-body"></div>`;
  view.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { S.route.tab = b.dataset.tab; viewElement(view, C); }));
  const body = view.querySelector("#el-body");
  ({ geo: tabGeo, dims: tabDims, photo: tabPhoto, mat: tabMat, dmg: tabDmg, note: tabNote }[tab] || tabGeo)(body, el, C);
}

function bindDims(box, C) {
  box.querySelectorAll("[data-dim]").forEach((b) => {
    b.addEventListener("click", () => C.openSheet(b.dataset.dim));
    b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && C.openSheet(b.dataset.dim));
  });
}

function tabGeo(box, el, C) {
  const { S, esc } = C;
  const { svg } = draw(el, S.dims);
  box.innerHTML = `<div class="el-layout"><div class="left">
      ${svg ? `<div class="figure">${svg}</div><p><small>Chạm vào con số để nhập. Sơ đồ không theo tỷ lệ (riêng phòng đa giác vẽ theo số);
        số có dấu ~ là ước lượng, nét đứt là chưa đo.</small></p>`
        : `<p><small>Loại cấu kiện này chưa có hình mẫu 2D; nhập ở thẻ Số đo.</small></p>`}
      ${el.note ? `<p><small>${esc(el.note)}</small></p>` : ""}
    </div><div class="right">
      <h2>Mô hình 3D riêng cấu kiện</h2>
      <div id="el-3d" class="mini3d"><p class="pad"><small>Đang nạp…</small></p></div>
      <div class="list">
        <button class="cell nav" id="g-sk"><span class="lbl">Phác thảo trên hình</span></button>
        <button class="cell nav" id="g-3d"><span class="lbl">Xem vị trí trong mô hình tổng thể</span></button>
        ${viewsWith(S.data, el.id).map((v) => `<button class="cell nav" data-ev="${esc(v.id)}"><span class="lbl">Trên ${esc(v.name)}</span></button>`).join("")}
      </div></div></div>`;
  bindDims(box, C);
  box.querySelector("#g-sk").onclick = () => C.sketch(el, { svg, title: el.name, templateId: el.template });
  box.querySelector("#g-3d").onclick = () => C.go({ view: "v3d", pick: el.id, level: el.level });
  box.querySelectorAll("[data-ev]").forEach((b) => (b.onclick = () => C.go({ view: "elev", id: b.dataset.ev, focus: el.id })));
  C.mini3d(box.querySelector("#el-3d"), el);
}

function tabDims(box, el, C) {
  const { S } = C;
  const dims = C.elementDims(el);
  const res = C.constraintsFor(dims.map((d) => d.dim_id));
  box.innerHTML = `<h2>Kích thước (${dims.length})</h2><div class="dims">${dims.map(C.dimRow).join("") || `<p><small>Không có kích thước.</small></p>`}</div>
    <div class="pad" style="margin-top:10px"><button id="d-next" class="primary" style="width:100%">Đo tiếp kích thước ưu tiên</button></div>
    <h2>Kiểm tra sai số khép</h2><div class="list">${res.map(C.resCard).join("") || `<div class="cell"><span class="lbl muted">Không có ràng buộc.</span></div>`}</div>`;
  bindDims(box, C);
  box.querySelector("#d-next").onclick = () => C.nextDim({ element: el.id });
}

function photoGrid(files, C) {
  return `<div class="pgrid">${files.map((f) => `<button class="ph" data-fid="${f.id}"><img alt="" data-src="${f.id}">
    <small>${C.esc(PHOTO_CAT[f.kind === "sketch_png" ? "phac_thao" : f.category || "hien_trang"] || "")}${f.caption ? " · " + C.esc(f.caption) : ""}</small></button>`).join("")}</div>`;
}

function fillThumbs(box, files, C) {
  box.querySelectorAll("img[data-src]").forEach((img) => {
    const f = files.find((x) => String(x.id) === img.dataset.src);
    if (f) img.src = C.thumbUrl(f);
  });
  box.querySelectorAll("[data-fid]").forEach((b) => (b.onclick = () => {
    const idx = files.findIndex((x) => String(x.id) === b.dataset.fid);
    C.openPhotos(files, idx);
  }));
}

function tabPhoto(box, el, C) {
  const { S } = C;
  const cat = S.photoCat || "hien_trang";
  const files = S.files.filter((f) => f.element_id === el.id && f.kind === "photo");
  box.innerHTML = `<h2>Loại ảnh sẽ chụp</h2>
    <div class="seg wrap pad">${Object.entries(PHOTO_CAT).filter(([k]) => k !== "phac_thao").map(([k, v]) =>
      `<button data-pc="${k}" aria-pressed="${k === cat}">${v}</button>`).join("")}</div>
    ${cat === "tiet_dien" ? `<p><small>Ảnh tiết diện: đặt thước hoặc vật chuẩn sát mặt phẳng tiết diện, chụp vuông góc. App sẽ hỏi độ dài thước để dựng profile sau.</small></p>` : ""}
    <div class="grid2" style="margin-top:10px"><button id="p-cam">Chụp ảnh</button><button id="p-lib">Chọn từ thư viện</button></div>
    <h2>Ảnh của cấu kiện (${files.length})</h2>${files.length ? photoGrid(files, C) : `<p><small>Chưa có ảnh.</small></p>`}`;
  box.querySelectorAll("[data-pc]").forEach((b) => (b.onclick = () => { S.photoCat = b.dataset.pc; tabPhoto(box, el, C); }));
  const shoot = (multiple) => C.takePhoto({ elementId: el.id, category: S.photoCat || "hien_trang", multiple, after: () => tabPhoto(box, el, C) });
  box.querySelector("#p-cam").onclick = () => shoot(false);
  box.querySelector("#p-lib").onclick = () => shoot(true);
  fillThumbs(box, files, C);
}

function tabMat(box, el, C) {
  const { esc } = C;
  const m = el.material || { name: "", description: "", specs: (SPEC_HINT[el.type] || ["Vật liệu", "Quy cách", "Lớp hoàn thiện", "Tình trạng"]).map((label) => ({ label, value: "" })), photos: [] };
  const files = C.S.files.filter((f) => f.element_id === el.id && f.kind === "photo" && f.category === "vat_lieu");
  box.innerHTML = `<h2>Vật liệu</h2><div class="list">
      <label class="cell"><span class="lbl">Tên vật liệu</span><input id="m-name" class="inl" value="${esc(m.name)}" placeholder="vd. Sàn gỗ căm xe"></label>
      <label class="cell col"><span class="lbl">Mô tả</span><textarea id="m-desc" rows="2" placeholder="Nguồn gốc, niên đại, đặc điểm nhận dạng">${esc(m.description || "")}</textarea></label></div>
    <h2>Quy cách</h2><div class="list" id="m-specs">${(m.specs || []).map((x, i) => `<div class="cell spec">
      <input class="sl" data-i="${i}" data-k="label" value="${esc(x.label)}" placeholder="Hạng mục">
      <input class="sv" data-i="${i}" data-k="value" value="${esc(x.value || "")}" placeholder="Ghi nhận">
      <button class="icon danger" data-del="${i}" aria-label="Xóa dòng">−</button></div>`).join("")}
      <button class="cell" id="m-add"><span class="lbl">Thêm dòng quy cách</span></button></div>
    <div class="grid2" style="margin-top:10px"><button id="m-cam">Chụp ảnh vật liệu</button><button id="m-lib">Chọn từ thư viện</button></div>
    <h2>Ảnh vật liệu (${files.length})</h2>${files.length ? photoGrid(files, C) : `<p><small>Chưa có ảnh vật liệu. Nên chụp cận cảnh có thước, và một ảnh toàn cảnh vị trí lấy mẫu.</small></p>`}`;
  const commit = async () => {
    el.material = { name: box.querySelector("#m-name").value.trim(), description: box.querySelector("#m-desc").value.trim(),
      specs: [...box.querySelectorAll("#m-specs .spec")].map((r) => ({ label: r.querySelector(".sl").value.trim(), value: r.querySelector(".sv").value.trim() }))
        .filter((x) => x.label || x.value),
      photos: files.map((f) => f.name) };
    await C.save();
  };
  box.querySelectorAll("input, textarea").forEach((i) => (i.onchange = commit));
  box.querySelector("#m-add").onclick = async () => { await commit(); el.material.specs.push({ label: "", value: "" }); tabMat(box, el, C); };
  box.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    el.material = el.material || m;
    await commit();
    el.material.specs.splice(+b.dataset.del, 1);
    await C.save();
    tabMat(box, el, C);
  }));
  const shoot = (multiple) => C.takePhoto({ elementId: el.id, category: "vat_lieu", multiple, after: async () => { await commit(); tabMat(box, el, C); } });
  box.querySelector("#m-cam").onclick = () => shoot(false);
  box.querySelector("#m-lib").onclick = () => shoot(true);
  fillThumbs(box, files, C);
}

function tabDmg(box, el, C) {
  const { S, esc } = C;
  const list = el.damages || [];
  const views = viewsWith(S.data, el.id);
  box.innerHTML = `<h2>Hư hỏng, xuống cấp (${list.length})</h2>
    <div class="list">${list.map((d, i) => `<button class="cell nav" data-di="${i}"><span class="bar sev${d.severity}"></span>
      <span class="lbl">${esc(DAMAGE[d.type] || d.type)} · ${esc(SEVERITY[d.severity])}<small>${esc(d.id)}${d.location ? " · " + esc(d.location) : ""}${d.size ? " · " + esc(d.size) : ""}${d.pin ? " · đã ghim" : ""}</small></span>
      <span class="val">${(d.photos || []).length ? (d.photos.length + " ảnh") : ""}</span></button>`).join("")}
      <button class="cell" id="h-add"><span class="lbl">Ghi nhận hư hỏng mới</span></button></div>
    <div id="h-form"></div>`;
  const form = box.querySelector("#h-form");
  const edit = (i) => {
    const d = i === null ? { id: nextId(S.data), type: "nut", severity: 1, location: "", size: "", note: "", photos: [] } : list[i];
    const photos = S.files.filter((f) => f.element_id === el.id && f.damage_id === d.id);
    form.innerHTML = `<h2>${i === null ? "Hư hỏng mới" : "Hư hỏng " + esc(d.id)}</h2><div class="list">
      <label class="cell"><span class="lbl">Loại</span><select id="h-type">${Object.entries(DAMAGE).map(([k, v]) => `<option value="${k}" ${k === d.type ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <div class="cell"><span class="lbl">Mức độ</span><span class="seg">${Object.entries(SEVERITY).map(([k, v]) => `<button data-sev="${k}" aria-pressed="${+k === d.severity}">${v}</button>`).join("")}</span></div>
      <label class="cell"><span class="lbl">Vị trí</span><input id="h-loc" class="inl" value="${esc(d.location)}" placeholder="vd. góc trên ô cửa, cao 2,1 m"></label>
      <label class="cell"><span class="lbl">Kích thước</span><input id="h-size" class="inl" value="${esc(d.size)}" placeholder="vd. vết nứt dài 600, rộng 2 mm"></label>
      <label class="cell col"><span class="lbl">Mô tả, nguyên nhân dự kiến</span><textarea id="h-note" rows="2">${esc(d.note)}</textarea></label></div>
      <div class="grid2" style="margin-top:10px"><button id="h-cam">Chụp ảnh hư hỏng</button>
        <button id="h-pin" ${views.length ? "" : "disabled"}>${d.pin ? "Ghim lại trên mặt đứng" : "Ghim trên mặt đứng"}</button></div>
      ${photos.length ? photoGrid(photos, C) : ""}
      <div class="grid2" style="margin-top:10px"><button id="h-del" class="danger">${i === null ? "Hủy" : "Xóa ghi nhận"}</button><button id="h-save" class="primary">Lưu</button></div>`;
    let sev = d.severity;
    form.querySelectorAll("[data-sev]").forEach((b) => (b.onclick = () => { sev = +b.dataset.sev; form.querySelectorAll("[data-sev]").forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
    const read = () => Object.assign(d, { type: form.querySelector("#h-type").value, severity: sev, location: form.querySelector("#h-loc").value.trim(),
      size: form.querySelector("#h-size").value.trim(), note: form.querySelector("#h-note").value.trim() });
    const store = async () => { read(); if (!list.includes(d)) { el.damages = list; list.push(d); } await C.save(); };
    form.querySelector("#h-save").onclick = async () => { await store(); C.toast(`Đã lưu ${d.id}`); tabDmg(box, el, C); };
    form.querySelector("#h-del").onclick = async () => {
      if (i === null) return tabDmg(box, el, C);
      if (!confirm(`Xóa ghi nhận ${d.id}? Ảnh đã chụp vẫn giữ trong hồ sơ ảnh.`)) return;
      list.splice(i, 1); await C.save(); tabDmg(box, el, C);
    };
    form.querySelector("#h-cam").onclick = async () => {
      await store();
      C.takePhoto({ elementId: el.id, category: "hu_hong", damageId: d.id, after: () => { d.photos = S.files.filter((f) => f.damage_id === d.id).map((f) => f.name); C.save(); edit(list.indexOf(d)); } });
    };
    form.querySelector("#h-pin").onclick = async () => { await store(); C.go({ view: "elev", id: views[0].id, focus: el.id, pin: d.id }); };
    bindThumbs(form, photos, C);
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  box.querySelectorAll("[data-di]").forEach((b) => (b.onclick = () => edit(+b.dataset.di)));
  box.querySelector("#h-add").onclick = () => edit(null);
}

function bindThumbs(box, files, C) { fillThumbs(box, files, C); }

function nextId(data) {
  let n = 0;
  for (const e of data.elements) for (const d of e.damages || []) { const m = /^HH-(\d+)$/.exec(d.id); if (m) n = Math.max(n, +m[1]); }
  return "HH-" + String(n + 1).padStart(2, "0");
}

function tabNote(box, el, C) {
  const { S, esc } = C;
  const sketches = S.files.filter((f) => f.element_id === el.id && f.kind === "sketch_png");
  const photos = S.files.filter((f) => f.element_id === el.id && f.kind === "photo" && ["chi_tiet", "hien_trang"].includes(f.category || "hien_trang"));
  box.innerHTML = `<h2>Ghi chú hiện trường</h2><div class="list"><label class="cell col">
      <textarea id="n-text" rows="5" placeholder="Hiện trạng, dấu vết cải tạo, cấu tạo quan sát được, điều cần đo lại…">${esc(el.notes?.text || "")}</textarea></label></div>
    <div class="grid2" style="margin-top:10px"><button id="n-sk">Phác thảo mới</button><button id="n-cam">Chụp ảnh chi tiết</button></div>
    <h2>Phác thảo (${sketches.length})</h2>${sketches.length ? photoGrid(sketches, C) : `<p><small>Chưa có phác thảo.</small></p>`}
    <h2>Ảnh hiện trạng và chi tiết (${photos.length})</h2>${photos.length ? photoGrid(photos, C) : ""}`;
  box.querySelector("#n-text").onchange = async (e) => {
    el.notes = { ...(el.notes || {}), text: e.target.value.trim(), photos: el.notes?.photos || [] };
    await C.save();
    C.toast("Đã lưu ghi chú");
  };
  box.querySelector("#n-sk").onclick = () => C.sketch(el, { svg: draw(el, S.dims).svg, title: el.name, templateId: el.template });
  box.querySelector("#n-cam").onclick = () => C.takePhoto({ elementId: el.id, category: "chi_tiet", after: () => {
    el.notes = { ...(el.notes || { text: "" }), photos: S.files.filter((f) => f.element_id === el.id && f.category === "chi_tiet").map((f) => f.name) };
    C.save(); tabNote(box, el, C);
  } });
  fillThumbs(box, sketches.concat(photos), C);
}
