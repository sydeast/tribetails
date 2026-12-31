import type { CategoryDto, GetMyNotificationPrefsResult, GetNotificationCatalogResult, NotificationKeyDto } from '../../src/api/notificationsApi';
import { ACCESS, HOME, SET_ACTIVE_TRIBE } from '../fixtures/access';
import { stubCallables } from '../support/callables';

/**
 * #1930: the (i) tip on a card title opens beside the icon, not under the card.
 *
 * WHY A BROWSER SPEC. The defect is layout: `.ec-tip__text` is absolute, and
 * on a `.glass` card (backdrop-filter) the card itself was the containing
 * block, so the tip drew under the card's bottom edge, up to 400px from the
 * icon, and the next card painted over it. jsdom has no layout, which is how
 * #1554 closed with the tip still out of sight. This opens the real screen and
 * measures the tip against the icon and against the card below it.
 */

function key(k: string, title: string): NotificationKeyDto {
  return {
    key: k,
    title,
    description: title,
    householdTitle: title,
    householdDescription: `${title}, sent to you.`,
    allowedChannels: ['email', 'push'],
    required: [],
    lockedChannels: [],
    marketingCategory: null,
    lockReason: null,
  };
}

// Tall cards first, so the Schedule Reminders card sits mid-page as in the walk.
const CATEGORIES: CategoryDto[] = [
  {
    id: 'visit',
    title: 'KinCare Updates',
    description: 'Arrivals, departures and KinTales from your KinCare.',
    keys: ['a', 'b', 'c', 'd', 'e', 'f'].map((s) => key(`kincare.visit.${s}`, `Visit notice ${s}`)),
  },
  {
    id: 'schedule',
    title: 'Schedule Reminders',
    description: 'Reminders before upcoming and pending KinCare sessions on your calendar.',
    keys: [key('kincare.reminder.day', 'Day before a KinCare session')],
  },
  {
    id: 'billing',
    title: 'Invoices & Payments',
    description: 'New invoices, receipts and payment reminders.',
    keys: ['a', 'b', 'c'].map((s) => key(`invoice.${s}`, `Invoice notice ${s}`)),
  },
];

const CATALOG: GetNotificationCatalogResult = { categories: CATEGORIES, schemaVersion: 1 };
const PREFS: GetMyNotificationPrefsResult = { prefs: {}, updatedAtMs: null };

function openSettings() {
  cy.signIn();
  stubCallables({
    getMyAccess: ACCESS,
    getMyHome: HOME,
    setActiveTribe: SET_ACTIVE_TRIBE,
    getNotificationCatalog: CATALOG,
    getMyNotificationPrefs: PREFS,
  });
  cy.visit('/account/notifications');
}

/** The tip's top edge sits within `maxGap` px under the icon, and it is the top layer at its own centre. */
function assertTipBesideIcon(iconLabel: string, text: string, maxGap: number) {
  // Bring the icon to the middle of the window, where a person taps it, and
  // click it there. Cypress's own scroll puts it at the very top, under the
  // sticky nav and jump bar, and then the bars (not a card) cover the tip.
  // The block body returns nothing on purpose: the browser in Cypress 16.3
  // returns a promise from scrollIntoView, and returning it would make that
  // promise (or its `{ interrupted }` result) the subject `.click()` gets.
  cy.get(`button[aria-label="${iconLabel}"]`)
    .then(($icon) => {
      $icon[0]!.scrollIntoView({ block: 'center' });
    })
    .click({ scrollBehavior: false });
  // The open tip is the one the icon names; the page has other role="tooltip"
  // spans (the All in category hover tip) that are hidden until hovered.
  cy.get(`button[aria-label="${iconLabel}"]`)
    .should('have.attr', 'aria-describedby')
    .then((id) => cy.get(`[id="${String(id)}"]`))
    .should('be.visible')
    .and('have.text', text)
    .then(($tip) => {
      const tip = $tip[0]!.getBoundingClientRect();
      const icon = Cypress.$(`button[aria-label="${iconLabel}"]`)[0]!.getBoundingClientRect();
      expect(tip.top, 'tip opens under the icon').to.be.at.least(icon.top);
      expect(tip.top - icon.bottom, 'gap from the icon to the tip').to.be.at.most(maxGap);
      // Measure against the window's own width: cy.viewport() does not change
      // Cypress.config('viewportWidth'), which stays at the 1000px default.
      const doc = $tip[0]!.ownerDocument;
      expect(tip.left, 'tip left edge').to.be.at.least(0);
      expect(tip.right, 'tip right edge').to.be.at.most(doc.documentElement.clientWidth);
      // Nothing (the next card) is painted over the tip.
      const atCentre = doc.elementFromPoint(tip.left + tip.width / 2, tip.top + tip.height / 2);
      expect($tip[0]!.contains(atCentre), 'the tip is on top at its centre').to.equal(true);
    });
}

for (const width of [1280, 390]) {
  describe(`Info tips open beside their icon at ${width}px (#1930)`, () => {
    beforeEach(() => cy.viewport(width, 900));

    it('Notification settings: the Schedule Reminders tip is under its title, over the next card', () => {
      openSettings();
      // The card title (`.nf-fold`), not the jump bar chip of the same name,
      // which can sit scrolled out of the bar's sideways strip at 390px.
      cy.contains('.nf-fold', 'Schedule Reminders').should('be.visible');
      assertTipBesideIcon('About Schedule Reminders', 'Reminders before upcoming and pending KinCare sessions on your calendar.', 60);
    });

    it('Notification settings: a tall card (KinCare Updates) shows its tip at all', () => {
      openSettings();
      cy.contains('.nf-fold', 'KinCare Updates').should('be.visible');
      assertTipBesideIcon('About KinCare Updates', 'Arrivals, departures and KinTales from your KinCare.', 60);
    });
  });
}
