import { useAtomValue } from 'jotai';
import { noticesAtom } from '../state/notes.ts';
import { controller } from '../state/store.ts';
import { Icon } from './Icon.tsx';

export default function AppNotices() {
  const notices = useAtomValue(noticesAtom);
  if (!notices.length) return null;
  return <div className="notice-stack" aria-live="assertive">{notices.map((notice) =>
    <div className="notice" role="alert" key={notice.id}>
      <span>{notice.message}</span>
      <button aria-label="Закрыть сообщение" onClick={() => controller.dismissNotice(notice.id)}>
        <Icon name="close" size={17} />
      </button>
    </div>)}</div>;
}
