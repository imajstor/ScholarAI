import {createRoot} from 'react-dom/client';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

const rootEl = document.getElementById('root');

function renderFatalBootError(message: string) {
  if (!rootEl) return;
  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f7f8fa;color:#0f172a;font-family:system-ui,-apple-system,sans-serif;';
  const card = document.createElement('div');
  card.style.cssText =
    'max-width:460px;width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:24px;text-align:center;box-shadow:0 1px 2px rgba(0,0,0,0.04);';
  const title = document.createElement('h1');
  title.textContent = 'ScholarGraph failed to start';
  title.style.cssText = 'font-size:16px;font-weight:600;margin:0 0 8px;';
  const body = document.createElement('p');
  body.textContent = message;
  body.style.cssText = 'font-size:12px;color:#475569;margin:0 0 16px;word-break:break-word;';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Reload page';
  btn.style.cssText =
    'padding:8px 14px;border-radius:6px;border:none;background:#0f172a;color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;';
  btn.onclick = () => window.location.reload();
  card.append(title, body, btn);
  wrapper.append(card);
  rootEl.replaceChildren(wrapper);
}

if (rootEl) {
  import('./App.tsx')
    .then(({default: App}) => {
      createRoot(rootEl).render(
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      );
    })
    .catch((err: unknown) => {
      console.error('ScholarGraph boot error:', err);
      const msg = err instanceof Error ? err.message : String(err || 'Unexpected startup error.');
      renderFatalBootError(msg);
    });
}

