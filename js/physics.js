/**
 * 2D Venus-Style Lotto 6/45 Physics Engine
 * Implements:
 * - Thermodynamics: Ideal Gas Law (air density) & Sutherland's Law (dynamic viscosity)
 * - Aerodynamics: Quadratic Drag Force, Magnus Lift Force, Buoyancy, Gravity
 * - Turbulence: Reynolds Number calculation, 2D Curl Vortex Eddies & Ornstein-Uhlenbeck velocity fluctuations
 * - Rigid-Body Collisions: Elastic ball-ball & ball-wall impulses with tangential spin coupling
 */

export const BALL_RADIUS_PX = 15.5;
export const PX_TO_M = 0.00125; // 1 px = 1.25 mm -> ball diameter ~38.75 mm
export const BALL_MASS_KG = 0.0027; // ~2.7 g standard lotto ball
export const DRAG_COEFF = 0.47; // sphere Cd
export const MAGNUS_COEFF = 0.25;
export const RESTITUTION = 0.86;
export const WALL_RESTITUTION = 0.82;
export const GRAVITY = 9.81; // m/s^2

export const DRUM_CENTER = { x: 320, y: 400 };
export const DRUM_RADIUS_PX = 205;
export const TUBE_HALF_WIDTH = 20;
export const TUBE_MOUTH_Y = DRUM_CENTER.y - DRUM_RADIUS_PX + 8; // ~203
export const TUBE_TOP_Y = 58;

export function getBallColor(num) {
  if (num <= 10) return { main: '#fbc400', highlight: '#fff3a1', shadow: '#b38600', text: '#1a1a1a' };
  if (num <= 20) return { main: '#69c8f2', highlight: '#c9eeff', shadow: '#1c7ea8', text: '#0b192c' };
  if (num <= 30) return { main: '#ff7272', highlight: '#ffc9c9', shadow: '#b32424', text: '#ffffff' };
  if (num <= 40) return { main: '#aaaaaa', highlight: '#e5e5e5', shadow: '#555555', text: '#111111' };
  return { main: '#b0d840', highlight: '#e6f7b2', shadow: '#678a0c', text: '#141e00' };
}

export class LottoPhysicsEngine {
  constructor() {
    this.balls = [];
    this.extractedBalls = [];

    // Thermodynamic & Aerodynamic parameters
    this.params = {
      temperatureC: 22.0,     // Ambient temperature (°C)
      pressureHpa: 1013.25,   // Atmospheric pressure (hPa)
      blowerSpeedMs: 18.5,    // Nozzle air jet speed (m/s)
      turbulenceGain: 1.0,    // Multiplier for turbulent eddies
    };

    // Live telemetry for HUD
    this.telemetry = {
      airDensity: 1.196,
      viscosity: 1.825e-5,
      reynoldsNumber: 48000,
      turbulenceIntensity: 0.041,
      avgBallSpeedMs: 0,
    };

    this.time = 0;
    this.gateOpen = false;       // Pre-drop rack trapdoor
    this.valveOpen = false;      // Top extraction tube valve
    this.blowerPower = 0;        // 0.0 to 1.0 smooth ramp
    this.suctionTimer = 0;       // Tracks how long valve has been open for current ball

    this.resetBalls();
  }

  resetBalls() {
    this.balls = [];
    this.extractedBalls = [];
    this.gateOpen = false;
    this.valveOpen = false;
    this.blowerPower = 0;
    this.suctionTimer = 0;

    // Arrange 45 balls in 5 vertical pre-drop tubes (9 balls each) above the drum
    const cols = 5;
    const rows = 9;
    const colSpacing = 38;
    const rowSpacing = 18;
    const startX = DRUM_CENTER.x - ((cols - 1) * colSpacing) / 2;
    const startY = 30;

    for (let i = 0; i < 45; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const num = i + 1;
      this.balls.push({
        num,
        x: startX + col * colSpacing,
        y: startY + row * rowSpacing,
        vx: 0, // px/s
        vy: 0,
        omega: (Math.random() - 0.5) * 4, // rad/s
        angle: Math.random() * Math.PI * 2,
        inDrum: false,
        inTube: false,
        extracted: false,
        ouX: 0, // Ornstein-Uhlenbeck turbulent velocity fluctuation (m/s)
        ouY: 0,
        colors: getBallColor(num),
      });
    }
  }

  /**
   * Compute thermodynamic properties of air:
   * - Ideal Gas Law: rho = P / (R_specific * T)
   * - Sutherland's Law: mu(T) = mu0 * (T/T0)^(3/2) * (T0 + S) / (T + S)
   */
  computeThermodynamics() {
    const T = this.params.temperatureC + 273.15; // Kelvin
    const P = this.params.pressureHpa * 100;     // Pascals
    const R_specific = 287.058;                  // J/(kg·K) for dry air

    const rho = P / (R_specific * T);

    const T0 = 291.15;
    const mu0 = 1.827e-5;
    const S = 120.0;
    const mu = mu0 * Math.pow(T / T0, 1.5) * ((T0 + S) / (T + S));

    this.telemetry.airDensity = rho;
    this.telemetry.viscosity = mu;
    return { rho, mu };
  }

  /**
   * Compute 2D aerodynamic velocity field v_air(x, y, t) in m/s
   * Combines:
   * 1. Bottom upward blower jet
   * 2. Dual counter-rotating recirculation vortices inside the drum
   * 3. Multi-scale curl-like turbulence eddies
   * 4. Top extraction tube suction when valveOpen is true
   */
  getAirVelocityMs(x, y, t) {
    if (this.blowerPower <= 0.01) {
      return { vx: 0, vy: 0 };
    }

    const dx = x - DRUM_CENTER.x;
    const dy = y - DRUM_CENTER.y;
    const r = Math.hypot(dx, dy);
    const vMax = this.params.blowerSpeedMs * this.blowerPower;

    let vx = 0;
    let vy = 0;

    // 1. Bottom central upward jet (strongest near x=0, bottom half)
    const jetWidth = 68;
    const jetProfile = Math.exp(-(dx * dx) / (2 * jetWidth * jetWidth));
    const heightFactor = Math.max(0.25, 1.0 - (DRUM_CENTER.y + DRUM_RADIUS_PX - y) / (DRUM_RADIUS_PX * 2.2));
    vy -= vMax * jetProfile * (0.65 + 0.55 * heightFactor);

    // 2. Dual toroidal-like 2D recirculation (pushes outward at top, downward along side walls, inward at bottom)
    const normR = Math.min(1, r / DRUM_RADIUS_PX);
    const swirlSign = dx >= 0 ? 1 : -1;
    // Tangential circulation pushing side balls down and back to center jet
    const sideFactor = Math.max(0, (Math.abs(dx) - 45) / (DRUM_RADIUS_PX - 45));
    vy += vMax * 0.48 * sideFactor;
    if (dy > 40) {
      // Bottom inward sweep toward nozzle
      vx -= swirlSign * vMax * 0.52 * ((dy - 40) / DRUM_RADIUS_PX);
    } else if (dy < -40) {
      // Top outward spread away from center unless sucked
      vx += swirlSign * vMax * 0.30 * ((-dy - 40) / DRUM_RADIUS_PX);
    }

    // 3. Time-varying turbulent vortex eddies (curl-like spatial waves)
    const turbScale = 0.022;
    const turbSpeed = 3.2;
    const eddyStrength = vMax * 0.28 * this.params.turbulenceGain * (0.4 + 0.6 * normR);
    vx += eddyStrength * (Math.sin(y * turbScale + t * turbSpeed) + 0.5 * Math.cos((x + y) * 0.035 - t * 4.7));
    vy += eddyStrength * (Math.cos(x * turbScale - t * turbSpeed * 1.1) + 0.5 * Math.sin((x - y) * 0.035 + t * 5.1));

    // 4. Top extraction suction when valve is open
    if (this.valveOpen) {
      const distToMouth = Math.hypot(dx, y - TUBE_MOUTH_Y);
      const suctionRange = 110 + Math.min(120, this.suctionTimer * 28);
      if (distToMouth < suctionRange) {
        const pull = (1 - distToMouth / suctionRange) * (10 + Math.min(14, this.suctionTimer * 2.5));
        const angle = Math.atan2(TUBE_MOUTH_Y - 12 - y, DRUM_CENTER.x - x);
        vx += Math.cos(angle) * pull;
        vy += Math.sin(angle) * pull;
      }
    }

    return { vx, vy };
  }

  step(dtRaw, onBallExtracted) {
    // Clamp dt to prevent physics explosion when tab is backgrounded
    const dt = Math.min(dtRaw, 0.033);
    const subSteps = 3;
    const subDt = dt / subSteps;

    const { rho, mu } = this.computeThermodynamics();
    const ballRadiusM = BALL_RADIUS_PX * PX_TO_M;
    const ballAreaM2 = Math.PI * ballRadiusM * ballRadiusM;
    const ballVolM3 = (4 / 3) * Math.PI * Math.pow(ballRadiusM, 3);
    const ballDiameterM = 2 * ballRadiusM;

    if (this.valveOpen) {
      this.suctionTimer += dt;
    } else {
      this.suctionTimer = 0;
    }

    for (let s = 0; s < subSteps; s++) {
      this.time += subDt;

      // Update each ball
      for (const b of this.balls) {
        if (b.extracted) continue;

        // Ball already captured in extraction tube -> pneumatic lift to top
        if (b.inTube) {
          b.vx = (DRUM_CENTER.x - b.x) * 14;
          b.vy = -420; // Steady upward pneumatic speed
          b.x += b.vx * subDt;
          b.y += b.vy * subDt;
          b.angle += b.omega * subDt;

          if (b.y <= TUBE_TOP_Y) {
            b.extracted = true;
            b.inTube = false;
            this.extractedBalls.push(b);
            this.valveOpen = false;
            this.suctionTimer = 0;
            if (onBallExtracted) onBallExtracted(b);
          }
          continue;
        }

        // Pre-drop rack state
        if (!b.inDrum) {
          if (!this.gateOpen) {
            continue;
          }
          // Falling through funnel into drum
          b.vy += (GRAVITY / PX_TO_M) * subDt;
          b.x += b.vx * subDt;
          b.y += b.vy * subDt;

          // Funnel guide walls
          if (b.y < DRUM_CENTER.y - DRUM_RADIUS_PX + 30) {
            const funnelHalfW = 105 - Math.max(0, (b.y - 140) * 0.45);
            const relX = b.x - DRUM_CENTER.x;
            if (Math.abs(relX) > funnelHalfW) {
              b.x = DRUM_CENTER.x + Math.sign(relX) * funnelHalfW;
              b.vx *= -0.5;
            }
          }

          const distFromCenter = Math.hypot(b.x - DRUM_CENTER.x, b.y - DRUM_CENTER.y);
          if (distFromCenter < DRUM_RADIUS_PX - BALL_RADIUS_PX - 4 && b.y > DRUM_CENTER.y - DRUM_RADIUS_PX + 20) {
            b.inDrum = true;
          }
          continue;
        }

        // Inside mixing drum: apply Aerodynamics + Thermodynamics + Turbulence
        const air = this.getAirVelocityMs(b.x, b.y, this.time);

        // Ornstein-Uhlenbeck stochastic turbulence fluctuation
        const tau = 0.14; // integral timescale (s)
        const sigmaTurb = 2.8 * this.blowerPower * this.params.turbulenceGain;
        const randX = (Math.random() * 2 - 1) * 1.732;
        const randY = (Math.random() * 2 - 1) * 1.732;
        b.ouX += (-b.ouX / tau) * subDt + sigmaTurb * Math.sqrt(2 / tau) * Math.sqrt(subDt) * randX;
        b.ouY += (-b.ouY / tau) * subDt + sigmaTurb * Math.sqrt(2 / tau) * Math.sqrt(subDt) * randY;

        const vBallXM = b.vx * PX_TO_M;
        const vBallYM = b.vy * PX_TO_M;

        const vRelX = (air.vx + b.ouX) - vBallXM;
        const vRelY = (air.vy + b.ouY) - vBallYM;
        const vRelMag = Math.hypot(vRelX, vRelY);

        // 1. Quadratic Drag Force: Fd = 0.5 * rho * Cd * A * |v_rel| * v_rel
        const dragFactor = 0.5 * rho * DRAG_COEFF * ballAreaM2 * vRelMag;
        const fDragX = dragFactor * vRelX;
        const fDragY = dragFactor * vRelY;

        // 2. Magnus Effect (Lift from spin): Fm = Cm * rho * r^3 * (omega x v_rel)
        const magnusFactor = MAGNUS_COEFF * rho * Math.pow(ballRadiusM, 3);
        const fMagnusX = magnusFactor * (-b.omega * vRelY);
        const fMagnusY = magnusFactor * (b.omega * vRelX);

        // 3. Gravity + Buoyancy: Fg = (m - rho * V) * g
        const fGravY = (BALL_MASS_KG - rho * ballVolM3) * GRAVITY;

        const axM = (fDragX + fMagnusX) / BALL_MASS_KG;
        const ayM = (fDragY + fMagnusY + fGravY) / BALL_MASS_KG;

        b.vx += (axM / PX_TO_M) * subDt;
        b.vy += (ayM / PX_TO_M) * subDt;

        // Angular damping
        b.omega *= Math.pow(0.96, subDt * 60);

        // Integrate position
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;
        b.angle += b.omega * subDt;

        // Check capture into top extraction tube if valve is open
        if (
          this.valveOpen &&
          Math.abs(b.x - DRUM_CENTER.x) < TUBE_HALF_WIDTH - 2 &&
          b.y < TUBE_MOUTH_Y + 6 &&
          b.vy < 40
        ) {
          // Ensure only 1 ball enters tube at a time
          const anyInTube = this.balls.some((other) => other.inTube);
          if (!anyInTube) {
            b.inTube = true;
            continue;
          }
        }

        // Drum circular boundary collision
        const dx = b.x - DRUM_CENTER.x;
        const dy = b.y - DRUM_CENTER.y;
        const dist = Math.hypot(dx, dy);
        const maxDist = DRUM_RADIUS_PX - BALL_RADIUS_PX;

        if (dist > maxDist && dist > 0.0001) {
          const nx = dx / dist;
          const ny = dy / dist;
          b.x = DRUM_CENTER.x + nx * maxDist;
          b.y = DRUM_CENTER.y + ny * maxDist;

          const vn = b.vx * nx + b.vy * ny;
          if (vn > 0) {
            // Normal impulse
            b.vx -= (1 + WALL_RESTITUTION) * vn * nx;
            b.vy -= (1 + WALL_RESTITUTION) * vn * ny;

            // Tangential friction -> spin coupling
            const tx = -ny;
            const ty = nx;
            const vt = b.vx * tx + b.vy * ty;
            b.omega += (vt * PX_TO_M) / ballRadiusM * 0.15;
          }
        }
      }

      // Ball-to-ball rigid body collisions
      const minDist = BALL_RADIUS_PX * 2;
      for (let i = 0; i < this.balls.length; i++) {
        const a = this.balls[i];
        if (a.extracted || a.inTube || (!a.inDrum && !this.gateOpen)) continue;

        for (let j = i + 1; j < this.balls.length; j++) {
          const b = this.balls[j];
          if (b.extracted || b.inTube || (!b.inDrum && !this.gateOpen)) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < minDist * minDist && distSq > 0.0001) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minDist - dist) * 0.5;

            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;

            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const velAlongNormal = rvx * nx + rvy * ny;

            if (velAlongNormal < 0) {
              const jImpulse = (-(1 + RESTITUTION) * velAlongNormal) * 0.5;
              a.vx -= jImpulse * nx;
              a.vy -= jImpulse * ny;
              b.vx += jImpulse * nx;
              b.vy += jImpulse * ny;

              // Tangential spin exchange
              const tx = -ny;
              const ty = nx;
              const vt = rvx * tx + rvy * ty;
              const spinTransfer = (vt * PX_TO_M) / ballRadiusM * 0.12;
              a.omega += spinTransfer;
              b.omega -= spinTransfer;
            }
          }
        }
      }
    }

    // Update live telemetry
    let speedSum = 0;
    let activeCount = 0;
    for (const b of this.balls) {
      if (b.inDrum && !b.extracted) {
        speedSum += Math.hypot(b.vx, b.vy) * PX_TO_M;
        activeCount++;
      }
    }
    const avgBallSpeed = activeCount > 0 ? speedSum / activeCount : 0;
    const charVel = Math.max(avgBallSpeed, this.params.blowerSpeedMs * this.blowerPower * 0.5);
    const Re = (rho * charVel * ballDiameterM) / mu;
    const turbI = Re > 100 ? 0.16 * Math.pow(Re, -0.125) * this.params.turbulenceGain : 0;

    this.telemetry.avgBallSpeedMs = avgBallSpeed;
    this.telemetry.reynoldsNumber = Re;
    this.telemetry.turbulenceIntensity = turbI;
  }

  render(ctx, width, height) {
    ctx.clearRect(0, 0, width, height);

    // Subtle background radial glow
    const bgGrad = ctx.createRadialGradient(
      DRUM_CENTER.x, DRUM_CENTER.y, 20,
      DRUM_CENTER.x, DRUM_CENTER.y, 300
    );
    bgGrad.addColorStop(0, 'rgba(30, 58, 138, 0.22)');
    bgGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // 1. Pre-drop rack frame
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 2;
    for (let c = 0; c < 5; c++) {
      const cx = DRUM_CENTER.x - 76 + c * 38;
      ctx.beginPath();
      ctx.moveTo(cx - 16, 16);
      ctx.lineTo(cx - 16, 188);
      ctx.moveTo(cx + 16, 16);
      ctx.lineTo(cx + 16, 188);
      ctx.stroke();
    }
    // Trapdoor bar
    if (!this.gateOpen) {
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(DRUM_CENTER.x - 98, 192);
      ctx.lineTo(DRUM_CENTER.x + 98, 192);
      ctx.stroke();
    }
    ctx.restore();

    // 2. Top Extraction Tube
    ctx.save();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.rect(DRUM_CENTER.x - TUBE_HALF_WIDTH, TUBE_TOP_Y - 18, TUBE_HALF_WIDTH * 2, TUBE_MOUTH_Y - TUBE_TOP_Y + 24);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 3. Air Streamlines visualization inside drum when blower is active
    if (this.blowerPower > 0.05) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(DRUM_CENTER.x, DRUM_CENTER.y, DRUM_RADIUS_PX - 2, 0, Math.PI * 2);
      ctx.clip();

      const streamCount = 14;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < streamCount; i++) {
        const phase = (this.time * 2.2 + i * 0.45) % 1;
        const xOffset = ((i - streamCount / 2) / (streamCount / 2)) * 90;
        const startY = DRUM_CENTER.y + DRUM_RADIUS_PX - phase * DRUM_RADIUS_PX * 1.9;
        const xPos = DRUM_CENTER.x + xOffset * (1 + (1 - phase) * 0.25) + Math.sin(this.time * 6 + i) * 14;
        ctx.strokeStyle = `rgba(56, 189, 248, ${0.22 * this.blowerPower * (1 - Math.abs(phase - 0.5) * 1.6)})`;
        ctx.beginPath();
        ctx.moveTo(xPos, startY + 22);
        ctx.lineTo(xPos, startY - 12);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Mixing Drum Outer Glass & Rim
    ctx.save();
    ctx.beginPath();
    ctx.arc(DRUM_CENTER.x, DRUM_CENTER.y, DRUM_RADIUS_PX, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    // Inner specular highlight
    ctx.beginPath();
    ctx.arc(DRUM_CENTER.x, DRUM_CENTER.y, DRUM_RADIUS_PX - 6, Math.PI * 1.1, Math.PI * 1.45);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    // 5. Bottom Air Blower Nozzle
    ctx.save();
    ctx.fillStyle = this.blowerPower > 0.1 ? '#0ea5e9' : '#475569';
    ctx.beginPath();
    ctx.moveTo(DRUM_CENTER.x - 42, DRUM_CENTER.y + DRUM_RADIUS_PX + 24);
    ctx.lineTo(DRUM_CENTER.x - 28, DRUM_CENTER.y + DRUM_RADIUS_PX - 4);
    ctx.lineTo(DRUM_CENTER.x + 28, DRUM_CENTER.y + DRUM_RADIUS_PX - 4);
    ctx.lineTo(DRUM_CENTER.x + 42, DRUM_CENTER.y + DRUM_RADIUS_PX + 24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 6. Top Extraction Valve indicator
    ctx.save();
    ctx.strokeStyle = this.valveOpen ? '#22c55e' : '#ef4444';
    ctx.lineWidth = 4;
    if (!this.valveOpen) {
      ctx.beginPath();
      ctx.moveTo(DRUM_CENTER.x - TUBE_HALF_WIDTH, TUBE_MOUTH_Y);
      ctx.lineTo(DRUM_CENTER.x + TUBE_HALF_WIDTH, TUBE_MOUTH_Y);
      ctx.stroke();
    } else {
      // Open suction glow
      ctx.fillStyle = 'rgba(34, 197, 94, 0.25)';
      ctx.beginPath();
      ctx.arc(DRUM_CENTER.x, TUBE_MOUTH_Y, 26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 7. Render all non-extracted balls
    for (const b of this.balls) {
      if (b.extracted) continue;
      this.drawBall(ctx, b);
    }
  }

  drawBall(ctx, b) {
    ctx.save();
    ctx.translate(b.x, b.y);

    // Spherical shading
    const grad = ctx.createRadialGradient(-4, -4, 2, 0, 0, BALL_RADIUS_PX);
    grad.addColorStop(0, b.colors.highlight);
    grad.addColorStop(0.55, b.colors.main);
    grad.addColorStop(1, b.colors.shadow);

    ctx.beginPath();
    ctx.arc(0, 0, BALL_RADIUS_PX, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.stroke();

    // White number circle rotating slightly with ball angle
    ctx.rotate(b.angle);
    ctx.beginPath();
    ctx.arc(0, 0, BALL_RADIUS_PX * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fill();

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(b.num), 0, 0.5);

    ctx.restore();
  }
}
