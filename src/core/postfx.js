import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * M2 画面管线：渲染到 HDR 缓冲，经克制的泛光与 ACES 输出。
 * - 高/中档启用低强度 UnrealBloom（阈值偏高，只让灯火、胸火、风铃和晶石泛出柔光）；
 * - 低档关闭泛光，仍保留 ACES 色调映射与整体氛围；
 * - 所有资源由代码创建，不依赖外部贴图。失败时 Game 可回退到直接 renderer.render。
 */
export class PostPipeline {
  constructor(renderer, scene, camera, { width = 1, height = 1, quality = 'high' } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = quality;
    this.enabled = true;

    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.24, 0.38, 0.86);
    this.bloomPass.threshold = 0.86;
    this.bloomPass.radius = 0.38;
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.setQuality(quality);
    this.composer.setSize(Math.max(1, width), Math.max(1, height));
  }

  setQuality(quality) {
    this.quality = quality;
    const high = quality === 'high';
    const medium = quality === 'medium';
    this.bloomPass.enabled = high || medium;
    this.bloomPass.strength = high ? 0.22 : medium ? 0.13 : 0;
    this.bloomPass.radius = high ? 0.38 : 0.26;
  }

  setSize(width, height, pixelRatio) {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    if (typeof pixelRatio === 'number') this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    // 泛光只负责柔和的溢出感，内部用半分辨率即可，明显减轻无头/集成显卡的填充负担。
    const pr = typeof pixelRatio === 'number' ? pixelRatio : this.composer._pixelRatio;
    if (this.bloomPass.enabled) {
      this.bloomPass.setSize(Math.max(1, Math.round(w * pr * 0.5)), Math.max(1, Math.round(h * pr * 0.5)));
    }
  }

  render(dt = 0) {
    if (!this.enabled) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.composer.render(dt);
  }

  dispose() {
    this.bloomPass.dispose?.();
    this.outputPass.dispose?.();
    this.composer.dispose?.();
  }
}
