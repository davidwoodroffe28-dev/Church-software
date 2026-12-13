import { useEffect } from 'react';
import { useStore } from './store';
import { Toolbar } from './components/Toolbar';
import { StatusBar } from './components/StatusBar';
import { StreamPreview } from './components/StreamPreview';
import { LiveScreen } from './components/LiveScreen';

export function App() {
  const loading = useStore((s) => s.loading);
  const load = useStore((s) => s.load);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="app-loading">Loading library…</div>;
  }

  return (
    <div className="app-shell">
      <Toolbar />
      <div className="app-screen">
        <LiveScreen />
      </div>
      <StatusBar />
      <StreamPreview />
    </div>
  );
}
