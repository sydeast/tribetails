import type { CategoryDto, GetMyNotificationPrefsResult, GetNotificationCatalogResult, NotificationKeyDto } from '../../src/api/notificationsApi';
import { ACCESS, HOME, SET_ACTIVE_TRIBE } from '../fixtures/access';
import { stubCallables } from '../support/callables';

/**
 * #2148: opening and closing the avatar menu does not move the page sideways
 * at desktop width.
 *
 * WHY A BROWSER SPEC. #1849 was a walk report that the page nudged sideways
 * when the menu opened. PR #2134 put `scrollbar-gutter: stable` on `html`, and
 * the panel is absolute under the avatar, so by reading the code nothing should
 * move. jsdom has no layout, so only a real browser can say whether that holds.
 * This records where the header and the content sit before the menu opens,
 * while it is open, and after each way of closing it (Escape, a click outside,
 * the avatar again), and asserts that none of it moved.
 *
 * TWO PAGES, because a scrollbar coming or going was the first suspect: one
 * tall enough to scroll (Notification settings with long cards, measured both
 * at the top and scrolled down) and one that is not (Home, whose data
 * callables are left unstubbed, so it draws its short error states).
 */

const WIDTH = 1440;
const HEIGHT = 900;

/** Elements whose left edge must not move: the header row, its two ends, and the content column. */
const TRACKED = ['.nav .in', '.nav .wordmark', '.nav .avatar', '.wrap'] as const;

interface Snap {
  lefts: Record<string, number>;
  scrollX: number;
  scrollY: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
  /**
   * innerWidth minus clientWidth: the width of a drawn scrollbar. It reads 0 on
   * a page with no scrollbar even though `scrollbar-gutter: stable` still
   * reserves the strip (the left edges show that), so it says whether a
   * scrollbar is drawn, not whether the gutter is kept.
   */
  gutter: number;
}

function snap(label: string): Cypress.Chainable<Snap> {
  return cy.window({ log: false }).then((win) => {
    const doc = win.document.documentElement;
    const lefts: Record<string, number> = {};
    for (const sel of TRACKED) {
      const el = win.document.querySelector(sel);
      expect(el, `${sel} is on the page`).to.not.equal(null);
      lefts[sel] = el!.getBoundingClientRect().left;
    }
    const s: Snap = {
      lefts,
      scrollX: win.scrollX,
      scrollY: win.scrollY,
      scrollLeft: doc.scrollLeft,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      scrollHeight: doc.scrollHeight,
      clientHeight: doc.clientHeight,
      gutter: win.innerWidth - doc.clientWidth,
    };
    // Printed so a run's numbers can be read back from the terminal, not only
    // judged by the assertions below.
    return cy.task('log', `#2148 ${label}: ${JSON.stringify(s)}`, { log: false }).then(() => s);
  });
}

/** Nothing horizontal moved between `before` and `now`, and the page is not wider than the window. */
function assertUnmoved(before: Snap, now: Snap, when: string) {
  for (const sel of TRACKED) {
    expect(now.lefts[sel], `${when}: ${sel} left edge`).to.equal(before.lefts[sel]);
  }
  expect(now.scrollX, `${when}: window.scrollX`).to.equal(before.scrollX);
  expect(now.scrollLeft, `${when}: documentElement.scrollLeft`).to.equal(0);
  expect(now.clientWidth, `${when}: documentElement.clientWidth`).to.equal(before.clientWidth);
  expect(now.scrollWidth, `${when}: scrollWidth <= clientWidth`).to.be.at.most(now.clientWidth);
  // Vertical position too: a jump to the top would read as a nudge as well.
  expect(now.scrollY, `${when}: window.scrollY`).to.equal(before.scrollY);
}

function openMenu() {
  cy.get('.nav .avatar').click({ scrollBehavior: false });
  cy.get('.avatar-menu__panel[role="menu"]').should('be.visible');
  cy.get('.nav .avatar').should('have.attr', 'aria-expanded', 'true');
}

function assertClosed() {
  cy.get('.avatar-menu__panel').should('not.exist');
  cy.get('.nav .avatar').should('have.attr', 'aria-expanded', 'false');
}

type Close = 'Escape' | 'a click outside' | 'the avatar again';

function closeMenu(how: Close) {
  if (how === 'Escape') {
    cy.get('.nav .avatar').type('{esc}', { scrollBehavior: false });
  } else if (how === 'the avatar again') {
    cy.get('.nav .avatar').click({ scrollBehavior: false });
  } else {
    // An empty strip at the window's left edge, beside the 1140px column,
    // near the bottom: no link or button there, so the click only closes.
    cy.window({ log: false }).then((win) => {
      const body = win.document.body.getBoundingClientRect();
      cy.get('body').click(8 - body.left, win.innerHeight - 40 - body.top, { scrollBehavior: false });
    });
  }
  assertClosed();
}

/** Open, measure, close one way, measure, for each way of closing. */
function openAndCloseEveryWay(label: string) {
  snap(`${label} before`).then((before) => {
    for (const how of ['Escape', 'a click outside', 'the avatar again'] as Close[]) {
      openMenu();
      snap(`${label} open (then ${how})`).then((open) => assertUnmoved(before, open, `open, before closing with ${how}`));
      closeMenu(how);
      snap(`${label} closed with ${how}`).then((closed) => assertUnmoved(before, closed, `closed with ${how}`));
    }
  });
}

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

// Long enough that Notification settings is several windows tall at 900px.
const CATEGORIES: CategoryDto[] = ['visit', 'schedule', 'billing', 'messages'].map((id) => ({
  id,
  title: `Category ${id}`,
  description: `Notices about ${id}.`,
  keys: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((s) => key(`${id}.${s}`, `${id} notice ${s}`)),
}));
const CATALOG: GetNotificationCatalogResult = { categories: CATEGORIES, schemaVersion: 1 };
const PREFS: GetMyNotificationPrefsResult = { prefs: {}, updatedAtMs: null };

describe(`The avatar menu does not move the page at ${WIDTH}px (#2148)`, () => {
  beforeEach(() => cy.viewport(WIDTH, HEIGHT));

  it('a page too short to scroll (Home)', () => {
    cy.signIn();
    cy.stubAccess();
    cy.visit('/home');
    cy.get('.nav .avatar').should('be.visible');
    cy.get('.wrap').should('exist');
    // Let the screen's own loads settle into their error states first.
    cy.get('.loading, [aria-busy="true"]', { timeout: 15_000 }).should('not.exist');
    cy.document().then((doc) => {
      expect(doc.documentElement.scrollHeight, 'Home does not scroll at this height').to.be.at.most(doc.documentElement.clientHeight);
    });
    openAndCloseEveryWay('home');
  });

  it('a page tall enough to scroll (Notification settings), at the top and scrolled down', () => {
    cy.signIn();
    stubCallables({
      getMyAccess: ACCESS,
      getMyHome: HOME,
      setActiveTribe: SET_ACTIVE_TRIBE,
      getNotificationCatalog: CATALOG,
      getMyNotificationPrefs: PREFS,
    });
    cy.visit('/account/notifications');
    cy.contains('.nf-fold', 'Category messages').should('be.visible');
    cy.document().then((doc) => {
      expect(doc.documentElement.scrollHeight, 'Notification settings scrolls at this height').to.be.greaterThan(doc.documentElement.clientHeight + 400);
    });
    openAndCloseEveryWay('settings top');

    // `scroll-behavior: smooth` on html would animate this; jump instead.
    cy.window().then((win) => win.scrollTo({ top: 600, behavior: 'instant' }));
    cy.window().its('scrollY').should('eq', 600);
    openAndCloseEveryWay('settings scrolled');
  });
});
