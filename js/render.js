// three.js scene: sky, ground, buildings, height pole, orbit camera, the cat's
// visual, and two effects (wind streaks while falling, a dust puff on landing).
// The cat visual is built from model.geometry(shape): a list of body segments
// (each with rotation R, centre, and legs) in the cat frame. Body segments are
// drawn at exactly the size the physics uses; only details (eyes, ears,
// whiskers, tail, fur texture) are decoration.
var FC = (globalThis.FC = globalThis.FC || {});

// Colours given as hex are sRGB; with this off, three.js converts them to linear
// for lighting and back for display (correct colour, with filmic tone mapping).
THREE.ColorManagement.legacyMode = false;

FC.Renderer = class {
  constructor(container) {
    this.container = container;
    // Phones and tablets: fewer pixels (≤1.5× instead of 2×) and cheaper shadows; if frames
    // still run slow, render() drops to 1× automatically (see adaptQuality).
    this.touch = matchMedia("(hover: none), (pointer: coarse)").matches;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }));
    this.pixelRatio = Math.min(window.devicePixelRatio, this.touch ? 1.5 : 2);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = this.touch ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.slowFrames = 0;
    container.appendChild(renderer.domElement);

    const scene = (this.scene = new THREE.Scene());
    this.horizon = new THREE.Color(0xdbe8f2);
    scene.background = this.horizon.clone();
    scene.fog = new THREE.Fog(this.horizon, 14, 75); // distant buildings fade into haze
    this.bgObjs = []; // the backdrop (garden, buildings, pole, mat...): hidden together by setBackground

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.02, 600);
    this.orbit = { theta: 0.95, phi: 1.32, dist: 1.6, target: new THREE.Vector3(0, 1, 0) };

    // Sky fill (cool from above, green bounce from the grass) and a warm sun.
    scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x6a7d4f, 0.9));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
    sun.position.set(2, 6, 3);
    sun.castShadow = true;
    const sm = this.touch ? 512 : 1024;
    sun.shadow.mapSize.set(sm, sm);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.01;
    Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 0.5, far: 15 });
    this.sun = sun;
    scene.add(sun, sun.target);

    this.catPos = new THREE.Vector3();
    this.lastT = performance.now();
    this.buildSky();
    this.buildWorld();
    this.buildEffects();
    this.cat = null;
    this.bindOrbit();
    window.addEventListener("resize", () => this.resize());
    this.resize();
  }

  // ---------- helpers ----------
  canvas(w, h, draw) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding; // painted colours are sRGB
    t.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    return t;
  }
  // Small deterministic random numbers, so textures look the same every visit.
  rng(seed) { let a = seed >>> 0; return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296); }
  // Soft mottled fur: the coat colour with faint lighter and darker flecks.
  furTexture(base, seed = 1) {
    const r = this.rng(seed);
    return this.canvas(128, 128, (g, w, h) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        g.fillStyle = r() < 0.5 ? "rgba(0,0,0,0.07)" : "rgba(255,255,255,0.08)";
        const x = r() * w, y = r() * h;
        g.fillRect(x, y, 1 + r() * 1.5, 2 + r() * 4); // short strands along the body
      }
    });
  }
  // Patchy fur (calico, tortoiseshell): the base colour with soft-edged blobs of the patch colours, then the
  // same strands as plain fur. coat.mottle: many small blobs (tortoiseshell) instead of a few big ones (calico).
  patchFur(coat) {
    this.furCache = this.furCache || {};
    const k = "patch" + coat.fur + coat.patches.join() + (coat.mottle ? 1 : 0);
    if (this.furCache[k]) return this.furCache[k];
    const r = this.rng(coat.mottle ? 11 : 7);
    const map = this.canvas(256, 256, (g, w, h) => {
      g.fillStyle = coat.fur; g.fillRect(0, 0, w, h);
      if (coat.mottle) this.marble(g, w, h, coat);
      const n = coat.mottle ? 0 : 9;
      for (let i = 0; i < n; i++) {
        const col = coat.patches[i % coat.patches.length], x = r() * w, y = r() * h;
        const rx = 30 + r() * 45, ry = rx * (0.5 + r() * 0.8);
        g.save(); g.filter = "blur(5px)"; g.fillStyle = col;
        for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) { // drawn wrapped round, so the texture tiles without seams
          g.beginPath(); g.ellipse(x + dx, y + dy, rx, ry, r() * Math.PI, 0, Math.PI * 2); g.fill();
        }
        g.restore();
      }
      for (let i = 0; i < 2600; i++) {
        g.fillStyle = r() < 0.5 ? "rgba(0,0,0,0.07)" : "rgba(255,255,255,0.08)";
        g.fillRect(r() * w, r() * h, 1 + r() * 1.5, 2 + r() * 4);
      }
    });
    return (this.furCache[k] = new THREE.MeshStandardMaterial({ map, roughness: 0.92, metalness: 0 }));
  }
  // Tortoiseshell marbling: big irregular areas of black, red-orange and cream running into each other, drawn
  // from smooth random noise (seamless: the noise repeats across the texture's edges), stretched along the body
  // (texture v) so the patches streak like brindled fur. coat.patches = [orange, cream, deep red].
  marble(g, w, h, coat) {
    const noise = (px, py, seed) => { // smooth value noise on a px × py lattice that wraps round
      const r = this.rng(seed), v = Array.from({ length: px * py }, r);
      const at = (i, j) => v[(((j % py) + py) % py) * px + (((i % px) + px) % px)];
      return (x, y) => {
        const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sx, b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
        return a + (b - a) * sy;
      };
    };
    const fractal = (px, py, seed) => { // three octaves, each twice as fine and half as strong
      const o = [0, 1, 2].map((k) => [noise(px << k, py << k, seed + k), px << k, py << k, 0.5 ** k]);
      return (u, v) => o.reduce((s, [f, nx, ny, amp]) => s + amp * f(u * nx, v * ny), 0) / 1.75;
    };
    const patch = fractal(5, 3, 21), tone = fractal(7, 4, 41), cream = fractal(9, 5, 61);
    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const [K, O, C, D] = [coat.fur, ...coat.patches].map(rgb);
    const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const img = g.createImageData(w, h), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const red = step(0.47, 0.55, patch(u, v)); // black or red
      const t = tone(u, v), cr = step(0.62, 0.7, cream(u, v)) * red; // deep red to orange; cream flecks within the red
      const i = 4 * (y * w + x);
      for (let k = 0; k < 3; k++) {
        const warm = D[k] + (O[k] - D[k]) * step(0.35, 0.65, t);
        const c = warm + (C[k] - warm) * cr;
        d[i + k] = K[k] + (c - K[k]) * red;
      }
      d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  fur(color, seed) {
    this.furCache = this.furCache || {};
    const k = color + seed;
    return (this.furCache[k] ||= new THREE.MeshStandardMaterial({ map: this.furTexture(color, seed), roughness: 0.92, metalness: 0 }));
  }

  // ---------- sky ----------
  // A big dome around the camera, coloured by direction: deep blue overhead fading to a pale haze at
  // the horizon (the same colour as the fog, so distant things melt into it).
  buildSky() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x4f8fd3) }, horizon: { value: this.horizon }, below: { value: new THREE.Color(0xb9c9b0) } },
      vertexShader: `varying vec3 vDir;
        void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 below; varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 c = h > 0.0 ? mix(horizon, top, pow(min(1.0, h * 1.6), 0.65)) : mix(horizon, below, min(1.0, -h * 5.0));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <encodings_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), mat);
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
  }

  // ---------- world ----------
  buildWorld() {
    // Grass: speckled blades, tiled; a faint 25 cm grid near the drop zone for scale.
    const grassTex = this.canvas(256, 256, (g, w, h) => {
      const r = this.rng(7);
      g.fillStyle = "#6c9a48"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 5000; i++) {
        const t = r();
        g.fillStyle = t < 0.4 ? "rgba(40,70,20,0.18)" : t < 0.8 ? "rgba(150,190,90,0.16)" : "rgba(230,240,160,0.10)";
        g.fillRect(r() * w, r() * h, 1.2, 2 + r() * 4);
      }
    });
    grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
    grassTex.repeat.set(70, 70);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 64), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.bgObjs.push(ground);
    const grid = new THREE.GridHelper(10, 40, 0xffffff, 0xffffff);
    grid.material.transparent = true; grid.material.opacity = 0.12; grid.material.depthWrite = false;
    grid.position.y = 0.001;
    this.scene.add(grid);
    this.bgObjs.push(grid);

    // Landing mat under the drop point: a padded disc with target rings (decoration; the ground is y = 0).
    const matTex = this.canvas(256, 256, (g, w, h) => {
      const c = w / 2;
      for (let i = 0; i < 5; i++) {
        g.fillStyle = i % 2 ? "#6a8299" : "#55697f"; // muted slate: present, not shouting
        g.beginPath(); g.arc(c, c, c * (1 - i * 0.2), 0, 2 * Math.PI); g.fill();
      }
      g.fillStyle = "#f3efe6"; g.beginPath(); g.arc(c, c, c * 0.07, 0, 2 * Math.PI); g.fill();
    });
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.47, 0.02, 48), [
      new THREE.MeshStandardMaterial({ color: 0x3e5670, roughness: 0.9 }), new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0x3e5670, roughness: 0.9 })]);
    pad.position.y = -0.008; // top face just above the ground, so paws land on it
    pad.receiveShadow = true;
    this.scene.add(pad);
    this.pad = pad;

    // Height pole: a surveyor's rod, red and white every 0.5 m up to 6 m, then one band per 3 m floor.
    const pole = new THREE.Group();
    const bands = (n, a, b) => this.canvas(8, 16 * n, (g, w, h) => { for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? b : a; g.fillRect(0, h - (i + 1) * 16, w, 16); } });
    const low = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 6, 12), new THREE.MeshStandardMaterial({ map: bands(12, "#d8423a", "#f4f1ea"), roughness: 0.6 }));
    low.position.y = 3;
    low.castShadow = true;
    pole.add(low);
    for (let h = 1; h <= 6; h += 1) pole.add(this.label(`${h} m`, 0.17, h));
    const high = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 84, 12), new THREE.MeshStandardMaterial({ map: bands(28, "#f4f1ea", "#d8423a"), roughness: 0.6 }));
    high.position.y = 6 + 42;
    pole.add(high);
    for (let f = 3; f <= 30; f++) pole.add(this.label(`floor ${f}`, 0.17, f * 3));
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.04, 16), new THREE.MeshStandardMaterial({ color: 0x55585e, roughness: 0.7 }));
    foot.position.y = 0.02;
    pole.add(foot);
    pole.position.set(-0.9, 0, -1.1);
    this.scene.add(pole);
    this.pole = pole;

    // The high-rise behind the drop zone: sixteen floors per texture tile (3 m each, so a 48 m tile before the
    // pattern repeats), windows with frames, sky reflections, blinds, curtains, houseplants on the sills, and a few
    // lit rooms, some with someone in them; ledges between floors.
    const FLOORS = 16;
    const facade = this.canvas(512, 128 * FLOORS, (g, w, h) => {
      const r = this.rng(11);
      g.fillStyle = "#d2cbbf"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2500 * FLOORS / 4; i++) { g.fillStyle = r() < 0.5 ? "rgba(0,0,0,0.035)" : "rgba(255,255,255,0.05)"; g.fillRect(r() * w, r() * h, 2, 2); }
      const drapes = ["#e7dcc4", "#9fb08f", "#b4654a", "#3f4f6b", "#d9c27a", "#c9a3a8"];
      for (let f = 0; f < FLOORS; f++) {
        const y0 = f * 128;
        g.fillStyle = "#b8b0a3"; g.fillRect(0, y0 + 118, w, 10); // ledge
        g.fillStyle = "rgba(0,0,0,0.12)"; g.fillRect(0, y0 + 128 - 1, w, 3);
        for (let k = 0; k < 4; k++) {
          const x = 22 + k * 124, y = y0 + 26, ww = 80, wh = 74;
          g.fillStyle = "#eeeae2"; g.fillRect(x - 5, y - 5, ww + 10, wh + 10); // frame
          const grad = g.createLinearGradient(0, y, 0, y + wh);
          const lit = r() < 0.11;
          grad.addColorStop(0, lit ? "#f1d9a6" : "#9db7cf"); grad.addColorStop(1, lit ? "#d9b878" : "#5f7f9e");
          g.fillStyle = grad; g.fillRect(x, y, ww, wh);
          if (lit && r() < 0.45) { // someone at home: head and shoulders against the lamplight
            const px = x + ww * (0.25 + 0.5 * r()), py = y + wh * (0.42 + 0.12 * r());
            g.fillStyle = "rgba(70,52,40,0.72)";
            g.beginPath(); g.arc(px, py, 8, 0, 7); g.fill();
            g.beginPath(); g.ellipse(px, py + 26, 17, 16, 0, Math.PI, 0); g.lineTo(px + 17, y + wh); g.lineTo(px - 17, y + wh); g.fill();
          }
          if (!lit) { g.fillStyle = "rgba(255,255,255,0.18)"; g.beginPath(); g.moveTo(x + 10, y + wh); g.lineTo(x + 34, y); g.lineTo(x + 48, y); g.lineTo(x + 24, y + wh); g.fill(); }
          const dress = r();
          if (dress < 0.3) { const bh = wh * (0.2 + 0.5 * r()); g.fillStyle = "#e9e3d6"; g.fillRect(x, y, ww, bh); g.fillStyle = "rgba(0,0,0,0.08)"; for (let s = y + 4; s < y + bh; s += 5) g.fillRect(x, s, ww, 1); }
          else if (dress < 0.55) { // curtains drawn to the sides, with folds
            g.fillStyle = drapes[Math.floor(r() * drapes.length)];
            const cw = 10 + r() * 8;
            g.fillRect(x, y, cw, wh); g.fillRect(x + ww - cw, y, cw, wh);
            g.fillStyle = "rgba(0,0,0,0.12)"; for (let s = 3; s < cw; s += 4) { g.fillRect(x + s, y, 1, wh); g.fillRect(x + ww - s, y, 1, wh); }
          }
          if (r() < 0.14) { // a houseplant on the sill
            const px = x + 12 + r() * (ww - 24);
            g.fillStyle = "#a4583a"; g.fillRect(px - 6, y + wh - 11, 12, 11);
            g.fillStyle = r() < 0.5 ? "#4f7d3a" : "#6a9446";
            for (let k2 = 0; k2 < 6; k2++) { g.beginPath(); g.arc(px + (r() - 0.5) * 16, y + wh - 14 - r() * 12, 4 + r() * 3, 0, 7); g.fill(); }
          }
          g.fillStyle = "#eeeae2"; g.fillRect(x + ww / 2 - 2, y, 4, wh); // mullion
        }
      }
    });
    facade.wrapS = facade.wrapT = THREE.RepeatWrapping;
    facade.repeat.set(1, 90 / (3 * FLOORS));
    const building = new THREE.Mesh(new THREE.BoxGeometry(8, 90, 6), new THREE.MeshStandardMaterial({ map: facade, roughness: 0.88 }));
    building.position.set(-1.5, 45, -5.2);
    building.receiveShadow = true;
    this.scene.add(building);
    this.bgObjs.push(building);
    // Everything else round about: garden, street, neighbours, hills, clouds, birds (js/scenery.js).
    if (this.buildScenery) this.buildScenery();
  }

  // Height labels: white text with a dark outline, readable against sky or wall.
  label(text, x, y) {
    const tex = this.canvas(160, 64, (g) => {
      g.font = "bold 34px system-ui, sans-serif";
      g.lineWidth = 7; g.strokeStyle = "rgba(20,24,30,0.75)"; g.lineJoin = "round";
      g.strokeText(text, 6, 44);
      g.fillStyle = "#ffffff"; g.fillText(text, 6, 44);
    });
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
    sprite.scale.set(0.3, 0.12, 1);
    sprite.position.set(x + 0.09, y, 0);
    return sprite;
  }

  // ---------- effects ----------
  buildEffects() {
    // Wind streaks: short lines around the cat drifting upward past it as it falls.
    const N = 40, pos = new Float32Array(N * 6);
    // (one generator for all of them: generators seeded 100, 101, 102 ... give nearly the same first numbers, which
    // bunched every streak into one spot; the angles are spread evenly round the cat, each jittered within its slice)
    const r = this.rng(100);
    this.wind = { N, pos, speed: 0, seeds: Array.from({ length: N }, (_, i) => {
      const a = ((i + r()) / N) * Math.PI * 2, rad = 0.28 + r() * 0.6;
      return { x: Math.cos(a) * rad, z: Math.sin(a) * rad, y: -1.6 + r() * 3.2, k: 0.7 + r() * 0.6 };
    }) };
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    // Blue-grey, not white: visible against the pale building as well as the sky and grass.
    this.wind.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x6f8aa6, transparent: true, opacity: 0, depthWrite: false }));
    this.wind.lines.frustumCulled = false;
    this.scene.add(this.wind.lines);
    // Dust puff on landing: an expanding ring plus a few specks thrown out and up.
    this.puff = { t: 9, ring: new THREE.Mesh(new THREE.RingGeometry(0.08, 0.16, 40),
      new THREE.MeshBasicMaterial({ color: 0xe2d6bd, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })) };
    this.puff.ring.rotation.x = -Math.PI / 2;
    this.scene.add(this.puff.ring);
    const P = 24, ppos = new Float32Array(P * 3);
    const pgeo = new THREE.BufferGeometry(); pgeo.setAttribute("position", new THREE.BufferAttribute(ppos, 3));
    this.puff.specks = new THREE.Points(pgeo, new THREE.PointsMaterial({ color: 0xd9ccb0, size: 0.025, transparent: true, opacity: 0, depthWrite: false }));
    this.puff.specks.frustumCulled = false;
    this.puff.v = Array.from({ length: P }, (_, i) => { const a = (i / P) * Math.PI * 2; return [Math.cos(a), 0.6 + 0.8 * ((i * 37) % 10) / 10, Math.sin(a)]; });
    this.scene.add(this.puff.specks);
  }
  setWind(speed) { this.wind.speed = Math.max(0, speed || 0); }

  // ---------- the cat's expressions and little reactions (looks only: nothing here touches the physics) ----------
  // mood: fear 0..1 (pupils wide and round, ears folded back, whiskers swept back: falling), alive (blinks and ear
  // twitches), sway (lazy tail sway: on the menu and after landing), sleep 0..1 (eyes shut, "z z z": the bored cat's nap),
  // curl 0..1 (curled up on the ground: the tail laid flat and wrapped round toward the nose), look (a THREE.Vector2
  // screen point the head turns to, or null), groom / knead / yawn (menu idle moments), flail (paws paddling while
  // falling), question (the tail held up in a question mark: curious). Frightened, the tail puffs up.
  setMood(m) { if (!this.fx) this.setupExpressions(); Object.assign(this.mood, m); }
  // A landing reaction: "perfect" (a sparkle burst and a proud tail), "splat" (dizzy fish round the head), or null (clear).
  react(kind) {
    if (!this.fx) this.setupExpressions();
    const r = this.fx;
    r.kind = kind; r.t = 0; r.fresh = true;
    r.proud = kind === "perfect";
    if (kind === "perfect") r.sparkV.forEach((v, i) => {
      const a = (i / r.sparkV.length) * Math.PI * 2 + 0.3 * Math.sin(i * 7.1), up = 0.9 + 0.8 * ((i * 53) % 10) / 10;
      v.set(Math.cos(a) * (0.5 + 0.25 * ((i * 31) % 10) / 10), up, Math.sin(a) * (0.5 + 0.25 * ((i * 17) % 10) / 10));
    });
  }
  // Petting (a click on the cat): it purrs, half shuts its eyes and rubs its head against your hand; hearts float up.
  pet() { if (!this.fx) this.setupExpressions(); this.fx.petT = 0; }
  get petting() { return !!this.fx && this.fx.petT < 2.8; }
  // Is this screen point (normalised, -1..1) on the cat?
  hitCat(ndc) {
    if (!this.cat || !this.cat.root) return false;
    this.ray = this.ray || new THREE.Raycaster();
    this.ray.setFromCamera(ndc, this.camera);
    return this.ray.intersectObject(this.cat.root, true).length > 0;
  }
  // Out of breath after a hard landing: level 0..1 (fades over a few seconds).
  breathe(level) { if (!this.fx) this.setupExpressions(); this.anim.pant = Math.max(this.anim.pant, level); }
  setupExpressions() {
    this.mood = { fear: 0, alive: true, sway: false, sleep: 0, curl: 0, look: null, groom: false, knead: false, yawn: false, flail: false, question: false };
    this.anim = { t: 0, fear: 0, sleep: 0, sway: 0, proud: 0, blinkT: 9, nextBlink: 1.5, ears: [{ t: 9, next: 2.5 }, { t: 9, next: 4.2 }],
      lookY: 0, lookP: 0, groom: 0, knead: 0, yawn: 0, flail: 0, quest: 0, puff: 0, pet: 0, pant: 0, breathPh: 0, breathA: 0.01 };
    // A soft four-pointed star (the sparkles), a little fish (seen after a splat), and a "z" (the nap), drawn once.
    const star = this.canvas(64, 64, (g) => {
      g.translate(32, 32); g.fillStyle = "#fff3b0"; g.shadowColor = "#ffd24a"; g.shadowBlur = 10;
      g.beginPath();
      for (let k = 0; k < 8; k++) { const r = k % 2 ? 7 : 26, a = (k * Math.PI) / 4 - Math.PI / 2; g.lineTo(r * Math.cos(a), r * Math.sin(a)); }
      g.closePath(); g.fill();
    });
    const fish = this.canvas(64, 64, (g) => { // white, nose to the right: each sprite tints it its own colour
      g.lineJoin = "round"; g.lineWidth = 3; g.strokeStyle = "rgba(20,24,30,0.8)";
      g.fillStyle = "#ffffff";
      g.beginPath(); g.moveTo(20, 32); g.lineTo(5, 19); g.quadraticCurveTo(10, 32, 5, 45); g.closePath(); g.fill(); g.stroke(); // tail
      g.beginPath(); g.moveTo(30, 22); g.quadraticCurveTo(36, 12, 44, 21); g.closePath(); g.fill(); g.stroke(); // top fin
      const gr = g.createLinearGradient(0, 20, 0, 44); gr.addColorStop(0, "#ffffff"); gr.addColorStop(1, "#c4c4c4");
      g.fillStyle = gr; g.beginPath(); g.ellipse(36, 32, 22, 12.5, 0, 0, 7); g.fill(); g.stroke(); // body
      g.strokeStyle = "rgba(20,24,30,0.45)"; g.lineWidth = 2;
      g.beginPath(); g.arc(44, 32, 8, -1.1, 1.1); g.stroke(); // gill
      g.fillStyle = "#14181e"; g.beginPath(); g.arc(50, 29, 3.2, 0, 7); g.fill(); // eye
      g.fillStyle = "#ffffff"; g.beginPath(); g.arc(51, 28, 1.1, 0, 7); g.fill();
    });
    const zee = this.canvas(64, 64, (g) => {
      g.font = "bold 52px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.lineWidth = 6; g.strokeStyle = "rgba(20,24,30,0.7)"; g.strokeText("z", 32, 30);
      g.fillStyle = "#ffffff"; g.fillText("z", 32, 30);
    });
    const heart = this.canvas(64, 64, (g) => {
      g.fillStyle = "#ff6b8f"; g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = 4;
      g.beginPath(); g.moveTo(32, 54);
      g.bezierCurveTo(4, 34, 6, 10, 22, 10); g.bezierCurveTo(28, 10, 32, 16, 32, 20);
      g.bezierCurveTo(32, 16, 36, 10, 42, 10); g.bezierCurveTo(58, 10, 60, 34, 32, 54);
      g.closePath(); g.fill(); g.stroke();
    });
    const sprite = (map, size, color = 0xffffff) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, opacity: 0 }));
      sp.scale.setScalar(size); sp.visible = false; this.scene.add(sp); return sp;
    };
    const N = 22, pos = new Float32Array(N * 3), geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const sparks = new THREE.Points(geo, new THREE.PointsMaterial({ map: star, color: 0xffc83a, size: 0.07, transparent: true,
      opacity: 0, depthWrite: false })); // gold, not additive: additive washes out to white against the bright sky
    sparks.frustumCulled = false; sparks.visible = false; this.scene.add(sparks);
    this.fx = { kind: null, t: 0, proud: false, fresh: false, sparks, sparkV: Array.from({ length: N }, () => new THREE.Vector3()),
      origin: new THREE.Vector3(), dizzy: [0xff9a3a, 0x6db8f2, 0xb8e070].map((c) => sprite(fish, 0.075, c)), zees: [0, 1, 2].map(() => sprite(zee, 0.05)),
      hearts: [0, 1, 2].map(() => sprite(heart, 0.04)), petT: 9 };
  }
  updateExpressions(dt) {
    if (!this.fx) this.setupExpressions();
    dt = Math.min(Math.max(dt || 0, 0), 0.1); // a clock that jumps (or runs backwards) must not throw the easing out
    const m = this.mood, a = this.anim, fx = this.fx;
    a.t += dt;
    const ease = (cur, to, tau) => cur + (to - cur) * (1 - Math.exp(-dt / tau));
    a.fear = ease(a.fear, m.fear, m.fear > a.fear ? 0.07 : 0.5); // eyes go wide at once, calm down slowly
    a.sleep = ease(a.sleep, m.sleep, 0.6);
    a.sway = ease(a.sway, m.sway ? 1 : 0, 0.5);
    a.proud = ease(a.proud, fx.proud ? 1 : 0, fx.proud ? 0.12 : 0.4);
    fx.petT += dt;
    a.pet = ease(a.pet, fx.petT < 2.8 ? 1 : 0, 0.25);
    a.groom = ease(a.groom, m.groom ? 1 : 0, 0.3);
    a.knead = ease(a.knead, m.knead ? 1 : 0, 0.2);
    a.yawn = ease(a.yawn, m.yawn ? 1 : 0, m.yawn ? 0.25 : 0.15);
    a.flail = ease(a.flail, m.flail ? 1 : 0, 0.2);
    a.quest = ease(a.quest, (m.question || fx.proud) && m.curl < 0.1 && !m.flail ? 1 : 0, 0.35);
    a.puff = ease(a.puff, m.fear >= 1 ? 1 : 0, m.fear >= 1 ? 0.12 : 0.9);
    // Tail up in a question mark, the hook now and then swishes over from one side to the other (a smooth 0.8 s sweep).
    if (!fx.swish) fx.swish = { from: 1, to: 1, t: 1, wait: 3 };
    const sw = fx.swish;
    if (a.quest > 0.5 && (sw.wait -= dt) <= 0) { sw.from = a.side ?? 1; sw.to = -sw.to; sw.t = 0; sw.wait = 3 + 4 * Math.random(); }
    sw.t = Math.min(1, sw.t + dt / 0.8);
    a.side = sw.from + (sw.to - sw.from) * sw.t * sw.t * (3 - 2 * sw.t);
    // Breathing: about 30 breaths a minute, slower asleep; panting (fast and deep) after a hard landing.
    a.pant *= Math.exp(-dt / 4);
    a.breathPh += dt * 2 * Math.PI * ((a.sleep > 0.5 ? 0.33 : 0.5) + 1.4 * a.pant);
    a.breathA = 0.01 + 0.004 * a.sleep + 0.016 * a.pant;
    // Looking at the mouse: the head turns toward a point on the line under the cursor, in front of the head
    // (so with the cursor on the cat itself, it looks out at you), within a cat's comfortable range.
    let yawT = 0, pitchT = 0;
    if (m.look && this.cat && this.cat.face) {
      const hd = this.cat.face.head, hp = hd.getWorldPosition(new THREE.Vector3());
      this.ray = this.ray || new THREE.Raycaster();
      this.ray.setFromCamera(m.look, this.camera);
      const T = this.ray.ray.at(0.6 * this.camera.position.distanceTo(hp), new THREE.Vector3());
      const L = hd.parent.worldToLocal(T).sub(hd.position);
      yawT = Math.max(-0.8, Math.min(0.8, Math.atan2(L.y, L.x)));
      pitchT = Math.max(-0.5, Math.min(0.5, -Math.atan2(L.z, Math.hypot(L.x, L.y))));
    }
    a.lookY = ease(a.lookY, yawT, 0.18); a.lookP = ease(a.lookP, pitchT, 0.18);
    // Blinks every 2-6 s (now and then a double blink); ears twitch on their own clocks.
    if (m.alive && a.fear < 0.4 && a.sleep < 0.5) {
      if ((a.nextBlink -= dt) <= 0) { a.blinkT = 0; a.nextBlink = Math.random() < 0.2 ? 0.25 : 2 + Math.random() * 4; }
      a.ears.forEach((e) => { if ((e.next -= dt) <= 0) { e.t = 0; e.next = 3 + Math.random() * 6; } });
    }
    a.blinkT += dt;
    a.ears.forEach((e) => (e.t += dt));
    const blink = a.blinkT < 0.16 ? Math.sin((Math.PI * a.blinkT) / 0.16) : 0;
    const shut = Math.max(blink, a.sleep, 0.95 * a.yawn, 0.55 * a.pet);
    for (const c of [this.cat, this.twin]) {
      if (!c || !c.face) continue;
      const f = c.face, fr = a.fear;
      // eyes: squashed shut for a blink or a nap; pupils from slits to big round discs when frightened
      f.eyes.forEach((e) => {
        e.g.scale.z = 1 - 0.9 * shut; e.pu.scale.set(0.9 + 0.15 * fr, 0.38 + 0.95 * fr, 1.25 + 0.15 * fr);
        if (c === this.cat) { e.g.rotation.z = e.rz + 0.3 * a.lookY; e.g.rotation.y = 0.3 * a.lookP; } // the eyes lead the head
      });
      // head (this cat only): turned to the mouse; down to the raised paw and nodding as it licks; tipped back to
      // yawn; rubbing side to side while petted
      if (c === this.cat) {
        const lick = Math.sin(a.t * 2 * Math.PI * 3), g = a.groom, free = 1 - g;
        f.head.rotation.set(0.22 * a.pet * Math.sin(a.t * 2 * Math.PI * 0.7),
          a.lookP * free + g * (0.45 + 0.07 * lick) - 0.35 * a.yawn, a.lookY * free - 0.3 * g);
        const open = Math.max(a.yawn, 0.3 * g * Math.max(0, lick));
        f.mouth.visible = open > 0.03; f.mouth.scale.z = 0.05 + 1.5 * open;
        f.tongue.visible = (g > 0.5 && lick > 0) || a.yawn > 0.4;
        f.tongue.position.x = 0.07 + 0.007 * g * Math.max(0, lick) - 0.004 * a.yawn; // (yawning, back behind the lower fangs)
        f.tongue.position.z = -0.035 - 0.004 * a.yawn; // lying on the lower jaw as it drops open
        const jaw = 0.009 * (0.05 + 1.5 * open) * 0.89; // the open mouth's height at the fangs (it is an oval)
        for (const t of f.teeth || []) {
          t.visible = a.yawn > 0.3;
          t.position.set(0.0705, 0.0045 * t.userData.side, -0.031 + t.userData.up * (jaw - 0.0034));
        }
      }
      // ears: a quick flick (a twitch), folded back and flat when frightened, drooping a little when asleep
      f.ears.forEach((e, i) => {
        const tw = a.ears[i].t < 0.28 ? Math.sin((Math.PI * a.ears[i].t) / 0.28) : 0;
        e.g.rotation.set(e.rx - e.side * (0.35 * tw + 0.15 * a.sleep + 0.2 * a.pet), -0.9 * fr - 0.5 * a.yawn - 0.2 * a.pet, 0);
      });
      // whiskers: tips swept back along the face when frightened
      const w = f.whiskers, arr = w.attr.array;
      for (let j = 0; j < arr.length; j += 6) {
        arr[j + 3] = w.base[j + 3] - 0.045 * fr;
        arr[j + 4] = w.base[j + 4] * (1 - 0.35 * fr);
        arr[j + 5] = w.base[j + 5] + 0.012 * fr;
      }
      w.attr.needsUpdate = true;
      // tail shape: puffed up (frightened), a question mark (curious), or at rest
      const tm = c.tailMorph;
      if (tm && tm.questAt && a.quest > 0.003 && Math.abs(tm.side - a.side) > 0.003) { // the hook moved: rebuild its shape
        const qs = tm.questAt(a.side);
        tm.quest = qs.pos; tm.tipQuest = qs.tip; tm.side = a.side; tm.q = -1;
      }
      if (tm && (Math.abs(tm.q - a.quest) > 0.003 || Math.abs(tm.p - a.puff) > 0.003)) {
        tm.q = a.quest; tm.p = a.puff;
        const arr = tm.attr.array;
        for (let j = 0; j < arr.length; j++) arr[j] = tm.rest[j] + tm.q * (tm.quest[j] - tm.rest[j]) + tm.p * (tm.puff[j] - tm.rest[j]);
        tm.attr.needsUpdate = true; tm.geom.computeVertexNormals();
        tm.tip.position.lerpVectors(tm.tipRest, tm.tipQuest, tm.q);
      }
      // tail: a lazy side-to-side sway (slower and smaller while napping), raised up proudly after a perfect landing
      if (c.tailWag) {
        const sp = 1 - 0.6 * a.sleep;
        c.tailWag.rotation.set(0, 0.75 * a.proud * (1 - a.quest), a.sway * 0.28 * sp * Math.sin(a.t * 1.7 * sp) + a.proud * 0.12 * Math.sin(a.t * 6));
        if (m.curl > 0.001 && c.tailRest) { // turned from its rest line to lie flat along the inside of the curl (the cat's left)
          const q = new THREE.Quaternion().setFromUnitVectors(c.tailRest, new THREE.Vector3(0.55, 0.8, -0.25).normalize());
          c.tailWag.quaternion.premultiply(new THREE.Quaternion().slerp(q, m.curl));
        }
      }
    }
    // Reactions: sparkles thrown up and out from the cat, falling back as they fade; fish swimming round its head.
    fx.t += dt;
    const head = this.cat && this.cat.face ? this.cat.face.head.getWorldPosition(new THREE.Vector3()) : this.catPos;
    if (fx.fresh) { fx.origin.copy(this.catPos); fx.fresh = false; }
    const sOn = fx.kind === "perfect" && fx.t < 1.2;
    fx.sparks.visible = sOn;
    if (sOn) {
      const arr = fx.sparks.geometry.attributes.position.array, k = fx.t;
      fx.sparkV.forEach((v, i) => arr.set([fx.origin.x + v.x * 0.45 * k, fx.origin.y + 0.05 + v.y * 0.9 * k - 1.2 * k * k, fx.origin.z + v.z * 0.45 * k], i * 3));
      fx.sparks.geometry.attributes.position.needsUpdate = true;
      fx.sparks.material.opacity = Math.min(1, 4 * k) * (1 - k / 1.2);
      fx.sparks.material.size = 0.07 * (1 - (0.4 * k) / 1.2);
    }
    const dOn = fx.kind === "splat" && fx.t < 3;
    fx.dizzy.forEach((sp, i) => {
      sp.visible = dOn;
      if (!dOn) return;
      const at = (a) => new THREE.Vector3(head.x + 0.075 * Math.cos(a), head.y + 0.09 + 0.012 * Math.sin(a * 2), head.z + 0.075 * Math.sin(a));
      const ang = fx.t * 4 + (i * 2 * Math.PI) / 3;
      sp.position.copy(at(ang));
      sp.material.opacity = Math.min(1, fx.t * 5) * Math.min(1, (3 - fx.t) * 2);
      // nose first along the circle as it looks on screen (flipped, not upside down, when swimming leftward),
      // with a swish of the tail
      const a = sp.position.clone().project(this.camera), b = at(ang + 0.05).project(this.camera);
      const dx = (b.x - a.x) * this.camera.aspect, dy = b.y - a.y, right = dx >= 0;
      sp.scale.set(right ? 0.075 : -0.075, 0.075, 1);
      sp.material.rotation = Math.atan2(dy, dx) - (right ? 0 : Math.PI) + 0.18 * Math.sin(fx.t * 16 + i * 2);
    });
    // Petted: three little hearts float up from the head in turn.
    fx.hearts.forEach((sp, i) => {
      const u = fx.petT / 1.6 - i * 0.35;
      sp.visible = u > 0 && u < 1;
      if (!sp.visible) return;
      sp.position.set(head.x + 0.03 * Math.sin(i * 2.1 + u * 4), head.y + 0.08 + 0.16 * u, head.z + 0.03 * Math.cos(i * 1.7));
      sp.scale.setScalar(0.03 + 0.02 * u);
      sp.material.opacity = Math.sin(Math.PI * u);
    });
    // The nap: three z's rising from the head in turn, drifting and growing as they fade.
    fx.zees.forEach((sp, i) => {
      sp.visible = a.sleep > 0.6;
      if (!sp.visible) return;
      const u = (a.t / 2.4 + i / 3) % 1;
      sp.position.set(head.x + 0.03 + 0.08 * u, head.y + 0.08 + 0.22 * u, head.z + 0.02 * Math.sin(u * 6));
      sp.scale.setScalar(0.035 + 0.05 * u);
      sp.material.opacity = ((a.sleep - 0.6) / 0.4) * Math.sin(Math.PI * u);
    });
  }
  // A puff at (x, z), bigger for a harder landing (impact in body weights).
  landingPuff(x, z, impact) {
    const s = Math.min(1, Math.max(0.25, Math.log10(Math.max(1, impact)) / 2.2));
    Object.assign(this.puff, { t: 0, x, z, s });
  }
  updateEffects(dt) {
    this.updateExpressions(dt);
    const w = this.wind, op = Math.min(0.75, Math.max(0, (w.speed - 1.5) / 8));
    w.lines.material.opacity = op;
    w.lines.visible = op > 0.01;
    if (w.lines.visible) {
      const len = Math.min(0.7, 0.04 + w.speed * 0.025);
      w.seeds.forEach((q, i) => {
        q.y += w.speed * dt * 0.35 * q.k; // air rushes up past the falling cat (slowed so it reads)
        if (q.y > 1.6) q.y -= 3.2;
        const j = i * 6, x = this.catPos.x + q.x, z = this.catPos.z + q.z, y = this.catPos.y + q.y;
        w.pos.set([x, y, z, x, y - len, z], j);
      });
      w.lines.geometry.attributes.position.needsUpdate = true;
    }
    const p = this.puff;
    p.t += dt;
    const k = Math.min(1, p.t / 0.8);
    p.ring.visible = p.specks.visible = k < 1;
    if (k < 1) {
      p.ring.position.set(p.x, 0.012, p.z);
      p.ring.scale.setScalar(1 + k * (3 + 6 * p.s));
      p.ring.material.opacity = 0.55 * p.s * (1 - k);
      const arr = p.specks.geometry.attributes.position.array, rr = 0.1 + k * (0.35 + 0.5 * p.s);
      p.v.forEach((q, i) => arr.set([p.x + q[0] * rr, Math.max(0.01, q[1] * p.s * (0.25 * k - 0.22 * k * k) * 3), p.z + q[2] * rr], i * 3));
      p.specks.geometry.attributes.position.needsUpdate = true;
      p.specks.material.opacity = 0.8 * (1 - k);
    }
  }

  // Zero-g cabin (the inside of a parabolic-flight aircraft) around the floating
  // cat: padded light walls and ceiling, a darker gridded floor so "down" is visible.
  setCabin(visible, centerY = 1.25) {
    if (!this.cabin) {
      const panel = (base, line, step) => {
        const t = this.canvas(128, 128, (g) => {
          g.fillStyle = base; g.fillRect(0, 0, 128, 128);
          g.strokeStyle = line; g.lineWidth = 3;
          for (let i = 0; i <= 128; i += step) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
        });
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(3, 3);
        return new THREE.MeshStandardMaterial({ map: t, side: THREE.BackSide, roughness: 0.9 });
      };
      const wall = panel("#d9dde4", "#c3c9d3", 64), floor = panel("#46556b", "#6b7c95", 32), ceiling = panel("#eef0f4", "#dde1e8", 64);
      // BoxGeometry face order: +x, -x, +y (ceiling), -y (floor), +z, -z.
      const box = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 2.4), [wall, wall, ceiling, floor, wall, wall]);
      box.receiveShadow = true;
      this.cabin = box;
      this.scene.add(box);
    }
    this.cabin.visible = visible;
    const out = !visible && this.bgOn !== false; // (and none of them with the background off)
    if (this.pole) this.pole.visible = out; // the outdoor height pole would stand inside the cabin
    if (this.pad) this.pad.visible = out;
    if (this.scenery) this.scenery.near.visible = out; // grass tufts would poke up through the cabin floor
    this.cabin.position.set(0, centerY, 0);
  }

  // Tabby stripe texture (with the same soft fur flecks). Body halves: bands across the cylinder's
  // length (texture v); tail: rings along the tube (texture u).
  stripeTexture(coat, rings) {
    const r = this.rng(rings ? 5 : 3);
    return this.canvas(rings ? 256 : 64, rings ? 32 : 256, (g, cw, ch) => {
      g.fillStyle = coat.fur;
      g.fillRect(0, 0, cw, ch);
      g.fillStyle = coat.stripes;
      const len = rings ? cw : ch, across = rings ? ch : cw;
      for (let s = 14; s < len; s += 36) {
        g.beginPath();
        for (let a = 0; a <= across; a += 4) {
          const w = s + 5 * Math.sin((a / across) * Math.PI * 2); // a little wobble
          rings ? g.lineTo(w, a) : g.lineTo(a, w);
        }
        for (let a = across; a >= 0; a -= 4) {
          const w = s + 13 + 4 * Math.sin((a / across) * Math.PI * 2 + 1);
          rings ? g.lineTo(w, a) : g.lineTo(a, w);
        }
        g.fill();
      }
      for (let i = 0; i < 500; i++) { g.fillStyle = r() < 0.5 ? "rgba(0,0,0,0.07)" : "rgba(255,255,255,0.08)"; g.fillRect(r() * cw, r() * ch, 1, 3); }
    });
  }

  // Model 0 (lessons): the three rigid bodies exactly as the physics has them: two solid
  // cylinders (front orange, back blue) and the leg rod (green), plus a small joint marker.
  setModel0(model) {
    const { cyl, leg } = model.params;
    const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.05 });
    const mesh = (r, len, axis, m) => {
      const g = new THREE.CylinderGeometry(r, r, len, 40);
      if (axis === 0) g.rotateZ(-Math.PI / 2); else g.rotateX(Math.PI / 2); // three's cylinders run along y
      const o = new THREE.Mesh(g, m); o.castShadow = true; o.matrixAutoUpdate = false; return o;
    };
    const root = new THREE.Group();
    root.matrixAutoUpdate = false;
    // Stripes so a spin about the long axis is easy to see: 6 lines running along each cylinder
    // (5 cream, 1 dark marker), and the same 6 as spokes on each end.
    const striped = (hex) => {
      const base = `#${new THREE.Color(hex).getHexString()}`, N = 6, CREAM = "#f6f1e4", MARK = "#1b1f27";
      const side = this.canvas(256, 16, (g, w, h) => {
        g.fillStyle = base; g.fillRect(0, 0, w, h);
        for (let k = 0; k < N; k++) {
          const sw = k ? w / 26 : w / 12, x = (k * w) / N - sw / 2;
          g.fillStyle = k ? CREAM : MARK; g.fillRect(x, 0, sw, h); if (x < 0) g.fillRect(x + w, 0, sw, h);
        }
      });
      const cap = this.canvas(128, 128, (g, w) => {
        g.fillStyle = base; g.fillRect(0, 0, w, w); g.lineCap = "round";
        for (let k = 0; k < N; k++) {
          const a = (k * 2 * Math.PI) / N;
          g.strokeStyle = k ? CREAM : MARK; g.lineWidth = k ? 6 : 12;
          g.beginPath(); g.moveTo(w / 2, w / 2); g.lineTo(w / 2 + 0.48 * w * Math.cos(a), w / 2 + 0.48 * w * Math.sin(a)); g.stroke();
        }
      });
      const m = (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.05 });
      return [m(side), m(cap), m(cap)]; // CylinderGeometry groups: side, top cap, bottom cap
    };
    const meshes = [mesh(cyl.r, cyl.len, 0, striped(0xe8833a)), mesh(cyl.r, cyl.len, 0, striped(0x2a78d6)), mesh(leg.r, leg.len, 2, mat(0x1baf7a))];
    const joint = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), mat(0xdddddd));
    joint.matrixAutoUpdate = false;
    root.add(...meshes, joint);
    this.scene.add(root);
    this.cat = { root, kind: "model0", meshes, joint, model };
  }

  // ---------- lesson effects (visual aids only; nothing here affects the physics) ----------
  // ghost: a faint copy of the body where it is now, left behind as a reference ("where it started").
  setGhost(on) {
    if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; }
    // The copy is taken on the next updateCat, once the body has been placed (a new body starts at the origin).
    this.ghostPending = !!on;
  }
  makeGhost() {
    this.ghostPending = false;
    if (!this.cat) return;
    // A see-through blue shell, a touch larger than the body so it shows even where they overlap.
    // Faint in the middle and bright toward its outline (a rim glow), so its shape stands out against
    // the body, the pale building and the sky. Colour written as-is (display blue).
    const mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Vector3(0.36, 0.68, 1.0) } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 color; varying vec3 vN; varying vec3 vV;
        void main() { float rim = 1.0 - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(color, 0.16 + 0.8 * pow(rim, 1.6)); }`,
      transparent: true, depthWrite: false,
    });
    const g = this.cat.root.clone(true);
    const grow = new THREE.Matrix4().makeScale(1.06, 1.06, 1.06);
    g.traverse((o) => {
      if (o.isMesh) {
        o.material = mat; o.castShadow = false;
        // meshes placed by a hand-set matrix (Model 0) scale that matrix; the others their scale property
        if (o.matrixAutoUpdate) o.scale.multiplyScalar(1.06); else o.matrix.multiply(grow);
      } else if (o.isLine) o.visible = false;
    });
    this.ghost = g;
    this.scene.add(g);
  }
  // line: a dashed line between two world points (e.g. the leg's distance from the axis), or null to hide.
  setLine(a, b) {
    if (!this.fxLine) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      this.fxLine = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xfff0a0, dashSize: 0.02, gapSize: 0.01, depthTest: false, transparent: true }));
      this.fxLine.renderOrder = 11;
      this.scene.add(this.fxLine);
    }
    this.fxLine.visible = !!a;
    if (!a) return;
    this.fxLine.geometry.setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
    this.fxLine.computeLineDistances();
  }
  // glow: a soft halo around one body segment of a cat (index into its segments), or null.
  setGlow(i) {
    if (!this.cat || this.cat.kind === "model0") return;
    this.cat.glows = this.cat.glows || [];
    this.cat.segs.forEach((seg, k) => {
      let h = this.cat.glows[k];
      if (!h && k === i) {
        const P = this.cat.model.params, sg = this.cat.model.geometry(FC.sim.neutral(this.cat.model))[k];
        const geo = new THREE.CylinderGeometry(P.radius * 1.35, P.radius * 1.35, sg.len * 1.08, 24);
        geo.rotateZ(-Math.PI / 2);
        h = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }));
        h.position.x = (sg.fwd * sg.len) / 2;
        seg.add(h);
        this.cat.glows[k] = h;
      }
      if (h) h.visible = k === i;
    });
  }
  // ring: a circle around the spine joint, square to the body, with a dot where the spine bends toward
  // (bend direction 0 = belly side). Shows the sweep of bend and twist. On or off.
  setRing(on) {
    if (!this.cat || this.cat.kind === "model0") return;
    if (!this.cat.ring && on) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.004, 8, 64), new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.8, depthTest: false }));
      torus.rotation.y = Math.PI / 2; // ring in the cat's y-z plane, around its long axis
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd36b, depthTest: false }));
      torus.renderOrder = dot.renderOrder = 12;
      g.add(torus, dot);
      this.cat.root.add(g);
      this.cat.ring = { g, dot };
    }
    if (this.cat.ring) this.cat.ring.g.visible = !!on;
  }
  // Model 0: draw both cylinders in the front one's colour, as one body (lesson 1 is about the body and the leg,
  // not front and back). Off: each cylinder gets its own colour back.
  setOneBody(on) {
    if (!this.cat || this.cat.kind !== "model0") return;
    const [a, b] = this.cat.meshes;
    if (!b.userData.ownMat) b.userData.ownMat = b.material;
    b.material = on ? a.material : b.userData.ownMat;
  }
  clearFx() { this.setGhost(false); this.setLine(null); this.setGlow(null); this.setRing(false); this.setOneBody(false); }

  // Arrows from the body's centre of mass (world-frame vectors), rescaled so the largest recent one is
  // about 0.35 m long. list: [{ v: [x, y, z], color }] or null to hide.
  setVectors(list) {
    this.vecArrows = this.vecArrows || [];
    if (!list) { this.vecArrows.forEach((a) => (a.visible = false)); return; }
    const mags = list.map((q) => Math.hypot(...q.v));
    this.vecMax = Math.max((this.vecMax || 1e-9) * 0.995, ...mags, 1e-9);
    list.forEach((q, i) => {
      let a = this.vecArrows[i];
      if (!a) {
        a = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.1, q.color, 0.04, 0.025);
        // drawn on top: the arrows start inside the bodies (at the centre of mass)
        a.line.material.depthTest = a.cone.material.depthTest = false;
        a.line.material.linewidth = 2; a.renderOrder = 10;
        this.scene.add(a); this.vecArrows[i] = a;
      }
      a.setColor(q.color);
      const len = (0.35 * mags[i]) / this.vecMax;
      a.visible = len > 0.01;
      if (!a.visible) return;
      a.position.copy(this.catPos);
      a.setDirection(new THREE.Vector3(q.v[0] / mags[i], q.v[1] / mags[i], q.v[2] / mags[i]));
      a.setLength(len, Math.min(0.04, len * 0.35), Math.min(0.025, len * 0.22));
    });
    for (let i = list.length; i < this.vecArrows.length; i++) this.vecArrows[i].visible = false;
  }

  // ---------- plot markers: what each live plot is measuring, drawn on the body itself ----------
  // m = null hides them, or (world frame, metres; colours match the plot lines):
  //   { com, up (body's back, unit), tilt (deg),               → dashed "straight up", arrow along the back, arc "Tilt 135°"
  //     axis (unit) | null, speed (deg/s),                      → dashed turning axis with a curved arrow "turning 540°/s"
  //     parts: [{ pos, dir (unit, ±long axis), size 0..1 (0: none), color, name }] → momentum arrows along the body }
  // Drawn as thick tubes (WebGL lines are only 1 px wide) on top of the body (depthTest off).
  setMarkers(m) {
    const mk = this.mk || (this.mk = this.buildMarkers());
    mk.group.visible = !!m;
    if (!m) return;
    const V = (a) => new THREE.Vector3(a[0], a[1], a[2]), Y = new THREE.Vector3(0, 1, 0);
    const com = V(m.com), back = V(m.up).normalize(), R = 0.3;
    // Tilt: straight up (dashed), the body's back (arrow), the angle between them (arc + label)
    mk.up.position.copy(com);
    mk.upLabel.position.copy(com).addScaledVector(Y, R + 0.035);
    mk.back.position.copy(com); mk.back.quaternion.setFromUnitVectors(Y, back);
    const ang = Y.angleTo(back);
    let axis = new THREE.Vector3().crossVectors(Y, back);
    if (axis.lengthSq() < 1e-8) axis = new THREE.Vector3(1, 0, 0); else axis.normalize();
    mk.arc.visible = ang > 0.05;
    if (mk.arc.visible && Math.abs(ang - (mk.arcAng ?? -1)) > 0.004) { // rebuild the arc tube only when the angle changes
      mk.arcAng = ang;
      const pts = [];
      for (let i = 0; i <= 24; i++) pts.push(Y.clone().applyAxisAngle(new THREE.Vector3(1, 0, 0), (ang * i) / 24).multiplyScalar(R * 0.55));
      mk.arc.geometry.dispose();
      mk.arc.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0028, 6);
    }
    // the arc is built in the y–z plane turning about x; place it turning about the real axis, keeping y
    // straight up (local x → axis, y → up, z → axis × up: an explicit basis, right-handed since axis ⟂ up)
    mk.arc.position.copy(com);
    mk.arc.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis, Y, axis.clone().cross(Y)));
    const mid = Y.clone().applyAxisAngle(axis, ang / 2);
    mk.tiltLabel.position.copy(com).addScaledVector(mid, R * 0.55 + 0.07);
    label(mk.tiltLabel, `Tilt ${Math.round(m.tilt)}°`);
    // Turning: the axis the body is turning about, and a curved arrow around it showing which way (right-hand rule)
    // (axis = the last axis it turned about, held between movements; it fades, not vanishes, when still)
    mk.turn.visible = !!m.axis;
    if (m.axis) {
      mk.turn.position.copy(com);
      mk.turn.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), V(m.axis).normalize());
      mk.turnMat.opacity = 0.2 + 0.4 * Math.min(1, m.turnStrength ?? 1);
      label(mk.turnLabel, `ω ${Math.round(m.speed)}°/s`);
    }
    // Moment of inertia: the axis each I is taken about (dashed, through and a little beyond both rings), and for
    // each part a thin ring round that axis, level with the part, all the same size: the ring marks the axis and the
    // part, its label gives the value
    const Iq = m.inertia || [];
    mk.Iaxis.visible = Iq.length > 0;
    if (Iq.length) {
      const c0 = V(Iq[0].center), c1 = V(Iq[Iq.length - 1].center), ax = V(Iq[0].axis).normalize();
      mk.Iaxis.position.copy(c0).add(c1).multiplyScalar(0.5);
      mk.Iaxis.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), ax);
      mk.Iaxis.scale.set(1, 1, (c0.distanceTo(c1) / 2 + 0.16) / 0.35);
    }
    Iq.forEach((q, i) => {
      const ring = mk.I[i], lab = mk.Ilabels[i], k = Math.max(0.01, Math.min(0.4, q.k));
      ring.visible = lab.visible = true;
      if (Math.abs(k - (ring.userData.k || 0)) > 0.002) { // rebuild only when the radius changes
        ring.userData.k = k; ring.geometry.dispose(); ring.geometry = new THREE.TorusGeometry(k, 0.002, 6, 64);
      }
      ring.material.color.set(q.color); lab.material.opacity = 0.8;
      const ax = V(q.axis).normalize();
      ring.position.copy(V(q.center)); ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), ax);
      const side = new THREE.Vector3(0, -1, 0).addScaledVector(ax, ax.y).normalize(); // below the ring, clear of the momentum labels
      lab.position.copy(V(q.center)).addScaledVector(side, k + 0.05);
      label(lab, q.name, q.color);
    });
    for (let i = (m.inertia || []).length; i < mk.I.length; i++) mk.I[i].visible = mk.Ilabels[i].visible = false;
    // Angular momentum: one arrow along the body for each of the plot's two parts, as long as the part has some
    // (size 0, as when the cat holds its shape: no arrow and no label)
    m.parts.forEach((p, i) => {
      const a = mk.L[i], len = 0.04 + 0.23 * Math.min(1, p.size), dir = V(p.dir).normalize();
      a.visible = mk.Llabels[i].visible = p.size >= 0.03;
      if (!a.visible) return;
      a.userData.paint(p.color); a.userData.setLength(len);
      a.position.copy(V(p.pos)); a.quaternion.setFromUnitVectors(Y, dir);
      mk.Llabels[i].position.copy(V(p.pos)).addScaledVector(dir, len + 0.05);
      label(mk.Llabels[i], p.name, p.color);
    });
    for (let i = m.parts.length; i < mk.L.length; i++) mk.L[i].visible = mk.Llabels[i].visible = false;
    // Angular velocity of each part (ω = L / I): a small curved arrow around the axis, level with the part,
    // turning the way the part turns (right-hand rule about q.axis), labelled with ω; faint when nearly still
    (m.spins || []).forEach((q, i) => {
      const g = mk.spins[i], lab = mk.spinLabels[i];
      g.visible = lab.visible = true;
      g.userData.mat.color.set(q.color); g.userData.mat.opacity = 0.2 + 0.4 * Math.min(1, q.strength);
      const ax = V(q.axis).normalize();
      g.position.copy(V(q.center)); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), ax);
      const side = new THREE.Vector3(0, 1, 0).addScaledVector(ax, -ax.y).normalize(); // above the ring
      lab.position.copy(V(q.center)).addScaledVector(side, 0.12);
      label(lab, q.name, q.color);
    });
    for (let i = (m.spins || []).length; i < mk.spins.length; i++) mk.spins[i].visible = mk.spinLabels[i].visible = false;
    mk.turn.visible = false; // (the whole body's turning arrow: replaced by the per-part arrows above)
    // m.show (a Set of "I", "speed", "L", and "tilt" if asked for): only those plots' markers
    if (m.show) {
      const tiltOn = m.show.has("tilt");
      mk.up.visible = mk.back.visible = mk.upLabel.visible = mk.tiltLabel.visible = tiltOn;
      mk.arc.visible = mk.arc.visible && tiltOn;
      if (!m.show.has("speed")) mk.spins.forEach((g, i) => (g.visible = mk.spinLabels[i].visible = false));
      if (!m.show.has("L")) mk.L.forEach((a, i) => (a.visible = mk.Llabels[i].visible = false));
      if (!m.show.has("I")) { mk.I.forEach((r, i) => (r.visible = mk.Ilabels[i].visible = false)); mk.Iaxis.visible = false; }
    }

    function label(sprite, text, color) {
      if (sprite.userData.text === text && sprite.userData.color === color) return;
      sprite.userData.text = text; sprite.userData.color = color;
      sprite.userData.draw(text, color);
    }
  }

  buildMarkers() {
    const group = new THREE.Group();
    // see-through (55%) so the body shows through the markers; labels a little stronger (80%)
    const mat = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.55 });
    const top = (o) => { o.renderOrder = 20; o.traverse((c) => (c.renderOrder = 20)); return o; };
    const YEL = 0xffd36b, CYAN = 0x79e3ff, W = 0.0028; // tube radius (thin)
    // a tube from a to b (local coordinates)
    const tube = (a, b, m) => {
      const d = new THREE.Vector3().subVectors(b, a), o = new THREE.Mesh(new THREE.CylinderGeometry(W, W, d.length(), 8), m);
      o.position.copy(a).addScaledVector(d, 0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      return o;
    };
    // dashes along +y (or +z) from s0 to s1
    const dashes = (s0, s1, m, alongZ) => {
      const g = new THREE.Group(), P = (s) => (alongZ ? new THREE.Vector3(0, 0, s) : new THREE.Vector3(0, s, 0));
      for (let s = s0; s < s1 - 0.005; s += 0.04) g.add(tube(P(s), P(Math.min(s + 0.024, s1)), m));
      return g;
    };
    // a thick arrow along +y from the origin, length set later
    const arrow = (color) => {
      const m = mat(color), g = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(W * 1.3, W * 1.3, 1, 8), m);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.032, 12), m);
      g.add(shaft, head);
      g.userData.setLength = (len) => { const s = Math.max(0.001, len - 0.032); shaft.scale.y = s; shaft.position.y = s / 2; head.position.y = s + 0.016; };
      g.userData.paint = (c) => m.color.set(c);
      g.userData.setLength(0.2);
      return top(g);
    };
    // A text label that keeps the same size on screen (dark pill, bright text).
    const sprite = (defColor) => {
      const c = document.createElement("canvas"); c.width = 256; c.height = 64;
      const tex = new THREE.CanvasTexture(c); tex.encoding = THREE.sRGBEncoding;
      const s = top(new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.8 })));
      s.scale.set(0.13, 0.0325, 1);
      s.userData.draw = (text, color = defColor) => {
        const g = c.getContext("2d");
        g.clearRect(0, 0, 256, 64);
        const SANS = "600 30px system-ui, sans-serif", SERIF = 'italic 600 32px Georgia, Cambria, "Noto Serif", "Times New Roman", serif';
        // a label for the moment of inertia ("I front 11.5"): its I in a serif face, with its top and bottom bars,
        // so it isn't read as a lower-case l
        const lead = /^I /.test(text) ? "I" : "", rest = lead ? text.slice(1) : text;
        g.font = SERIF; const wl = lead ? g.measureText(lead).width + 2 : 0;
        g.font = SANS; const wr = g.measureText(rest).width;
        const w = Math.min(250, wl + wr + 24);
        g.fillStyle = "rgba(18, 21, 28, 0.8)";
        g.beginPath(); if (g.roundRect) g.roundRect(128 - w / 2, 10, w, 44, 22); else g.rect(128 - w / 2, 10, w, 44); g.fill();
        g.fillStyle = color; g.textAlign = "left"; g.textBaseline = "middle";
        const x0 = 128 - (wl + wr) / 2;
        if (lead) { g.font = SERIF; g.fillText(lead, x0, 33); }
        g.font = SANS; g.fillText(rest, x0 + wl, 33);
        tex.needsUpdate = true;
      };
      return s;
    };
    // tilt
    const up = top(dashes(0, 0.3, mat(0xffffff)));
    const back = arrow(YEL); back.userData.setLength(0.3);
    const arc = top(new THREE.Mesh(new THREE.BufferGeometry(), mat(YEL)));
    const upLabel = sprite("#ffffff"); upLabel.userData.draw("straight up");
    const tiltLabel = sprite("#ffd36b");
    // turning, built along +z and turned to the axis: dashed axis, a 270° ring around it, an arrowhead
    const turn = new THREE.Group(), r = 0.1, cm = mat(CYAN);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, W, 6, 48, 1.5 * Math.PI), cm); ring.position.z = 0.12;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.034, 12), cm);
    head.position.set(0, -r, 0.12); head.rotation.set(0, 0, -Math.PI / 2); // at the ring's end (270°), pointing on round (+x)
    const turnLabel = sprite("#79e3ff"); turnLabel.position.set(r + 0.1, 0, 0.12); // beside its ring, off the body axis
    turn.add(dashes(-0.22, 0.22, cm, true), ring, head, turnLabel);
    top(turn);
    // angular momentum
    const L = [arrow(0xf29a3a), arrow(0x5fb3f0)], Llabels = [sprite("#f29a3a"), sprite("#5fb3f0")];
    // moment of inertia: a thin ring round the axis for each part (all the same size), and the axis itself, dashed
    const I = [0, 1].map(() => top(new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.002, 6, 64), mat(0xffffff)))), Ilabels = [sprite("#f29a3a"), sprite("#5fb3f0")];
    const Iaxis = top(dashes(-0.35, 0.35, Object.assign(mat(0x8f6bff), { opacity: 0.95 }), true)); // the I plot's violet, deeper: it shows on a white coat
    // each part's angular velocity: a small 270° ring with an arrowhead around the axis, level with the part
    const spinOf = () => {
      const g = new THREE.Group(), sm = mat(0xffffff), rr = 0.07;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, W, 6, 40, 1.5 * Math.PI), sm);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.03, 12), sm);
      head.position.set(0, -rr, 0); head.rotation.set(0, 0, -Math.PI / 2);
      g.add(ring, head); g.userData.mat = sm; return top(g);
    };
    const spins = [spinOf(), spinOf()], spinLabels = [sprite("#f29a3a"), sprite("#5fb3f0")];
    group.add(up, back, arc, upLabel, tiltLabel, turn, ...L, ...Llabels, ...I, ...Ilabels, Iaxis, ...spins, ...spinLabels);
    this.scene.add(group);
    return { group, up, upLabel, back, arc, tiltLabel, turn, turnLabel, turnMat: cm, L, Llabels, I, Ilabels, Iaxis, spins, spinLabels };
  }

  // Build the cat visual for a model whose geometry() returns body segments.
  setModel(model) {
    if (this.cat) { this.scene.remove(this.cat.root); if (this.cat.com) this.scene.remove(this.cat.com); }
    if (model.kind === "model0") return this.setModel0(model);
    const P = model.params;
    // the coat: the player's pick from the menu (this.coat), else the model's own
    const coat = this.coat || model.coat || { fur: "#e0883a", belly: "#f6f0e6", eyes: "#d9a21b" };
    const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o });
    const fur = coat.patches ? this.patchFur(coat) : this.fur(coat.fur, 1);
    const belly = this.fur(coat.belly, 2);
    const pink = std({ color: 0xe48a98, roughness: 0.7 });
    const black = std({ color: 0x111111, roughness: 0.3 });
    // Tabby coats: wavy darker bands around the back and rings on the tail.
    const backFur = coat.stripes ? std({ map: this.stripeTexture(coat, false) }) : fur;
    // Siamese-style "points": darker ears, face mask, tail, lower legs and paws.
    const points = coat.points ? this.fur(coat.points, 3) : null;
    const tailFur = coat.stripes ? std({ map: this.stripeTexture(coat, true) }) : points || fur;
    const root = new THREE.Group();
    root.matrixAutoUpdate = false;
    const shadow = (m) => { m.castShadow = true; return m; };

    // A body segment in its own frame, starting at its spine joint (origin) and
    // running `len` along +x (fwd = 1) or -x (fwd = -1): back in fur, belly in the
    // belly colour, a ball at the joint and a rounded end at the rump/shoulders.
    // Radius and length are exactly the physics model's.
    // Body shape by size (P.look = [sides, belly, back], 0 = the plain cylinder): every body vertex is pushed out
    // (or in) from the spine, most at the waist (the spine joint) and less toward the shoulders and rump, with the
    // belly side sagging most, so a fat cat is one round, low-slung barrel instead of a tube.
    const [lw, ld, lt] = P.look || [0, 0, 0];
    // The belly sags most under the back half, just in front of the hind legs (the "primordial pouch"), not mid-body.
    // One smooth curve along the whole belly: u runs 0 at the shoulders to 1 at the hips (0.5 = spine joint); the sag
    // rises gently from the chest, peaks at u ≈ 0.65 (just in front of the hind legs) and rounds off toward the hips.
    const sag = (t, role) => {
      const u = role === "tail" ? 0.5 + 0.5 * t : role === "head" ? 0.5 - 0.5 * t : 0.5;
      return 0.1 + 0.9 * Math.sin(Math.PI * u ** 1.61) ** 1.3;
    };
    const shaped = (geom, fwd, len, role) => {
      if (!lw && !ld && !lt) return geom;
      const pos = geom.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), t = Math.min(1, Math.max(0, (x * fwd) / len)), f = 1 - 0.9 * t * t;
        const z = pos.getZ(i), down = ld > 0 ? sag(t, role) : f;
        pos.setY(i, pos.getY(i) * (1 + lw * (ld > 0 ? Math.max(f, down * 0.9) : f)));
        pos.setZ(i, z * (1 + (z < 0 ? ld * down : lt * f)));
      }
      geom.computeVertexNormals();
      return geom;
    };
    const segment = (fwd, len, endCap, role) => {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      const geomTop = new THREE.CylinderGeometry(P.radius, P.radius, len, 40, 24, true, -Math.PI / 2, Math.PI);
      const geomBot = new THREE.CylinderGeometry(P.radius, P.radius, len, 40, 24, true, Math.PI / 2, Math.PI);
      for (const [geom, mat] of [[geomTop, backFur], [geomBot, belly]]) {
        geom.rotateZ(-Math.PI / 2); // cylinder axis Y -> X; theta=0 lands on +Z (dorsal)
        geom.translate((fwd * len) / 2, 0, 0);
        g.add(shadow(new THREE.Mesh(shaped(geom, fwd, len, role), mat)));
      }
      g.add(shadow(new THREE.Mesh(shaped(new THREE.SphereGeometry(P.radius * 0.98, 24, 16), fwd, len, role), fur))); // spine joint
      if (endCap) {
        const capGeom = new THREE.SphereGeometry(P.radius, 24, 16).translate(fwd * len, 0, 0);
        g.add(shadow(new THREE.Mesh(shaped(capGeom, fwd, len, role), fur)));
      }
      return g;
    };

    const geo0 = model.geometry(FC.sim.neutral(model));
    const segs = geo0.map((sg) => segment(sg.fwd, sg.len, sg.head || sg.tail, sg.tail ? "tail" : sg.head ? "head" : "mid"));
    const front = segs[geo0.findIndex((sg) => sg.head)];
    const back = segs[geo0.findIndex((sg) => sg.tail)];
    const backLen = geo0.find((sg) => sg.tail).len;

    // Head on the front segment (features laid out for a 5.5 cm head, then scaled).
    const head = new THREE.Group();
    head.position.set(P.headX, 0, 0.03);
    head.rotation.order = "ZYX"; // turned (looking about, grooming): yaw about up, then nod, then tilt
    head.scale.setScalar(P.headR / 0.055);
    if (lw > 0) { head.scale.y *= 1 + 0.18 * lw; head.scale.x *= 1 + 0.06 * lw; } // a broader face on the bigger sizes
    head.add(shadow(new THREE.Mesh(new THREE.SphereGeometry(0.055, 28, 20), fur)));
    const cheeks = new THREE.Mesh(new THREE.SphereGeometry(0.031, 20, 14), points || belly);
    cheeks.position.set(0.04, 0, -0.016 - 0.008 * Math.max(0, lw)); cheeks.scale.set(1, 1.25 * (1 + 0.45 * Math.max(0, lw)), 0.85 * (1 + 0.3 * Math.max(0, lw))); // chubby cheeks on the bigger sizes
    head.add(cheeks);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 12, 8), pink);
    nose.position.set(0.069, 0, -0.002); nose.scale.set(0.7, 1.2, 0.8);
    head.add(nose);
    const iris = std({ color: coat.eyes || "#d9a21b", roughness: 0.25 });
    const tuftFur = std({ color: 0xf3eee4, roughness: 0.95 });
    const EARS = { // radius and height of the outer ear, and how far it leans out (rad)
      A: { r: 0.021, h: 0.045, out: 0.32 }, B: { r: 0.023, h: 0.043, out: 0.34 },
      C: { r: 0.021, h: 0.049, out: 0.28 }, D: { r: 0.026, h: 0.063, out: 0.44 } };
    // Moving parts of the face, for the cat's expressions (setMood): eyes (blink, pupils), ears (twitch, fold back), whiskers.
    const face = { head, eyes: [], ears: [] };
    const white = std({ color: 0xf4f1ea, roughness: 0.3 });
    for (const side of [1, -1]) {
      // Eye: white ball, coloured iris, vertical slit pupil, and a highlight.
      const eye = new THREE.Group();
      eye.position.set(0.044, side * 0.023, 0.016);
      eye.rotation.z = side * 0.42; // look forward and slightly out
      eye.add(new THREE.Mesh(new THREE.SphereGeometry(0.0108, 16, 12), white));
      // (iris front surface at x = 0.0042 + 0.0082 = 0.0124; pupil and glint must reach just past it)
      const ir = new THREE.Mesh(new THREE.SphereGeometry(0.0082, 16, 12), iris); ir.position.x = 0.0042; eye.add(ir);
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.0046, 12, 10), black); pu.position.x = 0.0086; pu.scale.set(0.9, 0.38, 1.25); eye.add(pu);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0019, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      glint.position.set(0.0122, side * -0.0025, 0.0032); eye.add(glint);
      head.add(eye);
      face.eyes.push({ g: eye, pu, rz: eye.rotation.z });
      // Ears: standing up from the top of the head and leaning out, each a cone flattened front to back, open to
      // the front: a pink inside (the same cone, smaller, set just in front so its face runs parallel to the
      // ear's front) and pale tufts of fur. Each cat its own: B's a little rounder, C's taller, the Siamese's big.
      const E = coat.points ? EARS.D : EARS[model.id] || EARS.B;
      const ear = new THREE.Group();
      ear.position.set(-0.004, side * 0.026, 0.046);
      ear.rotation.order = "YXZ"; // lean out (x), then fold back (y, about the head's side-to-side axis)
      ear.rotation.x = Math.PI / 2 - side * E.out; // (the cone's axis +y turned to stand up, +z)
      const cone = (r, h, flat) => new THREE.ConeGeometry(r, h, 20).translate(0, h / 2, 0).scale(flat, 1, 1);
      ear.add(shadow(new THREE.Mesh(cone(E.r, E.h, 0.55), points || fur)));
      const inner = new THREE.Mesh(cone(E.r * 0.78, E.h * 0.8, 0.55), pink);
      inner.position.x = 0.13 * E.r; ear.add(inner);
      for (const t of [-1, 0, 1]) { // tufts
        const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.0018, E.h * 0.38, 5).translate(0, E.h * 0.19, 0), tuftFur);
        tuft.position.set(0.17 * E.r, t * 0.0035, 0.002); tuft.rotation.set(t * 0.35, 0, -0.55); ear.add(tuft);
      }
      head.add(ear);
      face.ears.push({ g: ear, side, rx: ear.rotation.x });
    }
    // Whiskers: three per side, fanning out from the muzzle.
    const wpos = [];
    for (const side of [1, -1]) for (let k = -1; k <= 1; k++)
      wpos.push(0.058, side * 0.016, -0.014 + k * 0.004, 0.07, side * 0.085, -0.02 + k * 0.014);
    const wg = new THREE.BufferGeometry(); wg.setAttribute("position", new THREE.Float32BufferAttribute(wpos, 3));
    head.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0xf2f2f0, transparent: true, opacity: 0.75 })));
    face.whiskers = { attr: wg.attributes.position, base: wpos.slice() };
    // A mouth (opens to yawn) and a tongue (licking a paw, yawning), hidden until used.
    const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.009, 14, 10), std({ color: 0x3a1216, roughness: 0.6 }));
    mouth.position.set(0.068, 0, -0.031); mouth.scale.set(0.45, 1.1, 0.05); mouth.visible = false; head.add(mouth);
    const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 12, 8), pink);
    tongue.position.set(0.07, 0, -0.035); tongue.scale.set(1.1, 0.9, 0.35); tongue.visible = false; head.add(tongue);
    // Four fangs (two up, two down) at the corners of the open mouth, shown when it yawns.
    const toothMat = std({ color: 0xf4efe2, roughness: 0.35 }), toothGeom = new THREE.ConeGeometry(0.0015, 0.005, 8);
    const teeth = [1, -1].flatMap((up) => [1, -1].map((side) => {
      const t = new THREE.Mesh(toothGeom, toothMat);
      t.rotation.x = up > 0 ? -Math.PI / 2 : Math.PI / 2; // upper ones point down, lower ones up
      t.userData = { up, side }; t.visible = false; head.add(t);
      return t;
    }));
    Object.assign(face, { mouth, tongue, teeth });
    front.add(head);

    // Tail on the back segment (visual only, massless in every model): thick at the base, tapering to the tip.
    // It is the physics' tail (model.tail: a rod from `base`, at `cone` from straight back, length `len`), drawn
    // gently curved about that line, in a group hinged at its base that turns about the body's long axis with the sweep.
    const T = model.tail || { base: [-0.03, 0, 0.02], cone: 49 * Math.PI / 180, len: 0.29 };
    const tailG = new THREE.Group();
    tailG.position.set(-backLen + T.base[0], T.base[1], T.base[2]);
    const along = (u, bow) => { // a point u of the way along the rod, bowed `bow` m off it (drooping back and down, like a relaxed tail)
      const c = Math.cos(T.cone), sn = Math.sin(T.cone);
      return new THREE.Vector3(-c * u * T.len - sn * bow, 0, sn * u * T.len - c * bow);
    };
    const tailCurve = new THREE.CatmullRomCurve3([along(0, 0), along(0.33, 0.035), along(0.7, 0.03), along(1, 0)]);
    const TS = 32, RS = 10, tr = model.jointed ? 0.02 : 0.017;
    const tailGeom = new THREE.TubeGeometry(tailCurve, TS, tr, RS);
    const tp = tailGeom.attributes.position, c = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = 0; i <= TS; i++) {
      tailCurve.getPointAt(i / TS, c);
      const scale = 1 - 0.6 * (i / TS);
      for (let j = 0; j <= RS; j++) {
        const idx = i * (RS + 1) + j;
        q.fromBufferAttribute(tp, idx).sub(c).multiplyScalar(scale).add(c);
        tp.setXYZ(idx, q.x, q.y, q.z);
      }
    }
    tailGeom.computeVertexNormals();
    // Two more shapes of the same tube, vertex for vertex: puffed up (every ring 1.8× wider: frightened) and a
    // "question mark" (upright, the tip hooked over: curious, friendly). The drawn tail is blended between them.
    const restPos = tp.array.slice(), puffPos = restPos.slice();
    for (let i = 0; i <= TS; i++) {
      tailCurve.getPointAt(i / TS, c);
      for (let j = 0; j <= RS; j++) {
        const o = 3 * (i * (RS + 1) + j);
        for (let k = 0; k < 3; k++) puffPos[o + k] = c.getComponent(k) + 1.8 * (restPos[o + k] - c.getComponent(k));
      }
    }
    // The question mark's hook bends to one side: side s = +1 hooked over to the cat's left, -1 to its right,
    // 0 straight up. The hook is an arc of fixed length turned through 2.3 s rad, so a swish from one side to the
    // other passes smoothly through straight up. (Same base for every s, so the tube's rings turn smoothly too.)
    const questAt = (s) => {
      const pts = [[0, 0, 0], [-0.03, 0, 0.1], [-0.035, 0, 0.19]].map((v) => new THREE.Vector3(...v));
      const th = 2.3 * s, Lh = 0.09, n = 3;
      for (let k = 1; k <= n; k++) {
        const ang = (th * (k - 0.5)) / n;
        pts.push(pts[pts.length - 1].clone().add(new THREE.Vector3(0, Math.sin(ang), Math.cos(ang)).multiplyScalar(Lh / n)));
      }
      const qCurve = new THREE.CatmullRomCurve3(pts.map((v) => v.multiplyScalar(T.len / 0.29)));
      const qGeom = new THREE.TubeGeometry(qCurve, TS, tr, RS), qp = qGeom.attributes.position, cc = new THREE.Vector3(), w = new THREE.Vector3();
      for (let i = 0; i <= TS; i++) {
        qCurve.getPointAt(i / TS, cc);
        for (let j = 0; j <= RS; j++) { const idx = i * (RS + 1) + j; w.fromBufferAttribute(qp, idx).sub(cc).multiplyScalar(1 - 0.6 * (i / TS)).add(cc); qp.setXYZ(idx, w.x, w.y, w.z); }
      }
      const out = { pos: qp.array.slice(), tip: qCurve.getPointAt(1) };
      qGeom.dispose();
      return out;
    };
    const quest0 = questAt(1);
    // (the drawn tail sits in tailWag, which only the expressions move: a lazy sway, a proud flick; the physics' tail is tailG)
    const tailWag = new THREE.Group();
    tailWag.add(shadow(new THREE.Mesh(tailGeom, tailFur)));
    const tip = new THREE.Mesh(new THREE.SphereGeometry(tr * 0.4, 10, 8), tailFur);
    tip.position.copy(tailCurve.getPointAt(1));
    tailWag.add(tip);
    tailG.add(tailWag);
    back.add(tailG);
    const tailRest = along(1, 0).normalize(); // the tail's line at rest (curled up asleep, it is turned round from this)
    const tailMorph = { attr: tp, geom: tailGeom, rest: restPos, puff: puffPos, quest: quest0.pos, tip, tipRest: tip.position.clone(),
      tipQuest: quest0.tip, questAt, side: 1, q: 0, p: 0 };

    // Legs: one cylinder per leg segment, re-oriented each frame, with paws
    // and (jointed legs) a ball at each knee/elbow.
    const legs = [];
    // (heavier legs, as in the Fit and fatter sizes, are drawn a little thicker: width ∝ √mass)
    const thick = (model.jointed ? 1.25 : 1) * Math.sqrt((P.legMass || 0.2) / 0.2);
    const legGeom = new THREE.CylinderGeometry(0.017 * thick, 0.015 * thick, 1, 14);
    const pawGeom = new THREE.SphereGeometry(0.02 * thick, 14, 10);
    const kneeGeom = new THREE.SphereGeometry(0.017 * thick, 12, 10);
    for (let i = 0; i < 4; i++) {
      const parts = [shadow(new THREE.Mesh(legGeom, fur))];
      if (model.jointed) parts.push(shadow(new THREE.Mesh(legGeom, points || fur))); // lower leg
      const knee = model.jointed ? shadow(new THREE.Mesh(kneeGeom, fur)) : null;
      const paw = shadow(new THREE.Mesh(pawGeom, points || belly));
      root.add(...parts, paw);
      if (knee) root.add(knee);
      legs.push({ parts, knee, paw });
    }

    root.add(...segs);
    this.scene.add(root);
    this.cat = { root, segs, legs, model, tailG, tailWag, tailRest, tailMorph, face, headLocal: [P.headX, 0, 0.03], headS: P.headR / 0.055 };
  }

  // Place the cat: R = cat-frame -> world rotation, pos = world COM position.
  // (cat: which cat to place; the comparison twin passes its own, and leaves the camera, ghost and ring alone)
  updateCat(shape, R, pos, cat = this.cat) {
    const { root, segs, legs, model } = cat;
    const main = cat === this.cat;
    const conf = FC.physics.configuration(model, shape);
    const com = conf.com;
    root.matrix.set(R[0], R[1], R[2], pos[0], R[3], R[4], R[5], pos[1], R[6], R[7], R[8], pos[2], 0, 0, 0, 1);
    root.matrixWorldNeedsUpdate = true;
    if (main) this.catPos.set(pos[0], pos[1], pos[2]);
    if (this.comOn) this.placeCom(cat, pos);
    if (!main) return this.placeParts(cat, model, shape, com);
    if (this.cat.kind === "model0") {
      // each body at its pose: rotation R_i, centre of mass p_i (relative to the system's centre of mass)
      conf.bodies.forEach((b, i) => {
        const S = b.R, o = [b.p[0] - com[0], b.p[1] - com[1], b.p[2] - com[2]];
        this.cat.meshes[i].matrix.set(S[0], S[1], S[2], o[0], S[3], S[4], S[5], o[1], S[6], S[7], S[8], o[2], 0, 0, 0, 1);
      });
      this.cat.joint.matrix.makeTranslation(-com[0], -com[1], -com[2]); // the joint is the frame's origin
      if (this.ghostPending) this.makeGhost();
      return;
    }

    this.placeParts(this.cat, model, shape, com);
    if (this.cat.ring && this.cat.ring.g.visible) {
      // the joint is the segments' origin; dot at the bend direction (0 = toward the belly, +90° = cat's left)
      this.cat.ring.g.matrix.makeTranslation(-com[0], -com[1], -com[2]);
      const d = shape.dir || 0;
      this.cat.ring.dot.position.set(0, 0.13 * Math.sin(d), -0.13 * Math.cos(d));
    }
    if (this.ghostPending) this.makeGhost();
  }

  // Body segments and legs of a segmented cat at this shape (positions relative to its centre of mass).
  placeParts(cat, model, shape, com) {
    const { segs, legs } = cat;
    const an = this.anim;
    const posed = cat === this.cat && ((this.walk && this.walk.amp > 0.001) || (an && (an.flail > 0.01 || an.knead > 0.01 || an.groom > 0.01)));
    // breathing: the body swells and settles a little, side to side and up and down (not along the spine)
    const k = an ? 1 + an.breathA * Math.sin(an.breathPh) : 1;
    if (cat.tailG) cat.tailG.rotation.x = -(shape.tail || 0); // the tail's sweep, about the rump's long axis
    const geo = model.geometry(shape);
    const up = new THREE.Vector3(0, 1, 0);
    let li = 0, H = null;
    const hs = geo.find((sg) => sg.head);
    if (posed && hs && cat.headLocal) { // the head's centre in the cat frame (the grooming paw goes to it)
      const R = hs.R, h = cat.headLocal;
      H = [0, 1, 2].map((r) => hs.origin[r] + R[3 * r] * h[0] + R[3 * r + 1] * h[1] + R[3 * r + 2] * h[2]);
    }
    geo.forEach((seg, i) => {
      const S = seg.R, o = [seg.origin[0] - com[0], seg.origin[1] - com[1], seg.origin[2] - com[2]];
      segs[i].matrix.set(S[0], S[1] * k, S[2] * k, o[0], S[3], S[4] * k, S[5] * k, o[1], S[6], S[7] * k, S[8] * k, o[2], 0, 0, 0, 1);
      segs[i].matrixWorldNeedsUpdate = true;
      const toV = (p) => new THREE.Vector3(p[0] - com[0], p[1] - com[1], p[2] - com[2]);
      for (const l of seg.legs) {
        const { parts, knee, paw } = legs[li++];
        const [kp, fp] = posed ? this.legPose(l, H, cat.headS || 1) : [l.knee, l.foot];
        const pts = kp ? [toV(l.attach), toV(kp), toV(fp)] : [toV(l.attach), toV(fp)];
        parts.forEach((part, k) => {
          const d = pts[k + 1].clone().sub(pts[k]);
          part.position.copy(pts[k]).addScaledVector(d, 0.5);
          part.scale.set(1, d.length(), 1);
          part.quaternion.setFromUnitVectors(up, d.normalize());
        });
        if (knee) knee.position.copy(pts[1]);
        paw.position.copy(pts[pts.length - 1]);
      }
    });
  }

  // ---------- the menu cat's walk (looks only: the physics never sees it) ----------
  // phase: walk cycles so far; amp 0..1 (0 = standing). A cat's walk is a "lateral sequence": left hind, left fore,
  // right hind, right fore, a quarter cycle apart. Each paw slides back along the ground while it bears weight
  // and is lifted and swung forward in the other half of its cycle; the stance narrows to under the body.
  setWalk(phase, amp) { this.walk = { phase, amp }; }
  stepLeg(l, w) {
    const A = l.attach, front = A[0] > 0, left = A[1] > 0;
    const ph = 2 * Math.PI * (w.phase + (front ? 0.25 : 0) + (left ? 0 : 0.5));
    const dx = w.amp * 0.05 * Math.sin(ph); // stride: paw ahead of / behind its rest point (cat frame: x = forward)
    const lift = w.amp * 0.03 * Math.max(0, Math.cos(ph)) ** 1.5; // off the ground only while swinging forward
    const narrow = 1 - 0.55 * w.amp;
    const move = (p, k) => p && [p[0] + k * dx, A[1] + (p[1] - A[1]) * narrow, p[2] + k * lift];
    return [move(l.knee, 0.55), move(l.foot, 1)];
  }

  // Every looks-only leg pose together: the walk, then paddling paws (falling), kneading and grooming on top.
  legPose(l, H, hs) {
    const an = this.anim, A = l.attach, front = A[0] > 0, left = A[1] > 0;
    let [k, f] = this.walk && this.walk.amp > 0.001 ? this.stepLeg(l, this.walk) : [l.knee, l.foot];
    k = k && k.slice(); f = f.slice();
    if (an.flail > 0.01) { // falling: each paw paddles in a small quick circle on its own beat (1 cm: looks only)
      const ph = an.t * 2 * Math.PI * 3.2 + (front ? 0 : 1.9) + (left ? 0 : 3.4), d = 0.011 * an.flail;
      f[0] += d * Math.sin(ph); f[2] += d * Math.cos(ph);
      if (k) { k[0] += 0.5 * d * Math.sin(ph); k[2] += 0.5 * d * Math.cos(ph); }
    }
    if (front && an.knead > 0.01) { // kneading: the fore paws press down in turn, about 1.5 times a second each
      const lift = an.knead * 0.028 * Math.max(0, Math.sin(an.t * 2 * Math.PI * 1.5 + (left ? 0 : Math.PI)));
      f[2] += lift; f[0] += 0.3 * lift;
      if (k) { k[2] += 0.6 * lift; k[0] += 0.5 * lift; }
    }
    if (front && !left && an.groom > 0.01 && H) { // grooming: the right fore paw raised to the (lowered) mouth
      const g = an.groom * an.groom * (3 - 2 * an.groom);
      const F = [H[0] + 0.05 * hs, H[1] - 0.008 * hs, H[2] - 0.075 * hs];
      for (let i = 0; i < 3; i++) f[i] += (F[i] - f[i]) * g;
      if (k) {
        const K = [(A[0] + F[0]) / 2 + 0.035, (A[1] + F[1]) / 2, (A[2] + F[2]) / 2 - 0.045];
        for (let i = 0; i < 3; i++) k[i] += (K[i] - k[i]) * g;
      }
    }
    return [k, f];
  }

  // ---------- size comparison: a second cat of another size, beside the first, making the same moves ----------
  setTwin(model) {
    if (this.twin) { this.scene.remove(this.twin.root, this.twin.tag); if (this.twin.com) this.scene.remove(this.twin.com); this.twin = null; }
    if (this.mainTag) { this.scene.remove(this.mainTag); this.mainTag = null; }
    if (!model) return;
    const keep = this.cat;
    this.cat = null;
    this.setModel(model); // builds this.cat (and adds it to the scene)
    this.twin = this.cat;
    this.cat = keep;
    this.twin.tag = this.tag("#9fd0ff");
    this.mainTag = this.tag("#ffffff");
    this.scene.add(this.twin.tag, this.mainTag);
  }
  // A name tag over a cat: a sprite whose text is redrawn only when it changes.
  tag(color) {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 64;
    const tex = new THREE.CanvasTexture(c);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, depthTest: false }));
    sp.scale.set(0.64, 0.08, 1);
    sp.renderOrder = 20;
    sp.userData = { c, tex, color, text: null };
    return sp;
  }
  setTag(sp, text, pos) {
    const u = sp.userData;
    sp.position.set(pos[0], pos[1] + 0.3, pos[2]);
    if (u.text === text) return;
    u.text = text;
    const g = u.c.getContext("2d");
    g.clearRect(0, 0, 512, 64);
    g.font = "bold 34px system-ui, sans-serif"; g.textAlign = "center";
    g.lineWidth = 7; g.strokeStyle = "rgba(20,24,30,0.8)"; g.lineJoin = "round";
    g.strokeText(text, 256, 44);
    g.fillStyle = u.color; g.fillText(text, 256, 44);
    u.tex.needsUpdate = true;
  }
  showTwin(v) {
    if (!this.twin) return;
    this.twin.root.visible = this.twin.tag.visible = this.mainTag.visible = v;
    if (this.twin.com && !v) this.twin.com.visible = false;
  }
  updateTwin(shape, R, pos, mainPos, labels) {
    if (!this.twin) return;
    this.updateCat(shape, R, pos, this.twin);
    this.setTag(this.twin.tag, labels[1], pos);
    this.setTag(this.mainTag, labels[0], mainPos);
  }

  // ---------- background on or off: off, the whole backdrop (garden, buildings, sky, height pole, mat) gives way to
  // a dark "digital" room: black panels ruled with glowing green lines, a floor with a 1 m grid (out from the drop
  // point) fading into the dark with distance, and round the drop point a square room of walls (1 m squares, a
  // brighter line every 5 m, the lines meeting the floor grid's), 3 m out, each marked with the height in green, so the fall and the landing can still be
  // measured with nothing else to look at. The room stands still: turning the view turns the camera round it, so
  // floor, walls and cat all turn together. A wall the camera is behind (zoomed out past it) is left out, as the
  // zero-g cabin's are, so it never hides the cat. Heights on a wall are true at the camera's own height, and read
  // slightly apart (by perspective) well above or below it. ----------
  setBackground(on) {
    on = on !== false;
    if (on === this.bgOn) return;
    this.bgOn = on;
    if (!this.studio) {
      this.studioColor = new THREE.Color(0x000000);
      this.studio = new THREE.Group();
      // one texture tile is 5 m × 5 m of black panels: a thin, dim green line every metre, a brighter one on the tile's
      // edges, so the bright lines fall at 0, 5, 10 m ... (drawn on both edges, half each, so the glow tiles seamlessly)
      const neon = this.canvas(512, 512, (g, w, h) => {
        const c = w / 5;
        for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { // the panels: a faint sheen, darker toward the foot
          const gr = g.createLinearGradient(0, j * c, 0, (j + 1) * c);
          gr.addColorStop(0, "#07130b"); gr.addColorStop(1, "#010402");
          g.fillStyle = gr; g.fillRect(i * c, j * c, c, c);
        }
        g.shadowColor = "#1d9a48";
        g.shadowBlur = 4; g.fillStyle = "rgba(25,140,60,0.75)";
        for (let k = 1; k < 5; k++) { const q = Math.round(k * c); g.fillRect(q - 1, 0, 2, h); g.fillRect(0, q - 1, w, 2); }
        g.shadowBlur = 7; g.fillStyle = "#2fc565";
        g.fillRect(-1.5, 0, 3, h); g.fillRect(w - 1.5, 0, 3, h); g.fillRect(0, -1.5, w, 3); g.fillRect(0, h - 1.5, w, 3);
      });
      const tile = (rx, ry, ox = 0) => { const t = neon.clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.offset.set(ox, 0); return t; };
      // the floor: lit (so the cat's shadow falls on it), its lines glowing on their own
      const floorTex = tile(80, 80); // 400 m across, 5 m a tile, a bright line through the drop point
      const floor = new THREE.Mesh(new THREE.CircleGeometry(200, 64), new THREE.MeshStandardMaterial({ map: floorTex, color: 0x5a6a5e, emissive: 0xffffff,
        emissiveMap: floorTex, emissiveIntensity: 0.6, roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2; floor.position.y = -0.002; floor.receiveShadow = true;
      const A = 3, W = 2 * A, H = 96;
      const paperMat = new THREE.MeshBasicMaterial({ map: tile(W / 5, H / 5, 1 - ((W / 10) % 1)) }); // (one-sided: seen from inside the room only)
      const wallGeo = new THREE.PlaneGeometry(W, H).translate(0, H / 2, 0);
      // heights on every metre, left of the middle of each wall, in glowing green (one texture per height, shared
      // by the four walls)
      const tags = [];
      for (let m = 1; m <= 93; m++) {
        const tex = this.canvas(160, 64, (g) => {
          g.font = "bold 34px Consolas, 'Courier New', monospace"; g.shadowColor = "#2bff6e"; g.shadowBlur = 10;
          g.fillStyle = "#8dffb5"; g.fillText(`${m} m`, 6, 44); g.shadowBlur = 0; g.fillText(`${m} m`, 6, 44);
        });
        const l = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
        l.scale.set(0.54, 0.216, 1); l.position.set(-1.21, m, 0.02); tags.push(l);
      }
      this.studioWalls = [0, 1, 2, 3].map((k) => {
        const a = (k * Math.PI) / 2, wall = new THREE.Mesh(wallGeo, paperMat), labels = new THREE.Group();
        wall.position.set(A * Math.sin(a), 0, A * Math.cos(a));
        wall.rotation.y = a + Math.PI; // its face toward the middle of the room
        tags.forEach((l, i) => labels.add(k ? l.clone() : l));
        wall.add(labels);
        this.studio.add(wall);
        return { wall, labels, out: new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), d: A };
      });
      this.studio.add(floor);
      this.scene.add(this.studio);
    }
    const all = [...this.bgObjs, this.pole, this.pad, this.sky, this.scenery && this.scenery.near, this.scenery && this.scenery.world];
    for (const o of all) if (o) o.visible = on;
    this.studio.visible = !on;
    const fog = this.scene.fog;
    if (on) { fog.color.copy(this.horizon); fog.near = 14; fog.far = 75; this.scene.background = this.horizon.clone(); }
    else { fog.color.copy(this.studioColor); fog.near = 5; fog.far = 34; this.scene.background = this.studioColor.clone(); }
    if (this.cabin && this.cabin.visible) this.setCabin(true, this.cabin.position.y);
  }

  // ---------- centre of mass: the classic black-and-white quartered ball, drawn through the body, with a
  // short arrow down for gravity, which acts there (so it can't turn the cat) ----------
  setCom(on) {
    this.comOn = !!on;
    for (const c of [this.cat, this.twin]) if (c && c.com) c.com.visible = this.comOn;
  }
  placeCom(cat, pos) {
    if (!cat.com) {
      const g = new THREE.Group();
      const r = 0.016, q = (col, a, b) => new THREE.Mesh(new THREE.SphereGeometry(r, 16, 8, a, Math.PI / 2, b, Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: col, depthTest: false, side: THREE.DoubleSide }));
      const H = Math.PI / 2;
      g.add(q(0x111111, 0, 0), q(0xffffff, H, 0), q(0x111111, 2 * H, 0), q(0xffffff, 3 * H, 0),
        q(0xffffff, 0, H), q(0x111111, H, H), q(0xffffff, 2 * H, H), q(0x111111, 3 * H, H));
      const m = new THREE.MeshBasicMaterial({ color: 0xffd36b, depthTest: false, transparent: true, opacity: 0.9 });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.09, 8), m);
      shaft.position.y = -0.016 - 0.045;
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.022, 12), m);
      head.rotation.x = Math.PI; head.position.y = -0.016 - 0.09 - 0.011;
      g.add(shaft, head);
      g.traverse((o) => (o.renderOrder = 15));
      this.scene.add(g);
      cat.com = g;
    }
    cat.com.visible = true;
    cat.com.position.set(pos[0], pos[1], pos[2]);
  }

  // The camera's aim follows the cat's height. Smoothed over a fixed time (not per frame, so a slow frame rate doesn't
  // make it lag more), and never more than a small fraction of the camera distance behind, so even a cat falling at
  // top speed (~30 m/s) stays near the middle of the screen.
  setTargetY(y, smooth, dt = 1 / 60) {
    const t = this.orbit.target;
    if (!smooth) { t.y = y; return; }
    t.y += (y - t.y) * (1 - Math.exp(-dt / 0.06));
    const maxOff = 0.12 * this.orbit.dist;
    t.y = Math.min(y + maxOff, Math.max(y - maxOff, t.y));
  }

  // The default three-quarter view, clear of the building.
  resetView(dist = 1.6) {
    Object.assign(this.orbit, { theta: 0.95, phi: 1.32, dist });
  }

  setView(name) {
    const views = { front: [0.25, 1.4], side: [Math.PI / 2, 1.45], top: [0.6, 2.75] };
    [this.orbit.theta, this.orbit.phi] = views[name];
  }

  bindOrbit() {
    const el = this.renderer.domElement;
    let drag = null;
    el.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; try { el.setPointerCapture(e.pointerId); } catch {} });
    el.addEventListener("pointermove", (e) => {
      if (!drag) return;
      this.orbit.theta -= (e.clientX - drag.x) * 0.008;
      this.orbit.phi = Math.min(3.0, Math.max(0.15, this.orbit.phi - (e.clientY - drag.y) * 0.008));
      drag = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener("pointerup", () => (drag = null));
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.orbit.dist = Math.min(6, Math.max(0.6, this.orbit.dist * Math.exp(e.deltaY * 0.001)));
    }, { passive: false });
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  render() {
    // frozen (the game paused): the cat's own motions (paddling paws, ears, tail, blinks), the wind streaks, the
    // clouds and the grass all hold still too, a true still frame; the view can still be turned and zoomed
    const now = performance.now(), dt = this.frozen ? 0 : Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    const { theta, phi, dist, target } = this.orbit;
    const camY = Math.max(0.05, target.y + dist * Math.cos(phi));
    this.camera.position.set(target.x + dist * Math.sin(phi) * Math.sin(theta), camY, target.z + dist * Math.sin(phi) * Math.cos(theta));
    this.camera.lookAt(target);
    this.sky.position.copy(this.camera.position); // the sky dome travels with the camera
    this.sun.position.set(target.x + 2, target.y + 6, target.z + 3);
    this.sun.target.position.copy(target);
    if (this.studio && this.studio.visible) { // a studio wall's height labels only while its face is toward the camera
      const c = this.camera.position;
      for (const w of this.studioWalls) w.labels.visible = c.x * w.out.x + c.z * w.out.z < w.d;
    }
    this.updateEffects(dt);
    if (this.updateScenery) this.updateScenery(dt);
    this.renderer.render(this.scene, this.camera);
  }

  // Called each frame with the real frame time (s). If most of the last ~2 s ran
  // slower than ~40 fps, render fewer pixels (once): smooth beats sharp on a slow phone.
  adaptQuality(frameDt) {
    if (this.pixelRatio <= 1) return;
    this.slowFrames = Math.max(0, this.slowFrames + (frameDt > 0.025 ? 1 : -0.5));
    if (this.slowFrames > 90) {
      this.pixelRatio = 1;
      this.renderer.setPixelRatio(1);
      this.resize();
    }
  }
};
