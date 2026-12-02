import { useState } from 'react';
import type { TemplateSummary } from '../api/templates';
import { GhostButton } from '../components/Buttons';
import { Banner } from '../components/Banner';
import { DenScreenHeading } from '../components/DenScreenKit';
import { TemplateChannelPanels } from '../components/TemplateChannelPanels';
import { CHANNEL_LABEL, type WordingChannel } from '../lib/templateChannelFormat';
import './TemplateEditor.css';

/** What the Bank and this page say about a notification whose email was deleted. */
export const EMAIL_DELETED_NOTE =
  'The email for this notification was deleted. Its text message and push notification are still sent, and can be changed here.';

const KEPT_CHANNELS: readonly WordingChannel[] = ['sms', 'push'];

export interface KeptWordingEditorProps {
  template: TemplateSummary;
  onClose: () => void;
}

/**
 * #2098 (operator ruling 2026-12-01, option keep): the Template Bank entry for a
 * notification whose email template was deleted. Only the email went; the text
 * message and push wording are kept and still sent, so this page keeps the two
 * tabs that change them, with the template editor's own panels.
 */
export function KeptWordingEditor({ template, onClose }: KeptWordingEditorProps) {
  const [channel, setChannel] = useState<WordingChannel>('sms');
  return (
    <div className="screen template-editor">
      <DenScreenHeading
        crumbs={[{ label: 'Template bank', onSelect: onClose }, { label: template.title }]}
        title={CHANNEL_LABEL[channel]}
        accentTail="template"
        trailing={<GhostButton label="Cancel" onClick={onClose} />}
      />
      <Banner tone="warning" title="Email deleted" className="template-editor__error">
        {EMAIL_DELETED_NOTE}
      </Banner>
      <div className="template-editor__strip" role="tablist" aria-label="What this notification sends">
        {KEPT_CHANNELS.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            id={`template-channel-tab-${c}`}
            className="template-editor__tab"
            aria-selected={channel === c}
            aria-controls={`template-channel-panel-${c}`}
            onClick={() => setChannel(c)}
          >
            {CHANNEL_LABEL[c]}
          </button>
        ))}
      </div>
      <TemplateChannelPanels templateId={template.templateId} active={channel} />
    </div>
  );
}
