/** 3D scenes. Positions, sizes and surfaces are expressions; z points up. */
import * as THREE from "three";
import { compile, evaluate, type Vars } from "../../expr";
import { usesTime } from "../../moving";
import type { Object3D as Spec3D } from "../../spec";
import { h, rich } from "../dom";
import { easeInOut, mix, type Ramp } from "../motion";
import type { ViewFactory } from "../view";

type Item = { update(vars: Vars): void; root: THREE.Object3D; ramp: Ramp; label?: { el: HTMLElement; update: (v: Vars) => boolean }; anchor: THREE.Vector3; opacity: number; materials: THREE.Material[] };

const UP = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);
const num = (v: number | string | undefined, vars: Vars, fallback = 0) => (v === undefined ? fallback : evaluate(v, vars, fallback));

/** Grid of points with smooth normals. */
function sheet(geometry: THREE.BufferGeometry, n: number, m: number, f: (i: number, j: number) => [number, number, number]) {
  let pos = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!pos) {
    pos = new THREE.BufferAttribute(new Float32Array((n + 1) * (m + 1) * 3), 3);
    geometry.setAttribute("position", pos);
    const index: number[] = [];
    for (let i = 0; i < n; i += 1)
      for (let j = 0; j < m; j += 1) {
        const a = i * (m + 1) + j;
        index.push(a, a + m + 1, a + 1, a + 1, a + m + 1, a + m + 2);
      }
    geometry.setIndex(index);
  }
  for (let i = 0; i <= n; i += 1)
    for (let j = 0; j <= m; j += 1) {
      const p = f(i, j);
      pos.setXYZ(i * (m + 1) + j, ...(p.map((v) => (Number.isFinite(v) ? v : 0)) as [number, number, number]));
    }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
}

/** An arrow of real thickness from the origin along +y, stretched per frame. */
function arrow(material: THREE.Material, thickness: number) {
  const group = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(thickness, thickness, 1, 20), material);
  const head = new THREE.Mesh(new THREE.ConeGeometry(thickness * 2.9, thickness * 8, 28), material);
  group.add(shaft, head);
  return {
    group,
    aim(from: THREE.Vector3, to: THREE.Vector3) {
      const dir = to.clone().sub(from);
      const length = dir.length();
      group.visible = length > 1e-4;
      if (!group.visible) return;
      const tip = Math.min(thickness * 8, length * 0.5);
      head.scale.setScalar(tip / (thickness * 8));
      head.position.y = length - tip / 2;
      shaft.scale.y = Math.max(1e-4, length - tip);
      shaft.position.y = (length - tip) / 2;
      group.position.copy(from);
      group.quaternion.setFromUnitVectors(Y, dir.normalize());
    },
  };
}

export const scene3dView: ViewFactory<"scene3d"> = (block, { theme, motion, start }) => {
  const el = h("div", "scene3d");
  el.dir = "ltr";
  const marks = h("div", "marks");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.append(renderer.domElement, marks);

  /** Typical size of the scene, for line thickness. */
  const span = block.axes?.size ?? (block.camera.distance ?? 9) / 3;

  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 800);
  camera.up.copy(UP);
  world.add(new THREE.HemisphereLight(0xffffff, theme.dark ? 0x33423c : 0xb9c6bf, theme.dark ? 1.5 : 2));
  const key = new THREE.DirectionalLight(0xffffff, theme.dark ? 2.3 : 1.9);
  const fill = new THREE.DirectionalLight(0xffffff, 0.7);
  world.add(key, fill);

  const params = motion.params(block.params, block.steps, start);
  const moves = (block.steps ?? [])
    .filter((x) => x.camera)
    .map((x) => ({ to: x.camera!, ramp: motion.ramp(motion.at(x.at, start), x.seconds ?? 1.8, easeInOut) }));
  if (block.camera.spin || usesTime(block.objects)) motion.continuous = true;

  if (block.floor) {
    const size = block.axes ? block.axes.size * 2 : 10;
    const grid = new THREE.GridHelper(size, 10, theme.muted, theme.muted);
    grid.rotation.x = Math.PI / 2;
    const m = grid.material as THREE.Material;
    m.transparent = true;
    m.opacity = 0.22;
    world.add(grid);
  }

  const items: Item[] = [];
  const material = (color: string, opacity = 1, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, transparent: true, opacity, ...extra });
  const addLabel = (text: string | undefined, color: string) => {
    if (!text) return undefined;
    const content = rich(text, theme);
    const node = h("div", "mark mark-3d");
    node.style.color = color;
    node.append(content.el);
    marks.append(node);
    return { el: node, update: content.update };
  };

  if (block.axes) {
    const { size, labels } = block.axes;
    const ramp = motion.ramp(start, 0.7);
    const ends = [new THREE.Vector3(size, 0, 0), new THREE.Vector3(0, size, 0), new THREE.Vector3(0, 0, size)];
    ends.forEach((end, i) => {
      const m = material(theme.muted, 1);
      const a = arrow(m, size * 0.006);
      a.aim(end.clone().multiplyScalar(-0.12), end);
      world.add(a.group);
      const text = labels?.[i] ?? "xyz"[i];
      items.push({ update() {}, root: a.group, ramp, label: text ? addLabel(text, theme.muted) : undefined, anchor: end.clone().multiplyScalar(1.07), opacity: 1, materials: [m] });
    });
  }

  block.objects.forEach((spec, i) => {
    const color = theme[spec.color];
    const opacity = spec.opacity ?? 1;
    const ramp = motion.ramp(motion.at(spec.at, start + (spec.at ? 0 : 0.15 + i * 0.12)), 0.7);
    const made = build(spec, color, opacity, material, span);
    world.add(made.root);
    items.push({ ...made, ramp, opacity, label: addLabel(spec.label, spec.kind === "surface" ? theme.ink : color) });
  });

  let W = 1;
  let H = 1;
  let lost = false;
  let clipped = false;
  /** Used when the author gives no target or distance. */
  const auto = { target: [0, 0, 0] as number[], distance: 9 };

  const cameraAt = (t: number) => {
    const spun = Math.max(0, t - start) * block.camera.spin;
    const cam = {
      azimuth: block.camera.azimuth,
      elevation: block.camera.elevation,
      distance: block.camera.distance ?? auto.distance,
      target: [...(block.camera.target ?? auto.target)],
    };
    for (const { to, ramp } of moves) {
      const p = ramp(t);
      if (to.azimuth !== undefined) cam.azimuth = mix(cam.azimuth, to.azimuth, p);
      if (to.elevation !== undefined) cam.elevation = mix(cam.elevation, to.elevation, p);
      if (to.distance !== undefined) cam.distance = mix(cam.distance, to.distance, p);
      if (to.target) cam.target = cam.target.map((v, k) => mix(v, to.target![k], p));
    }
    const az = THREE.MathUtils.degToRad(cam.azimuth + spun);
    const ele = THREE.MathUtils.degToRad(cam.elevation);
    const dir = new THREE.Vector3(Math.cos(ele) * Math.cos(az), Math.cos(ele) * Math.sin(az), Math.sin(ele));
    return { dir, distance: cam.distance, target: new THREE.Vector3(...(cam.target as [number, number, number])) };
  };

  /** Finds a distance that keeps every object in view for the whole scene. */
  const frameAll = () => {
    const end = motion.time.duration;
    const samples = Array.from({ length: 16 }, (_, i) => start + ((end - start) * i) / 15);
    const corners = samples.map((t) => {
      const vars = { ...params(t), t: Math.max(0, t - start) };
      const out: THREE.Vector3[] = [];
      for (const item of items) {
        if (item.ramp(t) <= 0) continue;
        item.update(vars);
        item.root.visible = true;
        item.root.updateWorldMatrix(true, true);
        const b = new THREE.Box3().setFromObject(item.root);
        if (b.isEmpty()) continue;
        for (let k = 0; k < 8; k += 1) out.push(new THREE.Vector3(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z));
      }
      return out;
    });
    const all = new THREE.Box3().setFromPoints(corners.flat());
    if (all.isEmpty()) return;
    auto.target = all.getCenter(new THREE.Vector3()).toArray();
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    // Leave room for labels at the edges.
    const roomV = tanV * 0.9;
    const roomH = tanV * camera.aspect * 0.86;
    let need = 0.5;
    clipped = false;
    samples.forEach((t, i) => {
      const { dir, target, distance } = cameraAt(t);
      const right = new THREE.Vector3().crossVectors(UP, dir).normalize();
      const up = new THREE.Vector3().crossVectors(dir, right);
      for (const c of corners[i]) {
        const v = c.clone().sub(target);
        const near = v.dot(dir);
        const fit = Math.max(Math.abs(v.dot(right)) / roomH, Math.abs(v.dot(up)) / roomV) + near;
        need = Math.max(need, fit);
        // Box corners overstate round shapes, so only report a clear miss.
        if (block.camera.distance !== undefined && fit > distance * 1.35) clipped = true;
      }
    });
    auto.distance = need;
  };
  renderer.domElement.addEventListener("webglcontextlost", () => (lost = true));

  return {
    el,
    fill: true,
    resize(width, height) {
      W = Math.max(1, Math.round(width));
      H = Math.max(1, Math.round(height));
      renderer.setSize(W, H);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      frameAll();
    },
    seek(t) {
      const vars = { ...params(t), t: Math.max(0, t - start) };
      const { dir, distance, target } = cameraAt(t);
      camera.position.copy(target).addScaledVector(dir, distance);
      camera.lookAt(target);
      const right = new THREE.Vector3().crossVectors(dir, UP).normalize();
      key.position.copy(target).addScaledVector(dir, 6).addScaledVector(UP, 7).addScaledVector(right, -5);
      fill.position.copy(target).addScaledVector(dir, 3).addScaledVector(right, 7);
      key.target.position.copy(target);
      key.target.updateMatrixWorld();

      for (const item of items) {
        const p = item.ramp(t);
        item.root.visible = p > 0;
        if (p > 0) item.update(vars);
        for (const m of item.materials) m.opacity = item.opacity * p;
      }
      camera.updateMatrixWorld();
      renderer.render(world, camera);

      const boxes: Array<[number, number, number, number]> = [];
      for (const item of items) {
        if (!item.label) continue;
        const p = item.ramp(t);
        const at = item.anchor.clone().project(camera);
        const shown = p > 0 && at.z < 1;
        item.label.el.style.visibility = shown ? "" : "hidden";
        if (!shown) continue;
        item.label.update(vars);
        const w = item.label.el.offsetWidth;
        const hh = item.label.el.offsetHeight;
        const x = Math.max(4, Math.min(W - w - 4, ((at.x + 1) / 2) * W + 14));
        let y = Math.max(4, Math.min(H - hh - 4, ((1 - at.y) / 2) * H - hh - 8));
        // Nudge apart labels that would land on each other.
        for (const [bx, by, bw, bh] of boxes) if (x < bx + bw && bx < x + w && y < by + bh && by < y + hh) y = by + bh + 2;
        boxes.push([x, y, w, hh]);
        item.label.el.style.left = `${x.toFixed(1)}px`;
        item.label.el.style.top = `${y.toFixed(1)}px`;
        item.label.el.style.opacity = String(p);
      }
    },
    broken: () => lost && "the 3D view lost its graphics context",
    problems: () => [
      ...(clipped ? ["part of the 3D scene is outside the frame; leave camera.distance and target out to frame it automatically"] : []),
    ],
    dispose() {
      world.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        [mesh.material].flat().forEach((m) => m?.dispose());
      });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
};


function build(
  spec: Spec3D,
  color: string,
  opacity: number,
  material: (c: string, o?: number, e?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial,
  span: number,
): Pick<Item, "update" | "root" | "anchor" | "materials"> {
  const anchor = new THREE.Vector3();
  const place = (root: THREE.Object3D, vars: Vars) => {
    root.position.set(num(spec.position?.[0], vars), num(spec.position?.[1], vars), num(spec.position?.[2], vars));
    const rad = (v: number | string | undefined) => THREE.MathUtils.degToRad(num(v, vars));
    root.rotation.set(rad(spec.rotation?.[0]), rad(spec.rotation?.[1]), rad(spec.rotation?.[2]));
  };
  const solid = (geometry: THREE.BufferGeometry, scale: (vars: Vars) => [number, number, number]) => {
    const m = material(color, opacity);
    const mesh = new THREE.Mesh(geometry, m);
    const root = new THREE.Group();
    root.add(mesh);
    return {
      root,
      anchor,
      materials: [m],
      update(vars: Vars) {
        place(root, vars);
        const size = scale(vars).map((v) => Math.max(1e-4, Math.abs(v))) as [number, number, number];
        mesh.scale.set(...size);
        anchor.copy(root.position).addScaledVector(UP, size[2] * (spec.kind === "sphere" || spec.kind === "torus" ? 1 : 0.5));
      },
    };
  };
  /** Round solids are built along y; turn them so their axis is z. */
  const upright = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);

  switch (spec.kind) {
    case "sphere":
      return solid(new THREE.SphereGeometry(1, 48, 32), (v) => Array(3).fill(num(spec.radius, v, 1)) as [number, number, number]);
    case "box":
      return solid(new THREE.BoxGeometry(1, 1, 1), (v) => spec.size.map((x) => num(x, v, 1)) as [number, number, number]);
    case "cylinder":
      return solid(upright(new THREE.CylinderGeometry(1, 1, 1, 56)), (v) => [num(spec.radius, v, 1), num(spec.radius, v, 1), num(spec.height, v, 1)]);
    case "cone":
      return solid(upright(new THREE.ConeGeometry(1, 1, 56)), (v) => [num(spec.radius, v, 1), num(spec.radius, v, 1), num(spec.height, v, 1)]);
    case "plane": {
      const made = solid(new THREE.PlaneGeometry(1, 1), (v) => [num(spec.size[0], v, 1), num(spec.size[1], v, 1), 1]);
      (made.materials[0] as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      return made;
    }
    case "torus": {
      // Radius and tube change independently, so rebuild when either does.
      const m = material(color, opacity);
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
      let made = "";
      return {
        root: mesh,
        anchor,
        materials: [m],
        update(vars) {
          place(mesh, vars);
          const r = num(spec.radius, vars, 1);
          const tube = num(spec.tube, vars, 0.25);
          if (made !== `${r},${tube}`) {
            made = `${r},${tube}`;
            mesh.geometry.dispose();
            mesh.geometry = new THREE.TorusGeometry(r, tube, 24, 90);
          }
          anchor.copy(mesh.position).addScaledVector(UP, r + tube);
        },
      };
    }
    case "arrow": {
      const m = material(color, opacity);
      const a = arrow(m, Math.max(0.012, span * 0.013));
      return {
        root: a.group,
        anchor,
        materials: [m],
        update(vars) {
          const from = new THREE.Vector3(num(spec.position?.[0], vars), num(spec.position?.[1], vars), num(spec.position?.[2], vars));
          const to = new THREE.Vector3(...(spec.to.map((v) => num(v, vars)) as [number, number, number]));
          a.aim(from, to);
          anchor.copy(to);
        },
      };
    }
    case "curve": {
      const m = material(color, opacity);
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
      const radius = spec.thickness ?? Math.max(0.012, span * 0.0135);
      let made = "";
      return {
        root: mesh,
        anchor,
        materials: [m],
        update(vars) {
          place(mesh, vars);
          const [a, b] = spec.u.map((v) => num(v, vars));
          const n = 220;
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i <= n; i += 1) {
            const at = { ...vars, u: a + ((b - a) * i) / n };
            const p = [spec.x, spec.y, spec.z].map((e) => evaluate(e, at, Number.NaN));
            if (p.every(Number.isFinite)) pts.push(new THREE.Vector3(...(p as [number, number, number])));
          }
          const keyNow = pts.length ? `${pts.length}|${[0, 40, 110, 170, pts.length - 1].map((i) => pts[Math.min(i, pts.length - 1)].toArray().map((v) => v.toFixed(5)).join()).join()}` : "";
          if (keyNow !== made) {
            made = keyNow;
            mesh.geometry.dispose();
            const long = pts.length > 1 && pts[0].distanceTo(pts[pts.length - 1]) + pts[0].distanceTo(pts[pts.length >> 1]) > 1e-4;
            mesh.geometry = long ? new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 320, radius, 10) : new THREE.BufferGeometry();
          }
          if (pts.length) anchor.copy(pts[pts.length - 1]).add(mesh.position);
        },
      };
    }
    case "surface":
    case "parametric": {
      const m = material(color, opacity, { side: THREE.DoubleSide, vertexColors: spec.kind === "surface" && spec.shade === "height" });
      if (m.vertexColors) m.color.set(0xffffff);
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
      const root = new THREE.Group();
      root.add(mesh);
      const n = 72;
      const low = new THREE.Color(color).lerp(new THREE.Color(0x000000), 0.55);
      const high = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.42);
      const names = spec.kind === "surface" ? compile(spec.z).names : new Set([...compile(spec.x).names, ...compile(spec.y).names, ...compile(spec.z).names]);
      const own = spec.kind === "surface" ? ["x", "y"] : ["u", "v"];
      const depends = [...names].filter((v) => !own.includes(v));
      let made = "";
      return {
        root,
        anchor,
        materials: [m],
        update(vars) {
          place(root, vars);
          const keyNow = `${depends.map((d) => vars[d]).join()}|`;
          if (keyNow === made) return;
          made = keyNow;
          const span = (r: [number, number], i: number) => r[0] + ((r[1] - r[0]) * i) / n;
          sheet(mesh.geometry, n, n, (i, j) => {
            if (spec.kind === "surface") {
              const x = span(spec.x, i);
              const y = span(spec.y, j);
              return [x, y, evaluate(spec.z, { ...vars, x, y }, Number.NaN)];
            }
            const at = { ...vars, u: span(spec.u, i), v: span(spec.v, j) };
            return [spec.x, spec.y, spec.z].map((e) => evaluate(e, at, Number.NaN)) as [number, number, number];
          });
          const pos = mesh.geometry.getAttribute("position");
          let lo = Infinity;
          let hi = -Infinity;
          for (let i = 0; i < pos.count; i += 1) {
            lo = Math.min(lo, pos.getZ(i));
            hi = Math.max(hi, pos.getZ(i));
            if (pos.getZ(i) === hi) anchor.set(pos.getX(i), pos.getY(i), hi);
          }
          anchor.add(root.position);
          if (m.vertexColors) {
            const colors = new Float32Array(pos.count * 3);
            const c = new THREE.Color();
            for (let i = 0; i < pos.count; i += 1) c.lerpColors(low, high, (pos.getZ(i) - lo) / (hi - lo || 1)).toArray(colors, i * 3);
            mesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
          }
        },
      };
    }
    case "points": {
      const m = material(color, opacity);
      const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(spec.size, 16, 12), m, spec.points.length);
      const matrix = new THREE.Matrix4();
      spec.points.forEach((p, i) => mesh.setMatrixAt(i, matrix.setPosition(...p)));
      const mid = spec.points.reduce((v, p) => v.add(new THREE.Vector3(...p)), new THREE.Vector3()).divideScalar(spec.points.length);
      return {
        root: mesh,
        anchor,
        materials: [m],
        update(vars) {
          place(mesh, vars);
          anchor.copy(mid).add(mesh.position);
        },
      };
    }
  }
}
