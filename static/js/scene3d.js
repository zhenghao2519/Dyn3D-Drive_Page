/* Interactive 3D views of the NAVSIM qualitative scenes (three.js r128, no other dependency).
   Frame: NAVSIM ego frame at t = 0, rear axle at the origin, x forward, y left, z up, metres.
   Every element with class "viewer" and a data-mode of "rollout" or "steps" becomes one viewer. */
(function () {
  'use strict';

  var C = {
    page: 0xeef1ed, ground: 0xfbfbf9,
    LANE: 0xd3d3d3, INTERSECTION: 0xd3d3d3, WALKWAYS: 0xe4e1cb, CARPARK_AREA: 0xc7dcc2,
    CROSSWALK: 0xffffff, STOP_LINE: 0xc4c4c4, baseline: 0x9a9a9a,
    mover: 0xa9c3e1, moverEdge: 0x25578b, stat: 0xc3c6ca, statEdge: 0x7b8086,
    ego: 0xfafafa, egoEdge: 0x4d4d4d, egoRoof: 0xdadde1, pool: 0x2b2f33, pick: 0xff7f0e, gt: 0x1a1a1a,
    gtMotion: 0x25578b, pred: 0x4d9900, ptStatic: 0x7fa3d3, ptMoving: 0x25578b
  };
  var MOVER = { VEHICLE: 1, PEDESTRIAN: 1, BICYCLE: 1 };
  var CITY = { 'us-ma-boston': 'Boston', 'us-pa-pittsburgh-hazelwood': 'Pittsburgh',
    'us-nv-las-vegas-strip': 'Las Vegas', 'sg-one-north': 'Singapore' };
  var STATE_LABEL = { E1: 'VLA baseline, no refinement', X0: 'Dyn3D-Drive, 64 proposals P⁰',
    F1: 'Dyn3D-Drive, after 1 refinement step' };
  for (var n = 2; n <= 7; n++) STATE_LABEL['F' + n] = 'Dyn3D-Drive, after ' + n + ' refinement steps';
  var LAYERS = [
    ['pts', '3D scene points', 'sw-pts', null],
    ['pool', 'Pool of 64', 'sw-line', '#2b2f33'],
    ['pick', 'Selected', 'sw-line sw-dots', '#ff7f0e'],
    ['gt', 'Ground truth', 'sw-line sw-dots', '#1a1a1a', '#ffffff'],
    ['gtm', 'GT motion', 'sw-line', '#25578b'],
    ['pred', 'Predicted motion', 'sw-dash', '#4d9900']
  ];
  // [state, label, sub-label]
  var MODES = {
    rollout: {
      states: [['E1', 'VLA baseline', 'no 3D encoding, no refinement'], ['F7', 'Dyn3D-Drive', 'after 7 refinement steps']],
      def: 'F7', time: true,
      order: ['00f49d71f0eb507b', 'fb3ec8fa431c5d83', '19c4aecbe4b65ef4', '17a015f4ef9b56d0', '9e7ae0e0f04255fa']
    },
    steps: {
      states: [['X0', 'P⁰', 'proposals']].concat([1, 2, 3, 4, 5, 6, 7].map(function (k) { return ['F' + k, 'Step ' + k, '']; })),
      def: 'X0', time: false,
      order: ['00f49d71f0eb507b', 'fb3ec8fa431c5d83', '19c4aecbe4b65ef4', '17a015f4ef9b56d0', '9e7ae0e0f04255fa']
    }
  };
  var VIEWS = {
    chase: { label: '3D', phi: 0.9, theta: Math.PI + 0.3, r: 1.0 },
    top: { label: 'Top', phi: 0.02, theta: Math.PI, r: 1.05 },
    driver: { label: 'Driver', phi: 1.2, theta: Math.PI, abs: 23 }
  };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ------------------------------------------------------------------ shared geometry helpers
  var sphereGeo, unitBox, unitEdges, SHARED, DOT, BLOB;

  function sharedInit() {
    sphereGeo = new THREE.SphereGeometry(1, 16, 12);
    unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitEdges = new THREE.EdgesGeometry(unitBox);
    SHARED = [sphereGeo, unitBox, unitEdges];
    DOT = dotTexture();
    BLOB = blobTexture();
  }

  function lambert(color, opacity) {
    var op = opacity === undefined ? 1 : opacity;
    return new THREE.MeshLambertMaterial({ color: color, transparent: op < 1, opacity: op });
  }

  function shapeFrom(poly) {
    var s = new THREE.Shape(poly.ext.map(function (p) { return new THREE.Vector2(p[0], p[1]); }));
    poly.int.forEach(function (h) {
      s.holes.push(new THREE.Path(h.map(function (p) { return new THREE.Vector2(p[0], p[1]); })));
    });
    return s;
  }

  function flat(polys, color, opacity, order) {
    if (!polys.length) return null;
    var m = new THREE.MeshLambertMaterial({ color: color, transparent: opacity < 1, opacity: opacity, depthWrite: false });
    var mesh = new THREE.Mesh(new THREE.ShapeGeometry(polys.map(shapeFrom)), m);
    mesh.renderOrder = order;
    return mesh;
  }

  function polyline(pts, z, color, opts) {
    opts = opts || {};
    var g = new THREE.BufferGeometry().setFromPoints(pts.map(function (p) {
      return new THREE.Vector3(p[0], p[1], opts.z3 ? p[2] : z);
    }));
    var op = opts.opacity === undefined ? 1 : opts.opacity;
    var m = opts.dash
      ? new THREE.LineDashedMaterial({ color: color, dashSize: opts.dash[0], gapSize: opts.dash[1], transparent: op < 1, opacity: op })
      : new THREE.LineBasicMaterial({ color: color, transparent: op < 1, opacity: op });
    var l = new THREE.Line(g, m);
    if (opts.dash) l.computeLineDistances();
    if (opts.order !== undefined) l.renderOrder = opts.order;
    return l;
  }

  function tube(pts, z, radius, color) {
    var path = new THREE.CurvePath();
    for (var i = 1; i < pts.length; i++) {
      path.add(new THREE.LineCurve3(new THREE.Vector3(pts[i - 1][0], pts[i - 1][1], z),
        new THREE.Vector3(pts[i][0], pts[i][1], z)));
    }
    return new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(8, (pts.length - 1) * 8), radius, 8, false), lambert(color));
  }

  function bead(p, z, r, color, ring) {
    var g = new THREE.Group();
    var s = new THREE.Mesh(sphereGeo, lambert(color));
    s.scale.setScalar(r);
    g.add(s);
    if (ring !== undefined) {
      var o = new THREE.Mesh(sphereGeo, new THREE.MeshBasicMaterial({ color: ring, side: THREE.BackSide }));
      o.scale.setScalar(r * 1.3);
      g.add(o);
    }
    g.position.set(p[0], p[1], z);
    return g;
  }

  function boxPart(l, w, h, z, x, fill, edge, opacity) {
    var g = new THREE.Group();
    var body = new THREE.Mesh(unitBox, lambert(fill, opacity));
    var lines = new THREE.LineSegments(unitEdges, new THREE.LineBasicMaterial({ color: edge, transparent: true, opacity: 0.9 }));
    body.scale.set(l, w, h); lines.scale.set(l, w, h);
    g.position.set(x || 0, 0, z + h / 2);
    g.add(body); g.add(lines);
    return g;
  }

  function blob(l, w) {               // soft contact shadow, l x w footprint
    var m = new THREE.Mesh(new THREE.PlaneGeometry(l * 1.35 + 0.6, w * 1.6 + 0.6),
      new THREE.MeshBasicMaterial({ map: BLOB, transparent: true, depthWrite: false }));
    m.position.z = 0.02;
    m.renderOrder = -1;
    return m;
  }

  // a recognisable but simple shape per agent type, sized from its box
  function agentShape(type, l, w, h, fill, edge) {
    var g = new THREE.Group();
    if (type === 'VEHICLE' && l < 7.5) {
      g.add(boxPart(l, w, h * 0.52, 0.12, 0, fill, edge, 0.95));
      g.add(boxPart(l * 0.56, w * 0.88, h * 0.4, 0.12 + h * 0.52, -l * 0.06, fill, edge, 0.95));
    } else if (type === 'PEDESTRIAN') {
      var body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, h * 0.78, 12), lambert(fill));
      body.rotation.x = Math.PI / 2;
      body.position.z = h * 0.39;
      var head = new THREE.Mesh(sphereGeo, lambert(fill));
      head.scale.setScalar(0.15);
      head.position.z = h * 0.78 + 0.13;
      var rim = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.03, 6, 20), new THREE.MeshBasicMaterial({ color: edge }));
      rim.position.z = 0.03;
      g.add(body); g.add(head); g.add(rim);
    } else if (type === 'TRAFFIC_CONE') {
      var c = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 14), lambert(0xd9a25b));
      c.rotation.x = Math.PI / 2; c.position.z = 0.35;
      g.add(c);
    } else {
      g.add(boxPart(l, w, h, 0, 0, fill, edge, 0.95));
    }
    g.add(type === 'PEDESTRIAN' || type === 'TRAFFIC_CONE' ? blob(0.6, 0.45) : blob(l, w));
    return g;
  }

  function arrowHead(a, b, z, color, size) {
    var dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], 0);
    if (dir.length() < 1e-3) return null;
    dir.normalize();
    var cone = new THREE.Mesh(new THREE.ConeGeometry(size * 0.5, size * 1.4, 12), new THREE.MeshBasicMaterial({ color: color }));
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    cone.position.set(b[0], b[1], z);
    return cone;
  }

  function dotTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.beginPath(); x.arc(32, 32, 30, 0, 2 * Math.PI); x.fill();
    return new THREE.CanvasTexture(c);
  }

  function blobTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var x = c.getContext('2d');
    var g = x.createRadialGradient(32, 32, 4, 32, 32, 32);
    g.addColorStop(0, 'rgba(30,40,50,0.55)');
    g.addColorStop(0.55, 'rgba(30,40,50,0.32)');
    g.addColorStop(1, 'rgba(30,40,50,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  // pose along 8 waypoints at 0.5 s, linear like the paper figure (heading unwrapped)
  function poseAt(T, t) {
    var P = [[0, 0, 0]].concat(T), h = [0];
    for (var i = 1; i < P.length; i++) {
      var d = P[i][2] - h[i - 1];
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      h.push(h[i - 1] + d);
    }
    var u = Math.min(8, Math.max(0, t / 0.5)), k = Math.min(7, Math.floor(u)), f = u - k;
    return [P[k][0] + f * (P[k + 1][0] - P[k][0]), P[k][1] + f * (P[k + 1][1] - P[k][1]), h[k] + f * (h[k + 1] - h[k])];
  }

  // cumulative displacement at time t from 8 cumulative steps of 0.5 s (zero at t = 0)
  function offsetAt(cum, t) {
    var u = Math.min(8, Math.max(0, t / 0.5)), k = Math.min(7, Math.floor(u)), f = u - k;
    var a = k === 0 ? [0, 0] : cum[k - 1], b = cum[k];
    return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
  }

  function dispose(g) {
    if (!g) return;
    if (g.parent) g.parent.remove(g);
    g.traverse(function (o) {
      if (o.geometry && SHARED.indexOf(o.geometry) < 0) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }

  function esc(x) {
    return String(x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function skeleton(id, cfg) {
    var steps = cfg.time
      ? '<div class="steps steps-' + cfg.states.length + '" role="group" aria-label="Planner"></div>'
      : '<div class="steps-head"><span>Proposals</span><span class="sh-ours">Refinement steps</span></div>' +
        '<div class="steps-row"><button class="icon-btn play" type="button" aria-label="Step through the refinement"><i class="fas fa-play"></i></button>' +
        '<div class="steps steps-' + cfg.states.length + '" role="group" aria-label="Refinement step"></div></div>';
    var time = cfg.time
      ? '<div class="time-row"><button class="icon-btn play" type="button" aria-label="Play the 4 s rollout"><i class="fas fa-play"></i></button>' +
        '<input id="' + id + '-time" class="time-slider" type="range" min="0" max="40" step="1" value="0" aria-label="Time in seconds">' +
        '<span class="time-label">0.0 s</span></div>'
      : '';
    return '<div class="scene-list" role="tablist" aria-label="Scenes"></div>' +
      '<div class="viewer-stage"><canvas aria-label="Interactive 3D view of the scene"></canvas>' +
      '<div class="hud hud-tl scene-caption"></div>' +
      '<div class="hud hud-tr seg seg-dark view-buttons" role="group" aria-label="Camera view"></div>' +
      '<div class="hud hud-bl"><div class="pdms-badge"></div><div class="subscores"></div></div>' +
      '<div class="hud hud-br hint">Drag to orbit · scroll to zoom · right-drag to pan</div>' +
      '<div class="viewer-msg">Loading scenes…</div></div>' +
      '<div class="viewer-controls"><div class="steps-wrap">' + steps + '</div>' + time +
      '<div class="layers" role="group" aria-label="Layers"></div></div>';
  }

  // ------------------------------------------------------------------ one viewer
  function makeViewer(el, data) {
    var mode = el.dataset.mode, cfg = MODES[mode], id = el.id || mode;
    el.innerHTML = skeleton(id, cfg);
    function q(sel) { return el.querySelector(sel); }
    function qa(sel) { return el.querySelectorAll(sel); }

    var scenes = cfg.order.map(function (tok) {
      for (var i = 0; i < data.scenes.length; i++) if (data.scenes[i].token === tok) return data.scenes[i];
      throw new Error('scene ' + tok + ' missing');
    });
    var canvas = q('canvas'), stage = q('.viewer-stage'), msg = q('.viewer-msg');
    var scene, camera, renderer, root, dyn;
    var cur = { scene: 0, state: cfg.def, t: 0, playing: false, view: 'chase' };
    var layers = { pts: true, pool: true, pick: true, gt: true, gtm: true, pred: true };
    var L = { pts: [], pool: [], pick: [], gt: [], gtm: [], pred: [] };
    var agentObjs = [], predMarkers = [], ego, pts;
    var needRender = true, visible = false, userPaused = false;
    var orbit = { target: new THREE.Vector3(15, 0, 0), r: 60, theta: Math.PI, phi: 0.95 };
    var baseR = 60, focus = new THREE.Vector3(), tween = null;

    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    } catch (e) {
      msg.textContent = 'The 3D view needs WebGL, which this browser has turned off.';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    scene = new THREE.Scene();
    scene.background = new THREE.Color(C.page);
    scene.fog = new THREE.Fog(C.page, 60, 180);
    camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.5, 1500);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcfd4d0, 0.66));
    var sun = new THREE.DirectionalLight(0xffffff, 0.5);
    sun.position.set(-40, 60, 90);
    scene.add(sun);

    // ---------------------------------------------------------------- camera (orbit around a ground target)
    function placeCamera() {
      var sp = Math.sin(orbit.phi);
      camera.position.set(orbit.target.x + orbit.r * sp * Math.cos(orbit.theta),
        orbit.target.y + orbit.r * sp * Math.sin(orbit.theta),
        orbit.target.z + orbit.r * Math.cos(orbit.phi));
      camera.up.set(0, 0, 1);
      camera.lookAt(orbit.target);
      scene.fog.near = orbit.r * 0.9;
      scene.fog.far = orbit.r * 2.9;
      needRender = true;
    }

    function viewGoal(name) {
      var v = VIEWS[name], tg = focus.clone();
      if (name === 'driver') tg.set(15, focus.y * 0.3, 0);
      return { target: tg, phi: v.phi, theta: v.theta, r: v.abs || baseR * v.r };
    }

    function setView(name, instant) {
      cur.view = name;
      var g = viewGoal(name);
      qa('.view-buttons button').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.view === name ? 'true' : 'false');
      });
      if (instant || reduceMotion) {
        orbit.target.copy(g.target); orbit.phi = g.phi; orbit.theta = g.theta; orbit.r = g.r;
        tween = null; placeCamera(); return;
      }
      var dth = g.theta - orbit.theta;
      dth -= 2 * Math.PI * Math.round(dth / (2 * Math.PI));
      tween = { t0: performance.now(), dur: 650, from: { target: orbit.target.clone(), phi: orbit.phi, theta: orbit.theta, r: orbit.r },
        to: { target: g.target, phi: g.phi, theta: orbit.theta + dth, r: g.r } };
    }

    function stepTween(now) {
      if (!tween) return;
      var u = Math.min(1, (now - tween.t0) / tween.dur);
      var e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      var a = tween.from, b = tween.to;
      orbit.target.lerpVectors(a.target, b.target, e);
      orbit.phi = a.phi + (b.phi - a.phi) * e;
      orbit.theta = a.theta + (b.theta - a.theta) * e;
      orbit.r = a.r + (b.r - a.r) * e;
      placeCamera();
      if (u >= 1) tween = null;
    }

    (function bindPointer() {
      var drag = null, pts0 = {};
      function pan(dx, dy) {
        var k = orbit.r * 0.0015;
        var fwd = new THREE.Vector3(-Math.cos(orbit.theta), -Math.sin(orbit.theta), 0);
        var right = new THREE.Vector3(-Math.sin(orbit.theta), Math.cos(orbit.theta), 0);   // forward x up
        orbit.target.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k);
      }
      canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      canvas.addEventListener('pointerdown', function (e) {
        tween = null;
        canvas.setPointerCapture(e.pointerId);
        pts0[e.pointerId] = { x: e.clientX, y: e.clientY };
        drag = { mode: (e.button === 2 || e.shiftKey) ? 'pan' : 'rot', x: e.clientX, y: e.clientY };
      });
      canvas.addEventListener('pointermove', function (e) {
        if (!pts0[e.pointerId]) return;
        var ids = Object.keys(pts0);
        if (ids.length === 2) {
          var o = pts0[ids[0]], p = pts0[ids[1]];
          var d0 = Math.hypot(o.x - p.x, o.y - p.y);
          pts0[e.pointerId] = { x: e.clientX, y: e.clientY };
          o = pts0[ids[0]]; p = pts0[ids[1]];
          var d1 = Math.hypot(o.x - p.x, o.y - p.y);
          if (d0 > 0 && d1 > 0) orbit.r = Math.min(260, Math.max(8, orbit.r * d0 / d1));
          placeCamera();
          return;
        }
        pts0[e.pointerId] = { x: e.clientX, y: e.clientY };
        if (!drag) return;
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.x = e.clientX; drag.y = e.clientY;
        if (drag.mode === 'pan') pan(dx, dy);
        else {
          orbit.theta -= dx * 0.006;
          orbit.phi = Math.min(1.48, Math.max(0.02, orbit.phi - dy * 0.005));
        }
        placeCamera();
      });
      function up(e) {
        delete pts0[e.pointerId];
        var ids = Object.keys(pts0);
        drag = ids.length ? { mode: 'rot', x: pts0[ids[0]].x, y: pts0[ids[0]].y } : null;
      }
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('wheel', function (e) {
        e.preventDefault();
        tween = null;
        orbit.r = Math.min(260, Math.max(8, orbit.r * Math.exp(e.deltaY * 0.0012)));
        placeCamera();
      }, { passive: false });
    })();

    // ---------------------------------------------------------------- scene construction
    function buildScene(i) {
      dispose(root); dispose(dyn);
      root = new THREE.Group(); dyn = new THREE.Group();
      scene.add(root); scene.add(dyn);
      var s = scenes[i], w = s.window;

      // focus on where the trajectories are, not on the whole map window
      var fx = 0, fy = 0, cnt = 0, mx = 10;
      [s.gt, s.states.F7.pick, s.states.E1.pick, s.states.X0.pick].forEach(function (T) {
        T.forEach(function (p) { fx += p[0]; fy += p[1]; cnt++; mx = Math.max(mx, Math.hypot(p[0], p[1])); });
      });
      focus.set(fx / cnt * 0.75, fy / cnt * 0.75, 0);
      baseR = Math.max(42, mx * 1.9);

      var ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshLambertMaterial({ color: C.ground, depthWrite: false }));
      ground.position.set((w[0] + w[2]) / 2, (w[1] + w[3]) / 2, -0.03);
      ground.renderOrder = -10;
      root.add(ground);
      var order = { CARPARK_AREA: -9, WALKWAYS: -8, LANE: -7, INTERSECTION: -7, CROSSWALK: -6, STOP_LINE: -5 };
      var alpha = { CROSSWALK: 0.6 };
      Object.keys(order).forEach(function (layer) {
        var m = flat(s.map[layer] || [], C[layer], alpha[layer] || 1, order[layer]);
        if (m) root.add(m);
      });
      s.lines.forEach(function (ln) {
        root.add(polyline(ln, 0.01, C.baseline, { dash: [1.2, 1.2], opacity: 0.75, order: -4 }));
      });

      // agents (recorded tracks) and their GT motion
      agentObjs = [];
      L.gtm = [];
      s.agents.forEach(function (a) {
        var mv = MOVER[a.type];
        var g = agentShape(a.type, a.l, a.w, a.h, mv ? C.mover : C.stat, mv ? C.moverEdge : C.statEdge);
        g.userData.agent = a;
        dyn.add(g);
        agentObjs.push(g);
        if (a.moving && mv) {
          var p = a.f.filter(Boolean).map(function (f) { return [f[0], f[1]]; });
          if (Math.hypot(p[0][0] - focus.x, p[0][1] - focus.y) > baseR * 1.2) return;
          var grp = new THREE.Group();
          grp.add(polyline(p, 0.07, C.gtMotion, { opacity: 0.9, order: -3 }));
          var hd = arrowHead(p[p.length - 2], p[p.length - 1], 0.07, C.gtMotion, 0.55);
          if (hd) grp.add(hd);
          root.add(grp);
          L.gtm.push(grp);
        }
      });

      // 3D scene points: vision tokens at their observed position; points on a detected object follow its predicted path
      var P = s.points, N = P.m.length;
      var pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
      var cs = new THREE.Color(C.ptStatic), cm = new THREE.Color(C.ptMoving), white = new THREE.Color(0xffffff), tmp = new THREE.Color();
      var moving = [];
      for (var k = 0; k < N; k++) {
        pos[3 * k] = P.xyz[k][0]; pos[3 * k + 1] = P.xyz[k][1]; pos[3 * k + 2] = P.xyz[k][2];
        if (P.m[k] >= 0) { tmp.copy(cm); moving.push(k); }
        else tmp.copy(cs).lerp(white, Math.min(0.45, Math.max(0, (P.xyz[k][2] + 0.5) / 14)));
        col[3 * k] = tmp.r; col[3 * k + 1] = tmp.g; col[3 * k + 2] = tmp.b;
      }
      var pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.85, sizeAttenuation: true, vertexColors: true,
        map: DOT, alphaTest: 0.5 }));
      pts.userData = { base: P.xyz, m: P.m, paths: P.paths, moving: moving };
      root.add(pts);
      L.pts = [pts];

      // our predicted motion, from every detected instance that moves
      predMarkers = [];
      L.pred = [];
      s.pred.forEach(function (p) {
        if (!p.moving) return;
        var col = C.pred, grp = new THREE.Group();
        grp.add(polyline(p.path, 0.12, col, { dash: [0.7, 0.5] }));
        for (var j = 2; j < p.path.length; j += 2) grp.add(bead(p.path[j], 0.12, 0.15, col));
        var hd = arrowHead(p.path[p.path.length - 2], p.path[p.path.length - 1], 0.12, col, 0.55);
        if (hd) grp.add(hd);
        var marker = new THREE.Mesh(new THREE.TorusGeometry(p.cls === 'person' ? 0.45 : 0.7, 0.1, 8, 28), new THREE.MeshBasicMaterial({ color: col }));
        var p0 = p.path[0];
        marker.userData = { p0: p0, cum: p.path.slice(1).map(function (x) { return [x[0] - p0[0], x[1] - p0[1]]; }) };
        grp.add(marker);
        predMarkers.push(marker);
        root.add(grp);
        L.pred.push(grp);
      });

      // GT ego trajectory
      var gtPts = [[0, 0]].concat(s.gt.map(function (p) { return [p[0], p[1]]; }));
      var gtGrp = new THREE.Group();
      gtGrp.add(tube(gtPts, 0.2, 0.09, C.gt));
      s.gt.forEach(function (p) { gtGrp.add(bead(p, 0.2, 0.26, 0xffffff, C.gt)); });
      root.add(gtGrp);
      L.gt = [gtGrp];

      // ego vehicle, moving along the selected trajectory
      var E = data.meta.ego;
      ego = agentShape('VEHICLE', E.front + E.rear, E.width, 1.75, C.ego, C.egoEdge);
      ego.children.forEach(function (c) { c.position.x += (E.front - E.rear) / 2; });
      var roof = new THREE.Mesh(unitBox, lambert(C.egoRoof));
      roof.scale.set((E.front + E.rear) * 0.5, E.width * 0.8, 0.03);
      roof.position.set((E.front - E.rear) / 2 - (E.front + E.rear) * 0.06, 0, 0.12 + 1.75 * 0.92 + 0.02);
      ego.add(roof);
      dyn.add(ego);

      buildState();
      renderSceneMeta();
    }

    function buildState() {
      var st = scenes[cur.scene].states[cur.state];
      ['pool', 'pick'].forEach(function (k) { L[k].forEach(dispose); L[k] = []; });

      var seg = [];
      st.pool.forEach(function (T) {
        var prev = [0, 0];
        T.forEach(function (p) { seg.push(prev[0], prev[1], 0.05, p[0], p[1], 0.05); prev = p; });
      });
      var pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
      var pool = new THREE.LineSegments(pg, new THREE.LineBasicMaterial({ color: C.pool, transparent: true, opacity: 0.36 }));
      pool.renderOrder = -2;
      dyn.add(pool);
      L.pool = [pool];

      var pk = [[0, 0]].concat(st.pick.map(function (p) { return [p[0], p[1]]; }));
      var g = new THREE.Group();
      g.add(tube(pk, 0.3, 0.13, C.pick));
      st.pick.forEach(function (p) { g.add(bead(p, 0.3, 0.3, C.pick, 0x1a1a1a)); });
      dyn.add(g);
      L.pick = [g];

      applyLayers();
      applyTime();
      renderStateMeta();
    }

    function applyLayers() {
      Object.keys(L).forEach(function (k) { L[k].forEach(function (o) { o.visible = layers[k]; }); });
      qa('.layer').forEach(function (b) { b.setAttribute('aria-pressed', layers[b.dataset.layer] ? 'true' : 'false'); });
      needRender = true;
    }

    function applyTime() {
      var st = scenes[cur.scene].states[cur.state], t = cur.t / 10;
      // a target that moves less than 1 m in 4 s keeps the pose it first appears with: the logged heading of
      // near-stationary, near-square boxes flips between frames and would spin them in place
      agentObjs.forEach(function (o) {
        var a = o.userData.agent, f = a.f[cur.t];
        o.visible = !!f;
        if (!f) return;
        if (!a.moving) f = o.userData.rest || (o.userData.rest = a.f.filter(Boolean)[0]);
        o.position.set(f[0], f[1], 0); o.rotation.z = f[2];
      });
      var p = poseAt(st.pick, t);
      ego.position.set(p[0], p[1], 0);
      ego.rotation.z = p[2];
      predMarkers.forEach(function (m) {
        var o = offsetAt(m.userData.cum, t);
        m.position.set(m.userData.p0[0] + o[0], m.userData.p0[1] + o[1], 0.14);
      });
      var u = pts.userData, a = pts.geometry.attributes.position;
      u.moving.forEach(function (k) {
        var d = offsetAt(u.paths[u.m[k]], t);
        a.array[3 * k] = u.base[k][0] + d[0];
        a.array[3 * k + 1] = u.base[k][1] + d[1];
      });
      a.needsUpdate = true;
      if (cfg.time) {
        q('.time-label').textContent = t.toFixed(1) + ' s';
        q('.time-slider').value = cur.t;
      }
      needRender = true;
    }

    // ---------------------------------------------------------------- UI
    function renderSceneMeta() {
      var s = scenes[cur.scene];
      var cmd = s.command.replace(/^The ego vehicle is /, '').replace(/\.$/, '');
      q('.scene-caption').innerHTML = '<b>' + esc(s.caption) + '</b><span>' +
        esc(CITY[s.location] || s.location) + ' · ' + s.speed.toFixed(1) + ' m/s · ' + esc(cmd) + '</span>';
      qa('.scene-tab').forEach(function (b, j) { b.setAttribute('aria-selected', j === cur.scene ? 'true' : 'false'); });
      qa('.step').forEach(function (b) {
        var v = Math.round(s.states[b.dataset.state].pdms * 100);
        b.querySelector('.s-val').textContent = v;
        b.querySelector('.s-bar i').style.width = v + '%';
      });
    }

    function renderStateMeta() {
      var st = scenes[cur.scene].states[cur.state];
      q('.pdms-badge').innerHTML = 'PDMS ' + Math.round(st.pdms * 100) + '<small>' + esc(STATE_LABEL[cur.state]) + '</small>';
      var sub = st.sub;
      q('.subscores').innerHTML = [['NC', sub.noc], ['DAC', sub.dac], ['TTC', sub.ttc], ['C', sub.comfort], ['EP', sub.ep]].map(function (p) {
        return '<span>' + p[0] + ' ' + (p[1] === 1 || p[1] === 0 ? p[1].toFixed(0) : p[1].toFixed(2)) + '</span>';
      }).join('');
      qa('.step').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.state === cur.state ? 'true' : 'false'); });
    }

    function selectState(s) { cur.state = s; buildState(); }

    function buildUI() {
      var list = q('.scene-list');
      scenes.forEach(function (s, j) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'scene-tab'; b.id = id + '-scene-' + s.token;
        b.setAttribute('role', 'tab');
        b.innerHTML = '<span class="st-tag">' + esc(CITY[s.location] || s.location) + '</span><span class="st-cap">' + esc(s.caption) + '</span>';
        b.addEventListener('click', function () { selectScene(j); });
        list.appendChild(b);
      });

      var steps = q('.steps');
      cfg.states.forEach(function (p) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'step' + (p[0] === 'E1' ? ' baseline' : ''); b.dataset.state = p[0];
        b.id = id + '-step-' + p[0];
        b.title = STATE_LABEL[p[0]];
        b.innerHTML = '<span class="s-lab">' + p[1] + (p[2] ? '<small>' + p[2] + '</small>' : '') + '</span>' +
          '<span class="s-val"></span><span class="s-bar"><i></i></span>';
        b.addEventListener('click', function () { stop(true); selectState(p[0]); });
        steps.appendChild(b);
      });

      var tg = q('.layers');
      LAYERS.forEach(function (p) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'layer'; b.dataset.layer = p[0]; b.id = id + '-layer-' + p[0];
        b.innerHTML = '<span class="sw ' + p[2] + '"' + (p[3] ? ' style="color:' + p[3] + (p[4] ? ';--fill:' + p[4] : '') + '"' : '') +
          '></span>' + p[1];
        b.addEventListener('click', function () { layers[p[0]] = !layers[p[0]]; applyLayers(); });
        tg.appendChild(b);
      });

      var vb = q('.view-buttons');
      Object.keys(VIEWS).forEach(function (k) {
        var b = document.createElement('button');
        b.type = 'button'; b.dataset.view = k; b.id = id + '-view-' + k; b.textContent = VIEWS[k].label;
        b.addEventListener('click', function () { setView(k); });
        vb.appendChild(b);
      });

      if (cfg.time) {
        var slider = q('.time-slider');
        slider.addEventListener('input', function () { stop(true); cur.t = +slider.value; applyTime(); });
      }
      q('.play').addEventListener('click', function () { if (cur.playing) stop(true); else { userPaused = false; play(); } });
    }

    // both viewers autoplay and loop while on screen: rollout plays the 4 s, steps walks P0 -> 7 and holds on step 7
    var lastTick = 0, TICK = cfg.time ? 100 : 900, HOLD = cfg.time ? 1200 : 2400;
    var playIcon = q('.play');
    function setPlayIcon(on) {
      playIcon.innerHTML = on ? '<i class="fas fa-pause"></i>' : '<i class="fas fa-play"></i>';
      playIcon.setAttribute('aria-label', on ? 'Pause' : (cfg.time ? 'Play the 4 s rollout' : 'Step through the refinement'));
    }
    function stateIndex() {
      for (var i = 0; i < cfg.states.length; i++) if (cfg.states[i][0] === cur.state) return i;
      return 0;
    }
    function play() {
      if (cfg.time && cur.t >= 40) { cur.t = 0; applyTime(); }
      if (!cfg.time && stateIndex() === cfg.states.length - 1) selectState(cfg.states[0][0]);
      if (cur.playing) { lastTick = performance.now(); return; }
      cur.playing = true; lastTick = performance.now();
      setPlayIcon(true);
    }
    function stop(byUser) {
      if (byUser) userPaused = true;
      cur.playing = false; setPlayIcon(false);
    }

    function selectScene(j) {
      cur.scene = j; cur.t = 0;
      buildScene(j);
      setView(cur.view, true);
      if (!userPaused && !reduceMotion) {
        if (!cfg.time) selectState(cfg.states[0][0]);
        play();
      }
    }

    function resize() {
      var w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      needRender = true;
    }

    function loop(now) {
      stepTween(now);
      if (cur.playing && visible) {
        if (cfg.time) {
          if (cur.t >= 40) {
            if (now - lastTick >= HOLD) { cur.t = 0; lastTick = now; applyTime(); }
          } else if (now - lastTick >= TICK) {
            var k = Math.floor((now - lastTick) / TICK);
            lastTick += k * TICK;
            cur.t = Math.min(40, cur.t + k);
            applyTime();
          }
        } else {
          var i = stateIndex(), last = i === cfg.states.length - 1;
          if (now - lastTick >= (last ? HOLD : TICK)) {
            lastTick = now;
            selectState(cfg.states[last ? 0 : i + 1][0]);
          }
        }
      } else if (cur.playing) {
        lastTick = now;
      }
      if (needRender && visible) { renderer.render(scene, camera); needRender = false; }
      requestAnimationFrame(loop);
    }

    new ResizeObserver(resize).observe(stage);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible) needRender = true;
      }, { threshold: 0.15 }).observe(stage);
    } else visible = true;

    buildUI();
    resize();
    buildScene(0);
    setView('chase', true);
    msg.style.display = 'none';
    requestAnimationFrame(loop);
    if (!reduceMotion) play();
  }

  function init() {
    var els = document.querySelectorAll('.viewer[data-mode]');
    if (!els.length) return;
    function fail(text) { els.forEach(function (el) { var m = el.querySelector('.viewer-msg'); if (m) m.textContent = text; }); }
    if (typeof THREE === 'undefined') { fail('The 3D view needs three.js, which did not load.'); return; }
    sharedInit();
    fetch('static/data/navsim_scenes.json').then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (d) {
      els.forEach(function (el) { makeViewer(el, d); });
    }).catch(function (e) {
      fail('The scene data did not load (' + e.message + '). Open the page through a web server, not as a local file.');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
