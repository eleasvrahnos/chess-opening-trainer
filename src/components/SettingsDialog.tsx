import { useEffect, useState } from 'react';
import { listModels } from '../lib/gemini';
import type { Account } from '../lib/lichess';
import { type BoardTheme, type Theme, updateSettings, useSettings } from '../lib/storage';
import Dialog from './Dialog';
import ModelSelect from './ModelSelect';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  account: Account | null;
  onLogin: () => void;
  onLogout: () => void;
}

const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const BOARDS: { value: BoardTheme; label: string }[] = [
  { value: 'brown', label: 'Brown' },
  { value: 'blue', label: 'Blue' },
  { value: 'green', label: 'Green' },
  { value: 'grey', label: 'Grey' },
];

function Toggle({ label, checked, onChange, help }: { label: string; checked: boolean; onChange: (v: boolean) => void; help?: string }) {
  return (
    <label className="option toggle">
      <span>
        {label}
        {help && <span className="muted small block">{help}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export default function SettingsDialog({ open, onClose, account, onLogin, onLogout }: SettingsDialogProps) {
  const s = useSettings();
  const [showKey, setShowKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  // Load the model list in the background the first time settings open with a key.
  const needsModels = open && !!s.geminiKey && s.geminiModels.length === 0;
  useEffect(() => {
    if (!needsModels) return;
    listModels(s.geminiKey)
      .then((list) => updateSettings({ geminiModels: list }))
      .catch(() => undefined);
  }, [needsModels, s.geminiKey]);

  const checkKey = async () => {
    setChecking(true);
    setKeyStatus(null);
    try {
      const list = await listModels(s.geminiKey.trim());
      updateSettings({ geminiModels: list });
      setKeyStatus({ ok: true, text: `Key works · ${list.length} models available` });
    } catch (e) {
      setKeyStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setChecking(false);
    }
  };

  return (
    <Dialog open={open} title="Settings" onClose={onClose} wide>
      <section className="settings-section">
        <h3>Appearance</h3>
        <div className="option">
          <span>Theme</span>
          <div className="segmented">
            {THEMES.map((t) => (
              <button key={t.value} className={s.theme === t.value ? 'active' : ''} onClick={() => updateSettings({ theme: t.value })}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="option">
          <span>Board</span>
          <div className="board-swatches">
            {BOARDS.map((b) => (
              <button
                key={b.value}
                className={`swatch board-theme-${b.value}${s.boardTheme === b.value ? ' active' : ''}`}
                title={b.label}
                aria-label={b.label}
                onClick={() => updateSettings({ boardTheme: b.value })}
              />
            ))}
          </div>
        </div>
        <div className="option">
          <label htmlFor="anim">Piece animation</label>
          <div className="row">
            <input id="anim" type="range" min={0} max={400} step={50} value={s.animationMs} onChange={(e) => updateSettings({ animationMs: Number(e.target.value) })} />
            <span className="range-value">{s.animationMs ? `${s.animationMs} ms` : 'Off'}</span>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3>Training</h3>
        <div className="option">
          <label htmlFor="delay">Opponent move delay</label>
          <div className="row">
            <input id="delay" type="range" min={0} max={1500} step={50} value={s.opponentDelayMs} onChange={(e) => updateSettings({ opponentDelayMs: Number(e.target.value) })} />
            <span className="range-value">{s.opponentDelayMs} ms</span>
          </div>
        </div>
        <div className="option">
          <label htmlFor="reveal">Show the answer after</label>
          <select id="reveal" value={s.revealAfter} onChange={(e) => updateSettings({ revealAfter: Number(e.target.value) })}>
            <option value={1}>1 mistake</option>
            <option value={2}>2 mistakes</option>
            <option value={3}>3 mistakes</option>
            <option value={0}>Never</option>
          </select>
        </div>
        <Toggle label="Show legal move dots" checked={s.showDests} onChange={(v) => updateSettings({ showDests: v })} />
        <Toggle label="Show study arrows & circles" checked={s.showStudyShapes} onChange={(v) => updateSettings({ showStudyShapes: v })} />
        <Toggle label="Show study comments" checked={s.showComments} onChange={(v) => updateSettings({ showComments: v })} />
        <Toggle label="Sounds" checked={s.sound} onChange={(v) => updateSettings({ sound: v })} />
      </section>

      <section className="settings-section">
        <h3>AI explanations (optional)</h3>
        <p className="muted small">
          The "Why?" button always shows free Lichess engine and master-game data. Add a{' '}
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
            Google Gemini API key
          </a>{' '}
          to also get a written explanation. The free tier is plenty for one person. Your key stays in this browser and
          is only sent to Google.
        </p>
        <div className="option stacked">
          <label htmlFor="gkey">Gemini API key</label>
          <div className="inline-form">
            <input
              id="gkey"
              type={showKey ? 'text' : 'password'}
              value={s.geminiKey}
              placeholder="AIza…"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                updateSettings({ geminiKey: e.target.value.trim(), geminiModels: [] });
                setKeyStatus(null);
              }}
            />
            <button className="btn btn-ghost" onClick={() => setShowKey((v) => !v)}>
              {showKey ? 'Hide' : 'Show'}
            </button>
            <button className="btn btn-secondary" onClick={checkKey} disabled={!s.geminiKey || checking}>
              {checking ? 'Checking…' : 'Test'}
            </button>
          </div>
          {keyStatus && <p className={`small ${keyStatus.ok ? 'good' : 'error'}`}>{keyStatus.text}</p>}
        </div>
        <div className="option stacked">
          <label htmlFor="gmodel">Model</label>
          <ModelSelect id="gmodel" value={s.geminiModel} models={s.geminiModels} onChange={(m) => updateSettings({ geminiModel: m })} />
          <p className="muted small">
            {s.geminiModels.length
              ? 'If a model says it is busy, pick another free-tier one. "Other models" may need billing enabled.'
              : 'Press Test to load every model your key can use.'}
          </p>
        </div>
      </section>

      <section className="settings-section">
        <h3>Lichess</h3>
        {account ? (
          <div className="option">
            <span>
              Logged in as <strong>{account.username}</strong>
            </span>
            <button className="btn btn-ghost" onClick={onLogout}>
              Log out
            </button>
          </div>
        ) : (
          <div className="option">
            <span className="muted">Not logged in</span>
            <button className="btn btn-primary" onClick={onLogin}>
              Log in with Lichess
            </button>
          </div>
        )}
      </section>
    </Dialog>
  );
}
