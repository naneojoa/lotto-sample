/**
 * Broadcast-paced Lotto 6/45 Draw State Machine
 * Uses a fixed-timestep accumulator (FIXED_DT = 1/120 s) so state transitions and
 * physics simulation advance in exact lockstep at 1x, 2x, and 5x speed multipliers.
 */

export const FIXED_DT = 1 / 120;
const MAX_STEPS_PER_FRAME = 24;

export const DRAW_PHASES = {
  IDLE: 'IDLE',
  DROPPING: 'DROPPING',
  MIXING: 'MIXING',
  DRAWING: 'DRAWING',
  COMPLETED: 'COMPLETED',
};

export const PHASE_LABELS = {
  IDLE: '추첨 대기 (공 정렬 완료)',
  DROPPING: '1단계: 추첨볼 투입 중 (45개)',
  MIXING: '2단계: 에어 믹스 난류 교반 중',
  DRAWING: '3단계: 당첨 번호 순차 추첨 중',
  COMPLETED: '추첨 완료',
};

export class DrawStateMachine {
  constructor(physics, audio, callbacks = {}) {
    this.physics = physics;
    this.audio = audio;
    this.callbacks = callbacks;

    this.phase = DRAW_PHASES.IDLE;
    this.phaseTimer = 0;
    this.simElapsed = 0;
    this.accumulator = 0;
    this.speedMultiplier = 1;

    this.mainNumbers = [];
    this.bonusNumber = null;
    this.waitingNextDraw = false;
    this.betweenDrawTimer = 0;
  }

  start() {
    if (this.phase !== DRAW_PHASES.IDLE && this.phase !== DRAW_PHASES.COMPLETED) return;

    this.audio?.init();
    this.physics.resetBalls();
    this.mainNumbers = [];
    this.bonusNumber = null;
    this.waitingNextDraw = false;
    this.betweenDrawTimer = 0;
    this.accumulator = 0;
    this.simElapsed = 0;

    this.phase = DRAW_PHASES.DROPPING;
    this.phaseTimer = 0;
    this.physics.gateOpen = true;
    this.physics.blowerPower = 0.15;
    this.notifyState();
  }

  reset() {
    this.physics.resetBalls();
    this.mainNumbers = [];
    this.bonusNumber = null;
    this.waitingNextDraw = false;
    this.betweenDrawTimer = 0;
    this.accumulator = 0;
    this.simElapsed = 0;
    this.phase = DRAW_PHASES.IDLE;
    this.phaseTimer = 0;
    this.audio?.setBlowerLevel(0);
    this.notifyState();
  }

  setSpeed(mult) {
    this.speedMultiplier = mult;
  }

  update(dtRaw) {
    const clampedRealDt = Math.min(Math.max(dtRaw, 0), 0.05);
    this.accumulator += clampedRealDt * this.speedMultiplier;

    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps >= MAX_STEPS_PER_FRAME) {
      this.accumulator = 0;
    }

    this.audio?.setBlowerLevel(this.physics.blowerPower);
  }

  stepFixed(dt) {
    this.simElapsed += dt;
    this.phaseTimer += dt;

    if (this.phase === DRAW_PHASES.DROPPING) {
      this.physics.blowerPower = Math.min(0.4, 0.15 + this.phaseTimer * 0.07);
      if (this.phaseTimer >= 4.0) {
        this.phase = DRAW_PHASES.MIXING;
        this.phaseTimer = 0;
        this.notifyState();
      }
    } else if (this.phase === DRAW_PHASES.MIXING) {
      this.physics.blowerPower = Math.min(1.0, 0.4 + this.phaseTimer * 0.25);
      if (this.phaseTimer >= 8.0) {
        this.phase = DRAW_PHASES.DRAWING;
        this.phaseTimer = 0;
        this.waitingNextDraw = false;
        this.physics.valveOpen = true;
        this.notifyState();
      }
    } else if (this.phase === DRAW_PHASES.DRAWING) {
      this.physics.blowerPower = 1.0;
      if (this.waitingNextDraw) {
        this.betweenDrawTimer += dt;
        const waitDuration = this.mainNumbers.length === 6 ? 4.2 : 3.2;
        if (this.betweenDrawTimer >= waitDuration) {
          this.waitingNextDraw = false;
          this.betweenDrawTimer = 0;
          this.physics.valveOpen = true;
          this.notifyState();
        }
      }
    } else if (this.phase === DRAW_PHASES.COMPLETED) {
      this.physics.blowerPower = Math.max(0, this.physics.blowerPower - dt * 0.5);
    }

    this.physics.stepFixed(dt, (ball) => this.handleBallExtracted(ball));
  }

  handleBallExtracted(ball) {
    if (this.mainNumbers.length < 6) {
      this.mainNumbers.push(ball.num);
      this.audio?.playBallDrawn(false);
      this.waitingNextDraw = true;
      this.betweenDrawTimer = 0;
      if (this.callbacks.onBallDrawn) {
        this.callbacks.onBallDrawn(ball.num, false, this.mainNumbers.length);
      }
    } else if (this.bonusNumber === null) {
      this.bonusNumber = ball.num;
      this.audio?.playBallDrawn(true);
      this.phase = DRAW_PHASES.COMPLETED;
      this.phaseTimer = 0;
      this.audio?.playCompleteFanfare();
      if (this.callbacks.onBallDrawn) {
        this.callbacks.onBallDrawn(ball.num, true, 7);
      }
      if (this.callbacks.onCompleted) {
        this.callbacks.onCompleted({
          numbers: [...this.mainNumbers].sort((a, b) => a - b),
          drawOrder: [...this.mainNumbers],
          bonus: this.bonusNumber,
        });
      }
    }
    this.notifyState();
  }

  notifyState() {
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange({
        phase: this.phase,
        label: PHASE_LABELS[this.phase],
        mainNumbers: [...this.mainNumbers],
        bonusNumber: this.bonusNumber,
        valveOpen: this.physics.valveOpen,
      });
    }
  }
}
