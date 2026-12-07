import React from 'react';
import ReactDOM from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './index.css';
import App from './App.jsx';
import DetachedMapWindow from './components/DetachedMapWindow.jsx';

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const reg of registrations) {
      reg.unregister();
    }
  });
}

const params = new URLSearchParams(window.location.search);
const isDetachedMap = params.get('detachedMap') === '1';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isDetachedMap ? <DetachedMapWindow /> : <App />}
  </React.StrictMode>
);
