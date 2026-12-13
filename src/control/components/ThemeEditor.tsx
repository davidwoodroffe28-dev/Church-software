import { useState } from 'react';
import type { Template } from '@shared/types';
import { useStore } from '../store';
import { SlideView } from '../../shared-ui/SlideView';
import { Toggle } from './Toggle';

const FONT_CHOICES = ['Georgia, serif', "'IBM Plex Sans', sans-serif", "'Source Serif 4', serif", 'Helvetica, Arial, sans-serif', 'Verdana, sans-serif'];

const SAMPLE_TEXT = 'Amazing grace, how sweet the sound\nthat saved a wretch like me;';
const SAMPLE_SECONDARY_TEXT = 'Sublime gracia, cuán dulce el sonido\nque a un desdichado salvó;';

interface Props {
  theme: Template;
  onSave: (t: Template) => void;
  onCancel: () => void;
}

/** Full theme/template editor — font, size, color, alignment, effects, background — opened as a
 *  modal from the Library panel's Themes tab (same pattern as SongEditor for songs). */
export function ThemeEditor({ theme, onSave, onCancel }: Props) {
  const library = useStore((s) => s.library);
  const [draft, setDraft] = useState<Template>(structuredClone(theme));

  if (!library) return null;

  function update(patch: Partial<Template>) {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  const mediaForBackground = library.media.filter((m) => (draft.background.type === 'video' ? m.type === 'video' : m.type === 'image'));

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>Edit theme</h2>
        <div className="themes-editor-body">
          <div className="themes-preview-column">
            <div className="slide-monitor themes-monitor">
              <SlideView
                slide={{ kind: 'song', text: SAMPLE_TEXT, secondaryText: SAMPLE_SECONDARY_TEXT, background: draft.background, template: draft }}
                mode="full"
              />
            </div>
          </div>

          <div className="themes-props-column">
            <label>
              Name
              <input value={draft.name} onChange={(e) => update({ name: e.target.value })} />
            </label>

            <div className="mono column-title">FONT</div>
            <label>
              Family
              <select value={draft.fontFamily} onChange={(e) => update({ fontFamily: e.target.value })}>
                {FONT_CHOICES.map((f) => (
                  <option key={f} value={f}>{f.split(',')[0].replace(/'/g, '')}</option>
                ))}
              </select>
            </label>
            <label>
              Size ({draft.fontSize}px)
              <input type="range" min={24} max={120} value={draft.fontSize} onChange={(e) => update({ fontSize: Number(e.target.value) })} />
            </label>
            <label>
              Color
              <input type="color" value={draft.textColor} onChange={(e) => update({ textColor: e.target.value })} />
            </label>

            <div className="mono column-title">ALIGNMENT</div>
            <div className="align-toggle">
              {(['left', 'center', 'right'] as const).map((a) => (
                <button key={a} className={'align-btn' + (draft.textAlign === a ? ' align-btn-active' : '')} onClick={() => update({ textAlign: a })}>
                  {a}
                </button>
              ))}
            </div>

            <div className="mono column-title">EFFECTS</div>
            <Toggle checked={draft.lowerThird} onChange={(v) => update({ lowerThird: v })} label="Lower-third style" />
            <Toggle
              checked={!!draft.showSecondaryLanguage}
              onChange={(v) => update({ showSecondaryLanguage: v })}
              label="Show second language"
            />

            <div className="mono column-title">BACKGROUND</div>
            <div className="align-toggle">
              {(['color', 'image', 'video'] as const).map((t) => (
                <button
                  key={t}
                  className={'align-btn' + (draft.background.type === t ? ' align-btn-active' : '')}
                  onClick={() => update({ background: { type: t, value: t === 'color' ? '#0c0e11' : '' } })}
                >
                  {t}
                </button>
              ))}
            </div>
            {draft.background.type === 'color' ? (
              <label>
                Background color
                <input type="color" value={draft.background.value} onChange={(e) => update({ background: { type: 'color', value: e.target.value } })} />
              </label>
            ) : (
              <label>
                {draft.background.type === 'video' ? 'Video' : 'Image'} from Media library
                <select
                  value={draft.background.value}
                  onChange={(e) => update({ background: { type: draft.background.type, value: e.target.value } })}
                >
                  <option value="">— none —</option>
                  {mediaForBackground.map((m) => (
                    <option key={m.id} value={m.filePath}>{m.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        <div className="modal-actions">
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={() => onSave(draft)}>Save</button>
        </div>
      </div>
    </div>
  );
}
