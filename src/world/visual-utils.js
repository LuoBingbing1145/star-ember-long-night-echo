import * as THREE from 'three';

let glowTexture = null;

/** 中性柔光贴图：由 SpriteMaterial.color 上色，供胸火、光站与引导光粒复用。 */
export function getGlowTexture() {
  if (glowTexture) return glowTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.16, 'rgba(255,255,255,0.86)');
  gradient.addColorStop(0.42, 'rgba(255,255,255,0.34)');
  gradient.addColorStop(0.72, 'rgba(255,255,255,0.08)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  glowTexture = new THREE.CanvasTexture(canvas);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  glowTexture.needsUpdate = true;
  return glowTexture;
}

export function makeGlowSprite(color = 0xffd08a, size = 2, opacity = 0.8) {
  const material = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(size, size, 1);
  return sprite;
}

/**
 * 用 canvas 生成中文 Floating 标签贴图 / Sprite（系统字体，不加载任何外部资源）。
 * options: { color, worldHeight, serif, weight, background }
 */
export function makeLabelSprite(text, options = {}) {
  const {
    color = '#ffe2ae',
    worldHeight = 0.85,
    serif = true,
    weight = 600,
    background = null,
    fontScale = 1,
  } = options;
  const fontPx = Math.round(64 * fontScale);
  const padding = 26;
  const font = `${weight} ${fontPx}px ${serif ? '"Noto Serif SC", "Source Han Serif SC", "STSong", "SimSun", serif' : '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'}`;
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = font;
  const textWidth = Math.ceil(measure.measureText(text).width);
  const width = Math.max(32, textWidth + padding * 2);
  const height = fontPx + padding * 2;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  if (background) {
    ctx.fillStyle = background;
    const r = 26;
    ctx.beginPath();
    ctx.moveTo(r, 6); ctx.lineTo(width - r, 6); ctx.quadraticCurveTo(width - 6, 6, width - 6, r);
    ctx.lineTo(width - 6, height - r); ctx.quadraticCurveTo(width - 6, height - 6, width - r, height - 6);
    ctx.lineTo(r, height - 6); ctx.quadraticCurveTo(6, height - 6, 6, height - r);
    ctx.lineTo(6, r); ctx.quadraticCurveTo(6, 6, r, 6); ctx.closePath(); ctx.fill();
  }
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(8, 12, 30, 0.9)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = color;
  ctx.fillText(text, width / 2, height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    fog: false,
  });
  const sprite = new THREE.Sprite(material);
  const aspect = width / height;
  sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  sprite.renderOrder = 4;
  return sprite;
}
