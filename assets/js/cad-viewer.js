// Interactive CAD viewer for the Rubbish Wrangler assembly.
// Orbit/zoom, click a part to identify it, highlight a subsystem, exploded view, spinning parts.
// Part names come from the Onshape export; edit RENAME / SUBSYSTEM_RULES below to tidy them.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const SUBSYSTEMS = {
  frame:      { label: 'Frame & structure',   color: '#8A9690' },
  drive:      { label: 'Drive & suspension',  color: '#C8962E' },
  collection: { label: 'Sweeper & conveyor',  color: '#2F7D4A' },
  storage:    { label: 'Trash bag holder',    color: '#7A5AA6' },
  electrical: { label: 'Electronics',         color: '#2E6FA8' },
  other:      { label: 'Other parts',         color: '#9AA39D' },
};
// First match wins. Tested against the top-level part/assembly name and then the part's own name.
const SUBSYSTEM_RULES = [
  [/trash bag|bag bracket|trash holder/i, 'storage'],
  [/electronics/i, 'electrical'],
  [/sweep|brush|screw strip|conv|roller|htd|gt2|ramp|l_tooth|tension|patikil|test belt|timing belt|rod 12mm/i, 'collection'],
  [/hub motor|tire|trailing arm|shock|caster|bearing|kp001/i, 'drive'],
  [/frame|bracket|2020|side ?mount|angle/i, 'frame'],
];
const RENAME = [
  [/^(Im so "tire"d|Drive Motor Tire)$/i, 'Drive wheel tire'],
  [/^LW_(Left|Right) Panel$/i, 'Lower side panel ($1)'],
  [/^UP_(Left|Right) Panel$/i, 'Upper side panel ($1)'],
  [/^(L|R)_Inner Panel$/i, 'Inner side panel ($1)'],
  [/^Front$/i, 'Front panel'],
  [/^Back$/i, 'Back panel'],
  [/^Paneling Assembly$/i, 'Body panels'],
  [/^Test Belt$/i, 'Conveyor belt'],
  [/^Center Ramp.*$/i, 'Center ramp section'],
  [/^Brush$/i, 'Sweeper finger (TPU)'],
  [/^KP001_12$/i, 'Pillow block bearing (12 mm)'],
  [/^PATIKIL DC24V 625RPM motor$/i, 'Sweeper motor (24 V, 625 rpm)'],
  [/^Screw Strips v[\d.]+$/i, 'Finger retaining strip'],
  [/^Brush Holder V[\d.]+ ?(\w?)$/i, 'Sweeper core'],
  [/^Bearing model 6001-2RS$/i, 'Bearing (6001-2RS)'],
  [/^Conv_Idle_PVC$/i, 'Conveyor idler roller (PVC)'],
  [/^Conv_(.*)$/i, 'Conveyor $1'],
  [/^2020_45° Angle$|^2020_45Â° Angle$/i, '2020 extrusion 45° brace'],
];
const HIDE = [/^drill jig$/i];          // fixtures that aren't part of the robot
const PANELS = /^Paneling Assembly/i;   // sub-assembly toggled by "Hide paneling"
// Parts that spin when "Spin parts" is on: [name regex, axis ('long' | 'short'), speed rad/s]
const SPIN = [
  [/^Sweeper Assembly/i, 'sweeper', 6],
  [/tire/i, 'short', 3],
  [/^(MainRoller|MainRoller_Small|ROLLERCENTER|Conv_Idle_PVC)$/i, 'long', 4],
];

const nm = (o) => (o && (o.userData.rawName ?? o.name)) || '';
const clean = (n) => (n || '').replace(/^occurrence of /, '').replace(/\s*<\d+>$/, '').trim();
const prettyName = (n) => { for (const [re, to] of RENAME) if (re.test(n)) return n.replace(re, to); return n.replace(/_/g, ' '); };
const subsystemOf = (...names) => {
  for (const n of names) for (const [re, s] of SUBSYSTEM_RULES) if (re.test(n)) return s;
  return 'other';
};

export function mount(root) {
  const src = root.dataset.src;
  const stage = root.querySelector('.cad-stage');
  const status = root.querySelector('.cad-status');
  const info = root.querySelector('.cad-info');
  const legend = root.querySelector('.cad-legend');
  const explode = root.querySelector('.cad-explode');
  const spinBtn = root.querySelector('.cad-spin');
  const resetBtn = root.querySelector('.cad-reset');
  const panelBtn = root.querySelector('.cad-panels');
  let panelMeshes = [];

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9690, 0.6));
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;

  let parts = [];          // { obj, name, sub, home, dir }
  let meshes = [];         // { mesh, part, mat }
  let spinners = [];       // { pivot, axis, speed }
  let spinning = false, focusSub = null, selected = null, home = null, needsRender = true;
  const clock = new THREE.Clock();

  const resize = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); needsRender = true;
  };
  new ResizeObserver(resize).observe(stage);
  controls.addEventListener('change', () => (needsRender = true));

  function applyLook() {
    for (const m of meshes) {
      const dim = focusSub && m.part.sub !== focusSub;
      m.mat.transparent = dim || m.base.transparent;
      m.mat.opacity = dim ? 0.08 : m.base.opacity;
      m.mat.depthWrite = !dim;
      m.mat.emissive.setHex(selected && m.part === selected ? 0x7a5e1e : 0x000000);
    }
    legend.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sub === focusSub)));
    needsRender = true;
  }

  function showInfo(part) {
    if (!part) { info.innerHTML = '<span class="cad-hint">Click a part to identify it.</span>'; return; }
    const s = SUBSYSTEMS[part.sub];
    info.innerHTML = `<b>${part.label}</b><span class="cad-chip" style="--c:${s.color}">${s.label}</span>` +
      (part.group ? `<span class="cad-sub">in ${part.group}</span>` : '');
  }

  function frameModel() {
    const box = new THREE.Box3().setFromObject(home.root);
    const c = box.getCenter(new THREE.Vector3()), d = box.getSize(new THREE.Vector3()).length();
    controls.target.copy(c);
    camera.position.set(c.x + d * 0.75, c.y + d * 0.42, c.z + d * 0.85);
    camera.near = d / 100; camera.far = d * 20; camera.updateProjectionMatrix();
    controls.minDistance = d * 0.3; controls.maxDistance = d * 4;
    controls.update(); needsRender = true;
  }

  function addSpinner(obj, mode, speed) {
    // Rotate obj (or its children for 'sweeper') about an axis through its bbox centre.
    obj.updateWorldMatrix(true, true);
    let targets = [obj], refBox;
    if (mode === 'sweeper') {
      targets = obj.children.filter((c) => !/belt/i.test(clean(nm(c))));
      let rod = null; obj.traverse((c) => { if (!rod && /sweeper rod/i.test(nm(c))) rod = c; }); rod = rod || obj;
      refBox = new THREE.Box3().setFromObject(rod);
      mode = 'long';
    } else refBox = new THREE.Box3().setFromObject(obj);
    const size = refBox.getSize(new THREE.Vector3()), center = refBox.getCenter(new THREE.Vector3());
    const dims = [size.x, size.y, size.z];
    const i = mode === 'long' ? dims.indexOf(Math.max(...dims)) : dims.indexOf(Math.min(...dims));
    const worldAxis = new THREE.Vector3().setComponent(i, 1);
    const host = mode === 'long' && targets.length > 1 ? obj : obj.parent;
    const pivot = new THREE.Object3D();
    host.add(pivot);
    pivot.position.copy(host.worldToLocal(center.clone()));
    pivot.updateWorldMatrix(true, false);
    for (const t of targets) pivot.attach(t);
    const q = new THREE.Quaternion(); pivot.getWorldQuaternion(q);
    spinners.push({ pivot, axis: worldAxis.applyQuaternion(q.invert()).normalize(), speed });
  }

  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(src, (gltf) => {
    const rootObj = gltf.scene;
    // three.js sanitizes node names; recover the originals from the glTF JSON.
    rootObj.traverse((o) => { const a = gltf.parser.associations.get(o); if (a && a.nodes !== undefined) o.userData.rawName = gltf.parser.json.nodes[a.nodes].name; });
    scene.add(rootObj);
    // Structure: scene > "Rubbish Wrangler" (Y-up wrapper) > top-level assembly > parts/sub-assemblies
    const top = rootObj.children[0].children[0] || rootObj.children[0];
    rootObj.updateWorldMatrix(true, true);
    const modelBox = new THREE.Box3().setFromObject(rootObj), modelCenter = modelBox.getCenter(new THREE.Vector3());
    
    for (const child of [...top.children]) {
      const raw = clean(nm(child));
      if (HIDE.some((re) => re.test(raw))) { child.visible = false; continue; }
      { const u = child;
        const box = new THREE.Box3().setFromObject(u), c = box.getCenter(new THREE.Vector3());
        const dir = c.clone().sub(modelCenter); dir.y = Math.max(dir.y, 0) * 0.6 + 0.02; // spread out, slightly upward
        const sub = subsystemOf(raw);
        parts.push({ obj: u, name: raw, label: prettyName(raw), sub, dirWorld: dir.multiplyScalar(0.9), group: null });
      }
    }
    // Per-mesh material clones so highlighting doesn't leak between parts; map meshes to their part.
    for (const p of parts) {
      p.obj.traverse((o) => {
        if (!o.isMesh) return;
        const base = o.material;
        o.material = base.clone();
        o.material.emissive = o.material.emissive || new THREE.Color(0);
        // Inside an assembly, identify the individual part but keep the assembly as context.
        let leaf = o; while (leaf.parent && leaf.parent !== p.obj && (!nm(leaf) || /^occurrence/i.test(nm(leaf)) || /_mesh$/i.test(nm(leaf)))) leaf = leaf.parent;
        const leafName = clean(nm(leaf) || nm(o));
        const isAssy = p.obj !== o && /assy|assembly/i.test(nm(p.obj));
        const part = isAssy ? { ...p, label: prettyName(leafName), group: prettyName(p.name), sub: subsystemOf(p.name, leafName), parent: p } : p;
        o.userData.part = part;
        meshes.push({ mesh: o, part, mat: o.material, base: { transparent: base.transparent, opacity: base.opacity } });
      });
    }
    // Selection highlighting compares part objects; assembly sub-parts each get their own object, keyed by leaf.
    const byKey = new Map();
    for (const m of meshes) {
      const k = m.part.parent ? m.part.parent.name + '/' + m.part.label : m.part.name + '#' + parts.indexOf(m.part);
      if (!byKey.has(k)) byKey.set(k, m.part);
      m.part = m.mesh.userData.part = byKey.get(k);
    }
    // Spinners: match occurrence nodes (and assemblies) anywhere in the tree.
    const candidates = [];
    top.traverse((o) => { if (o !== top && o.visible && (/^occurrence of /.test(nm(o)) || /assy|assembly/i.test(nm(o)))) candidates.push(o); });
    for (const [re, mode, speed] of SPIN) for (const o of candidates) if (re.test(clean(nm(o)))) addSpinner(o, mode, speed);
    // Body panels: hide/show by toggling their meshes (picking already skips invisible meshes).
    top.traverse((o) => { if (PANELS.test(nm(o))) o.traverse((m) => { if (m.isMesh) panelMeshes.push(m); }); });
    if (panelBtn && panelMeshes.length) panelBtn.hidden = false;
    p_explode(); // convert explode directions to each part's parent space
    home = { root: rootObj };
    frameModel();
    status.hidden = true;
    root.classList.add('ready');
    showInfo(null);
    // Legend chips for subsystems that exist in the model.
    const present = new Set(meshes.map((m) => m.part.sub));
    legend.innerHTML = Object.entries(SUBSYSTEMS).filter(([k]) => present.has(k))
      .map(([k, s]) => `<button type="button" data-sub="${k}" aria-pressed="false" style="--c:${s.color}">${s.label}</button>`).join('');
    legend.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      focusSub = focusSub === b.dataset.sub ? null : b.dataset.sub; applyLook();
    });
    function p_explode() {
      for (const p of parts) {
        const parent = p.obj.parent; parent.updateWorldMatrix(true, false);
        const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
        const a = new THREE.Vector3().applyMatrix4(inv), b = p.dirWorld.clone().applyMatrix4(inv);
        p.dir = b.sub(a);
        p.home = p.obj.position.clone();
      }
    }
  }, (e) => {
    if (e.total) status.textContent = `Loading 3D model… ${Math.round((e.loaded / e.total) * 100)}%`;
  }, () => { status.textContent = 'Could not load the 3D model.'; });

  // Click (not drag) to select a part.
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld(); // don't depend on a render having happened since the last camera move
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(meshes.filter((m) => !m.mat.transparent || m.mat.opacity > 0.5).map((m) => m.mesh), false)
      .find((h) => h.object.visible);
    selected = hit ? hit.object.userData.part : null;
    showInfo(selected); applyLook();
  });

  explode.addEventListener('input', () => {
    const f = explode.value / 100;
    for (const p of parts) p.obj.position.copy(p.home).addScaledVector(p.dir, f);
    needsRender = true;
  });
  spinBtn.addEventListener('click', () => {
    spinning = !spinning; spinBtn.setAttribute('aria-pressed', String(spinning)); clock.getDelta();
  });
  function setPanels(hide) {
    for (const m of panelMeshes) m.visible = !hide;
    if (panelBtn) panelBtn.setAttribute('aria-pressed', String(hide));
    if (hide && selected && panelMeshes.some((m) => m.userData.part === selected)) { selected = null; showInfo(null); applyLook(); }
    needsRender = true;
  }
  panelBtn?.addEventListener('click', () => setPanels(panelBtn.getAttribute('aria-pressed') !== 'true'));
  resetBtn.addEventListener('click', () => {
    explode.value = 0; explode.dispatchEvent(new Event('input'));
    focusSub = null; selected = null; showInfo(null); applyLook(); if (home) frameModel();
  });

  (function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);
    if (spinning) { for (const s of spinners) s.pivot.rotateOnAxis(s.axis, s.speed * dt); needsRender = true; }
    if (controls.update() || needsRender) { renderer.render(scene, camera); needsRender = false; }
  })();
}

// Lazy-load: only fetch the model when the viewer scrolls near the viewport.
document.querySelectorAll('.cad[data-src]').forEach((el) => {
  const io = new IntersectionObserver((ents) => {
    if (ents.some((e) => e.isIntersecting)) { io.disconnect(); mount(el); }
  }, { rootMargin: '300px' });
  io.observe(el);
});
