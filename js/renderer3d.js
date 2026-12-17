import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BALL_RADIUS_M,
  DRUM_RADIUS_M,
  TUBE_RADIUS_M,
  TUBE_SOCKET_R,
  TUBE_TOP_Y,
  getBallColor,
} from './physics.js';

function createBallTexture(num) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const colors = getBallColor(num);

  // Base gradient fill
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, colors.highlight);
  grad.addColorStop(0.5, colors.main);
  grad.addColorStop(1, colors.shadow);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw two opposite white number badges (u = 0.25 and u = 0.75)
  for (const cx of [64, 192]) {
    ctx.beginPath();
    ctx.arc(cx, 64, 28, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), cx, 66);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Lotto3DRenderer {
  constructor(container) {
    this.container = container;
    const width = container.clientWidth || 640;
    const height = container.clientHeight || 630;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070b14');

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 10);
    this.camera.position.set(0, 0.14, 0.96);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(0, 0.08, 0);
    this.controls.minDistance = 0.52;
    this.controls.maxDistance = 1.6;

    this.setupLights();
    this.setupMachineGeometry();
    this.setupAirParticles();
    this.ballMeshes = new Map();

    this.handleResize = () => {
      const w = this.container.clientWidth || 640;
      const h = this.container.clientHeight || 630;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this.handleResize);
  }

  setupLights() {
    const ambient = new THREE.AmbientLight('#cbd5e1', 0.85);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight('#ffffff', 1.6);
    keyLight.position.set(0.7, 1.2, 1.0);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 0.9);
    rimLight.position.set(-0.9, 0.2, -0.8);
    this.scene.add(rimLight);

    const bottomGlow = new THREE.PointLight('#0ea5e9', 0.6, 1.2);
    bottomGlow.position.set(0, -DRUM_RADIUS_M - 0.04, 0);
    this.scene.add(bottomGlow);
    this.bottomGlow = bottomGlow;
  }

  setupMachineGeometry() {
    // 1. Transparent Acrylic Mixing Sphere
    const drumGeo = new THREE.SphereGeometry(DRUM_RADIUS_M, 48, 36);
    const drumMat = new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0.14,
      roughness: 0.08,
      metalness: 0.05,
      transmission: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const drumMesh = new THREE.Mesh(drumGeo, drumMat);
    this.scene.add(drumMesh);

    // Structural equatorial & meridian acrylic rings
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#64748b',
      roughness: 0.35,
      metalness: 0.7,
    });
    const eqRing = new THREE.Mesh(new THREE.TorusGeometry(DRUM_RADIUS_M + 0.002, 0.003, 12, 64), ringMat);
    eqRing.rotation.x = Math.PI / 2;
    this.scene.add(eqRing);

    const vertRing = new THREE.Mesh(new THREE.TorusGeometry(DRUM_RADIUS_M + 0.002, 0.0025, 12, 64), ringMat);
    this.scene.add(vertRing);

    // 2. Swingable Top Extraction Tube (pivots around drum center 0 -> -55 deg)
    this.swingPivot = new THREE.Group();
    this.scene.add(this.swingPivot);

    this.tubeHeight = TUBE_TOP_Y - TUBE_SOCKET_R + 0.04;
    const tubeGeo = new THREE.CylinderGeometry(TUBE_RADIUS_M, TUBE_RADIUS_M, this.tubeHeight, 24, 1, true);
    const tubeMat = new THREE.MeshPhysicalMaterial({
      color: '#e2e8f0',
      transparent: true,
      opacity: 0.22,
      roughness: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    this.tubeMesh.position.set(0, TUBE_SOCKET_R + this.tubeHeight / 2 - 0.01, 0);
    this.swingPivot.add(this.tubeMesh);

    // Valve indicator ring at tube socket tip
    this.valveMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#ef4444',
      emissiveIntensity: 0.6,
    });
    this.valveRing = new THREE.Mesh(new THREE.TorusGeometry(TUBE_RADIUS_M + 0.003, 0.004, 10, 32), this.valveMat);
    this.valveRing.rotation.x = Math.PI / 2;
    this.valveRing.position.set(0, TUBE_SOCKET_R, 0);
    this.swingPivot.add(this.valveRing);

    // External sloped display rail on the right side for ON_RAIL balls (1~6 + bonus)
    const railMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.6, roughness: 0.35 });
    const railMesh = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.008, 0.036), railMat);
    railMesh.position.set(0.39, -0.075, 0.02);
    railMesh.rotation.z = -0.25;
    this.scene.add(railMesh);

    // 3. Bottom Air Blower Nozzle
    const nozzleGeo = new THREE.CylinderGeometry(0.036, 0.056, 0.055, 24);
    this.nozzleMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      emissive: '#0284c7',
      emissiveIntensity: 0.1,
      metalness: 0.6,
      roughness: 0.3,
    });
    const nozzle = new THREE.Mesh(nozzleGeo, this.nozzleMat);
    nozzle.position.set(0, -DRUM_RADIUS_M - 0.025, 0);
    this.scene.add(nozzle);

    // Base pedestal ring
    const baseMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 0.03, 32),
      new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.5, roughness: 0.5 })
    );
    baseMesh.position.set(0, -DRUM_RADIUS_M - 0.068, 0);
    this.scene.add(baseMesh);

    // 4. Pre-drop Rack Frame
    const rackMat = new THREE.LineBasicMaterial({ color: '#475569', transparent: true, opacity: 0.6 });
    const rackBox = new THREE.BoxGeometry(0.24, 0.15, 0.15);
    const rackEdges = new THREE.EdgesGeometry(rackBox);
    const rackLines = new THREE.LineSegments(rackEdges, rackMat);
    rackLines.position.set(0, DRUM_RADIUS_M + 0.095, 0);
    this.scene.add(rackLines);

    // Trapdoor indicator
    this.gateMat = new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.45 });
    this.gateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.004, 0.14), this.gateMat);
    this.gateMesh.position.set(0, DRUM_RADIUS_M + 0.02, 0);
    this.scene.add(this.gateMesh);
  }

  setupAirParticles() {
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * (DRUM_RADIUS_M * 0.75);
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = (Math.random() * 2 - 1) * DRUM_RADIUS_M * 0.8;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.airMat = new THREE.PointsMaterial({
      color: '#38bdf8',
      size: 0.008,
      transparent: true,
      opacity: 0,
    });
    this.airPoints = new THREE.Points(geo, this.airMat);
    this.scene.add(this.airPoints);
  }

  ensureBallMeshes(balls) {
    if (this.ballMeshes.size === balls.length) return;
    const sphereGeo = new THREE.SphereGeometry(BALL_RADIUS_M, 24, 20);
    for (const b of balls) {
      if (this.ballMeshes.has(b.num)) continue;
      const mat = new THREE.MeshStandardMaterial({
        map: createBallTexture(b.num),
        roughness: 0.22,
        metalness: 0.08,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      this.scene.add(mesh);
      this.ballMeshes.set(b.num, mesh);
    }
  }

  render(physics, dtVisual = 1 / 60) {
    this.ensureBallMeshes(physics.balls);

    // Update swing-tube angle, valve indicator color, gate, nozzle, and airflow
    this.gateMesh.visible = !physics.gateOpen;
    this.swingPivot.rotation.z = physics.tubeAngleRad;

    if (physics.tubeState === 'SEEKING') {
      this.valveMat.color.set('#22c55e');
      this.valveMat.emissive.set('#22c55e');
    } else if (physics.tubeState === 'HOLDING' || physics.tubeState === 'SWINGING_OUT' || physics.tubeState === 'EJECTING' || physics.tubeState === 'RETURNING') {
      this.valveMat.color.set('#f59e0b');
      this.valveMat.emissive.set('#f59e0b');
    } else {
      this.valveMat.color.set('#ef4444');
      this.valveMat.emissive.set('#ef4444');
    }

    this.nozzleMat.emissiveIntensity = 0.1 + physics.blowerPower * 1.4;
    this.bottomGlow.intensity = 0.2 + physics.blowerPower * 1.2;
    this.airMat.opacity = physics.blowerPower * 0.45;

    if (physics.blowerPower > 0.05) {
      const pos = this.airPoints.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + dtVisual * (0.6 + physics.blowerPower * 0.9);
        if (y > DRUM_RADIUS_M * 0.85) y = -DRUM_RADIUS_M * 0.85;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
      this.airPoints.rotation.y += dtVisual * 1.5 * physics.blowerPower;
    }

    // Update 45 ball meshes (keep CAPTURED & ON_RAIL balls visible!)
    for (const b of physics.balls) {
      const mesh = this.ballMeshes.get(b.num);
      if (!mesh) continue;
      mesh.visible = true;
      mesh.position.set(b.x, b.y, b.z);
      if (b.status === 'IN_CHAMBER' || b.status === 'PRE_DROP') {
        mesh.rotation.x += b.wx * dtVisual;
        mesh.rotation.y += b.wy * dtVisual;
        mesh.rotation.z += b.wz * dtVisual;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
