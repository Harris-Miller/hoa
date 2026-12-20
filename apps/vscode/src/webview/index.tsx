import './bindHostRuntime.ts';
import './index.css';
import { createRoot } from 'react-dom/client';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Missing #root element');
}

const { App } = await import('./App.tsx');
createRoot(rootElement).render(<App />);
