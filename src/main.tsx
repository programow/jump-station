import ReactDOM from 'react-dom/client';
import './styles/globals.css';
import './styles/centered-overlay.css';
import './styles/setup.css';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
ReactDOM.createRoot(root).render(<App />);
