import { m3 } from './config.js';
import { partCss } from './colors.js';

const fmt = (n, d = 2) =>
  Number(n).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });

export function initViewer({ view, tip, showRemEl, layerSelEl }) {
  const THREE = window.THREE;
  if (typeof THREE === 'undefined' || !THREE.OrbitControls) {
    throw new Error('Three.js не загрузился');
  }

  const S = 0.01;
  const ISO_DIR = new THREE.Vector3(0.8, 0.56, 0.9).normalize();
  const TOP_DIR = new THREE.Vector3(0, 1, 0.008).normalize();
  const FIT_FILL = 0.88; // доля окна просмотра, занимаемая блоком (с небольшим отступом для подписей)

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  view.appendChild(renderer.domElement);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.85));
  const dl = new THREE.DirectionalLight(0xffffff, 0.55);
  dl.position.set(30, 50, 20);
  scene.add(dl);

  const gBlock = new THREE.Group();
  const gParts = new THREE.Group();
  const gRem = new THREE.Group();
  scene.add(gBlock, gParts, gRem);

  // Векторные HTML-подписи размеров блока поверх WebGL-сцены (чёткие при любом масштабе и DPI)
  const dimEls = ['x', 'z', 'y'].map(() => {
    const el = document.createElement('div');
    el.className = 'dim-label';
    el.style.display = 'none';
    view.appendChild(el);
    return el;
  });
  let dimAnchors = [];

  const center = new THREE.Vector3();
  let curBlock = null;
  let lastDir = ISO_DIR.clone();

  const disposeMat = mat => {
    if (!mat) return;
    if (Array.isArray(mat)) mat.forEach(disposeMat);
    else {
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  };

  const clearG = g => {
    while (g.children.length) {
      const o = g.children.pop();
      o.traverse(n => {
        if (n.geometry) n.geometry.dispose();
        if (n.material) disposeMat(n.material);
      });
    }
  };

  // Точное вписывание 3D-габаритов блока в текущее окно просмотра с учётом FOV и aspect ratio
  const fitCamera = dir => {
    if (!curBlock) return;
    const w = view.clientWidth;
    const h = view.clientHeight;
    if (!w || !h) return;

    const dVec = (dir || lastDir).clone().normalize();
    lastDir.copy(dVec);

    const aspect = w / h;
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const tanV = Math.tan(fovRad / 2);
    const tanH = tanV * aspect;

    // Ортонормированный базис камеры для заданного направления взгляда
    const forward = dVec.clone().negate();
    const worldUp = Math.abs(forward.y) > 0.99
      ? new THREE.Vector3(0, 0, -1)
      : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();

    const hx = (curBlock.l * S) / 2;
    const hy = (curBlock.h * S) / 2;
    const hz = (curBlock.w * S) / 2;

    let minDist = 1;
    const corner = new THREE.Vector3();
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          corner.set(sx * hx, sy * hy, sz * hz);
          const rx = Math.abs(corner.dot(right));
          const ry = Math.abs(corner.dot(up));
          const rz = corner.dot(dVec);
          const dH = rz + rx / (FIT_FILL * tanH);
          const dV = rz + ry / (FIT_FILL * tanV);
          if (dH > minDist) minDist = dH;
          if (dV > minDist) minDist = dV;
        }
      }
    }

    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(dVec, minDist);
    camera.near = Math.max(0.05, minDist * 0.01);
    camera.far = Math.max(500, minDist * 10);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.lookAt(center);
    controls.update();
  };

  const proj = new THREE.Vector3();
  const updateDimLabels = () => {
    const w = view.clientWidth;
    const h = view.clientHeight;
    if (!w || !h || !dimAnchors.length) {
      dimEls.forEach(el => (el.style.display = 'none'));
      return;
    }

    for (let i = 0; i < dimEls.length; i++) {
      const el = dimEls[i];
      const anchor = dimAnchors[i];
      if (!anchor) {
        el.style.display = 'none';
        continue;
      }
      proj.copy(anchor.pos).project(camera);
      if (proj.z > 1) {
        el.style.display = 'none';
        continue;
      }
      const x = (proj.x * 0.5 + 0.5) * w;
      const y = (-proj.y * 0.5 + 0.5) * h;
      el.style.display = 'block';
      const padX = Math.max(24, el.offsetWidth / 2 + 6);
      const padY = Math.max(12, el.offsetHeight / 2 + 6);
      const cx = Math.max(padX, Math.min(w - padX, x));
      const cy = Math.max(padY, Math.min(h - padY, y));
      el.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  };

  const api = {
    frame(B) {
      curBlock = { l: B.l, w: B.w, h: B.h };
      clearG(gBlock);
      const L = B.l * S;
      const H = B.h * S;
      const W = B.w * S;
      center.set(L / 2, H / 2, W / 2);

      // Выносим габаритную рамку чуть наружу (eps), чтобы полностью исключить мерцание (Z-fighting) с гранями деталей
      const eps = 0.04;
      const frameGeo = new THREE.BoxGeometry(L + eps * 2, H + eps * 2, W + eps * 2);
      const e = new THREE.LineSegments(
        new THREE.EdgesGeometry(frameGeo),
        new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.75 })
      );
      frameGeo.dispose();
      e.position.copy(center);
      gBlock.add(e);

      // Якоря векторных подписей размеров вдоль внешних рёбер блока
      const o = Math.max(L, H, W) * 0.045;
      dimAnchors = [
        { text: `${B.l} мм`, pos: new THREE.Vector3(L / 2, 0, W + o) },
        { text: `${B.w} мм`, pos: new THREE.Vector3(L + o, 0, W / 2) },
        { text: `${B.h} мм`, pos: new THREE.Vector3(L + o, H / 2, -o * 0.6) }
      ];
      dimAnchors.forEach((a, i) => {
        dimEls[i].textContent = a.text;
      });
    },

    setView(kind) {
      fitCamera(kind === 'top' ? TOP_DIR : ISO_DIR);
      updateDimLabels();
    },

    parts(res, rems, partsList) {
      clearG(gParts);
      clearG(gRem);

      for (const p of res.placed) {
        const geo = new THREE.BoxGeometry(p.l * S, p.h * S, p.w * S);
        const col = new THREE.Color(partCss(partsList[p.it.row]));
        const m = new THREE.Mesh(
          geo,
          new THREE.MeshLambertMaterial({
            color: col,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1
          })
        );
        m.add(
          new THREE.LineSegments(
            new THREE.EdgesGeometry(geo),
            new THREE.LineBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.45 })
          )
        );
        const base = new THREE.Vector3(
          (p.x + p.l / 2) * S,
          (p.y + p.h / 2) * S,
          (p.z + p.w / 2) * S
        );
        m.userData = { p, base };
        m.position.copy(base);
        gParts.add(m);
      }

      for (const r of rems) {
        const geo = new THREE.BoxGeometry(r.l * S, r.h * S, r.w * S);
        const m = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: 0x94a3b8,
            transparent: true,
            opacity: 0.2,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1
          })
        );
        m.add(
          new THREE.LineSegments(
            new THREE.EdgesGeometry(geo),
            new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.55 })
          )
        );
        m.position.set((r.x + r.l / 2) * S, (r.y + r.h / 2) * S, (r.z + r.w / 2) * S);
        gRem.add(m);
      }

      gRem.visible = showRemEl.checked;
      api.layer(+layerSelEl.value);
    },

    rem(v) {
      gRem.visible = v;
    },

    layer(i) {
      gParts.children.forEach(m => {
        m.visible = i < 0 || m.userData.p.li === i;
      });
    },

    resize() {
      const w = view.clientWidth;
      const h = view.clientHeight;
      if (!w || !h) return;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      if (curBlock) {
        // Сохраняем текущий угол обзора пользователя, но заново максимально вписываем блок
        const curDir = camera.position.clone().sub(controls.target);
        fitCamera(curDir.lengthSq() > 1e-6 ? curDir : lastDir);
      } else {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      updateDimLabels();
    },

    theme() {
      const bg =
        getComputedStyle(document.documentElement).getPropertyValue('--scene').trim() || '#dfe6eb';
      scene.background = new THREE.Color(bg);
    }
  };

  new ResizeObserver(api.resize).observe(view);

  (function loop() {
    requestAnimationFrame(loop);
    controls.update();
    renderer.render(scene, camera);
    updateDimLabels();
  })();

  const ray = new THREE.Raycaster();
  const mouse = new THREE.Vector2();

  renderer.domElement.addEventListener('pointermove', e => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1
    );
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObjects(
      gParts.children.filter(m => m.visible),
      false
    )[0];
    if (!hit) {
      tip.style.display = 'none';
      return;
    }
    const p = hit.object.userData.p;
    tip.textContent = `№${p.no} ${p.it.name}\n${p.l}×${p.w}×${p.h} мм\nСлой ${p.li + 1}, ячейка ${p.si + 1}\nОбъём: ${fmt(m3(p.l * p.h * p.w), 4)} м³\nЦена: ${fmt(p.price || 0)} руб.`;
    tip.style.display = 'block';
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const x = Math.max(8, Math.min(e.clientX - r.left + 12, r.width - tw - 8));
    const rawY = e.clientY - r.top + 12;
    const y = rawY + th + 8 > r.height ? Math.max(8, e.clientY - r.top - th - 12) : rawY;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  });

  renderer.domElement.addEventListener('pointerleave', () => {
    tip.style.display = 'none';
  });

  api.theme();
  api.resize();
  return api;
}
