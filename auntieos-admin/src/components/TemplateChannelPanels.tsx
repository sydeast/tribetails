import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getTemplateChannels,
  saveTemplateChannels,
  wordingErrorsFrom,
  type TemplateChannels,
  type TemplatePushChannel,
  type TemplateSmsChannel,
  type WordingErrors,
  type WordingField,
} from '../api/templateChannels';
import {
  SAVE_TEMPLATE_FIRST,
  addChannelLabel,
  channelSavedNotice,
  channelUnavailableReason,
  characterCount,
  localWordingError,
  saveChannelLabel,
  smsSegmentHint,
  type WordingChannel,
} from '../lib/templateChannelFormat';
import { GhostButton, PrimaryButton } from './Buttons';
import { Banner } from './Banner';
import { DenPanel, StatusPill } from './DenScreenKit';
import { useToast } from './Toast';

export interface TemplateChannelPanelsProps {
  /** The stored template, or null while a new one has not been saved yet. */
  templateId: string | null;
  /** Which of the two is on screen. The other stays mounted so a draft survives a tab switch. */
  active: WordingChannel;
}

type Load =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; channels: TemplateChannels };

type Draft = Record<WordingField, string>;

/** One notification's wording, as one section edits it. */
interface NoticeWording {
  /** Set when two or more notifications send this template: a save names it. */
  notificationKey: string | null;
  notificationLabel: string | null;
  fields: string[];
  sms: TemplateSmsChannel;
  push: TemplatePushChannel;
}

const draftOf = (c: NoticeWording): Draft => ({
  smsText: c.sms.text,
  pushTitle: c.push.title,
  pushBody: c.push.body,
});

/** What each field is called on screen, and in the sentences about it. */
const FIELD_LABEL: Readonly<Record<WordingField, string>> = {
  smsText: 'Text message',
  pushTitle: 'Title',
  pushBody: 'Message',
};

const FIELDS_OF: Readonly<Record<WordingChannel, readonly WordingField[]>> = {
  sms: ['smsText'],
  push: ['pushTitle', 'pushBody'],
};

/**
 * The sections one tab shows: one per notification when Template Routing sends
 * this template for two or more (#2151, operator ruling 2026-12-01, option
 * sections), else the template's one answer.
 */
export function noticeSections(channels: TemplateChannels): NoticeWording[] {
  const notices = channels.notices ?? [];
  if (notices.length > 1) return notices.map((n) => ({ ...n }));
  return [{ ...channels, notificationKey: null }];
}

/**
 * #1935: the Text message and Push notification tabs of the template editor.
 *
 * Mounted the first time either tab is opened, and it loads once for both, so
 * opening a template to fix its email costs no extra read. Each channel saves
 * on its own button and sends only itself: a text that fails a rule can never
 * hold up a push edit, and neither touches the email form beside it.
 *
 * A channel reads one of three ways, decided by the server: wording to edit;
 * "Not set" with a button to add it, when the notification sends that channel
 * and nobody has written it; or "Not set" with the reason and no button, when
 * nothing would ever send it.
 *
 * #2151: a template sent by two or more notifications shows one section per
 * notification in each tab, headed by its name, each saving its own wording.
 */
export function TemplateChannelPanels({ templateId, active }: TemplateChannelPanelsProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (templateId === null) return;
    let live = true;
    setLoad({ status: 'loading' });
    getTemplateChannels(templateId).then(
      (channels) => {
        if (live) setLoad({ status: 'ready', channels });
      },
      (err: unknown) => {
        if (live) setLoad({ status: 'error', message: err instanceof Error ? err.message : 'Could not load.' });
      },
    );
    return () => {
      live = false;
    };
  }, [templateId, attempt]);

  const onSaved = useCallback((channels: TemplateChannels) => setLoad({ status: 'ready', channels }), []);

  function body(channel: WordingChannel) {
    if (templateId === null) return <NotSet channel={channel} reason={SAVE_TEMPLATE_FIRST} />;
    if (load.status === 'loading') {
      return (
        <p className="template-editor__hint template-editor__loading" role="status" aria-live="polite">
          <span className="template-editor__spinner" aria-hidden="true" />
          Loading…
        </p>
      );
    }
    if (load.status === 'error') {
      return (
        <Banner
          tone="error"
          title="Couldn&rsquo;t load"
          trailing={<GhostButton label="Try again" onClick={() => setAttempt((n) => n + 1)} />}
        >
          {load.message}
        </Banner>
      );
    }
    const sections = noticeSections(load.channels);
    if (sections.length === 1) {
      return (
        <ChannelEditor
          key={`${attempt}`}
          templateId={templateId}
          channel={channel}
          notice={sections[0]!}
          idSuffix=""
          onSaved={onSaved}
        />
      );
    }
    return sections.map((notice, i) => (
      <section
        key={`${attempt}-${notice.notificationKey}`}
        className="template-editor__notice"
        aria-labelledby={`template-channel-${channel}-notice-${i}`}
        data-testid={`template-channel-${channel}-notice`}
      >
        <h3 className="template-editor__label" id={`template-channel-${channel}-notice-${i}`}>
          {notice.notificationLabel}
        </h3>
        <ChannelEditor
          templateId={templateId}
          channel={channel}
          notice={notice}
          idSuffix={`-${i}`}
          onSaved={onSaved}
        />
      </section>
    ));
  }

  return (
    <>
      {(['sms', 'push'] as const).map((channel) => (
        <div
          key={channel}
          id={`template-channel-panel-${channel}`}
          role="tabpanel"
          aria-labelledby={`template-channel-tab-${channel}`}
          hidden={active !== channel}
          data-channel={channel}
        >
          {/* No title of its own, like the email panel: the page heading and
              the open tab already name the channel. */}
          <DenPanel title="" className="template-editor__panel">
            {body(channel)}
          </DenPanel>
        </div>
      ))}
    </>
  );
}

function NotSet({ channel, reason, onAdd }: { channel: WordingChannel; reason: string | null; onAdd?: () => void }) {
  return (
    <div className="template-editor__notset" data-testid={`template-channel-${channel}-notset`}>
      <StatusPill tone="warning" label="Not set" />
      {reason ? <p className="template-editor__hint">{reason}</p> : null}
      {onAdd ? <GhostButton label={addChannelLabel(channel)} onClick={onAdd} /> : null}
    </div>
  );
}

interface ChannelEditorProps {
  templateId: string;
  channel: WordingChannel;
  notice: NoticeWording;
  /** Keeps each section's box ids apart when a tab shows more than one. */
  idSuffix: string;
  onSaved: (channels: TemplateChannels) => void;
}

/** One notification's text message, or its push, with its own draft and save. */
function ChannelEditor({ templateId, channel, notice, idSuffix, onSaved }: ChannelEditorProps) {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<Draft>(() => draftOf(notice));
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<WordingErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputs = useRef<Partial<Record<WordingField, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  // The field a chip drops its {{name}} into: the last one the operator was in.
  const lastFocused = useRef<WordingField | null>(null);
  const pendingCaret = useRef<{ field: WordingField; at: number } | null>(null);

  useEffect(() => {
    const pending = pendingCaret.current;
    if (!pending) return;
    pendingCaret.current = null;
    const el = inputs.current[pending.field];
    if (!el) return;
    el.focus();
    el.setSelectionRange(pending.at, pending.at);
  }, [draft]);

  const setField = useCallback((field: WordingField, value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    // Typing is the answer to the message beside the field.
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setSaveError(null);
  }, []);

  function insertField(name: string) {
    const candidates = FIELDS_OF[channel];
    const focused = lastFocused.current && candidates.includes(lastFocused.current) ? lastFocused.current : null;
    const field = focused ?? candidates[candidates.length - 1]!;
    const token = `{{${name}}}`;
    const el = inputs.current[field];
    const current = draft[field];
    // A box the operator has never been in has no caret worth reading (a
    // browser reports 0), so the field goes on the end of it.
    const start = focused ? (el?.selectionStart ?? current.length) : current.length;
    const end = focused ? (el?.selectionEnd ?? start) : start;
    pendingCaret.current = { field, at: start + token.length };
    setField(field, current.slice(0, start) + token + current.slice(end));
  }

  async function save() {
    if (saving) return;
    const limits: Record<WordingField, number> = {
      smsText: notice.sms.maxLength,
      pushTitle: notice.push.titleMaxLength,
      pushBody: notice.push.bodyMaxLength,
    };
    const found: WordingErrors = {};
    for (const field of FIELDS_OF[channel]) {
      const problem = localWordingError(FIELD_LABEL[field], draft[field], limits[field]);
      if (problem) found[field] = problem;
    }
    if (Object.keys(found).length > 0) {
      setFieldErrors((prev) => ({ ...prev, ...found }));
      return;
    }
    setSaving(true);
    setSaveError(null);
    const named = notice.notificationKey !== null ? { notificationKey: notice.notificationKey } : {};
    try {
      const next = await saveTemplateChannels(
        channel === 'sms'
          ? { templateId, ...named, sms: { text: draft.smsText } }
          : { templateId, ...named, push: { title: draft.pushTitle, body: draft.pushBody } },
      );
      // Only this section's boxes take the server's copy: a draft sitting in
      // the other tab, or under another notification, is not thrown away.
      const saved =
        notice.notificationKey === null
          ? next
          : (next.notices ?? []).find((n) => n.notificationKey === notice.notificationKey);
      if (saved) {
        setDraft((prev) =>
          channel === 'sms'
            ? { ...prev, smsText: saved.sms.text }
            : { ...prev, pushTitle: saved.push.title, pushBody: saved.push.body },
        );
      }
      setAdding(false);
      onSaved(next);
      showToast(channelSavedNotice(channel));
    } catch (err) {
      const refused = wordingErrorsFrom(err);
      if (refused && Object.keys(refused).length > 0) {
        setFieldErrors((prev) => ({ ...prev, ...refused }));
      } else {
        setSaveError(err instanceof Error ? err.message : 'Save failed.');
      }
    } finally {
      setSaving(false);
    }
  }

  function field(name: WordingField, max: number, multiline: boolean) {
    const id = `template-channel-${name}${idSuffix}`;
    const error = fieldErrors[name];
    const shared = {
      id,
      value: draft[name],
      disabled: saving,
      'aria-invalid': error ? (true as const) : undefined,
      'aria-describedby': error ? `${id}-error ${id}-count` : `${id}-count`,
      onFocus: () => {
        lastFocused.current = name;
      },
    };
    return (
      <div className="template-editor__field" key={name}>
        <span className="template-editor__labelrow">
          <label className="template-editor__label" htmlFor={id}>
            {FIELD_LABEL[name]}
          </label>
          <span className="template-editor__req" aria-hidden="true">
            *
          </span>
        </span>
        {multiline ? (
          <textarea
            {...shared}
            ref={(el) => {
              inputs.current[name] = el;
            }}
            className="template-editor__textarea"
            rows={name === 'smsText' ? 6 : 3}
            onChange={(e) => setField(name, e.target.value)}
          />
        ) : (
          <input
            {...shared}
            ref={(el) => {
              inputs.current[name] = el;
            }}
            type="text"
            className="template-editor__input"
            onChange={(e) => setField(name, e.target.value)}
          />
        )}
        {error ? (
          <p id={`${id}-error`} className="template-editor__field-error" role="alert">
            {error}
          </p>
        ) : null}
        <p id={`${id}-count`} className="template-editor__hint">
          {characterCount(draft[name], max)}
        </p>
        {name === 'smsText' && smsSegmentHint(draft.smsText) ? (
          <p className="template-editor__hint" data-testid="template-channel-sms-segments">
            {smsSegmentHint(draft.smsText)}
          </p>
        ) : null}
      </div>
    );
  }

  const state = notice[channel];
  if (!state.supported) {
    return <NotSet channel={channel} reason={channelUnavailableReason(channel, notice.notificationLabel)} />;
  }
  // Half-written push wording (a title and no message) is not "set" for the
  // sender, but it is there to read and finish, so it opens the form. Same
  // reading on Android and desktop.
  const hasWording =
    channel === 'sms'
      ? notice.sms.set
      : notice.push.set || notice.push.title.trim() !== '' || notice.push.body.trim() !== '';
  if (!hasWording && !adding) {
    return <NotSet channel={channel} reason={null} onAdd={() => setAdding(true)} />;
  }
  const fieldsId = `template-channel-${channel}-fields${idSuffix}`;
  return (
    <div className="template-editor__fields">
      {channel === 'sms' ? (
        field('smsText', notice.sms.maxLength, true)
      ) : (
        <>
          {field('pushTitle', notice.push.titleMaxLength, false)}
          {field('pushBody', notice.push.bodyMaxLength, true)}
        </>
      )}
      {notice.fields.length > 0 ? (
        <div className="template-editor__field">
          <span className="template-editor__label" id={fieldsId}>
            Fields you can use
          </span>
          <div className="template-editor__chips" role="group" aria-labelledby={fieldsId}>
            {notice.fields.map((name) => (
              <button
                key={name}
                type="button"
                className="template-editor__chip"
                disabled={saving}
                // Swallowed so the box keeps its caret through the click.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertField(name)}
              >
                <span className="template-editor__chip-plus" aria-hidden="true">
                  +
                </span>
                {`{{${name}}}`}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {saveError ? (
        <p className="template-editor__field-error" role="alert">
          {saveError}
        </p>
      ) : null}
      <div className="template-editor__channel-actions">
        <PrimaryButton
          label={saving ? 'Saving…' : saveChannelLabel(channel)}
          onClick={() => void save()}
          disabled={saving}
          busy={saving}
        />
      </div>
    </div>
  );
}
