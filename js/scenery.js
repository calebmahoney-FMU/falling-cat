// Scenery round the drop zone (looks only: nothing here touches the physics).
//  - a garden: trees, bushes, flower beds and a paved path to the high-rise's door;
//  - life on the high-rise: an entrance with an awning, balconies with potted plants, air-conditioners, window boxes;
//  - depth: a street with buildings across it and behind, a tree line, then hills fading into the haze;
//  - a moving sky: clouds drifting round the horizon, now and then a few birds flying past;
//  - grass tufts swaying round the mat, and patches of clover and bare earth breaking up the lawn;
//  - a bench, a bin, a lamp post, a picket fence and a bicycle against the wall.
// World frame: y up, the drop point at the origin; the high-rise's front is the plane z = -2.2, from x = -5.5
// to 2.5 (render.js buildWorld). Mostly instanced meshes, so it all draws in a few dozen calls.
(function () {
  const P = FC.Renderer.prototype, V = THREE.Vector3;
  const FRONT = -2.2, WX = [-4.53, -2.59, -0.66, 1.28]; // the front wall; the centres of its window columns
  // the door (to the left, so the path crosses the view instead of running under the usual camera), the path
  // from it to the pavement at z = 13
  const DOOR_X = -4.3, PATH = [-4.95, -3.65], STREET = 13;
  const mat4 = (x, y, z, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) =>
    new THREE.Matrix4().compose(new V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V(sx, sy, sz));

  // Several geometries, each placed by a matrix, merged into one (position, normal, uv, colour), to draw in one call.
  function merge(parts) {
    const pos = [], nor = [], uv = [], col = [];
    for (const [geo, m] of parts) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      if (m) g.applyMatrix4(m);
      const a = g.attributes;
      for (let i = 0; i < a.position.count; i++) {
        pos.push(a.position.getX(i), a.position.getY(i), a.position.getZ(i));
        nor.push(a.normal.getX(i), a.normal.getY(i), a.normal.getZ(i));
        uv.push(a.uv ? a.uv.getX(i) : 0, a.uv ? a.uv.getY(i) : 0);
        col.push(a.color ? a.color.getX(i) : 1, a.color ? a.color.getY(i) : 1, a.color ? a.color.getZ(i) : 1);
      }
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return out;
  }
  // Many copies of one mesh (matrices, and optional colours that tint the material).
  function many(geo, mat, mats, cols) {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, mats.length));
    mats.forEach((x, i) => m.setMatrixAt(i, x));
    if (cols) cols.forEach((c, i) => m.setColorAt(i, c));
    m.count = mats.length;
    m.frustumCulled = false; // (the copies spread far beyond the geometry's own bounds)
    return m;
  }
  // A lumpy ball (foliage), with smooth normals: the unit sphere's, so it shades softly despite the lumps.
  function blob(detail, seed, amp = 0.12) {
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, nr = g.attributes.normal, n = new V();
    for (let i = 0; i < p.count; i++) {
      n.fromBufferAttribute(p, i).normalize();
      const k = 1 + amp * (Math.sin(n.x * 5.1 + seed) + Math.sin(n.y * 4.3 + 2 * seed) + Math.sin(n.z * 4.7 + 3 * seed)) / 1.5;
      p.setXYZ(i, n.x * k, n.y * k, n.z * k);
      nr.setXYZ(i, n.x, n.y, n.z);
    }
    return g;
  }
  // A cylinder from point a to point b.
  function rod(a, b, rad, mat, seg = 6) {
    const A = new V(...a), B = new V(...b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, A.distanceTo(B), seg), mat);
    m.position.copy(A).add(B).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new V(0, 1, 0), B.clone().sub(A).normalize());
    return m;
  }

  // Foliage made of many clumps, shaded as one canopy: light baked into its vertex colours (darker low down and deep
  // in the gaps between clumps, where little skylight gets in; a touch warmer on top, in the sun), and normals bent
  // toward the canopy's own (outward from its centre), so it shades as one soft mass instead of a heap of balls.
  // R: the canopy's radius; soft: how far the normals bend (1: wholly outward, as for leaf cards); floor: the
  // brightness at the very bottom.
  function canopy(parts, R, soft = 0.5, floor = 0.42) {
    const g = merge(parts), p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color, v = new V(), m = new V();
    const cl = (x) => Math.min(1, Math.max(0, x));
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); m.fromBufferAttribute(n, i);
      const t = cl((v.y / R + 1) / 2), d = cl((v.length() / R - 0.4) / 0.55);
      const b = (floor + (1 - floor) * t * t * (3 - 2 * t)) * (0.5 + 0.5 * d);
      c.setXYZ(i, b * (0.95 + 0.1 * t), b, b * (0.92 - 0.12 * t));
      if (v.lengthSq() > 1e-9) { m.lerp(v.normalize(), soft).normalize(); n.setXYZ(i, m.x, m.y, m.z); }
    }
    return g;
  }
  // Clumps round a canopy: n lumpy balls spread evenly over a sphere of radius rad (a spiral from top to bottom,
  // the lowest at height `low`), each of size sz[0]..sz[1], round a core ball; det: the balls' detail (1 for far off).
  function clumps(q, n, rad, sz, core, low = -0.55, squash = 1, det = 2) {
    const parts = [[blob(det, 100 * q(), 0.15), mat4(0, 0, 0, 0, core, core * squash, core)]];
    for (let k = 0; k < n; k++) {
      const y = 0.95 - ((0.95 - low) * (k + 0.5)) / n, rr = Math.sqrt(1 - y * y), a = k * 2.39996 + q() * 0.6;
      const s = sz[0] + (sz[1] - sz[0]) * q();
      parts.push([blob(det, 100 * q(), 0.2), mat4(rad * rr * Math.cos(a), rad * y * squash, rad * rr * Math.sin(a), q() * 6.28, s, s * 0.85, s)]);
    }
    return parts;
  }
  // Leaf sprays round a canopy's edge: crossed cards (a cluster of leaves on a see-through texture) poking out of the
  // surface, which break up its smooth outline; lit as the canopy is (normals outward from its centre).
  function sprays(q, n, R, size, low = -0.4, squash = 1) {
    const parts = [], card = new THREE.PlaneGeometry(1, 1);
    for (let k = 0; k < n; k++) {
      const y = low + (1 - low) * q(), rr = Math.sqrt(1 - y * y), a = q() * 6.28, d = R * (0.9 + 0.12 * q()), s = size * (0.75 + 0.5 * q());
      const x0 = d * rr * Math.cos(a), y0 = d * y * squash, z0 = d * rr * Math.sin(a), ry = q() * 6.28, rx = (q() - 0.5) * 1.2;
      parts.push([card, mat4(x0, y0, z0, ry, s, s, s, rx)], [card, mat4(x0, y0, z0, ry + Math.PI / 2, s, s, s, rx)]);
    }
    return canopy(parts, R * squash, 1, 0.5);
  }

  P.buildScenery = function () {
    const r = this.rng(2024), few = this.touch; // phones and tablets get fewer grass tufts and distant trees
    const world = new THREE.Group();
    const S = (this.scenery = { time: { value: 0 }, clouds: [], birds: [], flock: null, nextFlock: 6, near: new THREE.Group(), world });
    this.scene.add(S.near, world);
    const add = (...o) => world.add(...o);
    const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.9, ...o });
    const tex = (w, h, draw, rep) => {
      const t = this.canvas(w, h, draw);
      if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); }
      return t;
    };
    const C = (h) => new THREE.Color(h);
    const pick = (a) => a[Math.floor(r() * a.length)];
    const flat = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }; // ground decals: drawn over the grass
    const shadows = []; // soft round shadows on the ground: [x, z, radius x, radius z]

    // ---------- textures ----------
    const speckle = (g, w, h, n, cols, size = [1, 3]) => {
      for (let i = 0; i < n; i++) { g.fillStyle = pick(cols); g.fillRect(r() * w, r() * h, size[0] + r() * size[1], size[0] + r() * size[1]); }
    };
    const leafTex = tex(128, 128, (g, w, h) => {
      g.fillStyle = "#7da55a"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        const t = r();
        g.fillStyle = t < 0.45 ? "rgba(25,55,12,0.38)" : t < 0.85 ? "rgba(160,200,100,0.32)" : "rgba(230,240,170,0.3)";
        g.beginPath(); g.ellipse(r() * w, r() * h, 2 + r() * 3, 1 + r() * 2, r() * 3, 0, 7); g.fill();
      }
    }, [3, 2]);
    const barkTex = tex(64, 64, (g, w, h) => {
      g.fillStyle = "#6b5440"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) { g.fillStyle = r() < 0.5 ? "rgba(30,20,12,0.35)" : "rgba(170,150,120,0.25)"; g.fillRect(r() * w, r() * h, 1 + r() * 2, 6 + r() * 20); }
    }, [2, 1]);
    const soilTex = tex(128, 64, (g, w, h) => {
      g.fillStyle = "#5a4031"; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 900, ["rgba(30,18,10,0.45)", "rgba(140,105,70,0.4)", "rgba(95,70,45,0.5)"], [1, 3]);
    }, [8, 1]);
    const stone = (base, joint, slab) => (g, w, h) => { // paving: slabs with joints and speckle
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 1400, ["rgba(0,0,0,0.06)", "rgba(255,255,255,0.08)"], [1, 1.5]);
      g.fillStyle = joint;
      for (let x = 0; x < w; x += slab[0]) g.fillRect(x, 0, 2, h);
      for (let y = 0; y < h; y += slab[1]) g.fillRect(0, y, w, 2);
    };
    const pathLen = STREET - FRONT; // from the door to the pavement
    const paveTex = tex(128, 128, stone("#c2b8a8", "rgba(80,70,60,0.35)", [64, 43]), [1, pathLen / 1.3]);
    const walkTex = tex(64, 64, stone("#c9c7c1", "rgba(70,70,70,0.3)", [64, 64]), [180 / 1.25, 2]);
    const roadTex = tex(256, 128, (g, w, h) => { // 12 m of road, 7 m wide: a dashed centre line, solid edge lines
      g.fillStyle = "#55585c"; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 3000, ["rgba(0,0,0,0.12)", "rgba(255,255,255,0.07)"], [1, 1.5]);
      g.fillStyle = "#e9e6dc"; g.fillRect(0, h / 2 - 2, w / 4, 4);
      g.fillStyle = "rgba(235,232,222,0.85)"; g.fillRect(0, 7, w, 3); g.fillRect(0, h - 10, w, 3);
    }, [180 / 12, 1]);
    const shadowTex = tex(64, 64, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, "rgba(0,0,0,0.42)"); gr.addColorStop(0.55, "rgba(0,0,0,0.25)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    // walls of the neighbouring buildings: a 8 m × 12 m tile (4 windows across, 4 floors), tinted per building
    const wallTex = tex(256, 256, (g, w, h) => {
      g.fillStyle = "#f1eee8"; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 900, ["rgba(0,0,0,0.04)", "rgba(255,255,255,0.06)"], [1, 1]);
      for (let f = 0; f < 4; f++) for (let k = 0; k < 4; k++) {
        const x = 12 + k * 62, y = f * 64 + 14, ww = 38, wh = 36, lit = r() < 0.1;
        g.fillStyle = "rgba(0,0,0,0.12)"; g.fillRect(x - 3, y - 3, ww + 6, wh + 6);
        const gr = g.createLinearGradient(0, y, 0, y + wh);
        gr.addColorStop(0, lit ? "#efd7a2" : "#8fa9c2"); gr.addColorStop(1, lit ? "#d6b475" : "#55708c");
        g.fillStyle = gr; g.fillRect(x, y, ww, wh);
        if (r() < 0.3) { g.fillStyle = "#e6dfd2"; g.fillRect(x, y, ww, wh * (0.2 + 0.5 * r())); }
      }
    }, [1, 1]);

    // ---------- the lawn: patches of clover, lighter and darker grass and bare earth, over the tiled grass ----------
    const macro = tex(512, 512, (g, w, h) => {
      const spot = (x, y, rad, c) => {
        for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) { // drawn wrapped round: the texture tiles seamlessly
          const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
          gr.addColorStop(0, c); gr.addColorStop(1, "rgba(0,0,0,0)");
          g.fillStyle = gr; g.fillRect(x + dx - rad, y + dy - rad, 2 * rad, 2 * rad);
        }
      };
      for (let i = 0; i < 30; i++) spot(r() * w, r() * h, 30 + r() * 70, r() < 0.5 ? "rgba(35,75,22,0.3)" : "rgba(180,205,100,0.28)");
      for (let i = 0; i < 7; i++) spot(r() * w, r() * h, 8 + r() * 18, "rgba(125,100,68,0.45)");
      for (let i = 0; i < 700; i++) { // clover leaves and a few daisies
        g.fillStyle = r() < 0.8 ? "rgba(55,105,38,0.4)" : "rgba(245,245,230,0.75)";
        g.beginPath(); g.arc(r() * w, r() * h, 0.7 + r() * 1.3, 0, 7); g.fill();
      }
    }, [12, 12]);
    const lawn = new THREE.Mesh(new THREE.CircleGeometry(90, 64), std({ map: macro, transparent: true, depthWrite: false, roughness: 1,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    lawn.rotation.x = -Math.PI / 2; lawn.receiveShadow = true;
    add(lawn);

    // ---------- path, pavement, road ----------
    const strip = (w, l, x, z, map, y = 0.006) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), std({ map, roughness: 0.85, ...flat }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true;
      add(m);
    };
    strip(PATH[1] - PATH[0], pathLen, DOOR_X, FRONT + pathLen / 2, paveTex);
    strip(180, 2.5, 0, STREET + 1.25, walkTex);
    strip(180, 7, 0, STREET + 6, roadTex, 0.004);
    const walk2 = walkTex.clone(); walk2.needsUpdate = true;
    strip(180, 2.5, 0, STREET + 10.75, walk2);
    const kerbMat = std({ color: 0xb9b6ae });
    for (const z of [STREET + 2.5, STREET + 9.5]) { const k = new THREE.Mesh(new THREE.BoxGeometry(180, 0.12, 0.16), kerbMat); k.position.set(0, 0.06, z); add(k); }

    // ---------- the high-rise's entrance ----------
    const shop = tex(1024, 384, (g, w, h) => { // the ground floor, 8 m × 3 m (128 px a metre)
      const X = (m) => (m + 5.5) * 128, Y = (m) => h - m * 128;
      g.fillStyle = "#b3a998"; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 2500, ["rgba(0,0,0,0.05)", "rgba(255,255,255,0.06)"], [1, 1.5]);
      g.fillStyle = "rgba(0,0,0,0.12)"; for (let m = 0.5; m < 3; m += 0.5) g.fillRect(0, Y(m), w, 2);
      g.fillStyle = "#8f877b"; g.fillRect(0, Y(0.25), w, 0.25 * 128);
      const glass = (x0, x1, y0, y1, warm) => {
        g.fillStyle = "#33383d"; g.fillRect(X(x0) - 8, Y(y1) - 8, X(x1) - X(x0) + 16, Y(y0) - Y(y1) + 16);
        const gr = g.createLinearGradient(0, Y(y1), 0, Y(y0));
        gr.addColorStop(0, warm ? "#8a7a5e" : "#4d6a80"); gr.addColorStop(1, warm ? "#5a5245" : "#2f4456");
        g.fillStyle = gr; g.fillRect(X(x0), Y(y1), X(x1) - X(x0), Y(y0) - Y(y1));
        if (warm) { g.fillStyle = "rgba(255,226,160,0.35)"; for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(X(x0) + (k + 0.5) * (X(x1) - X(x0)) / 3, Y(y1) + 18, 10, 0, 7); g.fill(); } }
        g.fillStyle = "rgba(255,255,255,0.13)";
        g.beginPath(); g.moveTo(X(x0) + 30, Y(y0)); g.lineTo(X(x0) + 90, Y(y1)); g.lineTo(X(x0) + 130, Y(y1)); g.lineTo(X(x0) + 70, Y(y0)); g.fill();
      };
      glass(-3.2, -1.4, 0.45, 2.4, true); glass(-1.1, 0.7, 0.45, 2.4, false); glass(1.0, 2.3, 0.45, 2.4, true);
      glass(DOOR_X - 0.72, DOOR_X + 0.72, 0.1, 2.35, false); // the doors
      g.fillStyle = "#33383d"; g.fillRect(X(DOOR_X) - 3, Y(2.35), 6, 2.25 * 128);
      g.fillStyle = "#cfd3d6"; g.fillRect(X(DOOR_X) - 22, Y(1.4), 5, 70); g.fillRect(X(DOOR_X) + 17, Y(1.4), 5, 70); // handles
      g.fillStyle = "#2f5d4a"; g.fillRect(X(DOOR_X) - 58, Y(2.97), 116, 38); // house sign, above the awning (its back edge meets the wall 2.6 m up)
      g.fillStyle = "#f1ede2"; g.font = "bold 27px system-ui, sans-serif"; g.textAlign = "center"; g.fillText("No. 9", X(DOOR_X), Y(2.97) + 29);
    });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), std({ map: shop, roughness: 0.8 }));
    front.position.set(-1.5, 1.5, FRONT + 0.012); add(front);
    const awning = new THREE.Group(), cloth = std({ color: 0x2f5d4a, roughness: 0.95 });
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.05, 1.05), cloth); roof.rotation.x = 0.28; roof.position.set(0, 0, 0.5);
    const valance = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.2, 0.02), cloth); valance.position.set(0, -0.24, 1.0);
    awning.add(roof, valance); awning.position.set(DOOR_X, 2.45, FRONT); add(awning);
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.45), std({ color: 0xbdb7ab })); step.position.set(DOOR_X, 0.04, FRONT + 0.225); add(step);
    const lampMat = std({ color: 0xfff3d6, emissive: 0xffe2a8, emissiveIntensity: 0.5, roughness: 0.4 });
    for (const s of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 0.12), lampMat); l.position.set(DOOR_X + s * 1.05, 2.0, FRONT + 0.07); add(l);
    }

    // ---------- trees, bushes, flower beds ----------
    const leafMat = std({ map: leafTex, roughness: 0.95 }), barkMat = std({ map: barkTex, roughness: 1 });
    const q = this.rng(77); // the trees' and bushes' shapes (their own random numbers: the rest of the scene stays as it was)
    // foliage with its light baked in (see canopy), and the see-through leaf sprays round its edges
    const foliage = std({ map: leafTex, roughness: 0.95, vertexColors: true });
    const sprayTex = this.canvas(128, 128, (g) => { // a cluster of leaves on twigs, on a clear background
      g.strokeStyle = "#5b4630"; g.lineWidth = 2;
      for (let k = 0; k < 5; k++) { const a = q() * 6.28; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + 44 * Math.cos(a), 64 + 44 * Math.sin(a)); g.stroke(); }
      for (let i = 0; i < 80; i++) {
        const a = q() * 6.28, d = 10 + Math.sqrt(q()) * 46, t = q();
        g.save(); g.translate(64 + d * Math.cos(a), 64 + d * Math.sin(a)); g.rotate(a + (q() - 0.5) * 1.4);
        g.fillStyle = t < 0.35 ? "#5d8a3f" : t < 0.8 ? "#7da55a" : "#a3c472";
        g.beginPath(); g.ellipse(0, 0, 8 + q() * 4, 3.5 + q() * 1.5, 0, 0, 7); g.fill();
        g.strokeStyle = "rgba(35,60,20,0.45)"; g.lineWidth = 1; g.beginPath(); g.moveTo(-7, 0); g.lineTo(7, 0); g.stroke();
        g.restore();
      }
    });
    const sprayMat = std({ map: sprayTex, roughness: 0.95, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide });
    // (lit alike from both sides: a double-sided material otherwise turns the normals round on a card's back face,
    // and every card seen from behind goes dark)
    sprayMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0")); };
    // a round crown: a dozen clumps round a core, about 1.15 across its radius, and leaf sprays round its edge
    const crown = canopy(clumps(q, 15, 0.55, [0.42, 0.56], 0.75, -0.85), 1.1);
    const crownSpray = sprays(q, 60, 1.02, 0.36, -0.6);
    // a fir: seven tiers, 2.27 tall, each a cone whose rim breaks into drooping branch tips; dark deep in under each
    // tier (where the tier above shades it) and on its underside, lighter toward the top of the tree
    const FIR = [[1, 0.8, 0.4], [0.88, 0.72, 0.76], [0.76, 0.66, 1.09], [0.62, 0.6, 1.39], [0.48, 0.55, 1.66], [0.33, 0.48, 1.9], [0.18, 0.4, 2.07]];
    const firs = merge(FIR.map(([rad, h, y0], j) => {
      const g = new THREE.ConeGeometry(rad, h, 28, 3), p = g.attributes.position, n = g.attributes.normal, col = [], sd = q() * 6.28;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const u = Math.min(1, Math.max(0, (h / 2 - y) / h)), a = Math.atan2(z, x);
        const k = 1 + u * u * (0.24 * Math.sin(8 * a + sd) + 0.1 * Math.sin(19 * a + 2 * sd));
        x *= k; z *= k; y -= 0.14 * rad * u * u * (1 + 0.5 * Math.sin(8 * a + sd));
        p.setXYZ(i, x, y, z);
        const b = (0.42 + 0.58 * Math.pow(u, 0.7)) * (n.getY(i) < -0.5 ? 0.5 : 1) * (0.82 + (0.18 * j) / 6);
        col.push(b * 0.9, b, b * 0.93);
      }
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      return [g, mat4(0, y0, 0, q() * 6.28)];
    }));
    // a trunk with three limbs forking up into the crown (from below, the crown sits on branches, not a pole)
    const limb = (a, b, r0, r1) => {
      const A = new V(...a), B = new V(...b), g = new THREE.CylinderGeometry(r1, r0, A.distanceTo(B), 6).translate(0, A.distanceTo(B) / 2, 0);
      return [g, new THREE.Matrix4().compose(A, new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), B.clone().sub(A).normalize()), new V(1, 1, 1))];
    };
    const trunk = merge([[new THREE.CylinderGeometry(0.1, 0.17, 1, 8).translate(0, 0.5, 0), null],
      limb([0, 0.55, 0], [0.42, 1.0, 0.12], 0.07, 0.03), limb([0, 0.62, 0], [-0.3, 1.02, 0.3], 0.065, 0.03),
      limb([0, 0.7, 0], [-0.12, 1.05, -0.4], 0.06, 0.03)]);
    const firTrunk = new THREE.CylinderGeometry(0.1, 0.17, 1, 8).translate(0, 0.5, 0);
    // [x, z, round or fir, height, crown radius]
    const TREES = [[5.6, -5.2, "r", 5.6, 2.2], [8.2, 1.2, "r", 4.6, 1.8], [-8.2, 1.4, "r", 5.2, 2.0], [4.9, 8.0, "f", 6.5, 1.6],
      [-7.2, 9.6, "r", 6.2, 2.4], [10.8, -9.0, "f", 8.0, 2.0], [-9.6, -6.6, "r", 6.6, 2.4], [-1.9, 11.0, "f", 5.4, 1.4],
      [9.2, 10.0, "r", 5.0, 2.0], [13.0, 4.2, "f", 7.0, 1.8], [-12.8, 5.4, "r", 6.0, 2.3], [-12.4, -12.0, "f", 9.0, 2.2]];
    const trunks = [], firTrunks = [], crowns = [], crownCols = [], firMs = [], firCols = [];
    for (const [x, z, kind, h, cr] of TREES) {
      const ry = r() * 6.28;
      if (kind === "r") {
        trunks.push(mat4(x, 0, z, ry, 0.8 + cr * 0.15, h - 0.9 * cr, 0.8 + cr * 0.15));
        crowns.push(mat4(x, h - 0.85 * cr, z, ry, cr, 0.85 * cr, cr)); crownCols.push(C(pick(["#ffffff", "#e6f0c8", "#cfe0b2", "#bcd2a0"])));
      } else {
        firTrunks.push(mat4(x, 0, z, ry, 0.9, 0.9, 0.9));
        firMs.push(mat4(x, 0.5, z, ry, cr, (h - 0.5) / 2.27, cr)); firCols.push(C(pick(["#86a67f", "#789a74", "#8fae86"])));
      }
      shadows.push([x + 0.4, z + 0.3, cr * 1.05, cr * 1.05]);
    }
    add(many(trunk, barkMat, trunks), many(firTrunk, barkMat, firTrunks), many(crown, foliage, crowns, crownCols),
      many(crownSpray, sprayMat, crowns, crownCols), many(firs, foliage, firMs, firCols));

    // a bush: clumps round a low, wide core, with a few leaf sprays
    const bushGeo = canopy(clumps(q, 8, 0.5, [0.38, 0.5], 0.7, -0.2, 0.85), 1, 0.5, 0.4);
    const bushSpray = sprays(q, 24, 0.95, 0.3, -0.1, 0.85);
    // [x, z, size]
    const BUSHES = [[-2.6, -1.95, 0.32], [-1.3, -1.95, 0.3], [0.4, -1.95, 0.34], [1.95, -1.95, 0.3],
      [2.95, -1.85, 0.5], [-6.0, -1.9, 0.6], [-6.3, -3.6, 0.55], [3.1, -5.0, 0.6], [5.7, -1.7, 0.45],
      [PATH[0] - 0.4, 12.2, 0.42], [PATH[1] + 0.4, 12.2, 0.42], [-7.3, 2.6, 0.5], [8.9, 0.1, 0.45], [-6.0, 7.0, 0.5], [6.9, 6.6, 0.55],
      [-9.0, 9.5, 0.6], [11.2, -2.8, 0.55], [-11.5, -1.5, 0.6], [4.2, 11.6, 0.45], [-6.5, 11.9, 0.5]];
    const bushMs = [], bushCols = [];
    for (const [x, z, s] of BUSHES) {
      bushMs.push(mat4(x, s * 0.5, z, r() * 6.28, s, s * 0.8, s)); bushCols.push(C(pick(["#c3d6a6", "#aec795", "#d4e2b8", "#9fbb8a"])));
      if (s > 0.4) shadows.push([x, z, s * 1.3, s * 1.3]);
    }
    // topiary balls in planters either side of the door (clipped: smooth, no sprays)
    const planterMat = std({ color: 0x4a4f55, roughness: 0.7 }), topiary = [];
    for (const x of [DOOR_X - 0.98, DOOR_X + 0.98]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.55), planterMat); p.position.set(x, 0.25, FRONT + 0.36); add(p);
      topiary.push(mat4(x, 0.5 + 0.28, FRONT + 0.36, r() * 6.28, 0.3));
    }
    add(many(bushGeo, foliage, bushMs, bushCols), many(bushSpray, sprayMat, bushMs, bushCols),
      many(canopy([[blob(2, 13, 0.05), null]], 1, 0.3, 0.55), foliage, topiary, topiary.map(() => C("#9fbb8a"))));

    // flower beds: along the front wall, and a round one out on the lawn
    const BX = [-3.05, 2.4]; // the long bed, from beside the door to the building's corner
    const soil = new THREE.Mesh(new THREE.BoxGeometry(BX[1] - BX[0], 0.07, 0.55), std({ map: soilTex, roughness: 1 }));
    soil.position.set((BX[0] + BX[1]) / 2, 0.035, FRONT + 0.275); add(soil);
    const curbMat = std({ color: 0xb4ad9f, roughness: 0.8 });
    const curb = new THREE.Mesh(new THREE.BoxGeometry(BX[1] - BX[0] + 0.1, 0.11, 0.07), curbMat); curb.position.set((BX[0] + BX[1]) / 2, 0.055, FRONT + 0.585); add(curb);
    const BED = [3.7, 4.3, 1.05]; // the round bed: centre x, z, radius
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(BED[2], BED[2], 0.07, 40), std({ map: soilTex, roughness: 1 }));
    disc.position.set(BED[0], 0.035, BED[1]); add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(BED[2] + 0.03, 0.045, 6, 48), curbMat);
    ring.rotation.x = -Math.PI / 2; ring.position.set(BED[0], 0.05, BED[1]); add(ring);
    const PETALS = ["#d8443a", "#e889b0", "#f2c83a", "#8a5cc2", "#f4f1ea", "#ee8a3a", "#c7355d"];
    const heads = [], headCols = [], stems = [];
    const flower = (x, z, h) => {
      stems.push(mat4(x, 0.07, z, 0, 1, h, 1));
      heads.push(mat4(x, 0.07 + h, z, r() * 6.28, 0.022 + r() * 0.012, 0.014, 0.022 + r() * 0.012)); headCols.push(C(pick(PETALS)));
    };
    for (let i = 0; i < 150; i++) flower(BX[0] + 0.1 + r() * (BX[1] - BX[0] - 0.2), FRONT + 0.08 + r() * 0.4, 0.06 + r() * 0.1);
    for (let i = 0; i < 110; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * (BED[2] - 0.1); flower(BED[0] + d * Math.cos(a), BED[1] + d * Math.sin(a), 0.06 + r() * 0.12); }
    add(many(new THREE.CylinderGeometry(0.006, 0.006, 1, 4).translate(0, 0.5, 0), std({ color: 0x4f7a34 }), stems),
      many(new THREE.SphereGeometry(1, 6, 3), std({ roughness: 0.7 }), heads, headCols));
    const mounds = [[BED[0], BED[1], 0.42]]; // a shrub in the middle of the round bed, low leafy mounds in the long one
    for (let x = BX[0] + 0.3; x < BX[1] - 0.2; x += 0.62) mounds.push([x + r() * 0.2, FRONT + 0.3, 0.16 + r() * 0.06]);
    for (let k = 0; k < 7; k++) { const a = (k / 7) * 6.28 + r() * 0.4; mounds.push([BED[0] + 0.72 * Math.cos(a), BED[1] + 0.72 * Math.sin(a), 0.14 + r() * 0.05]); }
    add(many(bushGeo, foliage, mounds.map(([x, z, s]) => mat4(x, 0.07 + s * 0.4, z, r() * 6.28, s, s * 0.7, s)), mounds.map(() => C("#b8cf9c"))));

    // ---------- life on the high-rise: balconies with pots, air-conditioners, window boxes ----------
    const slabs = [], pots = [], plants = [], plantCols = [], acs = [], boxes = [], boxFol = [], boxFl = [], boxFlCols = [];
    for (let n = 1; n < 30; n++) for (const wx of WX) {
      const u = r(), y = 3 * n;
      if (u < 0.17) { // a balcony: a slab with a glass railing, and a pot plant or two
        slabs.push(mat4(wx, y + 0.13, FRONT));
        // each pot in its own share of the slab's width, its plant (radius up to 0.25 s, lumps and all) clear of the
        // wall, the glass and the next pot; the glass's inner faces are at x = ±0.83 and z = FRONT + 0.83
        const np = 1 + Math.floor(r() * 2.6), slot = 1.6 / np;
        for (let k = 0; k < np; k++) {
          const s = Math.min(0.7 + r() * 0.5, (slot / 2 - 0.03) / 0.25), m = 0.25 * s + 0.03;
          const px = wx - 0.8 + slot * (k + 0.5) + (r() - 0.5) * Math.max(0, slot - 2 * m);
          const pz = FRONT + m + r() * Math.max(0, 0.8 - 2 * m);
          pots.push(mat4(px, y + 0.25, pz, 0, s, s, s));
          plants.push(mat4(px, y + 0.25 + 0.24 * s + 0.14 * s, pz, r() * 6.28, 0.2 * s, 0.24 * s, 0.2 * s)); plantCols.push(C(pick(["#d4e2b8", "#b8cf9c", "#9fbb8a"])));
        }
      } else if (u < 0.29) acs.push(mat4(wx + 0.3, y + 0.31, FRONT + 0.17));
      else if (u < 0.41) { // a window box of flowers under the sill
        boxes.push(mat4(wx, y + 0.5, FRONT + 0.1));
        boxFol.push(mat4(wx, y + 0.6, FRONT + 0.11, 0, 0.55, 0.08, 0.1));
        for (let k = 0; k < 6; k++) { boxFl.push(mat4(wx - 0.45 + k * 0.18 + r() * 0.05, y + 0.67, FRONT + 0.1 + r() * 0.06, 0, 0.045)); boxFlCols.push(C(pick(PETALS))); }
      }
    }
    const slabGeo = new THREE.BoxGeometry(1.7, 0.12, 0.85).translate(0, 0.06, 0.425);
    const glassGeo = merge([[new THREE.BoxGeometry(1.7, 0.9, 0.02), mat4(0, 0.57, 0.84)],
      [new THREE.BoxGeometry(0.02, 0.9, 0.83), mat4(-0.84, 0.57, 0.425)], [new THREE.BoxGeometry(0.02, 0.9, 0.83), mat4(0.84, 0.57, 0.425)]]);
    const railGeo = merge([[new THREE.BoxGeometry(1.72, 0.045, 0.05), mat4(0, 1.04, 0.84)],
      [new THREE.BoxGeometry(0.05, 0.045, 0.85), mat4(-0.84, 1.04, 0.425)], [new THREE.BoxGeometry(0.05, 0.045, 0.85), mat4(0.84, 1.04, 0.425)]]);
    const glassMat = std({ color: 0xcfe2ec, transparent: true, opacity: 0.5, roughness: 0.1, metalness: 0.1, depthWrite: false });
    const metal = std({ color: 0x3b4046, roughness: 0.5, metalness: 0.4 });
    const terracotta = std({ color: 0xb2633f, roughness: 0.85 });
    const grille = tex(64, 64, (g, w, h) => {
      g.fillStyle = "#e7e5df"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#4a4f55"; g.beginPath(); g.arc(40, 32, 20, 0, 7); g.fill();
      g.strokeStyle = "#cfcbc3"; g.lineWidth = 2; for (let k = 0; k < 5; k++) { g.beginPath(); g.arc(40, 32, 4 + k * 4, 0, 7); g.stroke(); }
      g.fillStyle = "#b9b6ae"; for (let y = 10; y < 56; y += 6) g.fillRect(5, y, 10, 2);
    });
    const acSide = std({ color: 0xe2dfd8, roughness: 0.7 });
    add(many(slabGeo, std({ color: 0xcfc8bb }), slabs), many(railGeo, metal, slabs), many(glassGeo, glassMat, slabs),
      many(new THREE.CylinderGeometry(0.12, 0.09, 0.24, 10).translate(0, 0.12, 0), terracotta, pots),
      many(blob(1, 11), leafMat, plants, plantCols),
      many(new THREE.BoxGeometry(0.72, 0.5, 0.34), [acSide, acSide, acSide, acSide, std({ map: grille, roughness: 0.7 }), acSide], acs),
      many(new THREE.BoxGeometry(1.15, 0.17, 0.2), std({ color: 0x8a5a3a }), boxes),
      many(blob(1, 12), leafMat, boxFol, boxFol.map(() => C("#b8cf9c"))),
      many(new THREE.SphereGeometry(1, 6, 4), std({ roughness: 0.7 }), boxFl, boxFlCols));

    // ---------- props: bench, bin, lamp post, fence, bicycle ----------
    const wood = std({ color: 0x9a6b43, roughness: 0.8 }), iron = std({ color: 0x2f3336, roughness: 0.55, metalness: 0.4 });
    const bench = new THREE.Group();
    for (const z of [-0.12, 0, 0.12]) { const s = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.035, 0.09), wood); s.position.set(0, 0.45, z); bench.add(s); }
    for (const y of [0.62, 0.76]) { const s = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.035, 0.1), wood); s.position.set(0, y, -0.2 - (y - 0.62) * 0.25); s.rotation.x = -0.25; bench.add(s); }
    for (const x of [-0.66, 0.66]) {
      bench.add(rod([x, 0, 0.14], [x, 0.45, 0.12], 0.025, iron), rod([x, 0, -0.18], [x, 0.84, -0.25], 0.025, iron), rod([x, 0.62, -0.22], [x, 0.62, 0.16], 0.022, iron));
    }
    bench.position.set(4.0, 0, -1.3); add(bench); shadows.push([4.0, -1.25, 0.9, 0.45]);
    const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.18, 0.7, 14), std({ color: 0x2e4a3a, roughness: 0.6 }));
    bin.position.set(5.05, 0.35, -1.35); add(bin); shadows.push([5.05, -1.35, 0.3, 0.3]);
    const lamp = new THREE.Group();
    lamp.add(rod([0, 0, 0], [0, 0.3, 0], 0.1, iron, 10), rod([0, 0.3, 0], [0, 3.5, 0], 0.05, iron, 10));
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.1, 0.36, 6), lampMat); lantern.position.y = 3.68;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.23, 0.2, 6), iron); cap.position.y = 3.96;
    lamp.add(lantern, cap); lamp.position.set(PATH[1] + 0.5, 0, 3.2); add(lamp); shadows.push([PATH[1] + 0.5, 3.2, 0.35, 0.35]);
    // a white picket fence along the pavement (a gap for the path) and down both sides of the lawn
    const pickets = [], posts = [], rails = [];
    const fence = (x0, z0, x1, z1) => {
      const len = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(-(z1 - z0), x1 - x0), n = Math.round(len / 0.16);
      for (let i = 0; i <= n; i++) { const t = i / n; pickets.push(mat4(x0 + t * (x1 - x0), 0, z0 + t * (z1 - z0), ry)); }
      for (let i = 0; i <= Math.round(len / 2.4); i++) { const t = i / Math.round(len / 2.4); posts.push(mat4(x0 + t * (x1 - x0), 0, z0 + t * (z1 - z0), ry)); }
      for (const y of [0.25, 0.58]) rails.push(mat4((x0 + x1) / 2, y, (z0 + z1) / 2, ry, len, 1, 1));
    };
    const FZ = STREET - 0.4;
    fence(-14, FZ, PATH[0] - 0.1, FZ); fence(PATH[1] + 0.1, FZ, 14, FZ); fence(-14, -1, -14, FZ); fence(14, -1, 14, FZ);
    const white = std({ color: 0xf2efe8, roughness: 0.7 });
    add(many(merge([[new THREE.BoxGeometry(0.07, 0.68, 0.025), mat4(0, 0.34, 0)], [new THREE.ConeGeometry(0.05, 0.08, 4), mat4(0, 0.72, 0, Math.PI / 4)]]), white, pickets),
      many(new THREE.BoxGeometry(0.1, 0.85, 0.1).translate(0, 0.425, 0), white, posts),
      many(new THREE.BoxGeometry(1, 0.05, 0.03).translate(0, 0, -0.03), white, rails));
    // a bicycle leaning on the high-rise's side wall
    const bike = new THREE.Group(), tyre = std({ color: 0x1f2124, roughness: 0.8 }), paint = std({ color: 0xb8322a, roughness: 0.45, metalness: 0.2 });
    for (const z of [-0.5, 0.5]) {
      const w = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.022, 8, 28), tyre); w.rotation.y = Math.PI / 2; w.position.set(0, 0.34, z); bike.add(w);
      bike.add(rod([0, 0.34, z - 0.02], [0, 0.34, z + 0.02], 0.03, metal));
    }
    const hubR = [0, 0.34, -0.5], hubF = [0, 0.34, 0.5], bb = [0, 0.3, -0.05], seat = [0, 0.84, -0.2], head = [0, 0.84, 0.36];
    for (const [a, b] of [[bb, seat], [seat, hubR], [bb, hubR], [bb, head], [seat, head], [head, hubF]]) bike.add(rod(a, b, 0.018, paint));
    bike.add(rod([-0.24, 0.96, 0.33], [0.24, 0.96, 0.33], 0.014, metal), rod(head, [0, 0.96, 0.34], 0.016, metal));
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.04, 0.24), tyre); saddle.position.set(0, 0.88, -0.22); bike.add(saddle);
    bike.position.set(2.78, 0, -3.6); bike.rotation.z = 0.13; add(bike); shadows.push([2.7, -3.6, 0.3, 0.7]);

    // soft shadows on the ground under all of the above (the sun's shadow map only covers the cat's surroundings)
    add(many(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, ...flat }),
      shadows.map(([x, z, a, b]) => mat4(x, 0.012, z, 0, a, 1, b))));

    // ---------- depth: buildings across the street and behind, a tree line, hills in the haze ----------
    const cityBox = (w, h, d) => { // a box whose walls show the window tile at its true size (8 m × 12 m)
      const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
      const span = [d, d, w, w, w, w], vs = [h, h, d, d, h, h];
      for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = 4 * f + i; uv.setXY(k, uv.getX(k) * span[f] / 8, uv.getY(k) * vs[f] / 12); }
      return g;
    };
    const roofMat = std({ color: 0x8d8f92 });
    const walls = {};
    // [x, z, width, height, depth, tint]
    const CITY = [[-30, 33, 12, 14, 12, 0xc98d78], [-16, 33, 10, 22, 12, 0xe7dcc6], [-4, 32, 12, 10, 10, 0xb9c8d6], [9, 33, 11, 18, 12, 0xd9c39d],
      [22, 34, 13, 26, 13, 0xc9c9c4], [36, 32, 10, 12, 10, 0xd5a48a],
      [-18, -20, 12, 30, 10, 0xc3cdb5], [7, -22, 10, 40, 12, 0xd6cfc4], [20, -17, 12, 24, 10, 0xc98d78], [-6, -38, 14, 55, 14, 0xbfc7d2],
      [31, -34, 12, 35, 12, 0xe7dcc6], [-31, -28, 12, 20, 12, 0xd9c39d], [-30, -6, 10, 16, 10, 0xb9c8d6], [-33, 7, 10, 11, 10, 0xd5a48a],
      [30, -4, 10, 18, 12, 0xe7dcc6], [33, 7, 10, 10, 10, 0xc3cdb5]];
    // whole floors (3 m each, a quarter of the tile, which starts at the ground): the roof then meets the top of a
    // floor, not the middle of a row of windows
    for (const c of CITY) c[3] = 3 * Math.round(c[3] / 3);
    S.blocks = [[-1.5, -5.2, 8, 90, 6], ...CITY]; // footprints and heights, for the birds to fly round
    for (const [x, z, w, h, d, tint] of CITY) {
      const wall = (walls[tint] ||= std({ map: wallTex, color: tint }));
      const b = new THREE.Mesh(cityBox(w, h, d), [wall, wall, roofMat, roofMat, wall, wall]);
      b.position.set(x, h / 2, z); add(b);
      if (r() < 0.7) { const u = new THREE.Mesh(new THREE.BoxGeometry(2 + r() * 2, 2.2, 2 + r() * 2), roofMat); u.position.set(x + (r() - 0.5) * w * 0.5, h + 1.1, z + (r() - 0.5) * d * 0.5); add(u); }
    }
    const lineMs = [], lineCols = [];
    for (let i = 0, n = few ? 70 : 130; lineMs.length < n && i < 1000; i++) {
      const a = r() * 6.28, d = 44 + r() * 20, x = d * Math.cos(a), z = d * Math.sin(a), s = 2.4 + r() * 1.4;
      if (z > STREET - 1 && z < STREET + 12) continue; // not on the road
      lineMs.push(mat4(x, 1.5 + s * 0.85, z, r() * 6.28, s, s * 0.9, s)); lineCols.push(C(pick(["#9fb894", "#8fa985", "#b1c79f"])));
    }
    // (a few coarse clumps each, lit as the garden's trees are: they are far off in the haze)
    add(many(canopy(clumps(this.rng(78), 7, 0.5, [0.45, 0.6], 0.75, -0.7, 1, 1), 1.1), foliage, lineMs, lineCols));
    // hills: two rings of low, lumpy domes beyond the end of the lawn, their feet hazed to the horizon's colour,
    // with darker patches of woodland
    const hillGeo = (top, seed) => {
      const g = new THREE.SphereGeometry(1, 32, 8, 0, Math.PI * 2, 0, Math.PI / 2), p = g.attributes.position, cols = [];
      const c = new THREE.Color(), hz = this.horizon, tc = C(top), wood = C(top).multiplyScalar(0.86);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
        // shoulders and saddles: the height varies round the dome, most on its flanks (none at the very top, where
        // every line round it meets and would crumple)
        const k = 1 + 4 * y * (1 - y) * (0.2 * Math.sin(3 * a + seed) + 0.1 * Math.sin(7 * a + 2 * seed) + 0.05 * Math.sin(13 * a + seed));
        p.setY(i, y * k);
        const t = Math.min(1, (y * k) / 0.55), patch = Math.max(0, Math.sin(5 * a + 3 * seed) * Math.sin(4 * y + seed)) ** 2;
        c.copy(tc).lerp(wood, patch).lerp(hz, 1 - t * t * (3 - 2 * t));
        cols.push(c.r, c.g, c.b);
      }
      g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      return g;
    };
    for (const [rad, top, n] of [[140, 0xbac9d0, 9], [104, 0xaabdb0, 10]]) { // pale: far off, through the haze
      const m = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
      const shapes = [1, 2.3, 4.1].map((sd) => hillGeo(top, sd + rad));
      for (let i = 0; i < n; i++) {
        const a = (i + r() * 0.6) * (6.28 / n), d = rad + r() * 15, s = 32 + r() * 22;
        const h = new THREE.Mesh(shapes[i % 3], m); h.position.set(d * Math.cos(a), -6, d * Math.sin(a)); h.scale.set(s * 1.3, s * (0.3 + r() * 0.16), s * 0.8); h.rotation.y = r() * 3;
        add(h);
      }
    }

    // ---------- sky: clouds round the horizon, slowly drifting round; birds now and then ----------
    const cloudTex = (seed) => this.canvas(256, 128, (g, w, h) => {
      const q = this.rng(seed);
      for (let i = 0; i < 24; i++) {
        const x = 40 + q() * 176, y = 58 + q() * 36 - (Math.abs(x - 128) < 60 ? 22 * q() : 0), rad = 16 + q() * 30;
        const gr = g.createRadialGradient(x, y, 0, x, y, rad);
        gr.addColorStop(0, "rgba(255,255,255,0.92)"); gr.addColorStop(0.6, "rgba(250,251,253,0.55)"); gr.addColorStop(1, "rgba(245,247,250,0)");
        g.fillStyle = gr; g.fillRect(x - rad, y - rad, 2 * rad, 2 * rad);
      }
      g.globalCompositeOperation = "source-atop"; // a faint grey underside
      const b = g.createLinearGradient(0, 70, 0, 112); b.addColorStop(0, "rgba(170,180,198,0)"); b.addColorStop(1, "rgba(160,170,190,0.45)");
      g.fillStyle = b; g.fillRect(0, 0, w, h);
    });
    const cloudMats = [3, 4, 5].map((s) => new THREE.SpriteMaterial({ map: cloudTex(s), transparent: true, depthWrite: false, fog: false }));
    for (let i = 0; i < 16; i++) {
      const high = i >= 12, a = r() * 6.28, d = high ? 150 + r() * 90 : 250 + r() * 110, y = high ? 150 + r() * 70 : 28 + r() * 80;
      const c = new THREE.Sprite(cloudMats[i % 3].clone());
      const w = (high ? 90 : 70) + r() * 80; c.scale.set(w, w * 0.45, 1);
      c.material.opacity = high ? 0.9 : 0.55 + 0.4 * Math.min(1, (y - 28) / 80); // the lowest, furthest ones hazier
      c.userData = { a, d, y, w: (0.6 + r() * 0.6) * 0.004 }; // angular speed (rad/s): about 1 m/s at that distance
      c.position.set(d * Math.cos(a), y, d * Math.sin(a));
      add(c); S.clouds.push(c);
    }
    const birdGeo = new THREE.BufferGeometry(); // flat: wing tips at y = 1, so scale.y flaps them
    birdGeo.setAttribute("position", new THREE.Float32BufferAttribute([
      0, 0, 0.13, 0, 0, -0.07, -0.42, 1, -0.05, 0, 0, -0.07, 0, 0, 0.13, 0.42, 1, -0.05, // wings
      0, 0, 0.22, -0.035, 0, -0.04, 0.035, 0, -0.04, 0, 0, -0.04, -0.07, 0, -0.2, 0.07, 0, -0.2], 3)); // body, tail
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x34383d, side: THREE.DoubleSide });
    for (let i = 0; i < 7; i++) { const b = new THREE.Mesh(birdGeo, birdMat); b.visible = false; b.frustumCulled = false; add(b); S.birds.push(b); }

    // ---------- grass tufts round the mat, swaying in the breeze ----------
    const bladeTex = this.canvas(64, 64, (g, w, h) => {
      for (let i = 0; i < 15; i++) {
        const x = 6 + r() * 52, lean = (r() - 0.5) * 20, top = 4 + r() * 30, wd = 1.8 + r() * 2.4;
        const gr = g.createLinearGradient(0, h, 0, top);
        gr.addColorStop(0, "#6c9a48"); gr.addColorStop(1, r() < 0.5 ? "#86b053" : "#93ba5e"); // the lawn's own green, a little lighter at the tips
        g.fillStyle = gr; g.beginPath(); g.moveTo(x - wd, h); g.quadraticCurveTo(x + lean * 0.3, (h + top) / 2, x + lean, top); g.lineTo(x + wd, h); g.fill();
      }
    });
    const tuftGeo = merge([0, 1, 2].map((k) => [new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), mat4(0, 0, 0, (k * Math.PI) / 3)]));
    { const nr = tuftGeo.attributes.normal; for (let i = 0; i < nr.count; i++) nr.setXYZ(i, 0, 1, 0); } // lit like the lawn, from any side
    const tuftMat = std({ map: bladeTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 });
    tuftMat.onBeforeCompile = (sh) => { // the blades bend with the breeze, more toward their tips
      sh.uniforms.uTime = S.time;
      sh.vertexShader = "uniform float uTime;\n" + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #else
          vec2 ip = vec2(0.0);
        #endif
        float sw = sin(uTime * 1.6 + ip.x * 0.7 + ip.y * 0.5) + 0.45 * sin(uTime * 3.3 + ip.x * 2.3 - ip.y * 1.1);
        transformed.x += 0.16 * sw * position.y * position.y;
        transformed.z += 0.07 * sw * position.y * position.y;`);
      // both faces lit as if facing straight up, like the lawn (a double-sided face's back would otherwise face down: dark)
      sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_begin>",
        "#include <normal_fragment_begin>\n normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);");
    };
    const free = (x, z) => {
      if (Math.hypot(x, z) < 0.62) return false;                                   // the mat
      if (x > PATH[0] - 0.1 && x < PATH[1] + 0.1 && z < STREET) return false;        // the path
      if (z < FRONT + 0.7 && x > -5.7 && x < 2.9) return false;                      // the flower bed, the door
      if (Math.hypot(x + 0.9, z + 1.1) < 0.2) return false;                          // the height pole
      if (x > 3.1 && x < 5.4 && z > -1.75 && z < -0.9) return false;                 // bench and bin
      if (Math.hypot(x - BED[0], z - BED[1]) < BED[2] + 0.15) return false;          // the round bed
      return z < STREET - 0.5;
    };
    const tufts = [], tuftCols = [];
    for (let i = 0, n = few ? 700 : 1500; tufts.length < n && i < 6000; i++) {
      const a = r() * 6.28, d = 0.7 + 6 * Math.pow(r(), 1.6), x = d * Math.cos(a), z = d * Math.sin(a);
      if (!free(x, z)) continue;
      const w = 0.06 + r() * 0.05, h = 0.03 + r() * 0.03; // short: a lawn, not a meadow
      tufts.push(mat4(x, 0, z, r() * 6.28, w, h, w)); tuftCols.push(C(pick(["#aeb89c", "#a3ae90", "#b8c1a6"])));
    }
    const grass = many(tuftGeo, tuftMat, tufts, tuftCols); grass.receiveShadow = true;
    S.near.add(grass);
  };

  // Each frame: the breeze, the clouds, the birds.
  P.updateScenery = function (dt) {
    const S = this.scenery;
    if (!S) return;
    S.time.value += dt;
    for (const c of S.clouds) {
      const u = c.userData; u.a += u.w * dt;
      c.position.set(u.d * Math.cos(u.a), u.y, u.d * Math.sin(u.a));
    }
    // birds: every 10-30 s a small flock flies past at a distance, wings flapping, gliding now and then
    const indoors = this.cabin && this.cabin.visible;
    if (!S.flock) {
      if ((S.nextFlock -= dt) > 0 || indoors) return;
      // a straight line past the cat, 14-28 m off and 8-16 m above it, clear of every building (up to 40 tries)
      const t = this.orbit.target, clear = (p) => S.blocks.every(([x, z, w, h, d]) =>
        p.y > h + 2 || Math.abs(p.x - x) > w / 2 + 2 || Math.abs(p.z - z) > d / 2 + 2);
      let dir, side, mid;
      for (let k = 0; k < 40; k++) {
        const a = Math.random() * 6.28;
        dir = new V(Math.cos(a), 0, Math.sin(a)); side = new V(-dir.z, 0, dir.x);
        mid = t.clone().addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * (14 + Math.random() * 14)).setY(t.y + 8 + Math.random() * 8);
        let ok = true;
        for (let s = -35; s <= 35 && ok; s += 2.5) for (const o of [-3, 0, 3]) ok = ok && clear(mid.clone().addScaledVector(dir, s).addScaledVector(side, o)); // the whole V
        if (ok) break;
        mid = null;
      }
      if (!mid) { S.nextFlock = 2; return; } // no clear line from here: try again shortly
      const n = 3 + Math.floor(Math.random() * 5), speed = 8 + Math.random() * 3;
      S.flock = { dir, start: mid.addScaledVector(dir, -35), t: 0, life: 70 / speed, speed,
        birds: S.birds.slice(0, n).map((b, i) => {
          const row = Math.ceil(i / 2), sd = i % 2 ? 1 : -1;
          b.visible = true;
          return { b, off: dir.clone().multiplyScalar(-1.1 * row).addScaledVector(side, sd * 0.9 * row).add(new V(0, (Math.random() - 0.5) * 0.6, 0)),
            ph: Math.random() * 6.28, glide: 0 };
        }) };
      return;
    }
    const F = S.flock;
    F.t += dt;
    const base = F.start.clone().addScaledVector(F.dir, F.speed * F.t), look = new V();
    for (const q of F.birds) {
      q.b.position.copy(base).add(q.off);
      q.b.lookAt(look.copy(q.b.position).add(F.dir));
      q.glide = Math.max(0, q.glide - dt);
      if (q.glide === 0 && Math.random() < dt * 0.25) q.glide = 0.8 + Math.random(); // a glide, wings held in a shallow V
      q.ph += dt * 2 * Math.PI * 4.5;
      q.b.scale.y = q.glide > 0 ? 0.08 : 0.24 * Math.sin(q.ph);
    }
    if (F.t > F.life || indoors) {
      for (const q of F.birds) q.b.visible = false;
      S.flock = null; S.nextFlock = 10 + Math.random() * 20;
    }
  };
})();
