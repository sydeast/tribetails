// #2424 ruling, 2026-11-20, and #2867, 2026-12-03: Ask Auntie's voice learns
// from what the owner wrote herself, and never from an Auntie, as style
// examples with every name and contact detail replaced.
//
// Every name here is invented. Runs with or without the voice corpus.

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { modelReply } = require('./fixtures/modelReply');
const own = require('../ownWriting.js');
const gen = require('../generate.js');
const names = require('../sampleNames.js');

// ---- a Firestore double with orderBy, limit and collection groups ----------

function makeDb(data, { failing = [] } = {}) {
  const drafts = [];
  function query(name, rows) {
    const q = {
      _rows: rows,
      where(field, op, value) {
        return query(name, this._rows.filter((r) => (op === 'in' ? value.includes(r[field]) : r[field] === value)));
      },
      orderBy(field, dir) {
        const sorted = [...this._rows].sort((a, b) => {
          const x = a[field];
          const y = b[field];
          if (x === y) return 0;
          return (x > y ? 1 : -1) * (dir === 'desc' ? -1 : 1);
        });
        return query(name, sorted);
      },
      limit(n) {
        return query(name, this._rows.slice(0, n));
      },
      async get() {
        if (failing.includes(name)) throw new Error('unavailable');
        return { docs: this._rows.map((r) => ({ id: r.id, exists: true, data: () => r })) };
      },
      doc(id) {
        if (!id) {
          const newId = `draft_${drafts.length + 1}`;
          return { id: newId, async set(obj) { drafts.push({ id: newId, ...obj }); } };
        }
        const found = rows.find((r) => r.id === id);
        return { id, async get() { return { id, exists: !!found, data: () => found }; }, async set(obj) { drafts.push({ id, ...obj }); } };
      },
    };
    return q;
  }
  return {
    _drafts: drafts,
    collection: (name) => query(name, (data[name] || []).slice()),
    async getAll(...refs) {
      if (failing.includes('getAll')) throw new Error('unavailable');
      return Promise.all(refs.map((ref) => ref.get()));
    },
    collectionGroup: (name) => query(`group:${name}`, Object.entries(data)
      .filter(([path]) => path === name || path.endsWith(`/${name}`))
      .flatMap(([, rows]) => rows)),
  };
}

// Two households and their people, two Aunties, and a Kin whose name is an
// everyday word. "Will" is a household person whose name is also a word.
const KINFOLK = [
  { id: 'h1', firstName: 'Ottoline', lastName: 'Vashti', emergencyContacts: [{ name: 'Grisholm Tarrow', phone: '555-0100' }] },
  { id: 'h2', firstName: 'Leopold', lastName: 'Quince' },
  { id: 'h3', firstName: 'Will', lastName: 'Ambry' },
];
const KIN = [
  { id: 'k1', kinfolkId: 'h1', name: 'Marzipan', species: 'cat' },
  { id: 'k2', kinfolkId: 'h1', name: 'Bramblewick', species: 'dog', status: 'inactive' },
  { id: 'k3', kinfolkId: 'h2', name: 'Sprocket', species: 'dog' },
];
// #2867: 's0' is the owner, 's1' an Auntie. Who holds the owner claim is
// Auth's answer in production; here it is this list.
const OWNER = 's0';
const AUNTIE = 's1';
const OWNERS = async (uids) => new Set(uids.filter((uid) => uid === OWNER));
const VOICE = 'we will be there soon. thanks for the note, the walk was lovely and the water is fresh. may i say so.';

function tribeData(extra = {}) {
  return {
    kinfolk: KINFOLK,
    kin: KIN,
    families: [{ id: 'h1', displayName: 'The Vashti Household' }, { id: 'h2' }],
    'families/h1/members': [{ id: 'u1', displayName: 'catch@hanasamku.com', firstName: 'Otti' }],
    'families/h1/secondaryKinfolk': [{ id: 'p1', name: 'Perpetua Vashti' }],
    'families/h2/kin': [{ id: 'fk3', name: 'Sprocket', legacyKinId: 'k3' }],
    clients: [],
    staff: [{ id: 's1', displayName: 'Wrenna Ashdown', staffRole: 'auntie' }],
    users: [{ id: 's0', firstName: 'Corvina', lastName: 'Pell' }],
    conversations: [
      { id: 'h1', kinfolkName: 'Ottoline Vashti', lastMessageAtMs: 300 },
      { id: 'h2', kinfolkName: 'Leopold Quince', lastMessageAtMs: 200 },
    ],
    'conversations/h1/messages': [
      { id: 'm1', senderRole: 'auntie', senderUid: OWNER, body: '<p>Hi Ottoline, Marzipan was a sweetheart today and Bramblewick\'s bowl is put away. Call me at (555) 010-2233 or write to e2e-admin@tribetails.com.</p>', createdAtMs: 290 },
      { id: 'm4', senderRole: 'auntie', senderUid: OWNER, body: 'Hi Ottoline, Marzipan was a sweetheart today and we had a long cuddle on the couch. Talk soon!', createdAtMs: 285 },
      { id: 'm2', senderRole: 'kinfolk', body: 'Thank you so much, this is the household writing and it never trains the voice at all.', createdAtMs: 280 },
    ],
    'conversations/h2/messages': [
      { id: 'm3', senderRole: 'auntie', senderUid: OWNER, body: 'Leopold, Sprocket and I took the long loop past 1234 Juniper Hollow Lane today, and Dr. Fenwick says hello.', createdAtMs: 190 },
    ],
    sms_messages: [
      { id: 't1', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: OWNER, body: 'On my way now, Will. The gate code 48213 worked fine and Sprocket is fed.', kinfolkName: 'Leopold Quince', timestamp: '2026-11-10T10:00:00.000Z' },
      { id: 't4', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: OWNER, body: 'On my way now, Will. Sprocket is fed and the water bowl is full again.', kinfolkName: 'Leopold Quince', timestamp: '2026-11-10T09:00:00.000Z' },
      { id: 't2', direction: 'inbound', body: 'This came in from the household and is long enough to count if it were ours.', timestamp: '2026-11-11T10:00:00.000Z' },
      { id: 't3', direction: 'outbound', body: 'A carrier record with no mirror marker, long enough to count if it were ours.', timestamp: '2026-11-12T10:00:00.000Z' },
    ],
    emails: [
      { id: 'e1', direction: 'outbound', body: 'Will you leave the spare key with Perpetua? See https://hanasamku.com/portal for the schedule. Thanks!', kinfolkName: 'Ottoline Vashti', timestamp: '2026-11-09T10:00:00.000Z' },
    ],
    kin_care_reports: [
      { id: 'r1', status: 'SENT', authorId: OWNER, sentByUid: OWNER, bodyCopy: 'Marzipan met me at the door and we sat in the sun for a while before supper.', kinfolkName: 'Ottoline Vashti', authorDisplayName: 'Wrenna Ashdown', sentAt: '2026-11-08T10:00:00.000Z', createdAt: '2026-11-08T09:00:00.000Z' },
      { id: 'r6', status: 'SENT', authorId: OWNER, sentByUid: OWNER, bodyCopy: 'Marzipan sat with me in the sun for a while before supper, purring the whole time.', kinfolkName: 'Ottoline Vashti', authorDisplayName: 'Wrenna Ashdown', sentAt: '2026-11-08T08:00:00.000Z', createdAt: '2026-11-08T07:00:00.000Z' },
      { id: 'r2', status: 'SENT', sourceDraftId: 'd9', bodyCopy: 'Published from a generated draft, so this one is never a style example at all.', sentAt: '2026-11-08T11:00:00.000Z', createdAt: '2026-11-08T10:30:00.000Z' },
      { id: 'legacy_r3', status: 'SENT', sentVia: 'legacy_visit_logs', bodyCopy: 'An old imported visit log that came over in the migration from the old system.', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'r4', status: 'DRAFT', bodyCopy: 'A tale still in the composer is not sent, so it is not one of ours yet either.', createdAt: '2026-11-08T12:00:00.000Z' },
      { id: 'r5', status: 'SENT', authorId: OWNER, sentByUid: OWNER, bodyCopy: 'Sprocket chased the ball round and round the yard and then flopped down for a nap in the shade.', kinfolkName: 'Leopold Quince', sentAt: '2026-11-07T10:00:00.000Z', createdAt: '2026-11-07T09:00:00.000Z' },
    ],
    'kin_care_reports/r1/comments': [
      { id: 'c1', authorRole: 'admin', authorUid: OWNER, body: 'So glad Marzipan had a good day, Ottoline. More sun tomorrow if it holds.', createdAtMs: 50 },
      { id: 'c2', authorRole: 'kinfolk', body: 'A comment the household wrote, which is theirs and never a style example.', createdAtMs: 60 },
    ],
    broadcasts: [
      { id: 'b1', body: 'Hello {{firstName}}, the holiday calendar is open and we would love to see your Kin.', actorUid: OWNER, sentAtMs: 400 },
    ],
    // #2489: what the office sent from Communicate and the Inbox.
    external_messages: [
      { id: 'x1', actorUid: OWNER, channel: 'email', wordsFrom: 'office', mirrored: false, body: 'Thanks so much for the lovely note, it made the whole office smile this afternoon.', sentAtMs: 500 },
      { id: 'x2', actorUid: OWNER, channel: 'sms', wordsFrom: 'office', mirrored: true, body: 'Mirrored text that is read from the texts list once and never twice over.', sentAtMs: 510 },
      { id: 'x3', actorUid: OWNER, channel: 'email', wordsFrom: 'draft', mirrored: false, sentAtMs: 520 },
      { id: 'x4', actorUid: OWNER, channel: 'email', body: 'A row with no mark on it, long enough to count if it were marked as ours.', sentAtMs: 530 },
      { id: 'x5', actorUid: OWNER, channel: 'sms', wordsFrom: 'office', mirrored: false, body: 'Thank you for the kind words, we loved reading them and smiled all through the afternoon.', sentAtMs: 540 },
      { id: 'x6', actorUid: OWNER, channel: 'email', wordsFrom: 'office', mirrored: false, sentAtMs: 550, bodyLength: 80 },
    ],
    generated_drafts: [
      { id: 'd1', generated_copy: 'Sprocket chased the ball round and round the yard and then flopped down for a nap in the shade.', createdOn: '2026-11-07T08:00:00.000Z' },
    ],
    ...extra,
  };
}

const TRIBE_NAMES = ['Ottoline', 'Vashti', 'Grisholm', 'Tarrow', 'Leopold', 'Quince', 'Ambry', 'Marzipan', 'Bramblewick', 'Sprocket', 'Perpetua', 'Otti', 'Wrenna', 'Ashdown', 'Corvina', 'Pell', 'Fenwick', 'Juniper'];

const silence = async (fn) => {
  const logs = [];
  const orig = { log: console.log, error: console.error };
  console.log = (...a) => logs.push(a.map(String).join(' ') + JSON.stringify(a));
  console.error = (...a) => logs.push(a.map(String).join(' ') + JSON.stringify(a));
  try {
    return { value: await fn(), logs };
  } finally {
    console.log = orig.log;
    console.error = orig.error;
  }
};

beforeEach(() => own.resetOwnWritingCache());

describe('contact details in the office\'s own writing', () => {
  it('emails, phones, links, addresses, long numbers and merge tokens become placeholders', () => {
    const out = own.withoutIdentifiers(
      'Write to pawsome@hanasamku.com or call +1 (555) 010-2233, see www.hanasamku.com/x and tribetails.com, ' +
      'we are at 1234 Juniper Hollow Lane, code 48213. Hi {{firstName}}.',
    );
    assert.strictEqual(
      out,
      'Write to [email] or call [phone], see [link] and [link], we are at [address], code [number]. Hi [Kinfolk].',
    );
    assert.strictEqual(own.hasIdentifier(out.replace(/\[(?:email|phone|link|address|number)\]/g, '')), false);
  });
  it('keeps clock times, prices and short numbers', () => {
    assert.strictEqual(own.withoutIdentifiers('See you at 10:30, $40 for 2 visits.'), 'See you at 10:30, $40 for 2 visits.');
  });
});

describe('the names on a household record', () => {
  it('finds every name field, nested contacts included, and skips the business name', () => {
    const found = own.namesInRecord({
      firstName: 'Ottoline', lastName: 'Vashti', businessName: 'Not A Name Co', fileName: 'x.jpg',
      emergencyContacts: [{ name: 'Grisholm Tarrow', phone: '555-0100' }], emergencyContactName: 'Perpetua',
    });
    assert.deepStrictEqual(found.sort(), ['Grisholm Tarrow', 'Ottoline', 'Perpetua', 'Vashti']);
  });
});

describe('one example made safe', () => {
  const roster = () => own.addNames(own.addNames(new Map(), 'kin', ['Marzipan', 'Sprocket']), 'kinfolk', ['Ottoline Vashti', 'Will Ambry']);
  const vocab = new Set(['will', 'the', 'thanks', 'you', 'may', 'tell']);
  it('replaces each Tribe name with its numbered placeholder, possessive and plural included', () => {
    const found = new Map();
    const out = own.scrubExample('Ottoline, Marzipan\'s bowl and the two Sprockets are fine. OTTOLINE!', roster(), [], vocab, found);
    assert.strictEqual(out, '[Kinfolk], [Kin]\'s bowl and the two [Kin 2]s are fine. [Kinfolk]!');
    assert.deepStrictEqual([...found.keys()].sort(), ['marzipan', 'ottoline', 'sprocket']);
  });
  it('a name that is also an everyday word is replaced in any case', () => {
    const out = own.scrubExample('Will, we will be by at noon.', roster(), [], vocab, new Map());
    assert.strictEqual(out, '[Kinfolk], we [Kinfolk] be by at noon.');
  });
  it('a name inside brackets is still a name; only a placeholder of our own is left alone', () => {
    const out = own.scrubExample('[Marzipan: one pill] and [Fenwick called], [email] and [Kin 2].', roster(), [], vocab, new Map());
    assert.strictEqual(out, '[[Kin]: one pill] and [[Name] called], [email] and [Kin 2].');
  });
  it('an everyday-word name in lowercase is replaced but not handed to the draft check', () => {
    const found = new Map();
    const withHappy = own.addNames(roster(), 'kin', ['Happy']);
    const vocabHappy = new Set([...vocab, 'happy', 'we', 'say']);
    assert.strictEqual(own.scrubExample('We had a happy walk.', withHappy, [], vocabHappy, found), 'We had a [Kin] walk.');
    assert.ok(!found.has('happy'));
    own.scrubExample('Say hi to Happy for me.', withHappy, [], vocabHappy, found);
    assert.ok(found.has('happy'));
  });
  it('a household person named for a month is replaced, and the month alone keeps its capital', () => {
    const withApril = own.addNames(roster(), 'kinfolk', ['April Dunmore']);
    assert.ok(withApril.has('april'));
    assert.strictEqual(
      own.scrubExample('April, see you Monday in March.', withApril, [], vocab, new Map()),
      '[Kinfolk], see you Monday in March.',
    );
    assert.strictEqual(own.scrubExample('See you Monday in April.', roster(), [], new Set([...vocab, 'see']), new Map()), 'See you Monday in April.');
  });
  it('a name in lowercase that is not an everyday word is still replaced', () => {
    assert.strictEqual(own.scrubExample('marzipan ate.', roster(), [], vocab, new Map()), '[Kin] ate.');
  });

  it('#2725: a lowercase roster name is replaced in a sent message too', () => {
    const out = own.scrubExample('thank you ottoline and marzipan for a lovely afternoon together.', roster(), [], vocab, new Map());
    assert.doesNotMatch(out, /ottoline|marzipan/i);
  });
  it('a capitalised word nothing vouches for becomes [Name], everyday words and brand words stay', () => {
    const out = own.scrubExample('Thanks! Dr. Fenwick Oakhurst says the Kin may go out on Monday.', roster(), [], vocab, new Map());
    assert.strictEqual(out, 'Thanks! Dr. [Name] says the Kin may go out on Monday.');
  });
  it('names on the row itself are replaced even when the roster lacks them', () => {
    const out = own.scrubExample('Tell Hollis I said hi.', roster(), ['Hollis'], vocab, new Map());
    assert.strictEqual(out, 'Tell [Kinfolk] I said hi.');
  });
  it('mid-sentence, a capital is a name even when the word is an everyday one', () => {
    // "Rose" is not in the roster; the voice files write "rose" in lowercase.
    const out = own.scrubExample('The sun rose early. Say hi to Rose for me.', roster(), [], new Set([...vocab, 'rose', 'say']), new Map());
    assert.strictEqual(out, 'The sun rose early. Say hi to [Name] for me.');
  });
  it('at the start of a line an everyday word keeps its capital', () => {
    const out = own.scrubExample('Hi [Kinfolk],\n\nThe walk was lovely.', roster(), [], vocab, new Map());
    assert.strictEqual(out, 'Hi [Kinfolk],\n\nThe walk was lovely.');
  });
});

describe('the roster', () => {
  it('a field holding two people gives each of them, and an email is no name', () => {
    const roster = own.addNames(new Map(), 'kinfolk', ['Ottoline & Leopold Quince', 'Perpetua and Grisholm', 'Corvina/Pell', 'catch@hanasamku.com']);
    for (const key of ['ottoline', 'leopold', 'quince', 'perpetua', 'grisholm', 'corvina', 'pell']) assert.ok(roster.has(key), key);
    assert.ok(![...roster.keys()].some((k) => k.includes('catch') || k.includes('hanasamku')));
  });
  it('words a household name is built with are not names of their own', () => {
    const roster = own.addNames(new Map(), 'kinfolk', ['The Vashti Household']);
    assert.ok(roster.has('vashti') && roster.has('the vashti household'));
    assert.ok(!roster.has('the') && !roster.has('household'));
  });
});

describe('household specifics: an example is a style sample only', () => {
  const MUST_DROP = {
    digit: [
      'See you at 10:30 tomorrow, the walk went well.',
      'That comes to $40 for the two visits this week.',
      'Back on the 3rd, we will see everyone then.',
    ],
    time: [
      'I will be by around noon to check on everyone.',
      'See you at seven o\'clock, all is well here.',
      'Dropping in by six pm, all is well here.',
      'See you after 5 p.m. tomorrow.',
      'I will be there around six tonight.',
      'See you at seven thirty, all is well here.',
      'Back by half past four with everyone fed.',
      'Dinner went down at quarter to six.',
    ],
    money: [
      'That comes to forty dollars for the week.',
      'It was twenty bucks at the shop.',
      'Your invoice is ready whenever you are.',
      'Thanks for the payment, your balance is all clear.',
      'Thanks, I got your Venmo this morning.',
      'I added the tip to your account credit.',
    ],
    diet: [
      'Half a can at breakfast, as always.',
      'Two scoops in the bowl and fresh water.',
      'She is on a raw diet now, so no kibble.',
      'He only gets wet food in the evening.',
    ],
    entry: [
      'The gate sticks a little, so give it a shove.',
      'I left the spare key under the mat for you.',
      'The back door was open when I arrived.',
      'I set the alarm and locked up behind me.',
      'The lockbox is on the side of the house.',
      'The code changed, so I used the new one.',
      'Your keychain is on the hook by the fridge.',
      'I disarmed it on my way in and armed it again when I left.',
      'The combo worked first try, all good.',
      'The gatepost is a little wobbly again.',
      'The back window was unlatched, so I closed it.',
      'The backdoor sticks in the rain.',
      'The padlock on the shed is new.',
      'The housekey is with the neighbour now.',
      'The passkey worked fine today.',
      'I closed the back window before I left.',
      'The kitchen window was open a crack, so I shut it.',
      'Everyone came in through the dog flap after the rain.',
      'I left everything on the porch for you.',
      'The slider in the den sticks a little.',
      'Your neighbour has the other set now.',
      'I let myself in through the side and all was quiet.',
      'I came in through the back and all was quiet.',
      'I went in by the side gate as usual.',
      'Came in the back way since the front was stuck.',
      'I came round the side yard as usual.',
      'I parked in the driveway and all was quiet.',
      'We cut through the alley on the way in.',
    ],
    away: [
      'Hope you have a wonderful trip, we will take good care of everyone while you are away.',
      'See you when you are back Sunday, all is well here.',
      'Back Sunday? We will be ready for you.',
      'Enjoy your vacation, everyone is settled.',
      'Safe travels home, everyone is happy.',
      'Hope the flight was smooth and you landed safely.',
      'Welcome home, everyone was so good while you were gone.',
      'She misses you but is eating well.',
      'I brought the mail and the packages inside.',
      'The bins went out and the house is quiet.',
      'Let me know when you get back and I will stop by.',
      'Enjoy your holiday, we have everything here.',
      'See you when you come home, all is well.',
      'We will be here until you come back.',
      'Everyone has been good since you have been gone.',
      'Before you leave, let me know where the leash is.',
      'See you Sunday, have fun!',
      'Have a great week away, everyone is fine.',
      'Hope you had fun while you were in Tumbleford!',
      'Hope everything is going great in Quillbury!',
      'Welcome back from Ostermere!',
      'Off to Brackenmoor already? Have fun!',
      'Hope the flight back from Ostermere was smooth.',
      'Hope you are having fun in [Name], all is well.',
      'Enjoy your time off, everyone is settled.',
      'Have a great time at the lake house.',
      'Hope the drive up north was easy.',
      'Hope the wedding was lovely, everyone is fine here.',
    ],
    medicine: [
      'She took half a pill of gabapentin with her supper.',
      'Gave him the Apoquel with breakfast, no fuss at all.',
      'Her medication is in the cupboard above the sink.',
      'Ear drops went in twice a day as you asked.',
      'He gets one tablet every eight hours.',
      'The flea treatment is due again soon.',
    ],
    health: [
      'She threw up a little after dinner but seemed fine.',
      'The stitches look clean and dry today.',
      'He was limping a little on the back leg.',
      'The vet said to keep an eye on her appetite.',
      'His allergies are better this week.',
      'She wore the cone all afternoon like a champ.',
    ],
    behaviour: [
      'He growled at the mail carrier again.',
      'Keep her away from the other cat, she bites.',
      'She tried to escape when the delivery came.',
      'He gets anxious when the thunder starts.',
      'Do not let him off the leash near the pond.',
      'There was an accident on the rug, all cleaned up.',
      'She spent most of the visit hiding under the bed.',
      'He hid behind the couch until I sat down.',
      'He barks at people walking past the house.',
      'She was a little shy at first but warmed up to me.',
      'He is scared of the vacuum, so I left it.',
      'She gets nervous around strangers.',
      'He does not like other dogs on the trail.',
      'She jumps on people when they come in.',
      'He was shaking during the storm, so we cuddled.',
      'She chewed the corner of the rug again.',
      'She would not come out from the closet.',
      'He hates the vacuum, so I left it in the cupboard.',
      'She snaps at the other cat over the food bowl.',
      'He scratched at the couch until I gave him a toy.',
      'He growled at the mailman.',
      'She bit my hand when I reached for the bowl.',
      'She snuck out past me at the door.',
      'He was very standoffish at first.',
      'He went for the other dog at the park.',
      'He is not good with kids.',
      'He tucked himself under the dresser all visit.',
      'She did not want to come out of her crate.',
      'He tore up the couch cushion.',
      'He grumbled at the delivery driver.',
      'He was clingy all visit.',
      'She doesn\u2019t like the vacuum at all.',
    ],
    address: [
      'We took the long way down Quarry Road and back.',
      'We walked past Old Quarry Road and back again.',
      'We walked all the way to the end of Larkspur Lane.',
      'She loves the walk up Main Street in the morning.',
      'The new apartment is so bright and sunny.',
      'We met at the corner of the two big roads.',
      'turned onto maple rd, see you soon',
    ],
  };
  for (const [kind, texts] of Object.entries(MUST_DROP)) {
    it(`drops ${kind} wording`, () => {
      for (const t of texts) assert.notStrictEqual(own.householdSpecific(t), null, t);
    });
  }
  it('drops an example whose placeholder stood for a phone, an address or a long number', () => {
    for (const t of ['Call me on [phone] any time.', 'See you at [address] soon.', 'Use [number] at the side.']) {
      assert.notStrictEqual(own.householdSpecific(t), null, t);
    }
  });
  const MUST_SURVIVE = [
    'Thank you so much! It was a joy to spend the afternoon with your Kin. Talk soon!',
    'We had a lovely long walk, fresh water in the bowl and lots of cuddles on the couch before I left.',
    'Hi [Kinfolk], all went well today. [Kin] and [Kin 2] played in the yard and then napped in the sun.',
    'The clock in the hall chimed while we played with the monkey toy.',
    'She curled up on her pillow and we refilled the water bowl before heading off.',
    'The road was quiet and by the way, the leaves are turning.',
    'Missing you already, see you next time. Lots of love from the Tribe!',
    'Happy holidays from all of us, and thank you for a wonderful year.',
    'We played indoors while it rained and then had a little nap together.',
    'Thank you for trusting us with your family, it means the world. Talk soon!',
    'Sending lots of love and tail wags your way, see you next visit!',
    'Everyone was fed, cuddled and settled before I headed out for the night.',
    'Have a wonderful weekend, and thanks again for the kind note.',
    'I will reply right away, thank you for checking in with us.',
    'What a terrific afternoon of play, belly rubs and a long nap.',
    'All tucked in and happy, fresh water in every bowl.',
    'She was so happy to see me and we played fetch until she was tired out.',
    'Time flew by, we had such fun this afternoon.',
    'She loved her ear scratches and her new chew toy today.',
    'Got everything squared away, bowls clean and water fresh.',
    'I will snap a few photos for you next visit, she looked so cute.',
    'Every little moment lands just right when we play together.',
    'We said goodnight to Pebblesworth and turned in.',
    'She napped in Pebblesworth\u2019s bed all afternoon, so cozy.',
    'Enjoy your weekend, and thanks again for the kind words!',
    'See you in December, happy holidays from all of us!',
    'Welcome to the Tribe, we are thrilled to meet everyone.',
    'In the end we played until dinner and then had a long nap.',
    'A little bit of sunshine today and lots of belly rubs.',
    'Hope you enjoy the photos, everyone had a great day.',
    'We watched the birds while they napped in the sun.',
    'Loved visiting Pebblesworth today, such a sweet visit.',
    'We enjoyed Pebblesworth so much this afternoon.',
    'We played fetch in the back yard until everyone was tired.',
    'A little bit at a time, everyone ate their supper.',
  ];
  it('keeps plain sign-offs and generic visit wording, two Kin placeholders included', () => {
    for (const t of MUST_SURVIVE) assert.strictEqual(own.householdSpecific(t), null, t);
  });
  it('of the six builder fixture examples that reach the scrub, the KinTale comment and the broadcast survive', () => {
    const data = tribeData();
    const sent = {
      m1: data['conversations/h1/messages'][0].body,
      m3: data['conversations/h2/messages'][0].body,
      t1: data.sms_messages[0].body,
      r1: data.kin_care_reports[0].bodyCopy,
      c1: data['kin_care_reports/r1/comments'][0].body,
      b1: data.broadcasts[0].body,
    };
    const kept = Object.entries(sent).filter(([, body]) => own.householdSpecific(own.plainText(body)) === null).map(([id]) => id);
    assert.deepStrictEqual(kept, ['c1', 'b1']);
  });
  it('when the newest of a kind hold specifics, the next ones of that kind are sent', async () => {
    const data = tribeData({
      broadcasts: [
        { id: 'b1', body: 'Holiday visits are booking up, the door is always open for your Kin.', actorUid: OWNER, sentAtMs: 905 },
        { id: 'b2', body: 'Remember the flea season is here, so ask us about a reminder.', actorUid: OWNER, sentAtMs: 904 },
        { id: 'b3', body: 'Our rates change in January to forty dollars a visit for everyone.', actorUid: OWNER, sentAtMs: 903 },
        { id: 'b4', body: 'Thank you all for a wonderful year of walks, naps and cuddles.', actorUid: OWNER, sentAtMs: 902 },
        { id: 'b5', body: 'We are so grateful for every one of you and your Kin this season.', actorUid: OWNER, sentAtMs: 901 },
      ],
    });
    const { value, logs } = await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'auntie', OWNERS));
    assert.strictEqual((value.text.match(/\[Broadcast\]/g) || []).length, 2);
    assert.match(value.text, /wonderful year of walks/);
    assert.match(value.text, /so grateful for every one/);
    assert.doesNotMatch(value.text, /door is always open|flea season|forty dollars/);
    assert.match(logs.join('\n'), /specifics/);
  });
  it('a place after "enjoy" or "visiting" drops once the replacing makes it a name; a Kin there stays', () => {
    const roster = own.addNames(new Map(), 'kin', ['Marzipan']);
    const vocab = new Set(['enjoy', 'we', 'hope', 'loved', 'the']);
    const readAgain = (t) => {
      const out = own.scrubExample(t, roster, [], vocab, new Map());
      return out === null ? 'unsafe' : own.householdSpecific(out);
    };
    for (const t of ['Hope you enjoy Brackenmoor, everyone here is in good hands.', 'Enjoy Brackenmoor, all is well.',
      'Have the best time visiting Fennick Falls.']) {
      assert.notStrictEqual(readAgain(t), null, t);
    }
    for (const t of ['Loved visiting Marzipan today, such a sweet visit.', 'We enjoyed Marzipan so much this afternoon.']) {
      assert.strictEqual(readAgain(t), null, t);
    }
  });
  it('an example that only shows a specific after the replacing is dropped too', () => {
    // "Tarn" is on the roster as a Kin, so the street word reads after a placeholder.
    const roster = own.addNames(new Map(), 'kin', ['Tarn']);
    const scrubbed = own.scrubExample('We walked along tarn way and back again for a long while.', roster, [], new Set(['we', 'way']), new Map());
    assert.strictEqual(scrubbed, 'We walked along [Kin] way and back again for a long while.');
    assert.notStrictEqual(own.householdSpecific(scrubbed), null);
  });
  it('the collected examples are read before the replacing: a medicine written as a name is not hidden by it', async () => {
    // Mid-sentence, "Apoquel" would become [Name] and the sentence would read
    // clean, so only the read before the replacing catches it.
    const data = tribeData({
      broadcasts: [
        { id: 'b7', body: 'Everyone had their Apoquel with breakfast and then a long nap in the sun by the window.', actorUid: OWNER, sentAtMs: 990 },
        ...tribeData().broadcasts,
      ],
    });
    const { value } = await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'auntie', OWNERS));
    assert.doesNotMatch(value.text, /with breakfast and then a long nap/);
    assert.match(value.text, /holiday calendar is open/);
  });
  it('the collected examples are read again after the replacing, and one that turns specific is not sent', async () => {
    // "Tarn" is a Kin on the roster, so "tarn way" becomes "[Kin] way": a street.
    const data = tribeData({
      kin: [...KIN, { id: 'k9', kinfolkId: 'h2', name: 'Tarn', species: 'cat' }],
      broadcasts: [
        { id: 'b8', body: 'We walked along tarn way and back again for a long while, thank you all.', actorUid: OWNER, sentAtMs: 990 },
        ...tribeData().broadcasts,
      ],
    });
    const { value } = await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'auntie', OWNERS));
    assert.doesNotMatch(value.text, /back again for a long while/);
    assert.match(value.text, /holiday calendar is open/);
  });
});

describe('the emails collection', () => {
  it('is never read: nothing marks a row there as the office\'s own typing', async () => {
    const db = makeDb(tribeData());
    const base = db.collection;
    const asked = [];
    db.collection = (name) => { asked.push(name); return base(name); };
    const { value } = await silence(() => own.buildOwnWriting(db, VOICE, 'auntie', OWNERS));
    assert.ok(!asked.includes('emails'));
    assert.doesNotMatch(value.text, /spare key|\[Email\]/);
  });
});

describe('the office\'s own writing, collected', () => {
  const build = async (data = tribeData(), voice = VOICE) => (await silence(() => own.buildOwnWriting(makeDb(data), voice, 'auntie', OWNERS))).value;

  it('takes inbox replies, text replies, sent KinTales, office comments and broadcasts', async () => {
    const result = await build();
    for (const label of ['[Inbox reply]', '[Text reply]', '[KinTale]', '[KinTale comment]', '[Broadcast]']) {
      assert.ok(result.text.includes(label), `${label} is sent`);
    }
  });

  it('#2489: takes the emails and texts the office typed and sent, each once, and never a draft or an unmarked row', async () => {
    const { text } = await build();
    assert.match(text, /\[Sent email\]\nThanks so much for the lovely note/);
    assert.match(text, /\[Sent text\]\nThank you for the kind words/);
    assert.doesNotMatch(text, /Mirrored text|no mark on it/);
    assert.doesNotMatch(text, /undefined/);
  });

  it('#2489: a sent message whose words match a generated draft is left out', async () => {
    const { text } = await build(tribeData({
      generated_drafts: [{ id: 'd2', generated_copy: 'Thanks so much for the lovely note, it made the whole office smile this afternoon.', createdOn: '2026-11-07T08:00:00.000Z' }],
    }));
    assert.doesNotMatch(text, /lovely note/);
  });

  it('#2489: a capitalised name typed to someone outside the Tribe is replaced, and the address too', async () => {
    const data = tribeData({
      external_messages: [
        { id: 'y1', actorUid: OWNER, channel: 'email', wordsFrom: 'office', body: 'Hi Thessaly, thank you for the lovely flowers you left for us, write to pawsome@hanasamku.com any time.', sentAtMs: 600 },
      ],
    });
    const { text } = await build(data);
    assert.doesNotMatch(text, /Thessaly|pawsome|hanasamku/);
    assert.match(text, /\[Sent email\]\nHi \[Name\], thank you for the lovely flowers/);
  });

  it('#2725: a name found with its capital is replaced wherever the example says it, in any case', async () => {
    const data = tribeData({
      external_messages: [
        { id: 'y2', actorUid: OWNER, channel: 'email', wordsFrom: 'office', body: 'Hi Thessaly, the flowers you left were lovely. Thank you thessaly, they made the whole week brighter.', sentAtMs: 600 },
      ],
    });
    const { text } = await build(data);
    assert.doesNotMatch(text, /thessaly/i);
    assert.match(text, /Thank you \[Name\], they made the whole week brighter/);
  });

  it("#2725: the name in the recipient's address is replaced in any case, with no capital anywhere", async () => {
    const data = tribeData({
      external_messages: [
        { id: 'y3', actorUid: OWNER, channel: 'email', wordsFrom: 'office', nameWords: ['thessaly', 'orme'], body: 'thank you thessaly for the lovely flowers, they made the whole week brighter for us.', sentAtMs: 600 },
      ],
    });
    const { text } = await build(data);
    assert.doesNotMatch(text, /thessaly/i);
    assert.match(text, /\[Sent email\]\nthank you \[Kinfolk\] for the lovely flowers/);
  });

  // #2725 ruling 2026-12-01: each send teaches Auntie, LAINA or both.
  const marked = () => tribeData({
    external_messages: [
      { id: 'v1', actorUid: OWNER, channel: 'email', wordsFrom: 'office', trainsVoices: ['laina'], body: 'Thank you for the kind note, it was a real pleasure to read over coffee this morning.', sentAtMs: 700 },
      { id: 'v2', actorUid: OWNER, channel: 'email', wordsFrom: 'office', trainsVoices: ['auntie', 'laina'], body: 'We are so grateful for every one of you and the trust you put in us each week.', sentAtMs: 690 },
      { id: 'v3', actorUid: OWNER, channel: 'email', wordsFrom: 'office', body: 'Thanks so much for the lovely note, it made the whole office smile this afternoon.', sentAtMs: 680 },
    ],
    broadcasts: [
      { id: 'b2', actorUid: OWNER, trainsVoices: ['laina'], body: 'The new season of visits is open, and we would be delighted to welcome your Kin.', sentAtMs: 410 },
    ],
  });

  it('#2725: LAINA learns only from what the owner marked for her', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(marked()), VOICE, 'laina', OWNERS));
    assert.match(value.text, /real pleasure to read over coffee/);
    assert.match(value.text, /grateful for every one of you/);
    assert.match(value.text, /\[Broadcast\]\nThe new season of visits/);
    for (const label of ['[Inbox reply]', '[Text reply]', '[KinTale]', '[KinTale comment]']) {
      assert.ok(!value.text.includes(label), `${label} is Auntie's`);
    }
    assert.doesNotMatch(value.text, /made the whole office smile|holiday calendar/);
  });

  it("#2725: Auntie keeps every unmarked row and the ones marked for both, never LAINA's alone", async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(marked()), VOICE, 'auntie', OWNERS));
    assert.match(value.text, /grateful for every one of you/);
    assert.match(value.text, /made the whole office smile/);
    assert.doesNotMatch(value.text, /over coffee|new season of visits/);
  });

  it('#2725: a text mirrored for LAINA is read for her from the texts list', async () => {
    const data = tribeData({
      sms_messages: [
        { id: 't9', actorUid: OWNER, direction: 'outbound', mirroredFrom: 'sendExternalMessage', trainsVoices: ['laina'], body: 'Thank you for your patience today, we are on our way and looking forward to it.', kinfolkName: 'Leopold Quince', timestamp: '2026-11-12T10:00:00.000Z' },
      ],
    });
    const laina = (await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'laina', OWNERS))).value;
    const auntie = (await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'auntie', OWNERS))).value;
    assert.match(laina.text, /\[Text reply\]\nThank you for your patience/);
    assert.doesNotMatch(auntie.text, /Thank you for your patience/);
  });

  it('#2725: each voice keeps its own set, so one is never served the other', async () => {
    const db = makeDb(marked());
    const { value: laina } = await silence(() => own.loadOwnWriting(db, VOICE, Date.now, 'laina', OWNERS));
    const { value: auntie } = await silence(() => own.loadOwnWriting(db, VOICE, Date.now, 'auntie', OWNERS));
    assert.match(laina.text, /over coffee/);
    assert.doesNotMatch(auntie.text, /over coffee/);
  });

  it('#2725: a row naming no known voice is read as Auntie\'s', () => {
    assert.deepStrictEqual([...own.voicesOf({})], ['auntie']);
    assert.deepStrictEqual([...own.voicesOf({ trainsVoices: ['someone'] })], ['auntie']);
    assert.deepStrictEqual([...own.voicesOf({ trainsVoices: ['laina', 'auntie'] })], ['auntie', 'laina']);
    assert.strictEqual(own.voiceKey('LAINA'), 'auntie');
    assert.strictEqual(own.voiceKey('laina'), 'laina');
  });

  it('#2725: reads the voice names mytribe/functions writes, the same literals', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../mytribe/functions/src/lib/voiceTraining.ts'), 'utf8');
    assert.match(src, /export const VOICE_AUNTIE = 'auntie';/);
    assert.match(src, /export const VOICE_LAINA = 'laina';/);
  });

  // #2932: a portal reply, a KinTale and a KinTale comment keep the choice in
  // `voice_choices`, by kind and id.
  const chosen = () => tribeData({
    voice_choices: [
      { id: 'inbox_reply__m4', trainsVoices: ['laina'] },
      { id: 'kintale__r6', trainsVoices: ['laina'] },
      { id: 'kintale_comment__c1', trainsVoices: ['auntie', 'laina'] },
    ],
  });

  it('#2932: a reply, a KinTale and a comment teach the voice the owner chose', async () => {
    const laina = (await silence(() => own.buildOwnWriting(makeDb(chosen()), VOICE, 'laina', OWNERS))).value;
    const auntie = (await silence(() => own.buildOwnWriting(makeDb(chosen()), VOICE, 'auntie', OWNERS))).value;
    assert.match(laina.text, /\[Inbox reply\]\n.*long cuddle on the couch/);
    assert.match(laina.text, /\[KinTale\]\n.*purring the whole time/);
    assert.match(laina.text, /\[KinTale comment\]\n.*had a good day/);
    assert.doesNotMatch(laina.text, /holiday calendar/);
    assert.doesNotMatch(auntie.text, /long cuddle on the couch|purring the whole time/);
    assert.match(auntie.text, /had a good day/);
  });

  it('#2932: when the choices cannot be read, those rows teach nobody', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(chosen(), { failing: ['getAll'] }), VOICE, 'auntie', OWNERS));
    for (const label of ['[Inbox reply]', '[KinTale]', '[KinTale comment]']) assert.ok(!value.text.includes(label), label);
    assert.match(value.text, /\[Broadcast\]/);
  });

  it('#2932: reads the collection and the ids mytribe/functions writes', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../mytribe/functions/src/lib/voiceChoices.ts'), 'utf8');
    assert.match(src, /VOICE_CHOICES_COLLECTION = 'voice_choices';/);
    assert.match(src, /'inbox_reply' \| 'kintale' \| 'kintale_comment'/);
    assert.match(src, /return `\$\{kind\}__\$\{id\}`;/);
  });

  // Ruling 2026-12-03: a send to someone outside the tribe teaches no voice
  // unless the owner ticks one. The send row then carries an empty list.
  it('2026-12-03: an empty list teaches no voice, and a row with no field is still Auntie\'s', () => {
    assert.deepStrictEqual([...own.voicesOf({ trainsVoices: [] })], []);
    assert.deepStrictEqual([...own.voicesOf({})], ['auntie']);
    assert.deepStrictEqual([...own.voicesOf({ trainsVoices: ['auntie'] })], ['auntie']);
  });

  it('2026-12-03: an outside send left at none is skipped for both voices; ticked Auntie, Auntie learns it', async () => {
    const data = tribeData({
      external_messages: [
        { id: 'n1', actorUid: OWNER, channel: 'email', wordsFrom: 'office', trainsVoices: [], body: 'Thanks for the quote on the van repair, we will be in touch next week to book it.', sentAtMs: 720 },
        { id: 'n2', actorUid: OWNER, channel: 'email', wordsFrom: 'office', trainsVoices: ['auntie'], body: 'Lovely to meet you at the market, here are the details we chatted about this morning.', sentAtMs: 710 },
        { id: 'n3', actorUid: OWNER, channel: 'email', wordsFrom: 'office', body: 'Thanks so much for the lovely note, it made the whole office smile this afternoon.', sentAtMs: 700 },
      ],
      sms_messages: [
        { id: 't1', actorUid: OWNER, direction: 'outbound', mirroredFrom: 'sendExternalMessage', trainsVoices: [], body: 'Thanks for getting back to us so quickly, we will call you tomorrow about it.', kinfolkName: '', timestamp: '2026-11-12T10:00:00.000Z' },
      ],
    });
    const auntie = (await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'auntie', OWNERS))).value;
    const laina = (await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'laina', OWNERS))).value;
    assert.doesNotMatch(auntie.text, /van repair|getting back to us so quickly/);
    assert.match(auntie.text, /meet you at the market/);
    assert.match(auntie.text, /made the whole office smile/);
    assert.doesNotMatch((laina && laina.text) || '', /van repair|getting back to us so quickly|meet you at the market/);
  });

  it('2026-12-03: pins the outside default mytribe/functions writes, an empty list', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../mytribe/functions/src/lib/voiceTraining.ts'), 'utf8');
    assert.match(src, /export const OUTSIDE_TRAINS_VOICES: readonly WritingVoice\[\] = \[\];/);
  });
  it('#2489: the sent messages that cannot be read leave the other sources', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(tribeData(), { failing: ['external_messages'] }), VOICE, 'auntie', OWNERS));
    assert.ok(value.text.includes('[Inbox reply]'));
    assert.ok(!value.text.includes('[Sent email]'));
  });

  it('#2489: reads the mark mytribe/functions writes, the same literal', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../mytribe/functions/src/admin/sendExternalMessage.ts'), 'utf8');
    assert.match(src, /export const WORDS_FROM_OFFICE = 'office';/);
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../ownWriting.js'), 'utf8'), /const WORDS_FROM_OFFICE = 'office';/);
  });
  it('carries no Tribe name, no contact detail and no unknown name', async () => {
    const { text } = await build();
    for (const name of TRIBE_NAMES) assert.ok(!text.includes(name), 'a Tribe name is in the examples');
    assert.doesNotMatch(text, /@|555|https?:|hanasamku|tribetails\.com|48213|1234|\{\{/);
    assert.match(text, /\[Kinfolk\], \[Kin\] was a sweetheart today/);
    assert.match(text, /Hello \[Kinfolk\], the holiday calendar is open/);
  });
  it('leaves out an example that holds a code, a phone, an address or a door, and sends the next of its kind', async () => {
    const { text } = await build();
    assert.doesNotMatch(text, /bowl is put away|Call me|long loop|says hello|gate|worked fine|met me at|door/);
    assert.match(text, /\[Inbox reply\]\nHi \[Kinfolk\], \[Kin\] was a sweetheart today and we had a long cuddle/);
    assert.match(text, /\[Text reply\]\n\[Name\] my way now, \[Kinfolk\]\. \[Kin\] is fed/);
    assert.match(text, /\[KinTale\]\n\[Kin\] sat with me in the sun/);
  });
  it('never takes what the household wrote, a carrier record, a draft or an import', async () => {
    const { text } = await build();
    assert.doesNotMatch(text, /household writing|came in from the household|carrier record|generated draft|old imported|still in the composer|household wrote/);
  });
  it('leaves out writing that matches a generated draft', async () => {
    const { text } = await build();
    assert.doesNotMatch(text, /chased the ball/);
    const without = await build(tribeData({ generated_drafts: [] }));
    assert.match(without.text, /chased the ball/);
  });
  // #2913, #2950: the draft carries nothing of hers. Her sentences and her
  // choice are in `voice_choices/generated_draft__{draftId}`, as
  // mytribe/functions `draftVoice.ts` writes them.
  const EDITED_DRAFT = {
    id: 'd7',
    communication_type: 'email',
    kinfolk_name: 'Ottoline Vashti',
    generated_copy: 'Hello from the office. The afternoon went well and supper was finished early.',
    generatedCopy: 'Hello from the office. The afternoon went well and supper was finished early. Marzipan strutted past me like a tiny landlord collecting the rent.',
    sentAt: '2026-11-12T09:00:00.000Z',
    createdOn: '2026-11-12T08:00:00.000Z',
  };
  const HER_RECORD = {
    id: 'generated_draft__d7',
    kind: 'generated_draft',
    trainsVoices: ['laina'],
    ownWords: 'Marzipan strutted past me like a tiny landlord collecting the rent.',
    actorUid: OWNER,
    atMs: 700,
  };
  const draftData = (draft, record, extra = {}) => tribeData({ generated_drafts: [draft], voice_choices: record ? [record] : [], ...extra });
  const laina = async (draft, record = HER_RECORD, opts) => (await silence(() => own.buildOwnWriting(makeDb(draftData(draft, record), opts), VOICE, 'laina', OWNERS))).value;
  it('#2913: a sent draft teaches the voice she picked with her sentence, never the generated ones', async () => {
    const value = await laina(EDITED_DRAFT);
    assert.match(value.text, /\[Sent email\]\n[^\n]*strutted past me like a tiny landlord/);
    assert.doesNotMatch(value.text, /supper was finished early|Marzipan/);
    const { text } = await build(draftData(EDITED_DRAFT, HER_RECORD));
    assert.doesNotMatch(text, /tiny landlord/);
  });
  it('#2913: each draft type is filed under its own kind', async () => {
    for (const [type, label] of [['sms', 'Sent text'], ['push', 'Sent push'], ['visit_report', 'KinTale']]) {
      const value = await laina({ ...EDITED_DRAFT, communication_type: type });
      assert.ok(value.text.includes(`[${label}]\n`) && /tiny landlord/.test(value.text), type);
    }
  });
  it('#2950: a published KinTale draft and a pushed one are read, not only a sent Email', async () => {
    for (const marked of [{ sentAt: undefined, publishedAt: '2026-11-12T09:00:00.000Z' }, { sentAt: undefined, pushOutcome: 'listed' }]) {
      const value = await laina({ ...EDITED_DRAFT, ...marked });
      assert.match(value.text, /tiny landlord/);
    }
  });
  it('#2950: a draft that did not go out is not read, even with a record', async () => {
    const value = await laina({ ...EDITED_DRAFT, sentAt: undefined });
    assert.doesNotMatch((value && value.text) || '', /tiny landlord/);
  });
  it('#2913: a draft an Auntie wrote into, one with no record, or one with no words teaches nothing', async () => {
    for (const change of [{ actorUid: AUNTIE }, { actorUid: undefined }, { ownWords: '' }, null]) {
      const value = await laina(EDITED_DRAFT, change === null ? null : { ...HER_RECORD, ...change });
      assert.doesNotMatch((value && value.text) || '', /tiny landlord|supper was finished/);
    }
  });
  it('#2950: the voices on the record decide which voice learns it', async () => {
    const auntie = (await silence(() => own.buildOwnWriting(makeDb(draftData(EDITED_DRAFT, HER_RECORD)), VOICE, 'auntie', OWNERS))).value;
    assert.doesNotMatch(auntie.text, /tiny landlord/);
    const both = (await silence(() => own.buildOwnWriting(makeDb(draftData(EDITED_DRAFT, { ...HER_RECORD, trainsVoices: ['auntie', 'laina'] })), VOICE, 'auntie', OWNERS))).value;
    assert.match(both.text, /tiny landlord/);
  });
  it('#2950: a field left on the draft itself is not read (none shipped; #2940 was unreleased)', async () => {
    const onDraft = { ...EDITED_DRAFT, ownWords: HER_RECORD.ownWords, ownWordsBy: OWNER, ownWordsAtMs: 700, trainsVoices: ['laina'] };
    const value = await laina(onDraft, null);
    assert.doesNotMatch((value && value.text) || '', /tiny landlord/);
  });
  it('#2950: when the records cannot be read the edited drafts are left out, the other sources stay', async () => {
    const { value, logs } = await silence(() => own.buildOwnWriting(makeDb(draftData(EDITED_DRAFT, HER_RECORD), { failing: ['getAll'] }), VOICE, 'laina', OWNERS));
    assert.doesNotMatch(value.text, /tiny landlord/);
    assert.ok(logs.some((l) => /voice records could not be read/.test(String(l))), 'logs the failure');
  });
  it('#2950: reads the kind and id mytribe/functions writes for a sent draft', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../mytribe/functions/src/lib/draftVoice.ts'), 'utf8');
    assert.match(src, /DRAFT_VOICE_KIND = 'generated_draft';/);
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../mytribe/functions/src/lib/voiceChoices.ts'), 'utf8'), /'generated_draft'/);
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../ownWriting.js'), 'utf8'), /`generated_draft__\$\{draftId\}`/);
  });
  it('hands back the Tribe names it replaced, the Aunties left out, for the draft check', async () => {
    const { names: found } = await build();
    const forms = found.map((e) => e.forms[0]);
    assert.ok(forms.includes('Marzipan') && forms.includes('Ottoline') && forms.includes('Sprocket'));
    assert.ok(!forms.includes('Wrenna'));
    assert.ok(found.every((e) => e.role === 'kin' || e.role === 'kinfolk'));
  });
  it('with the Tribe names unreadable, nothing is built', async () => {
    const failed = (await silence(() => own.buildOwnWriting(makeDb(tribeData(), { failing: ['group:members'] }), VOICE, 'auntie', OWNERS))).value;
    assert.strictEqual(failed, null);
  });
  it('one source that cannot be read leaves the others', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(tribeData(), { failing: ['sms_messages', 'broadcasts'] }), VOICE, 'auntie', OWNERS));
    assert.ok(value.text.includes('[Inbox reply]'));
    assert.ok(!value.text.includes('[Text reply]') && !value.text.includes('[Broadcast]'));
  });
  it('with the generated drafts unreadable, nothing is built', async () => {
    const { value, logs } = await silence(() => own.buildOwnWriting(makeDb(tribeData(), { failing: ['generated_drafts'] }), VOICE, 'auntie', OWNERS));
    assert.strictEqual(value, null);
    assert.match(logs.join('\n'), /generated drafts could not be read/);
  });
  it('a name nobody has on file, typed in lowercase in two examples, is still a name at a sentence start', async () => {
    const data = tribeData({
      broadcasts: [
        { id: 'b1', body: 'The walk was lovely and fenwold the neighbour waved at us from the gate.', actorUid: OWNER, sentAtMs: 400 },
        { id: 'b2', body: 'The water is fresh and fenwold the neighbour says the gate is fixed now.', actorUid: OWNER, sentAtMs: 401 },
        { id: 'b3', body: 'Fenwold the baker waved at us from the shop while we were out on the walk.', actorUid: OWNER, sentAtMs: 402 },
      ],
    });
    const { text } = await build(data);
    assert.doesNotMatch(text, /Fenwold/);
    assert.match(text, /\[Name\] the baker waved at us/);
  });
  it('is held to a count, a length and a share per kind', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      id: `b${i}`, body: `${'The walk was lovely and the water is fresh. '.repeat(40)}${i}`, actorUid: OWNER, sentAtMs: 1000 + i,
    }));
    const { text } = await build(tribeData({ broadcasts: many }));
    const examples = text.split('\n\n[').length;
    assert.ok(examples <= own.MAX_EXAMPLES);
    assert.strictEqual((text.match(/\[Broadcast\]/g) || []).length, 3);
    for (const part of text.split(/\n\n(?=\[)/)) assert.ok(part.length <= own.MAX_EXAMPLE_CHARS + 60);
  });
  it('logs counts and never a line or a name', async () => {
    const { logs } = await silence(() => own.buildOwnWriting(makeDb(tribeData()), VOICE, 'auntie', OWNERS));
    const all = logs.join('\n');
    for (const name of TRIBE_NAMES) assert.ok(!all.includes(name));
    assert.doesNotMatch(all, /sweetheart|holiday calendar/);
  });
});

// ---- #2867: only the owner's own writing ------------------------------------

// One row per source per writer, the same plain sentence each time, so a row
// left out is left out for who wrote it and nothing else. The first word says
// who: plumtree the owner, hazelnut an Auntie, driftwood a row with no writer
// on it. `blank` is the uid the no-writer rows carry ('' in the real case).
const line = (who, kind) => `${who} ${kind} says the walk was lovely and the water is fresh, thank you all so much.`;
function writersData(blank = '') {
  return tribeData({
    'conversations/h1/messages': [
      { id: 'w1', senderRole: 'auntie', senderUid: OWNER, body: line('plumtree', 'inbox'), createdAtMs: 299 },
      { id: 'w2', senderRole: 'auntie', senderUid: AUNTIE, body: line('hazelnut', 'inbox'), createdAtMs: 298 },
      { id: 'w3', senderRole: 'auntie', senderUid: blank, body: line('driftwood', 'inbox'), createdAtMs: 297 },
    ],
    'conversations/h2/messages': [],
    sms_messages: [
      { id: 'x1', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: OWNER, body: line('plumtree', 'text'), timestamp: '2026-11-10T10:00:00.000Z' },
      { id: 'x2', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: AUNTIE, body: line('hazelnut', 'text'), timestamp: '2026-11-10T09:00:00.000Z' },
      { id: 'x3', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: blank, body: line('driftwood', 'text'), timestamp: '2026-11-10T08:00:00.000Z' },
    ],
    kin_care_reports: [
      { id: 'y1', status: 'SENT', authorId: OWNER, sentByUid: OWNER, bodyCopy: line('plumtree', 'tale'), kinfolkName: 'Ottoline Vashti', sentAt: '2026-11-08T10:00:00.000Z', createdAt: '2026-11-08T09:00:00.000Z' },
      // An Auntie's draft that the owner sent.
      { id: 'y2', status: 'SENT', authorId: AUNTIE, sentByUid: OWNER, bodyCopy: line('hazelnut', 'tale'), kinfolkName: 'Ottoline Vashti', sentAt: '2026-11-08T09:00:00.000Z', createdAt: '2026-11-08T08:00:00.000Z' },
      // The owner's draft that an Auntie sent.
      { id: 'y3', status: 'SENT', authorId: OWNER, sentByUid: AUNTIE, bodyCopy: line('marigold', 'tale'), kinfolkName: 'Ottoline Vashti', sentAt: '2026-11-08T08:00:00.000Z', createdAt: '2026-11-08T07:00:00.000Z' },
      // Sent before the send recorded who sent it.
      { id: 'y4', status: 'SENT', authorId: OWNER, sentByUid: blank, bodyCopy: line('driftwood', 'tale'), kinfolkName: 'Ottoline Vashti', sentAt: '2026-11-08T07:00:00.000Z', createdAt: '2026-11-08T06:00:00.000Z' },
    ],
    // Under the Auntie's tale: the owner's comment there is still hers.
    'kin_care_reports/y2/comments': [
      { id: 'z1', authorRole: 'admin', authorUid: OWNER, body: line('plumtree', 'comment'), createdAtMs: 70 },
      { id: 'z2', authorRole: 'admin', authorUid: AUNTIE, body: line('hazelnut', 'comment'), createdAtMs: 69 },
      { id: 'z3', authorRole: 'admin', authorUid: blank, body: line('driftwood', 'comment'), createdAtMs: 68 },
    ],
    broadcasts: [
      { id: 'q1', actorUid: OWNER, body: line('plumtree', 'broadcast'), sentAtMs: 500 },
      { id: 'q2', actorUid: AUNTIE, body: line('hazelnut', 'broadcast'), sentAtMs: 499 },
      { id: 'q3', actorUid: blank, body: line('driftwood', 'broadcast'), sentAtMs: 498 },
    ],
    // #2489 sends from Communicate, `actorUid` as sendExternalMessage writes it.
    external_messages: [
      { id: 'e1', channel: 'email', wordsFrom: 'office', mirrored: false, actorUid: OWNER, body: line('plumtree', 'send'), sentAtMs: 600 },
      { id: 'e2', channel: 'email', wordsFrom: 'office', mirrored: false, actorUid: AUNTIE, body: line('hazelnut', 'send'), sentAtMs: 599 },
      { id: 'e3', channel: 'email', wordsFrom: 'office', mirrored: false, actorUid: blank, body: line('driftwood', 'send'), sentAtMs: 598 },
    ],
  });
}
const KINDS = ['inbox', 'text', 'tale', 'comment', 'broadcast', 'send'];
const everyone = async (uids) => new Set(uids.filter((uid) => uid === OWNER || uid === AUNTIE));

describe('only the owner\'s own writing teaches the voice (#2867)', () => {
  it('on every source, the owner\'s row is sent and an Auntie\'s is not', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE, 'auntie', OWNERS));
    for (const kind of KINDS) {
      assert.ok(value.text.includes(`plumtree ${kind} says`), `the owner's ${kind} is sent`);
      assert.ok(!value.text.includes(`hazelnut ${kind} says`), `an Auntie's ${kind} is not`);
    }
  });
  it('an Auntie\'s row is left out for who wrote it: counted as the owner\'s, the same row is sent', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE, 'auntie', everyone));
    for (const kind of KINDS) assert.ok(value.text.includes(`hazelnut ${kind} says`), `${kind} would be sent`);
  });
  it('a row with no writer on it is left out on every source, never guessed to be the owner\'s', async () => {
    const asked = [];
    const resolver = async (uids) => { asked.push(...uids); return OWNERS(uids); };
    const { value } = await silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE, 'auntie', resolver));
    for (const kind of KINDS) assert.ok(!value.text.includes(`driftwood ${kind} says`), `a ${kind} with no writer is not sent`);
    assert.ok(!asked.includes(''), 'a blank uid is never looked up');
    assert.deepStrictEqual([...new Set(asked)].sort(), asked.slice().sort(), 'each uid is looked up once');
    // The same rows with the owner's uid on them are sent.
    const { value: control } = await silence(() => own.buildOwnWriting(makeDb(writersData(OWNER)), VOICE, 'auntie', OWNERS));
    for (const kind of KINDS) assert.ok(control.text.includes(`driftwood ${kind} says`), `${kind} control`);
  });
  it('a KinTale whose text anyone but the owner wrote in is left out (textEditorUids)', async () => {
    // The owner made and sent every one of these; only who else wrote in differs.
    const tale = (id, who, at, extra) => ({
      id, status: 'SENT', authorId: OWNER, sentByUid: OWNER, bodyCopy: line(who, 'tale'),
      kinfolkName: 'Ottoline Vashti', sentAt: `2026-11-08T${at}:00:00.000Z`, createdAt: `2026-11-08T${at}:00:00.000Z`, ...extra,
    });
    const data = tribeData({
      kin_care_reports: [
        tale('t1', 'plumtree', '10', {}),
        tale('t2', 'rosehip', '09', { textEditorUids: [OWNER] }),
        tale('t3', 'quillwort', '08', { textEditorUids: [] }),
        // An Auntie finished the owner's draft before the owner sent it.
        tale('t4', 'hazelnut', '07', { textEditorUids: [AUNTIE] }),
        tale('t5', 'brambling', '06', { textEditorUids: [OWNER, AUNTIE] }),
        // A uid with no account is not the owner.
        tale('t6', 'cinderwick', '05', { textEditorUids: ['gone-uid'] }),
        // A value that is not a list of uids is not guessed at.
        tale('t7', 'marigold', '04', { textEditorUids: AUNTIE }),
        tale('t8', 'driftwood', '03', { textEditorUids: [OWNER, 7] }),
        tale('t9', 'thistledown', '02', { textEditorUids: [''] }),
      ],
    });
    const asked = [];
    const resolver = async (uids) => { asked.push(...uids); return OWNERS(uids); };
    const { value } = await silence(() => own.buildOwnWriting(makeDb(data), VOICE, 'auntie', resolver));
    for (const kept of ['plumtree', 'rosehip', 'quillwort']) {
      assert.ok(value.text.includes(`${kept} tale says`), `${kept}: only the owner wrote it`);
    }
    for (const left of ['hazelnut', 'brambling', 'cinderwick', 'marigold', 'driftwood', 'thistledown']) {
      assert.ok(!value.text.includes(`${left} tale says`), `${left}: someone else wrote in it`);
    }
    assert.ok(asked.includes('gone-uid'), 'an editor uid is checked against the owner claim');
    assert.ok(!asked.includes(''), 'a blank uid is never looked up');
    // Counted as the owner's, the Auntie's edit would not keep the tale out.
    // (Alone, since only three tales are sent and three are kept above.)
    const alone = tribeData({ kin_care_reports: [tale('t4', 'hazelnut', '07', { textEditorUids: [AUNTIE] })] });
    const { value: control } = await silence(() => own.buildOwnWriting(makeDb(alone), VOICE, 'auntie', everyone));
    assert.ok(control.text.includes('hazelnut tale says'), 'left out for who wrote in it and nothing else');
  });
  it('a KinTale counts only when the owner both made the draft and sent it', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE, 'auntie', OWNERS));
    assert.ok(value.text.includes('plumtree tale says'));
    assert.ok(!value.text.includes('hazelnut tale says'), 'an Auntie\'s draft the owner sent');
    assert.ok(!value.text.includes('marigold tale says'), 'the owner\'s draft an Auntie sent');
    assert.ok(!value.text.includes('driftwood tale says'), 'a tale with no record of who sent it');
  });
  it('with no writer holding the owner claim, nothing is sent', async () => {
    const { value } = await silence(() => own.buildOwnWriting(makeDb(tribeData()), VOICE, 'auntie', async () => new Set()));
    assert.strictEqual(value.text, '');
  });
  it('when who wrote the rows cannot be checked, nothing is built, and the log says why', async () => {
    const failing = async () => { throw new Error('auth unavailable'); };
    const { value, logs } = await silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE, 'auntie', failing));
    assert.strictEqual(value, null);
    assert.match(logs.join('\n'), /who wrote the rows could not be checked/);
  });
  it('logs how many rows were not the owner\'s, as a count', async () => {
    const { logs } = await silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE, 'auntie', OWNERS));
    const all = logs.join('\n');
    // Seven rows an Auntie had a hand in (one on each of five sources, two
    // KinTales) and six with no writer: thirteen of nineteen.
    assert.match(all, /"candidates":19,"notOwner":13/);
    assert.doesNotMatch(all, /hazelnut|plumtree/);
  });
  it('#2725 with #2867: a row an Auntie marked for LAINA or Auntie teaches neither; the owner\'s row teaches the voice she ticked', async () => {
    const marks = (trainsVoices) => tribeData({
      'conversations/h1/messages': [],
      'conversations/h2/messages': [],
      sms_messages: [
        { id: 'm1', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: OWNER, trainsVoices, body: line('plumtree', 'text'), timestamp: '2026-11-10T10:00:00.000Z' },
        { id: 'm2', direction: 'outbound', mirroredFrom: 'sendExternalMessage', actorUid: AUNTIE, trainsVoices, body: line('hazelnut', 'text'), timestamp: '2026-11-10T09:00:00.000Z' },
      ],
      kin_care_reports: [],
      broadcasts: [
        { id: 'q1', actorUid: OWNER, trainsVoices, body: line('plumtree', 'broadcast'), sentAtMs: 500 },
        { id: 'q2', actorUid: AUNTIE, trainsVoices, body: line('hazelnut', 'broadcast'), sentAtMs: 499 },
      ],
      external_messages: [
        { id: 'e1', channel: 'email', wordsFrom: 'office', mirrored: false, actorUid: OWNER, trainsVoices, body: line('plumtree', 'send'), sentAtMs: 600 },
        { id: 'e2', channel: 'email', wordsFrom: 'office', mirrored: false, actorUid: AUNTIE, trainsVoices, body: line('hazelnut', 'send'), sentAtMs: 599 },
      ],
    });
    for (const voice of ['auntie', 'laina']) {
      const { value } = await silence(() => own.buildOwnWriting(makeDb(marks(['auntie', 'laina'])), VOICE, voice, OWNERS));
      for (const kind of ['text', 'broadcast', 'send']) {
        assert.ok(value.text.includes(`plumtree ${kind} says`), `the owner's ${kind} teaches ${voice}`);
        assert.ok(!value.text.includes(`hazelnut ${kind} says`), `an Auntie's ${kind} never teaches ${voice}`);
      }
      // Left at none, even the owner's own rows teach no voice.
      const none = (await silence(() => own.buildOwnWriting(makeDb(marks([])), VOICE, voice, OWNERS))).value;
      assert.doesNotMatch(none.text, /plumtree|hazelnut/);
    }
  });
});

describe('who the owner is, by Auth\'s claims (#2867)', () => {
  const services = require('../firebaseServices.js');
  const withUsers = async (accounts, fn) => {
    const calls = [];
    const orig = services.auth;
    services.auth = () => ({
      async getUsers(identifiers) {
        calls.push(identifiers.map((i) => i.uid));
        return { users: identifiers.map((i) => accounts[i.uid]).filter(Boolean), notFound: [] };
      },
    });
    try {
      return { value: await fn(), calls };
    } finally {
      services.auth = orig;
    }
  };
  it('the owner claim is the owner; an Auntie, a double-claimed account, a household and a missing account are not', async () => {
    const accounts = {
      own: { uid: 'own', customClaims: { admin: true } },
      aunt: { uid: 'aunt', customClaims: { staffRole: 'auntie' } },
      both: { uid: 'both', customClaims: { admin: true, staffRole: 'auntie' } },
      fam: { uid: 'fam', customClaims: { role: 'kinfolk', kinfolkId: 'h1' } },
      bare: { uid: 'bare' },
    };
    const { value } = await withUsers(accounts, () => own.ownerUidsByClaim(['own', 'aunt', 'both', 'fam', 'bare', 'gone']));
    assert.deepStrictEqual([...value], ['own']);
  });
  it('asks at most 100 at a time', async () => {
    const uids = Array.from({ length: 205 }, (_, i) => `u${i}`);
    const { value, calls } = await withUsers({ u204: { uid: 'u204', customClaims: { admin: true } } }, () => own.ownerUidsByClaim(uids));
    assert.deepStrictEqual(calls.map((c) => c.length), [100, 100, 5]);
    assert.deepStrictEqual([...value], ['u204']);
  });
  it('is what a build uses when no other answer is given', async () => {
    const accounts = { [OWNER]: { uid: OWNER, customClaims: { admin: true } }, [AUNTIE]: { uid: AUNTIE, customClaims: { staffRole: 'auntie' } } };
    const { value } = await withUsers(accounts, () => silence(() => own.buildOwnWriting(makeDb(writersData()), VOICE)));
    assert.ok(value.value.text.includes('plumtree inbox says'));
    assert.ok(!value.value.text.includes('hazelnut inbox says'));
  });
});

describe('one set per instance', () => {
  it('is built once and reused, and a failed build is tried again after a minute', async () => {
    let clock = 0;
    const now = () => clock;
    let reads = 0;
    const db = makeDb(tribeData(), { failing: ['group:members'] });
    const base = db.collection;
    db.collection = (name) => { if (name === 'kinfolk') reads += 1; return base(name); };
    await silence(() => own.loadOwnWriting(db, VOICE, now, 'auntie', OWNERS));
    await silence(() => own.loadOwnWriting(db, VOICE, now, 'auntie', OWNERS));
    assert.strictEqual(reads, 1);
    clock = 61_000;
    await silence(() => own.loadOwnWriting(db, VOICE, now, 'auntie', OWNERS));
    assert.strictEqual(reads, 2);
    const ok = makeDb(tribeData());
    own.resetOwnWritingCache();
    const first = (await silence(() => own.loadOwnWriting(ok, VOICE, now, 'auntie', OWNERS))).value;
    clock += 9 * 60 * 1000;
    const second = (await silence(() => own.loadOwnWriting(makeDb({}), VOICE, now, 'auntie', OWNERS))).value;
    assert.strictEqual(second, first);
  });
});

// ---- what a generate sends, and what it refuses ---------------------------

function model(replies) {
  const calls = [];
  let i = 0;
  return {
    calls,
    messages: {
      async create(req) {
        calls.push(req);
        const reply = replies[Math.min(i, replies.length - 1)];
        i += 1;
        return { content: [{ type: 'text', text: modelReply(req, reply) }], stop_reason: 'end_turn', usage: {} };
      },
    },
  };
}
const ownSet = async () => (await silence(() => own.buildOwnWriting(makeDb(tribeData()), VOICE, 'auntie', OWNERS))).value;
const generate = (ownWriting, anthropic, body) =>
  silence(() => gen.runGenerate({ db: makeDb(tribeData()), anthropic, model: 'm', voiceSource: VOICE, ownWriting }, body));
const EMAIL_TO_H2 = { communication_type: 'email', kinfolk_id: 'h2', raw_notes: 'say the walk went well' };
const EMAIL_TO_H1 = { communication_type: 'email', kinfolk_id: 'h1', raw_notes: 'say the walk went well' };

describe('a generate with the office\'s own writing', () => {
  it('sends it as a second system block, inside data markers, after the voice', async () => {
    const set = await ownSet();
    const a = model(['The walk went well today.']);
    await generate(set, a, EMAIL_TO_H2);
    const system = a.calls[0].system;
    assert.strictEqual(system.length, 2);
    assert.ok(system[0].text.includes(VOICE));
    assert.ok(system[1].text.startsWith(gen.OWN_WRITING_LABEL));
    assert.match(system[1].text, /<DATA_START>\n\[/);
    assert.strictEqual(system[1].cache_control.type, 'ephemeral');
  });
  it('is the same set whichever household the message is for, and never in the user message', async () => {
    const set = await ownSet();
    const a = model(['The walk went well today.']);
    await generate(set, a, EMAIL_TO_H2);
    await generate(set, a, EMAIL_TO_H1);
    assert.deepStrictEqual(a.calls[0].system, a.calls[1].system);
    assert.doesNotMatch(a.calls[0].messages[0].content, /OWN WRITING|sweetheart/);
  });
  it('with nothing to send the prompt is the voice block alone, as before', async () => {
    const a = model(['The walk went well today.']);
    await generate({ text: '', names: [], vocabulary: new Set() }, a, EMAIL_TO_H2);
    assert.strictEqual(a.calls[0].system.length, 1);
  });
  it('a draft that brings in a name from another household is written again, then thrown away', async () => {
    const set = await ownSet();
    const a = model(['Marzipan says hello.', 'Marzipan says hello again.']);
    const { value: err } = await silence(() =>
      gen.runGenerate({ db: makeDb(tribeData()), anthropic: a, model: 'm', voiceSource: VOICE, ownWriting: set }, EMAIL_TO_H2)
        .then(() => null, (e) => e));
    assert.ok(err instanceof gen.GenerateError);
    assert.strictEqual(err.status, 422);
    assert.strictEqual(err.extra.code, 'draft_names_sample_name');
    assert.doesNotMatch(err.message, /Marzipan/);
    assert.match(a.calls[1].messages[0].content, /CORRECTION: your last draft used the name Marzipan/);
  });
  it('the requested household\'s own names are its to use', async () => {
    const set = await ownSet();
    const a = model(['Sprocket had a lovely walk, Leopold.']);
    const { value } = await generate(set, a, EMAIL_TO_H2);
    assert.strictEqual(value.generated_copy, 'Sprocket had a lovely walk, Leopold.');
    assert.strictEqual(a.calls.length, 1);
  });
  it('an everyday word at the start of a sentence is not a name ("Will you")', async () => {
    const set = await ownSet();
    assert.ok(set.names.some((e) => e.forms[0] === 'Will'), 'the fixture has a household person named Will');
    const a = model(['Will you let me know about Friday? The walk went well.']);
    const { value } = await generate(set, a, EMAIL_TO_H2);
    assert.strictEqual(a.calls.length, 1);
    assert.match(value.generated_copy, /^Will you/);
  });
  it('a draft that writes a new placeholder is written again', async () => {
    const set = await ownSet();
    const a = model(['Hi [Name], the walk went well.', 'The walk went well.']);
    const { value } = await generate(set, a, EMAIL_TO_H2);
    assert.strictEqual(a.calls.length, 2);
    assert.strictEqual(value.generated_copy, 'The walk went well.');
  });
});

describe('the placeholder check', () => {
  it('knows the new placeholders', () => {
    for (const t of ['[Name]', '[email]', '[phone]', '[link]', '[address]', '[number]', '[Name 2]']) {
      assert.strictEqual(names.hasPlaceholder(`Hi ${t}.`), true, t);
    }
    assert.strictEqual(names.hasPlaceholder('the [name of the game] stays'), false);
  });
});

describe('the Tribe-name check on a draft', () => {
  const entries = [{ role: 'kin', forms: ['Marzipan'] }, { role: 'kinfolk', forms: ['Will'] }];
  const vocab = new Set(['will']);
  it('finds a capitalised Tribe name the request does not carry', () => {
    assert.deepStrictEqual(own.tribeNamesIn('Marzipan ate.', entries, vocab, 'notes', []), ['Marzipan']);
  });
  it('lets through one the request carries, or one of the household it is for', () => {
    assert.deepStrictEqual(own.tribeNamesIn('Marzipan ate.', entries, vocab, 'fed Marzipan', []), []);
    assert.deepStrictEqual(own.tribeNamesIn('Marzipan ate.', entries, vocab, 'notes', ['Marzipan']), []);
  });
  it('an everyday-word name counts mid-sentence, not at a sentence start', () => {
    assert.deepStrictEqual(own.tribeNamesIn('Will you call? Thanks.', entries, vocab, 'notes', []), []);
    assert.deepStrictEqual(own.tribeNamesIn('Say hi to Will for me.', entries, vocab, 'notes', []), ['Will']);
  });
  it('a month or a day in a draft is the calendar, even when someone is named for it', () => {
    const withApril = [...entries, { role: 'kinfolk', forms: ['April'] }];
    assert.deepStrictEqual(own.tribeNamesIn('See you in April, Marzipan.', withApril, vocab, 'notes', ['Marzipan']), []);
  });
  it('the start of a new paragraph is a sentence start too', () => {
    assert.deepStrictEqual(own.tribeNamesIn('Hi Leopold,\n\nWill you call?', entries, vocab, 'notes', []), []);
  });
});

describe('a slow build', () => {
  it('is not waited for past the budget, and still fills the cache for the next request', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const db = makeDb(tribeData());
    const base = db.collection;
    db.collection = (name) => {
      const c = base(name);
      if (name !== 'kinfolk') return c;
      return { ...c, async get() { await gate; return c.get(); } };
    };
    const realSetTimeout = global.setTimeout;
    global.setTimeout = (fn, ms) => realSetTimeout(fn, ms > 1000 ? 5 : ms);
    try {
      const first = (await silence(() => own.loadOwnWriting(db, VOICE, undefined, 'auntie', OWNERS))).value;
      assert.strictEqual(first.text, '');
      release();
      await new Promise((resolve) => realSetTimeout(resolve, 20));
      const second = (await silence(() => own.loadOwnWriting(makeDb({}), VOICE, undefined, 'auntie', OWNERS))).value;
      assert.ok(second.text.includes('[Inbox reply]'));
    } finally {
      global.setTimeout = realSetTimeout;
    }
  });
});
