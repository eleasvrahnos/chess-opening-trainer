import { useState } from 'react';
import { listModels } from '../lib/gemini';
import type { Account } from '../lib/lichess';
import { type BoardTheme, DEFAULT_SETTINGS, type Theme, updateSettings, useSettings } from '../lib/storage';
import Dialog from './Dialog';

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
  const [models, setModels] = useState<string[]>([]);
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  const checkKey = async () => {
    setChecking(true);
    setKeyStatus(null);
    try {
      const list = await listModels(s.geminiKey.trim());
      setModels(list);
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
                updateSettings({ geminiKey: e.target.value.trim() });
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
          <div className="inline-form">
            <input id="gmodel" list="gmodels" value={s.geminiModel} spellCheck={false} onChange={(e) => updateSettings({ geminiModel: e.target.value.trim() })} />
            <button className="btn btn-ghost" onClick={() => updateSettings({ geminiModel: DEFAULT_SETTINGS.geminiModel })}>
              Default
            </button>
          </div>
          <datalist id="gmodels">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          <p className="muted small">Press Test to load the models your key can use.</p>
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
