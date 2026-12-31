import type { DocumentReference } from 'firebase-admin/firestore';
import { db } from './firestoreAdmin';
import { DEFAULT_TRAINS_VOICES, trainsVoicesFor, type WritingVoice } from './voiceTraining';

/**
 * #2932: which writing voice a portal reply, a KinTale and a KinTale comment
 * teach (and, since #2950, a sent draft: its choice and the owner's own words), chosen by the owner on each send (#2913 ruling).
 *
 * A broadcast or an email keeps the choice on its own row (`trainsVoices`),
 * because only staff read that row. These three cannot: the household reads
 * its messages and comments straight from Firestore, an Auntie reads every
 * KinTale, and neither may see that LAINA is involved. So the choice is kept
 * apart, in `voice_choices/{kind}__{id}`, which `firestore.rules` does not
 * name and therefore refuses to every client.
 *
 * Only a choice other than Auntie is written. A row with no record here
 * teaches Auntie, which is what every row written before the choice means.
 *
 * `auntieos-admin/web/functions/ownWriting.js` reads the collection by these
 * same ids. The two codebases deploy separately, so a test at each end pins
 * the names.
 */
export const VOICE_CHOICES_COLLECTION = 'voice_choices';

export type ChosenKind = 'inbox_reply' | 'kintale' | 'kintale_comment' | 'generated_draft';

export function voiceChoiceId(kind: ChosenKind, id: string): string {
  return `${kind}__${id}`;
}

export interface VoiceChoice {
  kind: ChosenKind;
  trainsVoices: WritingVoice[];
  /**
   * #2950: a sent draft also keeps the sentences in it the owner wrote
   * (`lib/draftVoice.ts`), which teach the voices above. Only a draft's record has it.
   */
  ownWords?: string;
  actorUid: string;
  atMs: number;
}

/** The record to keep for one send, or null when it teaches Auntie only. */
export function voiceChoiceFor(args: {
  kind: ChosenKind;
  requested: readonly WritingVoice[] | undefined;
  callerIsOwner: boolean;
  uid: string;
  atMs: number;
}): VoiceChoice | null {
  const voices = trainsVoicesFor(args.requested, args.callerIsOwner);
  if (voices.join() === DEFAULT_TRAINS_VOICES.join()) return null;
  return { kind: args.kind, trainsVoices: voices, actorUid: args.uid, atMs: args.atMs };
}

export function voiceChoiceRef(kind: ChosenKind, id: string): DocumentReference {
  return db().collection(VOICE_CHOICES_COLLECTION).doc(voiceChoiceId(kind, id));
}
