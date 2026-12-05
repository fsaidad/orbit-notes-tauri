export type IconName = 'note' | 'sphere' | 'plus' | 'trash' | 'check' | 'close' | 'retry' | 'arrow';

const paths: Record<IconName, string[]> = {
  note: ['M7 3h7l4 4v14H4V3h3Z', 'M14 3v5h5', 'M8 12h6M8 16h6'],
  sphere: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M3 12h18M5 6.5h14M5 17.5h14', 'M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18'],
  plus: ['M12 5v14M5 12h14'],
  trash: ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15', 'M10 10v7M14 10v7'],
  check: ['m5 12 4 4L19 6'],
  close: ['m6 6 12 12M6 18 18 6'],
  retry: ['M20 7v5h-5', 'M20 12a8 8 0 1 0-2 5M20 7a8 8 0 0 0-13-2'],
  arrow: ['M5 12h14m-5-5 5 5-5 5'],
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths[name].map((path, index) => <path key={index} d={path} />)}
  </svg>;
}

export function OrbitMark() {
  return <svg className="orbit-mark" width="31" height="31" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <circle cx="32" cy="32" r="18" stroke="currentColor" strokeWidth="4" />
    <ellipse cx="32" cy="32" rx="27" ry="11" stroke="currentColor" strokeWidth="3" transform="rotate(-42 32 32)" />
  </svg>;
}
