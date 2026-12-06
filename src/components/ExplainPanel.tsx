import { useState } from 'react';
import {
  type Insights,
  SYSTEM_PROMPT,
  buildPrompt,
  formatEval,
  gatherInsights,
  mastersStats,
  pvToSan,
} from '../lib/explain';
import { generate } from '../lib/gemini';
import { getCachedExplanation, saveExplanation, updateSettings, useSettings } from '../lib/storage';
import { type LineMove, formatMoveLabel } from '../lib/study';
import { useOnline } from '../lib/useOnline';
import Icon from './Icon';
import ModelSelect from './ModelSelect';
import RichText from './RichText';

interface ExplainPanelProps {
  studyName: string;
  chapterName: string;
  opening?: string;
  moves: LineMove[];
  index: number;
  userPlaysThisMove: boolean;
  onOpenSettings: () => void;
}

interface PanelState {
  key: string;
  loading: boolean;
  insights?: Insights;
  ai?: string;
  aiError?: string;
  aiLoading?: boolean;
}

export default function ExplainPanel(props: ExplainPanelProps) {
  const settings = useSettings();
  const online = useOnline();
  const move = props.moves[props.index];
  const key = `${move.fenBefore}|${move.uci}|${props.userPlaysThisMove ? 'me' : 'opp'}`;
  const [panel, setPanel] = useState<PanelState | null>(null);
  const active = panel?.key === key ? panel : null;
  const label = formatMoveLabel(move, true);

  const update = (patch: Partial<PanelState>) => setPanel((p) => (p?.key === key ? { ...p, ...patch } : p));

  const askAi = async (insights: Insights, force: boolean, model = settings.geminiModel) => {
    if (!settings.geminiKey) return;
    const cacheKey = `${model}|${key}`;
    update({ ai: undefined, aiLoading: true, aiError: undefined });
    try {
      let text = force ? undefined : await getCachedExplanation(cacheKey);
      if (!text) {
        text = await generate({
          key: settings.geminiKey,
          model,
          system: SYSTEM_PROMPT,
          prompt: buildPrompt(props, insights),
        });
        await saveExplanation(cacheKey, text);
      }
      update({ ai: text, aiLoading: false });
    } catch (e) {
      update({ aiError: e instanceof Error ? e.message : String(e), aiLoading: false });
    }
  };

  const run = async () => {
    setPanel({ key, loading: true });
    const insights = await gatherInsights(move);
    update({ loading: false, insights });
    await askAi(insights, false);
  };

  if (!active) {
    return (
      <button className="btn btn-secondary explain-btn" onClick={run} disabled={!online}>
        <Icon name="sparkles" /> Why {label}?{!online && <span className="muted small"> (needs internet)</span>}
      </button>
    );
  }

  const ins = active.insights;
  const masters = mastersStats(ins?.masters ?? null);
  const played = masters.moves.find((m) => m.san === move.san);
  const otherMasters = masters.moves.filter((m) => m.san !== move.san).slice(0, 4);

  return (
    <section className="explain card">
      <h3>
        <Icon name="sparkles" size={18} /> Why {label}?
      </h3>
      {active.loading && <p className="muted">Looking up engine and master games…</p>}
      {ins && (
        <div className="insights">
          <div className="insight">
            <span className="insight-label">Engine</span>
            {ins.before?.pvs.length ? (
              <div>
                <ol className="pv-list">
                  {ins.before.pvs.map((pv) => (
                    <li key={pv.moves}>
                      <span className="eval">{formatEval(pv)}</span> {pvToSan(move.fenBefore, pv.moves, 6)}
                    </li>
                  ))}
                </ol>
                {ins.after?.pvs[0] && (
                  <p className="muted small">
                    After {move.san}: <span className="eval">{formatEval(ins.after.pvs[0])}</span> · depth{' '}
                    {ins.before.depth}
                  </p>
                )}
              </div>
            ) : (
              <span className="muted">No cloud evaluation for this position.</span>
            )}
          </div>
          <div className="insight">
            <span className="insight-label">Masters</span>
            {masters.total ? (
              <div>
                {played ? (
                  <p>
                    <strong>{move.san}</strong> in {played.games.toLocaleString()} of {masters.total.toLocaleString()}{' '}
                    games
                    <span className="wdl" title="White wins / draws / Black wins">
                      <span className="w" style={{ flexGrow: played.whitePct }} />
                      <span className="d" style={{ flexGrow: played.drawPct }} />
                      <span className="b" style={{ flexGrow: played.blackPct }} />
                    </span>
                    <span className="muted small">
                      {played.whitePct}% / {played.drawPct}% / {played.blackPct}%
                    </span>
                  </p>
                ) : (
                  <p>{move.san} is not among the master moves here.</p>
                )}
                {otherMasters.length > 0 && (
                  <p className="muted small">
                    Also: {otherMasters.map((m) => `${m.san} (${m.games.toLocaleString()})`).join(', ')}
                  </p>
                )}
              </div>
            ) : (
              <span className="muted">No master games reach this position.</span>
            )}
          </div>
          {ins.errors.length > 0 && <p className="error small">{ins.errors.join(' ')}</p>}
        </div>
      )}
      {settings.geminiKey ? (
        <div className="ai">
          {active.aiLoading && <p className="muted">Asking {settings.geminiModel}…</p>}
          {active.aiError && ins && !active.aiLoading && (
            <>
              <p className="error">{active.aiError}</p>
              <div className="inline-form">
                <ModelSelect
                  value={settings.geminiModel}
                  models={settings.geminiModels}
                  freeOnly
                  onChange={(m) => {
                    updateSettings({ geminiModel: m });
                    void askAi(ins, false, m);
                  }}
                />
                <button className="btn btn-secondary" onClick={() => askAi(ins, true)}>
                  <Icon name="refresh" size={16} /> Retry
                </button>
              </div>
            </>
          )}
          {active.ai && <RichText text={active.ai} />}
          {active.ai && ins && !active.aiLoading && (
            <div className="ai-footer">
              <span className="muted small">
                {settings.geminiModel} · AI can be wrong. Double-check with the engine.
              </span>
              <button className="link-btn" onClick={() => askAi(ins, true)}>
                <Icon name="refresh" size={14} /> Regenerate
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="muted small">
          Want a written explanation?{' '}
          <button className="link-btn" onClick={props.onOpenSettings}>
            Add a free Gemini API key
          </button>{' '}
          in Settings.
        </p>
      )}
    </section>
  );
}
