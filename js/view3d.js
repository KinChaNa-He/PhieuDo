// Xem 3D khung xương: mỗi cấu kiện một khối bao (element.box, mm) tô màu theo trạng thái đo.
// Chạm (không kéo) để chọn. Khối bao "toàn khối" và "phòng" trong suốt và được chọn sau cùng,
// để chạm trúng tường, cửa bên trong. Nạp lười: app chỉ import file này khi mở màn 3D.

import * as THREE from "three";
import { OrbitControls } from "../vendor/three/OrbitControls.js";
import { polygonOutline } from "./survey.js";

// Cùng bảng màu trạng thái với app.css (dịu, kiểu màu hệ thống iOS): xám, cam, xanh lá, đỏ, tím
export const COLORS = { "s-none": "#e5e5ea", "s-part": "#ffb340", "s-all": "#5ac979", "s-bad": "#ff6961", "s-hidden": "#c38fe0" };
const CONTAINERS = new Set(["building", "room"]);

/** Hệ khảo sát (X, Y, Z lên, mm) -> three.js (Y lên, m): (X, Z, -Y) / 1000 */
const toThree = (x, y, z) => new THREE.Vector3(x / 1000, z / 1000, -y / 1000);

export function mount(container, data, { statusOf, onPick, dark }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.appendChild(renderer.domElement);
  renderer.domElement.style.touchAction = "none";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(dark ? "#1c1c1e" : "#ffffff");
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-3, 6, 4);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 1000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = true;

  const meshes = [];
  const edgeColor = dark ? 0xd1d1d6 : 0x3a3a3c;
  for (const el of data.elements) {
    if (!el.box) continue;
    const [x0, y0, z0] = el.box.min, [x1, y1, z1] = el.box.max;
    const a = toThree(x0, y0, z0), b = toThree(x1, y1, z1);
    const size = new THREE.Vector3(Math.abs(b.x - a.x) || 0.01, Math.abs(b.y - a.y) || 0.01, Math.abs(b.z - a.z) || 0.01);
    let geo = new THREE.BoxGeometry(size.x, size.y, size.z), extruded = false;
    if (el.geometry) { // đa giác: đùn đường bao đã tam giác hóa (số đo, thiếu thì ước lượng)
      const o = polygonOutline(el, data, false, 10);
      if (o.outline) {
        const sh = new THREE.Shape(o.outline.map(([x, y]) => new THREE.Vector2(x / 1000, y / 1000)));
        geo = new THREE.ExtrudeGeometry(sh, { depth: Math.max((z1 - z0) / 1000, 0.01), bevelEnabled: false });
        extruded = true;
      }
    }
    const isBox = CONTAINERS.has(el.type);
    const mat = new THREE.MeshLambertMaterial({ transparent: isBox, opacity: el.type === "building" ? 0.07 : isBox ? 0.28 : 1,
      depthWrite: !isBox, emissive: 0x000000 });
    const mesh = new THREE.Mesh(geo, mat);
    if (extruded) { mesh.rotation.x = -Math.PI / 2; mesh.position.set(0, z0 / 1000, 0); } // (X, Y, d) -> (X, d, -Y)
    else mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.userData = { id: el.id, level: el.level, container: isBox, type: el.type, opacity: mat.opacity, transparent: mat.transparent };
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: isBox ? 0.3 : 0.7 }));
    mesh.add(edges);
    scene.add(mesh);
    meshes.push(mesh);
  }

  function recolor() {
    for (const m of meshes) m.material.color.set(COLORS[statusOf(m.userData.id)] || COLORS["s-none"]);
  }
  recolor();

  function fit() {
    const box = new THREE.Box3();
    meshes.filter((m) => m.visible).forEach((m) => box.expandByObject(m));
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    const dist = r / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
    controls.target.copy(c);
    camera.position.copy(c).add(new THREE.Vector3(-0.75, 0.55, 0.85).normalize().multiplyScalar(dist)); // nhìn mặt tiền chéo
    camera.near = dist / 200;
    camera.far = dist * 20;
    camera.updateProjectionMatrix();
    controls.update();
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = w + "px";
    renderer.domElement.style.height = h + "px";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();
  fit();

  let selected = null;
  function select(id) {
    if (selected) selected.material.emissive.set(0x000000);
    selected = meshes.find((m) => m.userData.id === id) || null;
    if (selected) selected.material.emissive.set(0x1144ff);
  }

  // Chạm = nhấn và nhả gần cùng chỗ; kéo là xoay, không chọn.
  const ray = new THREE.Raycaster();
  let down = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY, e.pointerId]; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || down[2] !== e.pointerId || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return;
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hits = ray.intersectObjects(meshes.filter((m) => m.visible), false);
    const hit = hits.find((h) => !h.object.userData.container) || hits.find((h) => h.object.userData.type === "room") || hits[0];
    select(hit ? hit.object.userData.id : null);
    onPick(hit ? hit.object.userData.id : null);
  });

  let raf = 0;
  const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
  loop();

  let hl = null;
  /** Làm nổi một cấu kiện (phòng), các khối khác mờ đi. null: trả lại như cũ. */
  function highlight(id) {
    hl = id;
    for (const m of meshes) {
      const u = m.userData, on = !id || u.id === id;
      m.material.transparent = id ? true : u.transparent;
      m.material.opacity = on ? (id && u.container ? 0.55 : u.opacity) : 0.08;
      m.material.depthWrite = on && !u.container;
      m.children.forEach((c) => (c.material.opacity = on ? (u.container ? 0.3 : 0.7) : 0.08));
    }
  }

  return {
    select,
    highlight,
    /** Chỉ hiện các cấu kiện trong tập ids (null: hiện tất cả), rồi căn khung nhìn. */
    isolate(ids) {
      for (const m of meshes) m.visible = !ids || ids.has(m.userData.id);
      fit();
    },
    recolor,
    fit,
    /** level: chỉ hiện một tầng (null = tất cả; khối "toàn khối" ẩn khi lọc tầng). containers: hiện khối toàn khối và phòng. */
    filter({ level = null, containers = true } = {}) {
      for (const m of meshes) {
        const inLevel = !level || (m.userData.level === level && m.userData.type !== "building");
        m.visible = inLevel && (containers || !m.userData.container);
      }
      fit();
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      for (const m of meshes) {
        m.geometry.dispose();
        m.material.dispose();
        m.children.forEach((c) => { c.geometry.dispose(); c.material.dispose(); });
      }
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
