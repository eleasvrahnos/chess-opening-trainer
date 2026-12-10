import { useCallback, useEffect, useState } from 'react';
import BlunderHome from './components/BlunderHome';
import BlunderTrainer from './components/BlunderTrainer';
import Home from './components/Home';
import Icon from './components/Icon';
import SettingsDialog from './components/SettingsDialog';
import StudySetup from './components/StudySetup';
import Trainer from './components/Trainer';
import type { BlunderPosition } from './lib/blunders';
import { type Account, fetchAccount, getToken, handleLoginRedirect, logout, startLogin } from './lib/lichess';
import { useSettings } from './lib/storage';
import type { Study } from './lib/study';
import type { SessionLine } from './lib/trainer';
import { useOnline } from './lib/useOnline';

type Route =
  | { name: 'home' }
  | { name: 'study'; id: string; chapter?: string }
  | { name: 'train'; id: string }
  | { name: 'blunders' }
  | { name: 'blunderTrain' };

function parseHash(hash: string): Route {
  const [path, query] = hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'study' && parts[1]) {
    return { name: 'study', id: parts[1], chapter: new URLSearchParams(query).get('ch') ?? undefined };
  }
  if (parts[0] === 'train' && parts[1]) return { name: 'train', id: parts[1] };
  if (parts[0] === 'blunders') return parts[1] === 'train' ? { name: 'blunderTrain' } : { name: 'blunders' };
  return { name: 'home' };
}

function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

const USERNAME_KEY = 'cot.username';

function useTheme() {
  const { theme } = useSettings();
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolved;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#161512' : '#f4f1ec');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

export default function App() {
  useTheme();
  const route = useRoute();
  const online = useOnline();
  const [account, setAccount] = useState<Account | null>(() => {
    const username = localStorage.getItem(USERNAME_KEY);
    return getToken() && username ? { id: username.toLowerCase(), username } : null;
  });
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [session, setSession] = useState<{ study: Study; queue: SessionLine[]; key: number } | null>(null);
  const [blunderSession, setBlunderSession] = useState<{ queue: BlunderPosition[]; rated: boolean; key: number } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        await handleLoginRedirect();
      } catch (e) {
        setAuthError(e instanceof Error ? e.message : String(e));
      }
      if (getToken()) {
        try {
          const acc = await fetchAccount();
          localStorage.setItem(USERNAME_KEY, acc.username);
          setAccount(acc);
        } catch (e) {
          // Offline: keep the remembered username. Expired token: lichessFetch already cleared it.
          if (!getToken()) {
            localStorage.removeItem(USERNAME_KEY);
            setAccount(null);
            setAuthError(e instanceof Error ? e.message : String(e));
          }
        }
      }
      setAuthReady(true);
    })();
  }, []);

  const login = useCallback(() => {
    void startLogin();
  }, []);

  const doLogout = useCallback(async () => {
    await logout();
    localStorage.removeItem(USERNAME_KEY);
    setAccount(null);
  }, []);

  const startTraining = (study: Study, queue: SessionLine[]) => {
    setSession({ study, queue, key: Date.now() });
    location.hash = `#/train/${study.id}`;
  };

  const startBlunders = (queue: BlunderPosition[], rated: boolean) => {
    setBlunderSession({ queue, rated, key: Date.now() });
    location.hash = '#/blunders/train';
  };

  // A training session only lives in memory; after a reload go back to the study setup.
  const missingSession = route.name === 'train' && session?.study.id !== route.id;
  useEffect(() => {
    if (missingSession && route.name === 'train') location.replace(`#/study/${route.id}`);
  }, [missingSession, route]);
  const missingBlunderSession = route.name === 'blunderTrain' && !blunderSession;
  useEffect(() => {
    if (missingBlunderSession) location.replace('#/blunders');
  }, [missingBlunderSession]);

  const backHref =
    route.name === 'train'
      ? `#/study/${route.id}`
      : route.name === 'blunderTrain'
        ? '#/blunders'
        : route.name === 'study' || route.name === 'blunders'
          ? '#/'
          : null;
  const title =
    route.name === 'train' && session
      ? session.study.name
      : route.name === 'blunders' || route.name === 'blunderTrain'
        ? "Don't blunder"
        : 'Opening Trainer';

  return (
    <div className={`app route-${route.name}`}>
      <header className="topbar">
        {backHref ? (
          <a className="icon-btn" href={backHref} aria-label="Back">
            <Icon name="back" />
          </a>
        ) : (
          <span className="logo" aria-hidden="true">
            ♞
          </span>
        )}
        <div className="topbar-center">
          <a className="topbar-title" href="#/">
            {title}
          </a>
          {!online && (
            <span className="chip offline-chip" title="No connection. Saved studies still work.">
              Offline
            </span>
          )}
        </div>
        <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Settings">
          <Icon name="settings" />
        </button>
      </header>

      {authError && (
        <div className="banner error" role="alert">
          {authError}
          <button className="icon-btn" onClick={() => setAuthError(null)} aria-label="Dismiss">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <main>
        {route.name === 'home' && <Home account={account} authReady={authReady} onLogin={login} />}
        {route.name === 'study' && (
          <StudySetup key={route.id} studyId={route.id} chapterHint={route.chapter} onStart={startTraining} />
        )}
        {route.name === 'train' && session && !missingSession && (
          <Trainer
            key={session.key}
            study={session.study}
            queue={session.queue}
            onExit={() => {
              location.hash = `#/study/${session.study.id}`;
            }}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}
        {route.name === 'blunders' && <BlunderHome account={account} onStart={startBlunders} />}
        {route.name === 'blunderTrain' && blunderSession && (
          <BlunderTrainer
            key={blunderSession.key}
            rated={blunderSession.rated}
            queue={blunderSession.queue}
            onExit={() => {
              location.hash = '#/blunders';
            }}
            onRestart={(queue) => setBlunderSession({ queue, rated: false, key: Date.now() })}
          />
        )}
      </main>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        account={account}
        onLogin={login}
        onLogout={doLogout}
      />
    </div>
  );
}
