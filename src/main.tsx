import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'jotai';
import { appReadyAtom, appStore, controller } from './state/store.ts';
import { cancelClose, completeClose, connectDesktop } from './api/desktop.ts';
import App from './App.tsx';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Не найден корневой элемент приложения.');
createRoot(root).render(<StrictMode><Provider store={appStore}><App /></Provider></StrictMode>);

// App-lifetime native integration, deliberately outside React's effect replay.
// Rust only accepts menu actions after all listeners have been installed.
void connectDesktop({
  created: (note) => controller.receiveCreated(note),
  error: (error) => controller.reportError(error),
  close: () => { void controller.close(completeClose, cancelClose); },
}).then((disconnect) => {
  appStore.set(appReadyAtom, true);
  void controller.load();
  if (import.meta.hot) import.meta.hot.dispose(disconnect);
}).catch((error: unknown) => controller.reportError(error));
