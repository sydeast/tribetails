import { db } from '../lib/firestoreAdmin';

/**
 * #2098 (operator ruling 2026-12-01, option keep): deleting a template deletes
 * its email only. The notification's text message and push wording are kept
 * and still sent (the senders read `smsTemplates` / `pushTemplates` on their
 * own), so the Template Bank keeps an entry for that notification where the
 * wording can still be read and changed through `getTemplateChannels` /
 * `saveTemplateChannels`.
 *
 * An entry is listed for every catalog notification whose own email template
 * (`templates.email`) is gone from `emailTemplates` while text message or push
 * wording for it is still stored. It carries `emailDeleted: true` and the
 * notification's name, and never a subject or body: there is no email.
 *
 * Loaded lazily by `listTemplates`, so the catalog is not charged to every
 * function's cold start.
 */
export interface KeptWordingEntry {
  templateId: string;
  title: string;
  emailDeleted: true;
}

const hasWords = (data: Record<string, unknown> | undefined, fields: readonly string[]): boolean =>
  fields.some((f) => typeof data?.[f] === 'string' && (data[f] as string).trim() !== '');

export async function keptWordingEntries(): Promise<KeptWordingEntry[]> {
  const { channelSupportFor } = await import('../lib/templateChannelWording.js');
  const { NOTIFICATION_CATALOG } = await import('../notifications/catalog.js');
  const emailIds = [
    ...new Set(
      Object.values(NOTIFICATION_CATALOG)
        .filter((d) => d.external !== true)
        .map((d) => d.templates.email)
        .filter((id): id is string => typeof id === 'string' && id !== ''),
    ),
  ];
  if (emailIds.length === 0) return [];
  const firestore = db();
  const emails = await firestore.getAll(...emailIds.map((id) => firestore.doc(`emailTemplates/${id}`)));
  const gone = emailIds.filter((_, i) => emails[i]?.exists !== true);
  const out: KeptWordingEntry[] = [];
  for (const id of gone) {
    const support = channelSupportFor(id);
    if (!support.def) continue;
    const [sms, push] = await Promise.all([
      support.smsId ? firestore.doc(`smsTemplates/${support.smsId}`).get() : null,
      support.pushId ? firestore.doc(`pushTemplates/${support.pushId}`).get() : null,
    ]);
    const kept =
      hasWords(sms?.exists ? (sms.data() as Record<string, unknown>) : undefined, ['text']) ||
      hasWords(push?.exists ? (push.data() as Record<string, unknown>) : undefined, ['title', 'body']);
    if (kept) out.push({ templateId: id, title: support.def.label, emailDeleted: true });
  }
  return out.sort((a, b) => a.templateId.localeCompare(b.templateId));
}
