import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/space-grotesk/latin-500.css';
import '@fontsource/space-grotesk/latin-600.css';
import '../../../init';
import '../../../styles/tokens.css';
import '../../../styles/global.css';

import { createRoot } from 'react-dom/client';
import { App } from '../../../app';

// Harness only: the real App with a fake account module (see vite.harness.config.ts).
createRoot(document.getElementById('root')!).render(<App />);
