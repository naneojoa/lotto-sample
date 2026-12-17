/**
 * 3D Venus-Style Lotto 6/45 Physics Approximation Engine (Pure SI Units: m, kg, s, K, Pa)
 *
 * Implemented Models:
 * 1. Geometry (+10% ball ratio): r = 0.0213 m (D = 42.6 mm), R_drum = 0.256 m (D = 512 mm),
 *    45-ball solid volume fraction = 45*(r/R)^3 ≈ 2.60% (realistic Venus lower-bowl fill).
 *    Pre-drop 5x3x3 3D rack with 0.048 m spacing (> 2*r = 0.0426 m -> zero initial overlap).
 * 2. Thermodynamics: Ideal gas density rho = P/(Ra*T), Sutherland viscosity (NASA constants:
 *    T0=273.15K, mu0=1.716e-5 Pa*s, S=111K), kinematic viscosity nu = mu/rho.
 * 3. Low-Mach Check: Speed of sound a = sqrt(gamma*Ra*T), local Ma = |u_max|/a (< 0.3 incompressible).
 * 4. 3D Aerodynamics: Schiller-Naumann sphere drag Cd(Re_p) on 3D relative velocity w = u_air - v_ball,
 *    3D Magnus lift approximation ~ Cm * rho * r^3 * (omega x w), buoyancy-corrected gravity (m - rho*V)*g.
 * 5. 3D Turbulence: Exact Gaussian Ornstein-Uhlenbeck velocity fluctuation (Box-Muller N(0,1))
 *    in (x, y, z) + 3D axisymmetric toroidal swirl + azimuthal circulation.
 * 6. 3D Rigid-Body Collisions: Sphere-sphere & sphere-drum elastic impulses with 3D tangential spin coupling.
 *
 * Deferred / Uncalibrated:
 * - Full 3D Navier-Stokes CFD, orifice Cq(t), duct Darcy friction, and hardware-measured Cm/restitution.
 */

export const BALL_RADIUS_M = 0.0213;    // +10% vs previous 0.019375 m (D = 42.6 mm)
export const BALL_MASS_KG = 0.0027;     // Model assumption (~2.7 g)
export const DRUM_RADIUS_M = 0.256;     // D = 512 mm -> 45-ball volume fraction ≈ 2.60%
export const TUBE_RADIUS_M = 0.028;     // Inner diameter 56 mm (> 42.6 mm ball)
export const TUBE_IDLE_Y = DRUM_RADIUS_M - 0.004;   // 0.252 m (top standby position)
export const TUBE_CAPTURE_Y = 0.155;                // 0.155 m (lowered capture position)
export const TUBE_MOUTH_Y = TUBE_CAPTURE_Y;
export const TUBE_TOP_Y = 0.47;         // Top of extraction tube (m)
export const RACK_SPACING_M = 0.048;    // > 2 * BALL_RADIUS_M (0.0426 m) -> zero overlap

export const MAGNUS_COEFF = 0.25;       // Uncalibrated approximation
export const RESTITUTION = 0.86;
export const WALL_RESTITUTION = 0.82;
export const GRAVITY = 9.81;            // m/s^2 (+y is up, gravity acts in -y)
export const GAMMA_AIR = 1.4;
export const R_AIR = 287.05;            // J/(kg*K)

export function getBallColor(num) {
  if (num <= 10) return { main: '#fbc400', highlight: '#fff3a1', shadow: '#b38600', text: '#1a1a1a' };
  if (num <= 20) return { main: '#69c8f2', highlight: '#c9eeff', shadow: '#1c7ea8', text: '#0b192c' };
  if (num <= 30) return { main: '#ff7272', highlight: '#ffc9c9', shadow: '#b32424', text: '#ffffff' };
  if (num <= 40) return { main: '#aaaaaa', highlight: '#e5e5e5', shadow: '#555555', text: '#111111' };
  return { main: '#b0d840', highlight: '#e6f7b2', shadow: '#678a0c', text: '#141e00' };
}

export function sphereDragCoeff(reP) {
  if (reP <= 1e-4) return 0;
  return (24 / reP) * (1 + 0.15 * Math.pow(reP, 0.687)) + 0.42 / (1 + 42500 * Math.pow(reP, -1.16));
}

function gaussianRandom(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export class LottoPhysicsEngine {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.balls = [];
    this.extractedBalls = [];

    this.params = {
      temperatureC: 22.0,     // °C
      pressureHpa: 1013.25,   // hPa
      blowerSpeedMs: 19.5,    // m/s (calibrated baseline)
      turbulenceGain: 1.3,    // OU sigma multiplier (calibrated baseline)
    };

    this.telemetry = {
      airDensity: 1.196,
      dynamicViscosity: 1.823e-5,   // mu (Pa*s)
      kinematicViscosity: 1.524e-5, // nu = mu/rho (m^2/s)
      speedOfSound: 344.4,
      machNumber: 0,
      reynoldsNumber: 0,
      turbulenceIntensity3D: 0,     // 3D RMS fluctuation / U_ref
      avgBallSpeedMs: 0,
      volumeFractionPct: (45 * Math.pow(BALL_RADIUS_M / DRUM_RADIUS_M, 3)) * 100,
    };

    this.time = 0;
    this.gateOpen = false;
    this.valveOpen = false;
    this.tubeState = 'IDLE'; // 'IDLE' | 'LOWERING' | 'SUCTION' | 'CAPTURED_TRAVEL' | 'RAISING'
    this.tubeMouthY = TUBE_IDLE_Y;
    this.blowerPower = 0;
    this.suctionTimer = 0;

    this.resetBalls();
  }

  resetBalls() {
    this.balls = [];
    this.extractedBalls = [];
    this.gateOpen = false;
    this.valveOpen = false;
    this.tubeState = 'IDLE';
    this.tubeMouthY = TUBE_IDLE_Y;
    this.blowerPower = 0;
    this.suctionTimer = 0;

    // 5 (X) x 3 (Z) x 3 (Y) = 45 balls in a non-overlapping 3D pre-drop rack above drum
    const colsX = 5;
    const colsZ = 3;
    const startX = -((colsX - 1) * RACK_SPACING_M) / 2;
    const startZ = -((colsZ - 1) * RACK_SPACING_M) / 2;
    const startY = DRUM_RADIUS_M + 0.045;

    for (let i = 0; i < 45; i++) {
      const ix = i % colsX;
      const iz = Math.floor(i / colsX) % colsZ;
      const iy = Math.floor(i / (colsX * colsZ));
      const num = i + 1;

      this.balls.push({
        num,
        x: startX + ix * RACK_SPACING_M,
        y: startY + iy * RACK_SPACING_M,
        z: startZ + iz * RACK_SPACING_M,
        vx: 0,
        vy: 0,
        vz: 0,
        wx: (this.rng() - 0.5) * 4,
        wy: (this.rng() - 0.5) * 4,
        wz: (this.rng() - 0.5) * 4,
        inDrum: false,
        inTube: false,
        extracted: false,
        ouVelX: 0,
        ouVelY: 0,
        ouVelZ: 0,
        colors: getBallColor(num),
      });
    }
  }

  computeThermodynamics() {
    const T = this.params.temperatureC + 273.15;
    const P = this.params.pressureHpa * 100;
    const rho = P / (R_AIR * T);

    // NASA Sutherland's Law constants for air
    const T0 = 273.15;
    const mu0 = 1.716e-5;
    const S = 111.0;
    const mu = mu0 * Math.pow(T / T0, 1.5) * ((T0 + S) / (T + S));
    const nu = mu / rho;
    const speedOfSound = Math.sqrt(GAMMA_AIR * R_AIR * T);

    this.telemetry.airDensity = rho;
    this.telemetry.dynamicViscosity = mu;
    this.telemetry.kinematicViscosity = nu;
    this.telemetry.speedOfSound = speedOfSound;
    return { rho, mu, nu, speedOfSound };
  }

  /**
   * 3D Axisymmetric Toroidal + Azimuthal Swirl Air Velocity Field (m/s)
   * +y is upward, -y is downward toward bottom blower nozzle.
   */
  getAirVelocityMs(x, y, z, t) {
    if (this.blowerPower <= 0.01) {
      return { vx: 0, vy: 0, vz: 0 };
    }

    const rHoriz = Math.hypot(x, z);
    const vMax = this.params.blowerSpeedMs * this.blowerPower;

    // 1. Central upward blower jet from bottom (y = -DRUM_RADIUS_M) - punches balls to top dome
    const jetWidth = 0.095;
    const jetProfile = Math.exp(-(rHoriz * rHoriz) / (2 * jetWidth * jetWidth));
    const heightNorm = (y + DRUM_RADIUS_M) / (2 * DRUM_RADIUS_M);
    let vy = vMax * jetProfile * (1.75 - 0.55 * heightNorm);

    // 2. Strong toroidal recirculation: balls drop along outer wall back to bottom nozzle
    const radialNorm = Math.min(1, rHoriz / DRUM_RADIUS_M);
    const outerFactor = Math.max(0, (rHoriz - 0.085) / (DRUM_RADIUS_M - 0.085));
    vy -= vMax * 0.58 * outerFactor;

    let vr = 0;
    if (y < -0.03) {
      vr = -vMax * 0.65 * ((-y - 0.03) / DRUM_RADIUS_M);
    } else if (y > 0.05 && (!this.valveOpen || y < 0.14)) {
      vr = vMax * 0.42 * ((y - 0.05) / DRUM_RADIUS_M);
    }

    let vx = 0;
    let vz = 0;
    if (rHoriz > 1e-5) {
      const rx = x / rHoriz;
      const rz = z / rHoriz;
      const swirlDamp = this.valveOpen && y > 0.06 ? 0.15 : 1.0;
      const swirl = vMax * 0.16 * (0.3 + 0.7 * radialNorm) * swirlDamp;
      vx = vr * rx - swirl * rz;
      vz = vr * rz + swirl * rx;
    }

    // 3. Time-varying 3D eddy perturbation (stronger vertical mixing)
    const eddy = vMax * 0.30 * this.params.turbulenceGain;
    vx += eddy * Math.sin(y * 16 + t * 3.4);
    vz += eddy * Math.cos(x * 16 - t * 3.9);
    vy += eddy * 1.15 * Math.sin((x + z) * 14 + t * 4.5);

    // 4. Top extraction tube suction only when tube has lowered into SUCTION state
    if (this.tubeState === 'SUCTION') {
      const dx = -x;
      const dy = this.tubeMouthY + 0.02 - y;
      const dz = -z;
      const dist = Math.hypot(dx, dy, dz);
      const suctionRange = 0.30 + Math.min(0.22, this.suctionTimer * 0.05);
      if (dist < suctionRange && dist > 1e-5) {
        const pull = (1 - dist / suctionRange) * (24 + Math.min(24, this.suctionTimer * 5.0));
        vx += (dx / dist) * pull;
        vy += (dy / dist) * pull;
        vz += (dz / dist) * pull;
      }
    }

    return { vx, vy, vz };
  }

  step(dt, onBallExtracted) {
    const { rho, mu, speedOfSound } = this.computeThermodynamics();
    const ballArea = Math.PI * BALL_RADIUS_M * BALL_RADIUS_M;
    const ballVol = (4 / 3) * Math.PI * Math.pow(BALL_RADIUS_M, 3);
    const ballDiameter = 2 * BALL_RADIUS_M;

    // Update retractable extraction tube state machine:
    // IDLE -> LOWERING -> SUCTION -> CAPTURED_TRAVEL / RAISING -> IDLE
    const tubeSpeed = 0.24; // m/s smooth interpolation
    if (this.valveOpen && this.tubeState === 'IDLE') {
      this.tubeState = 'LOWERING';
    }
    if (this.tubeState === 'LOWERING') {
      this.tubeMouthY = Math.max(TUBE_CAPTURE_Y, this.tubeMouthY - tubeSpeed * dt);
      if (this.tubeMouthY <= TUBE_CAPTURE_Y + 1e-4) {
        this.tubeMouthY = TUBE_CAPTURE_Y;
        this.tubeState = 'SUCTION';
        this.suctionTimer = 0;
      }
    } else if (this.tubeState === 'SUCTION') {
      this.suctionTimer += dt;
    } else if (this.tubeState === 'CAPTURED_TRAVEL' || this.tubeState === 'RAISING') {
      this.tubeMouthY = Math.min(TUBE_IDLE_Y, this.tubeMouthY + tubeSpeed * dt);
      const anyInTube = this.balls.some((other) => other.inTube);
      if (!anyInTube && this.tubeMouthY >= TUBE_IDLE_Y - 1e-4) {
        this.tubeMouthY = TUBE_IDLE_Y;
        this.tubeState = 'IDLE';
      } else if (!anyInTube && this.tubeState === 'CAPTURED_TRAVEL') {
        this.tubeState = 'RAISING';
      }
    } else {
      this.suctionTimer = 0;
    }

    this.time += dt;
    let maxAirSpeed = 0;
    let ouEnergySum = 0;
    let activeCount = 0;

    for (const b of this.balls) {
      if (b.extracted) continue;

      // Captured in top extraction tube -> disable free physics & accelerate along centerline (+y)
      if (b.inTube) {
        b.vx = -b.x * 16;
        b.vz = -b.z * 16;
        b.vy = Math.min(1.45, Math.max(0.42, b.vy + 2.8 * dt));
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;

        if (b.y >= TUBE_TOP_Y) {
          b.extracted = true;
          b.inTube = false;
          this.extractedBalls.push(b);
          this.suctionTimer = 0;
          if (onBallExtracted) onBallExtracted(b);
        }
        continue;
      }

      // Pre-drop rack
      if (!b.inDrum) {
        if (!this.gateOpen) continue;
        b.vy -= GRAVITY * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;

        // Funnel guide into top opening
        if (b.y > DRUM_RADIUS_M - 0.03) {
          const rHoriz = Math.hypot(b.x, b.z);
          const maxR = Math.max(0.055, 0.14 - (b.y - DRUM_RADIUS_M) * 0.45);
          if (rHoriz > maxR && rHoriz > 1e-5) {
            const nx = b.x / rHoriz;
            const nz = b.z / rHoriz;
            b.x = nx * maxR;
            b.z = nz * maxR;
            b.vx *= -0.4;
            b.vz *= -0.4;
          }
        }

        const dist = Math.hypot(b.x, b.y, b.z);
        if (dist < DRUM_RADIUS_M - BALL_RADIUS_M - 0.005 && b.y < DRUM_RADIUS_M - 0.025) {
          b.inDrum = true;
        }
        continue;
      }

      // Inside 3D mixing drum
      const air = this.getAirVelocityMs(b.x, b.y, b.z, this.time);

      // Exact 3D Gaussian Ornstein-Uhlenbeck turbulence discretization
      const tau = 0.14;
      const sigmaTurb = 2.6 * this.blowerPower * this.params.turbulenceGain;
      const decay = Math.exp(-dt / tau);
      const ouStd = sigmaTurb * Math.sqrt(1 - Math.exp((-2 * dt) / tau));
      b.ouVelX = decay * b.ouVelX + ouStd * gaussianRandom(this.rng);
      b.ouVelY = decay * b.ouVelY + ouStd * gaussianRandom(this.rng);
      b.ouVelZ = decay * b.ouVelZ + ouStd * gaussianRandom(this.rng);

      const ux = air.vx + b.ouVelX;
      const uy = air.vy + b.ouVelY;
      const uz = air.vz + b.ouVelZ;
      maxAirSpeed = Math.max(maxAirSpeed, Math.hypot(ux, uy, uz));
      ouEnergySum += b.ouVelX * b.ouVelX + b.ouVelY * b.ouVelY + b.ouVelZ * b.ouVelZ;
      activeCount++;

      const wx = ux - b.vx;
      const wy = uy - b.vy;
      const wz = uz - b.vz;
      const wMag = Math.hypot(wx, wy, wz);

      // 1. Schiller-Naumann Sphere Drag
      const reP = (rho * wMag * ballDiameter) / mu;
      const cd = sphereDragCoeff(reP);
      const dragFactor = wMag > 1e-6 ? 0.5 * rho * cd * ballArea * wMag : 0;
      const fDragX = dragFactor * wx;
      const fDragY = dragFactor * wy;
      const fDragZ = dragFactor * wz;

      // 2. 3D Magnus Lift ~ Cm * rho * r^3 * (omega x w)
      const magnusFactor = MAGNUS_COEFF * rho * Math.pow(BALL_RADIUS_M, 3);
      const fMagX = magnusFactor * (b.wy * wz - b.wz * wy);
      const fMagY = magnusFactor * (b.wz * wx - b.wx * wz);
      const fMagZ = magnusFactor * (b.wx * wy - b.wy * wx);

      // 3. Buoyancy-corrected Gravity (-y)
      const fGravY = -(BALL_MASS_KG - rho * ballVol) * GRAVITY;

      b.vx += ((fDragX + fMagX) / BALL_MASS_KG) * dt;
      b.vy += ((fDragY + fMagY + fGravY) / BALL_MASS_KG) * dt;
      b.vz += ((fDragZ + fMagZ) / BALL_MASS_KG) * dt;

      const spinDecay = Math.exp(-2.4 * dt);
      b.wx *= spinDecay;
      b.wy *= spinDecay;
      b.wz *= spinDecay;

      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;

      // Capture into lowered extraction tube mouth during SUCTION
      const rHoriz = Math.hypot(b.x, b.z);
      if (
        this.tubeState === 'SUCTION' &&
        rHoriz < TUBE_RADIUS_M &&
        Math.abs(b.y - this.tubeMouthY) < 0.028 &&
        b.vy > -0.35
      ) {
        const anyInTube = this.balls.some((other) => other.inTube);
        if (!anyInTube) {
          b.inTube = true;
          b.vy = 0.42;
          this.valveOpen = false;
          this.tubeState = 'CAPTURED_TRAVEL';
          this.suctionTimer = 0;
          continue;
        }
      }

      // 3D Spherical drum wall collision
      const dist = Math.hypot(b.x, b.y, b.z);
      const maxDist = DRUM_RADIUS_M - BALL_RADIUS_M;
      if (dist > maxDist && dist > 1e-6) {
        const nx = b.x / dist;
        const ny = b.y / dist;
        const nz = b.z / dist;
        b.x = nx * maxDist;
        b.y = ny * maxDist;
        b.z = nz * maxDist;

        const vn = b.vx * nx + b.vy * ny + b.vz * nz;
        if (vn > 0) {
          b.vx -= (1 + WALL_RESTITUTION) * vn * nx;
          b.vy -= (1 + WALL_RESTITUTION) * vn * ny;
          b.vz -= (1 + WALL_RESTITUTION) * vn * nz;

          // Tangential velocity -> 3D spin coupling (n x v_t / r)
          const vtx = b.vx - vn * nx;
          const vty = b.vy - vn * ny;
          const vtz = b.vz - vn * nz;
          b.wx += ((ny * vtz - nz * vty) / BALL_RADIUS_M) * 0.1;
          b.wy += ((nz * vtx - nx * vtz) / BALL_RADIUS_M) * 0.1;
          b.wz += ((nx * vty - ny * vtx) / BALL_RADIUS_M) * 0.1;
        }
      }
    }

    // 3D Sphere-to-sphere rigid body collisions
    const minDist = BALL_RADIUS_M * 2;
    const minDistSq = minDist * minDist;
    for (let i = 0; i < this.balls.length; i++) {
      const a = this.balls[i];
      if (a.extracted || a.inTube || (!a.inDrum && !this.gateOpen)) continue;

      for (let j = i + 1; j < this.balls.length; j++) {
        const b = this.balls[j];
        if (b.extracted || b.inTube || (!b.inDrum && !this.gateOpen)) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq < minDistSq && distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          const overlap = (minDist - dist) * 0.5;

          a.x -= nx * overlap;
          a.y -= ny * overlap;
          a.z -= nz * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          b.z += nz * overlap;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const rvz = b.vz - a.vz;
          const vn = rvx * nx + rvy * ny + rvz * nz;

          if (vn < 0) {
            const jImp = -0.5 * (1 + RESTITUTION) * vn;
            a.vx -= jImp * nx;
            a.vy -= jImp * ny;
            a.vz -= jImp * nz;
            b.vx += jImp * nx;
            b.vy += jImp * ny;
            b.vz += jImp * nz;
          }
        }
      }
    }

    // Update telemetry
    let speedSum = 0;
    for (const b of this.balls) {
      if (b.inDrum && !b.extracted) {
        speedSum += Math.hypot(b.vx, b.vy, b.vz);
      }
    }
    const avgBallSpeed = activeCount > 0 ? speedSum / activeCount : 0;
    const uRef = Math.max(avgBallSpeed, this.params.blowerSpeedMs * this.blowerPower * 0.5);
    const Re = (rho * uRef * ballDiameter) / mu;
    const ouRms3D = activeCount > 0 ? Math.sqrt(ouEnergySum / (3 * activeCount)) : 0;
    const turbI3D = uRef > 0.05 ? ouRms3D / uRef : 0;

    this.telemetry.avgBallSpeedMs = avgBallSpeed;
    this.telemetry.reynoldsNumber = Re;
    this.telemetry.machNumber = maxAirSpeed / speedOfSound;
    this.telemetry.turbulenceIntensity3D = turbI3D;
  }
}
