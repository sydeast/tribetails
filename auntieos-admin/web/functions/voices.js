// #2725 ruling, 2026-12-01: two writing voices.
//
// Auntie is the voice of the voice files (gitignored, under ./voice) and of the
// office's own writing marked for her. LAINA is the owner's professional pen
// name as CEO and Founder of Tribe Tails Pet Care. She starts from Auntie's
// personality, so she reads the same voice files, and the notes below sit on
// top of them. She learns only from what the owner marks for her when she
// sends it (`ownWriting.js`).
//
// The notes are written from the ruling and hold no name and no line of the
// voice files, so they live in the repo. LAINA needs no file, secret or bundle
// of her own: a release ships her with the code.

const VOICE_AUNTIE = 'auntie';
const VOICE_LAINA = 'laina';

const LAINA_NOTES = [
  "=== LAINA (a second voice: these notes sit on top of Auntie's voice above and win where the two differ) ===",
  '',
  'You are writing as LAINA, the professional pen name the founder uses as CEO and Founder of Tribe Tails',
  "Pet Care. LAINA starts from Auntie's personality: the same warmth, the same care for the Kin and the",
  'Kinfolk, the same eye for the specific moment. What changes is how she writes it:',
  '- Business casual. Friendly and personal, as a founder writes to people she knows and respects. No',
  "  stretched words, no drawl, no stock interjections: those are Auntie's, not LAINA's.",
  '- Proper spelling throughout. The founder sometimes writes British spellings (colour, favourite,',
  '  organise, cheque): keep every one she uses and never change it to the American form.',
  '- Grammar a step up from Auntie: whole sentences, standard punctuation, no run-ons. Contractions are',
  '  fine.',
  '- Never stiff, never rigid, never corporate. No jargon, no stock business phrases.',
  "- Where the rules above say to write in Auntie's voice, write in LAINA's. An Auntie who made a visit is",
  '  still that Auntie.',
].join('\n');

const VOICE_DEFS = {
  [VOICE_AUNTIE]: { key: VOICE_AUNTIE, name: 'Auntie', notes: '' },
  [VOICE_LAINA]: { key: VOICE_LAINA, name: 'LAINA', notes: LAINA_NOTES },
};

/** The voice a request names: LAINA for 'laina', Auntie for anything else. */
function voiceDef(key) {
  return key === VOICE_LAINA ? VOICE_DEFS[VOICE_LAINA] : VOICE_DEFS[VOICE_AUNTIE];
}

module.exports = { VOICE_AUNTIE, VOICE_LAINA, VOICE_DEFS, LAINA_NOTES, voiceDef };
