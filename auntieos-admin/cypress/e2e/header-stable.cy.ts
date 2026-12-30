import { usingFixtureAdmin } from '../support/commands';
/**
 * #2901: the household header's buttons keep their places from the first paint
 * to the settled screen.
 *
 * NOT RUN LOCALLY. Cypress and the Firebase emulators were not started for this
 * change (the rules for the build machine forbid it); CI's Cypress job is the
 * first run. The unit tests cover what makes the positions hold (the same
 * labels, the invite drawn but off, the reserved Back slot and where line);
 * jsdom has no layout, so only this spec measures the positions themselves.
 *
 * `listMembers` is a callable and this harness pins callables at a dead port,
 * so it is stubbed here with a delay: the roster, and so the portal check,
 * arrives late, which is the window where the row used to move.
 */
const CALLABLE = (name: string) => `**/us-central1/${name}`;
const VIEWPORTS: Array<[string, number, number]> = [
  ['desktop', 1280, 800],
  ['phone', 390, 844],
];
/**
 * A phone's scrollbar lies over the page. This browser's takes 15px from the
 * page's width the moment the list makes it scroll, which no phone does, so at
 * phone width it is hidden. Desktop keeps it: there the page holds the gutter.
 */
function phoneScrollbar(width: number) {
  if (width > 720) return;
  cy.document().then((doc) => {
    const style = doc.createElement('style');
    style.textContent = 'html { scrollbar-width: none; }';
    doc.head.appendChild(style);
  });
}
type Spot = { label: string; left: number; top: number };
/**
 * `.den-heading` enters with a translate. Wait for it to finish, then measure
 * each control against the heading's own box, so neither the entrance nor the
 * scroll can read as a move.
 */
function spots(rowSelector: string) {
  cy.get('.den-heading').should(($h) => {
    expect($h[0]!.getAnimations({ subtree: true }).length, 'entrance animations running').to.equal(0);
  });
  return cy.get('.den-heading').then(($h) => {
    const origin = $h[0]!.getBoundingClientRect();
    return cy.get(`${rowSelector} button, ${rowSelector} a`).then(($els) =>
      Array.from($els).map((el): Spot => {
        const box = el.getBoundingClientRect();
        return {
          label: (el.textContent ?? '').trim(),
          left: Math.round(box.left - origin.left),
          top: Math.round(box.top - origin.top),
        };
      }),
    );
  });
}
function expectSameSpots(before: Spot[], after: Spot[]) {
  expect(after.map((s) => s.label)).to.deep.equal(before.map((s) => s.label));
  after.forEach((s, i) => {
    const was = before[i]!;
    expect(Math.abs(s.left - was.left), `${s.label} left`).to.be.lte(1);
    expect(Math.abs(s.top - was.top), `${s.label} top`).to.be.lte(1);
  });
}
describe('household header buttons do not move while the portal check runs (#2901)', () => {
  before(function () {
    if (!usingFixtureAdmin()) this.skip();
  });
  VIEWPORTS.forEach(([name, width, height]) => {
    it(`the profile header holds its places at ${name} width`, () => {
      cy.viewport(width, height);
      cy.intercept('POST', CALLABLE('listMembers'), {
        delay: 2_500,
        statusCode: 200,
        body: { result: { members: [{ uid: 'p1', displayName: 'Primary', secondaryLabel: null, role: 'PRIMARY', status: 'ACTIVE', permissions: {}, invitedEmail: 'catch@hanasamku.com' }] } },
      });
      cy.signIn();
      // In-app arrival, as in the walk: from the list, so the router has an entry behind it.
      cy.visit('/directory');
      phoneScrollbar(width);
      cy.contains('Wanda Thorne', { timeout: 8_000 }).click();
      cy.location('pathname').should('eq', '/directory/e2e-kf-1');
      cy.contains('[role="status"]', 'Checking the portal').should('be.visible');
      spots('.kinfolk-profile__actions').then((before) => {
        cy.contains('Already on the portal.', { timeout: 8_000 }).should('be.visible');
        spots('.kinfolk-profile__actions').then((after) => expectSameSpots(before, after));
      });
    });
    it(`the members header holds its places at ${name} width`, () => {
      cy.viewport(width, height);
      cy.intercept('POST', CALLABLE('listInvites'), { statusCode: 200, body: { result: { invites: [] } } });
      // The where line needs the no-portal secondaries too (household-members.cy.ts stubs the same).
      cy.intercept('POST', CALLABLE('listSecondaryKinfolk'), { statusCode: 200, body: { result: { people: [] } } });
      cy.intercept('POST', CALLABLE('listMembers'), {
        delay: 2_500,
        statusCode: 200,
        body: { result: { members: [{ uid: 'p1', displayName: 'Primary', secondaryLabel: null, role: 'PRIMARY', status: 'ACTIVE', permissions: {}, invitedEmail: 'catch@hanasamku.com' }] } },
      });
      cy.signIn();
      cy.visit('/household-members/e2e-kf-1');
      phoneScrollbar(width);
      cy.contains('.hmembers__actions button', 'Swap primary').should('be.disabled');
      cy.contains('[role="status"]', 'Checking the portal').should('be.visible');
      spots('.hmembers__actions').then((before) => {
        cy.contains('.hmembers__where', 'primary', { timeout: 8_000 }).should('be.visible');
        cy.contains('.hmembers__actions button', 'Swap primary').should('be.enabled');
        spots('.hmembers__actions').then((after) => expectSameSpots(before, after));
      });
    });
  });
});
