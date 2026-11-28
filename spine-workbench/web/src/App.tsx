import { useEffect, useState } from 'react';
import { api, type AppConfig, type Status } from './api';
import Library from './Library';
import Workbench from './Workbench';
import Settings from './Settings';

const parseHash = () => (location.hash.match(/^#\/p\/([0-9a-f]+)/) || [])[1];

export default function App() {
  const [pid, setPid] = useState<string | undefined>(parseHash);
  const [status, setStatus] = useState<Status>();
  const [cfg, setCfg] = useState<AppConfig>();
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const onHash = () => setPid(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    const tick = () => api.status().then(setStatus).catch(() => {});
    tick();
    const t = setInterval(tick, 4000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { api.config().then(setCfg); }, [settingsOpen]);
  useEffect(() => { document.title = pid ? 'Spine 工作台 · 编辑' : 'Spine 美术工作台'; }, [pid]);

  const open = (id: string) => { location.hash = `#/p/${id}`; };
  return (
    <>
      {pid
        ? <Workbench key={pid} pid={pid} status={status} customStyles={cfg?.stylePresets || []} onBack={() => { location.hash = '#/'; }} onOpenProject={open} />
        : <Library status={status} onOpen={(e) => open(e.id)} onSettings={() => setSettingsOpen(true)} />}
      <Settings open={settingsOpen} onClose={() => setSettingsOpen(false)} onSaved={() => api.config().then(setCfg)} />
    </>
  );
}
