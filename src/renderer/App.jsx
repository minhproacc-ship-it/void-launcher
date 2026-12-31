import React, { useCallback, useEffect, useState } from 'react';
import api, { isElectron } from './lib/api.js';
import { applyTheme } from './lib/theme.js';
import Titlebar from './components/Titlebar.jsx';
import Sidebar from './components/Sidebar.jsx';
import HomeView from './components/HomeView.jsx';
import ModsView from './components/ModsView.jsx';
import PacksView from './components/PacksView.jsx';
import ModpacksView from './components/ModpacksView.jsx';
import SettingsView from './components/SettingsView.jsx';
import AccountsView from './components/AccountsView.jsx';
import CreateInstanceModal from './components/CreateInstanceModal.jsx';
import LaunchOverlay from './components/LaunchOverlay.jsx';
import UpdateBar from './components/UpdateBar.jsx';
import UpdateNotification from './components/UpdateNotification.jsx';
import { ToastStack, useToasts } from './components/Toast.jsx';

const MAX_LOG_LINES = 600;

const initialLaunchState = {
  visible: false,
  instanceId: null,
  stage: 'version',
  percent: 0,
  detail: '',
  logs: [],
  running: false,
  exitCode: null,
  error: null
};

export default function App() {
  const [view, setView] = useState('home');
  const [instances, setInstances] = useState([]);
  const [accounts, setAccounts] = useState({ accounts: [], active: null });
  const [settings, setSettings] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [launch, setLaunch] = useState(initialLaunchState);
  const [update, setUpdate] = useState(null);
  const { toasts, pushToast } = useToasts();

  // ------------------------------------------------------------ data load
  const refreshInstances = useCallback(async () => {
    const list = await api.instances.list();
    setInstances(list);
    setSelectedId((current) => {
      if (list.some((instance) => instance.id === current)) return current;
      const recent = list.find((instance) => instance.lastPlayed) || list[0];
      return recent ? recent.id : null;
    });
  }, []);

  const refreshAccounts = useCallback(async () => {
    setAccounts(await api.accounts.list());
  }, []);

  const refreshSettings = useCallback(async () => {
    const stored = await api.settings.get();
    setSettings(stored);
    // v1.0.13: the look follows the saved theme (dark/light + accent).
    applyTheme(stored.theme);
  }, []);

  useEffect(() => {
    refreshInstances().catch(() => {});
    refreshAccounts().catch(() => {});
    refreshSettings().catch(() => {});
  }, [refreshInstances, refreshAccounts, refreshSettings]);

  // --------------------------------------------------------- event wiring
  // Catch a status that was pushed before the renderer finished loading
  // (e.g. an update that downloaded while the window was still white).
  useEffect(() => {
    api.updates.status().then(setUpdate).catch(() => {});
    const offUpdate = api.updates.onStatus((status) => setUpdate(status));
    return () => {
      offUpdate();
    };
  }, []);

  useEffect(() => {
    const offProgress = api.launcher.onProgress((progress) => {
      setLaunch((state) => ({
        ...state,
        stage: progress.stage,
        percent: progress.percent ?? state.percent,
        detail: progress.detail || ''
      }));
    });

    const offLog = api.launcher.onLog((entry) => {
      setLaunch((state) => ({
        ...state,
        logs: [...state.logs.slice(-(MAX_LOG_LINES - 1)), entry.line]
      }));
    });

    const offStatus = api.launcher.onStatus((status) => {
      if (status.running) {
        setLaunch((state) => ({
          ...state,
          running: true,
          exitCode: null,
          error: null,
          stage: 'launch',
          percent: 100,
          detail: 'Minecraft is running'
        }));
      } else {
        setLaunch((state) => ({
          ...state,
          running: false,
          exitCode: status.exitCode ?? null,
          error: status.error || null
        }));
        setInstances((list) =>
          list.map((instance) =>
            instance.id === status.instanceId
              ? { ...instance, lastPlayed: new Date().toISOString() }
              : instance
          )
        );
        if (status.error) {
          pushToast('error', 'Game error', status.error);
        } else if (status.exitCode === 0) {
          pushToast('success', 'Game closed', 'Minecraft exited cleanly.');
        } else if (status.exitCode != null) {
          pushToast('error', 'Game crashed', `Minecraft exited with code ${status.exitCode}.`);
        }
      }
    });

    const offInstall = api.modrinth.onProgress((progress) => {
      if (progress.type === 'modpack' && progress.stage === 'done') {
        pushToast('success', 'Modpack installed', progress.detail);
      }
    });

    return () => {
      offProgress();
      offLog();
      offStatus();
      offInstall();
    };
  }, [pushToast]);

  // ---------------------------------------------------------- self update
  const handleInstallUpdate = useCallback(async () => {
    try {
      await api.updates.install();
    } catch (err) {
      pushToast('error', 'Update failed', err.message);
    }
  }, [pushToast]);

  const handleDownloadUpdate = useCallback(async () => {
    try {
      const result = await api.updates.download();
      if (result && result.ok === false) {
        pushToast('error', 'Update failed', result.error);
      }
    } catch (err) {
      pushToast('error', 'Update failed', err.message);
    }
  }, [pushToast]);

  const handleSnoozeUpdate = useCallback(async () => {
    try {
      await api.updates.snooze(update && update.version);
      pushToast('info', 'Update postponed', "We'll remind you later.");
    } catch (err) {
      pushToast('error', 'Could not postpone update', err.message);
    }
  }, [pushToast, update]);

  // ------------------------------------------------------------- actions
  const selected = instances.find((instance) => instance.id === selectedId) || null;

  const handleLaunch = useCallback(
    async (instanceId) => {
      const instance = instances.find((item) => item.id === instanceId);
      if (!instance || launch.running) return;
      if (!accounts.active) {
        setView('accounts');
        pushToast('error', 'No account', 'Create an offline account before playing.');
        return;
      }
      setLaunch({
        ...initialLaunchState,
        visible: true,
        instanceId,
        detail: 'Preparing to launch'
      });
      const result = await api.launcher.launch(instanceId);
      if (result && result.ok === false) {
        setLaunch((state) => ({ ...state, error: result.error }));
      }
    },
    [instances, accounts.active, launch.running, pushToast]
  );

  const handleKill = useCallback(async () => {
    await api.launcher.kill();
  }, []);

  const closeOverlay = useCallback(() => {
    // While the game is running the console only hides; logs keep flowing
    // and the state stays available for the "running" pill on the home view.
    setLaunch((state) => (state.running ? { ...state, visible: false } : initialLaunchState));
  }, []);

  const handleDeleteInstance = useCallback(
    async (instanceId) => {
      const instance = instances.find((item) => item.id === instanceId);
      if (!instance) return;
      const confirmed = window.confirm(`Delete "${instance.name}" and all its files?`);
      if (!confirmed) return;
      try {
        await api.instances.remove(instanceId);
        pushToast('info', 'Instance deleted', instance.name);
        await refreshInstances();
      } catch (err) {
        pushToast('error', 'Delete failed', err.message);
      }
    },
    [instances, pushToast, refreshInstances]
  );

  const handleDuplicateInstance = useCallback(
    async (instanceId) => {
      try {
        await api.instances.duplicate(instanceId);
        pushToast('success', 'Instance duplicated');
        await refreshInstances();
      } catch (err) {
        pushToast('error', 'Duplicate failed', err.message);
      }
    },
    [pushToast, refreshInstances]
  );

  const handleOpenDir = useCallback(
    async (instanceId) => {
      try {
        await api.instances.openDir(instanceId);
      } catch (err) {
        pushToast('error', 'Could not open folder', err.message);
      }
    },
    [pushToast]
  );

  return (
    <div className="app">
      {isElectron && <Titlebar />}
      <div className="app-body">
        <Sidebar
          view={view}
          onNavigate={setView}
          account={accounts.active}
          gameRunning={launch.running}
        />
        <main className="content">
          {view === 'home' && (
            <HomeView
              instances={instances}
              selected={selected}
              account={accounts.active}
              onSelect={setSelectedId}
              onLaunch={handleLaunch}
              onNewInstance={() => setCreateOpen(true)}
              onDelete={handleDeleteInstance}
              onDuplicate={handleDuplicateInstance}
              onOpenDir={handleOpenDir}
              runningId={launch.running ? launch.instanceId : null}
              preparing={launch.visible && !launch.running && !launch.error && launch.instanceId === selectedId}
            />
          )}
          {view === 'mods' && (
            <ModsView
              instances={instances}
              selected={selected}
              onSelect={setSelectedId}
              pushToast={pushToast}
              onOpenDir={handleOpenDir}
            />
          )}
          {view === 'packs' && (
            <PacksView
              instances={instances}
              selected={selected}
              onSelect={setSelectedId}
              pushToast={pushToast}
              onOpenDir={handleOpenDir}
            />
          )}
          {view === 'modpacks' && (
            <ModpacksView
              pushToast={pushToast}
              onInstalled={async (instance) => {
                await refreshInstances();
                setSelectedId(instance.id);
                setView('home');
              }}
            />
          )}
          {view === 'settings' && settings && (
            <SettingsView settings={settings} onSaved={refreshSettings} pushToast={pushToast} />
          )}
          {view === 'accounts' && (
            <AccountsView state={accounts} onChanged={refreshAccounts} pushToast={pushToast} />
          )}
        </main>
      </div>

      {createOpen && (
        <CreateInstanceModal
          onClose={() => setCreateOpen(false)}
          onCreated={async (instance) => {
            await refreshInstances();
            setSelectedId(instance.id);
            setCreateOpen(false);
            pushToast('success', 'Instance created', `${instance.name} is ready to play.`);
          }}
        />
      )}

      {launch.visible && (
        <LaunchOverlay
          state={launch}
          instance={instances.find((instance) => instance.id === launch.instanceId) || selected}
          onClose={closeOverlay}
          onKill={handleKill}
        />
      )}

      <UpdateNotification
        state={update}
        onUpdate={handleDownloadUpdate}
        onSnooze={handleSnoozeUpdate}
      />
      <UpdateBar state={update} onInstall={handleInstallUpdate} />
      <ToastStack toasts={toasts} />
    </div>
  );
}
