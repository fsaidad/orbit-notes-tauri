import { useEffect, useRef } from 'react';
import { useStore } from 'jotai';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { sphereAutoRotateAtom, sphereColorAtom, sphereErrorAtom, sphereSizeAtom } from '../state/store.ts';
import { errorMessage } from '../core/types.ts';

export default function SphereCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const store = useStore();
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let engine: Engine | undefined;
    let scene: Scene | undefined;
    let resize: ResizeObserver | undefined;
    const unsubscribe: (() => void)[] = [];
    const lostContext = (event: Event) => {
      event.preventDefault();
      store.set(sphereErrorAtom, 'Не удалось отобразить сферу. Откройте эту страницу ещё раз.');
    };
    store.set(sphereErrorAtom, null);
    try {
      engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
      scene = new Scene(engine);
      scene.clearColor = new Color4(0.955, 0.966, 0.985, 1);
      const camera = new ArcRotateCamera('camera', -Math.PI / 2.4, Math.PI / 2.2, 5.7, Vector3.Zero(), scene);
      camera.lowerRadiusLimit = 3.4;
      camera.upperRadiusLimit = 10;
      camera.lowerBetaLimit = 0.18;
      camera.upperBetaLimit = Math.PI - 0.18;
      camera.wheelPrecision = 45;
      camera.panningSensibility = 0;
      camera.attachControl(canvas, true);
      const ambient = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
      ambient.intensity = 0.75;
      ambient.groundColor = new Color3(0.38, 0.43, 0.55);
      const key = new DirectionalLight('key', new Vector3(0.8, -1, 0.7), scene);
      key.intensity = 0.7;
      const fill = new HemisphericLight('fill', new Vector3(-0.4, -1, -0.5), scene);
      fill.intensity = 0.3;
      fill.diffuse = new Color3(0.8, 0.86, 1);
      fill.specular = Color3.Black();
      const sphere = CreateSphere('sphere', { diameter: 2.5, segments: 64 }, scene);
      const material = new StandardMaterial('sphere-material', scene);
      material.specularColor = new Color3(0.22, 0.25, 0.3);
      material.specularPower = 48;
      const grid = new DynamicTexture('surface-grid', { width: 1024, height: 512 }, scene, false);
      const context = grid.getContext();
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 1024, 512);
      context.strokeStyle = '#ced8f0';
      context.lineWidth = 1.4;
      for (let x = 0; x <= 1024; x += 64) {
        context.beginPath(); context.moveTo(x, 0); context.lineTo(x, 512); context.stroke();
      }
      for (let y = 0; y <= 512; y += 64) {
        context.beginPath(); context.moveTo(0, y); context.lineTo(1024, y); context.stroke();
      }
      // One narrow meridian makes rotation perceptible without a noisy texture.
      context.fillStyle = '#b7c8eb';
      context.fillRect(128, 0, 3, 512);
      grid.update();
      material.diffuseTexture = grid;
      sphere.material = material;
      const applyColor = () => { material.diffuseColor = Color3.FromHexString(store.get(sphereColorAtom)); };
      const applySize = () => { sphere.scaling.setAll(store.get(sphereSizeAtom)); };
      applyColor(); applySize();
      unsubscribe.push(store.sub(sphereColorAtom, applyColor), store.sub(sphereSizeAtom, applySize));
      const activeEngine = engine;
      const activeScene = scene;
      activeEngine.runRenderLoop(() => {
        if (store.get(sphereAutoRotateAtom)) sphere.rotation.y += Math.min(activeEngine.getDeltaTime(), 100) * 0.00022;
        activeScene.render();
      });
      resize = new ResizeObserver(() => activeEngine.resize());
      resize.observe(canvas);
      activeEngine.resize();
      canvas.addEventListener('webglcontextlost', lostContext);
    } catch (error) {
      store.set(sphereErrorAtom, `Не удалось показать сферу: ${errorMessage(error)}`);
    }
    return () => {
      unsubscribe.forEach((stop) => stop());
      resize?.disconnect();
      canvas.removeEventListener('webglcontextlost', lostContext);
      engine?.stopRenderLoop();
      scene?.activeCamera?.detachControl();
      scene?.dispose();
      engine?.dispose();
    };
  }, [store]);
  return <canvas ref={canvasRef} className="sphere-canvas" aria-label="3D-сфера. Вращайте камеру мышью, меняйте масштаб колесом." />;
}
