// Lights Out 3D helmet. LO_HELMET3D.create(element) returns { set(avatar), look(angle, height), setMatte(on) }.
// "avatar" is the same object lo-profile.js uses (parseAvatar / buildCode). Nothing is saved here.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const P = window.LO_PROFILE;
function canvasTexture(size, height) {
  const c = document.createElement("canvas");
  c.width = size; c.height = height || size;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const VERTEX_HEAD = "varying vec3 vObj; varying vec3 vObjN;\n";
const FRAGMENT_HEAD = VERTEX_HEAD + `
uniform sampler2D uSide, uTop, uPlate, uDecal;
uniform float uRear, uSize;
float inside(vec2 uv) { return step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0); }
`;
const FRAGMENT_PAINT = `#include <color_fragment>
vec2 around = vec2(atan(abs(vObj.z), -vObj.x) / 3.14159265, vObj.y / 2.0);
vec4 design = texture2D(uSide, around);
vec4 centre = texture2D(uTop, vec2((vObj.x + 1.3) / 2.6, 1.0 - clamp(abs(vObj.z), 0.0, 1.0)));
centre.a *= max(smoothstep(1.38, 1.46, vObj.y), smoothstep(0.25, 0.35, vObj.x));
diffuseColor.rgb = mix(mix(diffuseColor.rgb, design.rgb, design.a), centre.rgb, centre.a);
// racing number: both sides (tilted along the side panel) or one large number on the back
float sd = vObj.z < 0.0 ? -1.0 : 1.0;
vec2 q = vec2(sd * (vObj.x - 0.64), vObj.y - 1.12);
float an = 0.17 * sd;
q = vec2(cos(an) * q.x + sin(an) * q.y, -sin(an) * q.x + cos(an) * q.y);
vec2 nuv = (uRear > 0.5 ? vec2(-vObj.z, vObj.y - 1.0) : q) / uSize + 0.5;
vec4 plate = texture2D(uPlate, clamp(nuv, 0.0, 1.0));
plate.a *= inside(nuv) * (uRear > 0.5 ? step(0.75, vObj.x) : step(0.25, abs(vObj.z)));
// decals sit on the chin below the visor, mirrored left and right
vec2 duv = (vec2(abs(vObj.z), vObj.y) - vec2(0.47, 0.37)) / 0.31 + 0.5;
vec4 decal = texture2D(uDecal, clamp(duv, 0.0, 1.0));
decal.a *= inside(duv) * step(vObj.x, -0.4);
diffuseColor.rgb = mix(mix(diffuseColor.rgb, plate.rgb, plate.a), decal.rgb, decal.a);
float covered = max(max(design.a, centre.a), max(plate.a, decal.a));
`;

function create(box, onStatus) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  box.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.75;
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(-3, 4, 2);
  scene.add(key);

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1, 0);
  controls.enablePan = false;
  controls.minDistance = 3.5;
  controls.maxDistance = 9;
  const draw = () => renderer.render(scene, camera);   // only when something changes
  controls.addEventListener("change", draw);

  function resize() {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = 25 * Math.max(1, h / w);
    camera.updateProjectionMatrix();
    draw();
  }
  // the front of the model faces -X
  function look(angle, height) {
    const r = angle * Math.PI / 180;
    camera.position.set(-Math.cos(r) * 6.6, 1 + height, Math.sin(r) * 6.6);
    controls.update();
    draw();
  }

  const uniforms = {
    uSide: { value: canvasTexture(1536, 1024) }, uTop: { value: canvasTexture(1024, 384) },
    uPlate: { value: canvasTexture(512) }, uDecal: { value: canvasTexture(512) },
    uRear: { value: 0 }, uSize: { value: 0.68 }
  };
  const carbon = canvasTexture(16);
  {
    const g = carbon.image.getContext("2d");
    g.fillStyle = "#14161a"; g.fillRect(0, 0, 16, 16);
    g.fillStyle = "#454b55"; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
    carbon.wrapS = carbon.wrapT = THREE.RepeatWrapping;
    carbon.repeat.set(90, 90);
  }

  let mats = null, avatar = null, matte = false, ticket = 0;
  const stripUniforms = { uStrip: { value: new THREE.Color() }, uStripOn: { value: 0 } };

  function paintStickers() {
    const a = avatar, base = P.BASES[a.base || 0].hex, mine = ++ticket;
    let painted = Promise.resolve();
    const rear = a.place === 1, design = a.design || 0;
    uniforms.uRear.value = rear ? 1 : 0;

    const tex = uniforms.uPlate.value, g = tex.image.getContext("2d");
    const clear = () => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 512, 512); };
    if (design) {
      uniforms.uSize.value = rear ? 0.9 : 0.84;
      const art = window.LO_NUMBERS.art(design, a.number, P.numberColours(a));
      const img = new Image();
      let done;
      painted = new Promise((resolve) => { done = resolve; });
      img.onerror = () => done();
      img.onload = () => {
        done();
        if (mine !== ticket) return;                      // a newer choice arrived first
        clear();
        const k = 512 / 236;
        g.drawImage(img, (512 - art.width * k) / 2, (512 - 180 * k) / 2, art.width * k, 180 * k);
        tex.needsUpdate = true;
        draw();
      };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -20 ' +
        art.width + ' 180" width="' + art.width * 4 + '" height="720">' + art.body + "</svg>");
    } else {                                              // the classic number on its plate
      uniforms.uSize.value = rear ? 0.78 : 0.66;
      clear();
      g.setTransform(512 / 22, 0, 0, 512 / 22, -9 * 512 / 22, -30.5 * 512 / 22);
      const disc = a.style === 1 ? P.COLOURS[a.colour].hex : a.style === 2 ? "#0d0e10" : "#f3f3f0";
      const shape = a.plate ? new Path2D(P.PLATE_PATHS[a.plate]) : new Path2D();
      if (!a.plate) shape.arc(20, 41.5, 8, 0, 7);
      g.fillStyle = disc; g.fill(shape);
      g.strokeStyle = base; g.lineWidth = 1.5; g.stroke(shape);
      g.font = "800 " + (a.number < 10 ? 13 : 11) + "px 'Barlow Condensed', Arial, sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = P.inkOn(disc);
      g.fillText(String(a.number), 20, 42);
      tex.needsUpdate = true;
    }

    const dt = uniforms.uDecal.value, d = dt.image.getContext("2d");
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.clearRect(0, 0, 512, 512);
    if (a.decal) {
      d.setTransform(44, 0, 0, 44, 256, 256);
      const shape = new Path2D(P.DECAL_PATHS[a.decal]);
      d.strokeStyle = base; d.lineWidth = 1.5; d.stroke(shape);
      d.fillStyle = P.decalColour(a); d.fill(shape, "evenodd");
    }
    dt.needsUpdate = true;
    return painted;
  }

  function shade(hex, k) {
    return "#" + new THREE.Color(hex).multiplyScalar(k).getHexString();
  }
  function paintPattern() {
    const side = uniforms.uSide.value, top = uniforms.uTop.value;
    const accent = P.COLOURS[avatar.colour].hex, base = new THREE.Color(P.BASES[avatar.base || 0].hex);
    const light = base.r * 0.3 + base.g * 0.6 + base.b * 0.1 > 0.25;
    window.LO_PATTERNS_3D.draw(avatar.pattern, side.image.getContext("2d"), top.image.getContext("2d"),
      { accent: accent, ink: light ? "#0d0e10" : "#f3f3f0", shade: shade(accent, 0.4) });
    side.needsUpdate = top.needsUpdate = true;
  }

  function apply() {
    if (!mats || !avatar) return;
    const base = P.BASES[avatar.base || 0], visor = P.VISORS[avatar.visor || 0], f = base.finish;
    const { shell_paint: shell, aero_paint: aero, visor_tint: glass } = mats;

    shell.map = f === "carbon" ? carbon : null;
    shell.color.set(f === "carbon" ? "#ffffff" : base.hex);
    shell.metalness = f === "chrome" || f === "gold" ? 1 : f === "holo" ? 0.6 : 0.1;
    shell.iridescence = f === "holo" ? 1 : 0;
    shell.roughness = matte ? 0.65 : f === "chrome" || f === "gold" ? 0.12 : 0.28;
    shell.clearcoat = matte ? 0 : 1;
    aero.roughness = matte ? 0.65 : 0.3;
    aero.clearcoat = matte ? 0 : 0.6;
    shell.needsUpdate = true;

    glass.color.set(visor.finish ? "#b9b9c9" : visor.hex);
    glass.metalness = avatar.visor ? 1 : 0.85;
    glass.iridescence = visor.finish === "rainbow" ? 1 : 0;
    glass.iridescenceIOR = 2;
    glass.iridescenceThicknessRange = [200, 600];
    glass.needsUpdate = true;

    stripUniforms.uStripOn.value = avatar.strip ? 1 : 0;
    if (avatar.strip) stripUniforms.uStrip.value.set(P.STRIPS[avatar.strip].hex);
    const painted = paintStickers();
    paintPattern();
    draw();
    return painted;
  }

  // distance of each visor vertex below the visor's top edge, for the strip
  function addDrop(mesh) {
    const pos = mesh.geometry.attributes.position, top = new Map(), drop = new Float32Array(pos.count);
    const angle = (i) => Math.atan2(pos.getZ(i), -pos.getX(i));
    for (let i = 0; i < pos.count; i++) {
      const b = Math.round(angle(i) * 8);
      top.set(b, Math.max(top.get(b) ?? -9, pos.getY(i)));
    }
    // fit one smooth curve y = c0 + c1*t^2 + c2*t^4 to the top edge, so the strip has a clean line
    const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (const [b, y] of top) {
      const t = b / 8, row = [1, t * t, t * t * t * t];
      for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) M[r][c] += row[r] * row[c]; M[r][3] += row[r] * y; }
    }
    for (let r = 0; r < 3; r++) {
      for (let k = 0; k < 3; k++) {
        if (k === r) continue;
        const f = M[k][r] / M[r][r];
        for (let c = 0; c < 4; c++) M[k][c] -= f * M[r][c];
      }
    }
    const [c0, c1, c2] = M.map((row, r) => row[3] / row[r]);
    for (let i = 0; i < pos.count; i++) {
      const t = angle(i);
      drop[i] = c0 + c1 * t * t + c2 * t * t * t * t - pos.getY(i);
    }
    mesh.geometry.setAttribute("drop", new THREE.BufferAttribute(drop, 1));
  }

  new GLTFLoader().load("assets/helmet/helmet.glb", (gltf) => {
    const found = {};
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const name = o.material.name;
      if (!found[name]) {
        const m = new THREE.MeshPhysicalMaterial({ color: o.material.color, roughness: o.material.roughness,
          metalness: o.material.metalness, clearcoat: o.material.clearcoat || 0, side: THREE.DoubleSide });
        m.name = name;
        found[name] = m;
      }
      o.material = found[name];
      if (o.name === "visor") addDrop(o);
    });
    found.shell_paint.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = VERTEX_HEAD + sh.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\nvObj = position; vObjN = normal;");
      sh.fragmentShader = FRAGMENT_HEAD + sh.fragmentShader
        .replace("#include <color_fragment>", FRAGMENT_PAINT)
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.1, covered);");
    };
    found.visor_tint.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, stripUniforms);
      sh.vertexShader = "attribute float drop; varying float vDrop;\n" +
        sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvDrop = drop;");
      sh.fragmentShader = "varying float vDrop; uniform vec3 uStrip; uniform float uStripOn;\n" +
        sh.fragmentShader
          .replace("#include <color_fragment>", "#include <color_fragment>\nfloat strip = uStripOn * (1.0 - step(0.11, vDrop));\ndiffuseColor.rgb = mix(diffuseColor.rgb, uStrip, strip);")
          .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.0, strip);");
    };
    mats = found;
    scene.add(gltf.scene);
    new ResizeObserver(resize).observe(box);
    look(38, 1);
    resize();
    apply();
    if (onStatus) onStatus(null);
  }, undefined, (err) => { console.error(err); if (onStatus) onStatus(err); });

  if (document.fonts) document.fonts.load("800 20px 'Barlow Condensed'", "0123456789").finally(apply);
  return {
    set(a) { avatar = Object.assign({}, a); return Promise.resolve(apply()).then(draw); },
    snapshot() { draw(); return renderer.domElement.toDataURL(); },
    setMatte(on) { matte = !!on; apply(); },
    look
  };
}

window.LO_HELMET3D = { create };
window.dispatchEvent(new Event("lo-helmet3d-ready"));
