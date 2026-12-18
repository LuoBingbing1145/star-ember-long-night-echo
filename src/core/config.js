// 手感与镜头参数集中管理：所有数值都在 1080p / 60fps 目标下调校。
export const PLAYER = Object.freeze({
  halfWidth: 0.30,
  height: 1.55,
  runSpeed: 6.0,
  groundAccel: 62,
  groundDecel: 48,
  airAccel: 22,
  airDecel: 3.2,
  glideAccel: 34,
  glideDecel: 3.0,
  gravity: 24,
  maxFallSpeed: 32,
  jumpVelocity: 8.6,
  jumpBufferTime: 0.14,
  coyoteTime: 0.12,
  jumpCutMultiplier: 0.42,
  edgeForgiveness: 0.10,
  edgeBoost: 0.55,
  landingTolerance: 0.015,
  glideFallSpeed: 2.6,
  glideSpeed: 6.8,
  glideGravityScale: 0.45,
  glideMinTriggerVy: 0.05,
});

export const CAMERA = Object.freeze({
  fov: 55,
  near: 0.05,
  far: 320,
  distance: 6.0,
  targetHeight: 1.32,
  pitchStart: 0.30,
  pitchMin: -0.16,
  pitchMax: 1.08,
  sensitivity: 0.00225,
  collisionRadius: 0.24,
  collisionPadding: 0.06,
  minDistance: 0.45,
  recoverSpeed: 4.5,
  fadeStart: 1.9,
  fadeEnd: 0.75,
});

export const WORLD = Object.freeze({
  fixedStep: 1 / 120,
  maxSubSteps: 8,
  voidY: -11.5,
});

export const RESPAWN = Object.freeze({
  fadeOut: 0.30,
  hold: 0.06,
  fadeIn: 0.42,
});

export const SAVE_KEY = 'star-ember-save-v2';
export const SAVE_VERSION = 2;
export const VERSION = '0.2.0';
