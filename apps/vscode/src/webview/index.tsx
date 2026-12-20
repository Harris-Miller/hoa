import './bindHostRuntime.ts';
import './index.css';
import { createRoot } from 'react-dom/client';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Missing #root element');
}

// Bind the host before evaluating App and its module-level Atoms.
const { App } = await import('./App.tsx');
createRoot(rootElement).render(<App />);
