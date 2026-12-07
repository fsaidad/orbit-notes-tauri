import { atomWithStorage } from 'jotai/vanilla/utils';

function preference<T>(key: string, initial: T, valid: (value: unknown) => value is T) {
  return atomWithStorage(key, initial, {
    getItem: (name, fallback) => {
      try {
        const raw = localStorage.getItem(name);
        const value: unknown = raw === null ? fallback : JSON.parse(raw);
        return valid(value) ? value : fallback;
      } catch { return fallback; }
    },
    setItem: (name, value) => {
      try { localStorage.setItem(name, JSON.stringify(value)); }
      catch { console.warn('Sphere preferences could not be saved.'); }
    },
    removeItem: (name) => {
      try { localStorage.removeItem(name); }
      catch { console.warn('Sphere preferences could not be removed.'); }
    },
  }, { getOnInit: true });
}

export const sphereColorAtom = preference('orbit.sphere.color.v1', '#3565f4',
  (value): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value));
export const sphereSizeAtom = preference('orbit.sphere.size.v1', 1,
  (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0.5 && value <= 1.5);
export const sphereAutoRotateAtom = preference('orbit.sphere.rotate.v1', true,
  (value): value is boolean => typeof value === 'boolean');
