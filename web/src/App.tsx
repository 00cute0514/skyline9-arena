import React, { useMemo } from 'react';
import { KioskApp } from './components/KioskApp';
import { SpectatorBoard } from './components/SpectatorBoard';

export const App: React.FC = () => {
  const isBoardMode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'board';
  }, []);

  return isBoardMode ? <SpectatorBoard /> : <KioskApp />;
};

export default App;
