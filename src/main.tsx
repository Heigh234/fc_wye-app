import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Activa Google Fonts sin bloquear el primer pintado y sin manejadores inline (CSP script-src 'self')
const activateFonts = () => {
  const fontLink = document.getElementById('google-fonts-sheet') as HTMLLinkElement | null;
  if (fontLink && fontLink.media !== 'all') {
    fontLink.media = 'all';
  }
};

createRoot(document.getElementById('root')!).render(<App />);
if (typeof requestAnimationFrame === 'function') {
  requestAnimationFrame(activateFonts);
} else {
  setTimeout(activateFonts, 0);
}
