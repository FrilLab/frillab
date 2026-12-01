import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root');
const locale =
  location.pathname === '/ko' || location.pathname.startsWith('/ko/')
    ? 'ko'
    : 'en';
document.documentElement.lang = locale;
const app = <App locale={locale} />;
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
