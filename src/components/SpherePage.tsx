import { lazy, Suspense } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { sphereAutoRotateAtom, sphereColorAtom, sphereErrorAtom, sphereSizeAtom } from '../state/store.ts';
import { closingAtom } from '../state/notes.ts';
import { Icon } from './Icon.tsx';

const SphereCanvas = lazy(() => import('./SphereCanvas.tsx'));
const colors = [
  { value: '#3565f4', name: 'Синий' }, { value: '#9467df', name: 'Фиолетовый' },
  { value: '#41abc7', name: 'Бирюзовый' }, { value: '#69ba8e', name: 'Зелёный' },
  { value: '#ed8490', name: 'Розовый' }, { value: '#9aa7ba', name: 'Серый' },
];

export default function SpherePage() {
  const [color, setColor] = useAtom(sphereColorAtom);
  const [size, setSize] = useAtom(sphereSizeAtom);
  const [rotate, setRotate] = useAtom(sphereAutoRotateAtom);
  const error = useAtomValue(sphereErrorAtom);
  const closing = useAtomValue(closingAtom);
  return <div className="sphere-layout">
    <section className="sphere-viewport" aria-label="3D-сцена">
      <div className="viewport-label"><span className="live-dot" />ВАША НЕБОЛЬШАЯ ОРБИТА</div>
      <Suspense fallback={<div className="scene-loading"><span className="spinner" />Готовим сцену…</div>}><SphereCanvas /></Suspense>
      {error && <div className="scene-error" role="alert"><Icon name="sphere" size={30} /><p>{error}</p></div>}
      <div className="camera-hint"><span>Перетаскивание — вращение</span><span className="hint-divider" /><span>Колесо — масштаб</span></div>
    </section>
    <aside className="sphere-settings">
      <div className="settings-title"><Icon name="sphere" size={23} /><h1>Настройки сферы</h1></div>
      <p className="settings-subtitle">Немного пространства для экспериментов.</p>
      <fieldset disabled={closing}>
        <legend className="sr-only">Параметры сферы</legend>
        <div className="setting-group">
          <label htmlFor="custom-color">Цвет</label>
          <div className="color-swatches">{colors.map((item) => <button key={item.value} type="button"
            className={`color-swatch ${color === item.value ? 'active' : ''}`} style={{ backgroundColor: item.value }}
            aria-label={item.name} aria-pressed={color === item.value} onClick={() => setColor(item.value)} />)}</div>
          <div className="custom-color"><span>Свой оттенок</span><label className="color-code" htmlFor="custom-color">{color.toUpperCase()}<input
            id="custom-color" type="color" value={color} aria-label="Свой цвет сферы" onChange={(event) => setColor(event.target.value)} /></label></div>
        </div>
        <div className="setting-group">
          <div className="setting-heading"><label htmlFor="sphere-size">Размер</label><output htmlFor="sphere-size">{Math.round(size * 100)}%</output></div>
          <input id="sphere-size" type="range" min="0.5" max="1.5" step="0.05" value={size} onChange={(event) => setSize(Number(event.target.value))} />
          <div className="range-labels"><span>50%</span><span>150%</span></div>
        </div>
        <div className="setting-group rotation-setting"><div><label htmlFor="auto-rotate">Автовращение</label><p>Плавное движение вокруг оси</p></div>
          <input id="auto-rotate" className="switch" type="checkbox" role="switch" checked={rotate} onChange={(event) => setRotate(event.target.checked)} />
        </div>
      </fieldset>
      <div className="settings-footnote"><span className="tiny-orbit">✧</span>Иногда полезно просто сменить перспективу.</div>
    </aside>
  </div>;
}
