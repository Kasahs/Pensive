// Mounts the React desktop surface with its local stylesheet.
import { createRoot } from 'react-dom/client';
import App from './App.js';
import './styles.css';

createRoot(document.getElementById('root')!).render(<App />);
