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
type Spot = { label: string; left: number; top: number };
/** Where every control in `rowSelector` sits, by its visible text. */
function spots(rowSelector: string) {
  return cy.get(`${rowSelector} button, ${rowSelector} a`).then(($els) =>
    Array.from($els).map((el): Spot => {
      const box = el.getBoundingClientRect();
      return { label: (el.textContent ?? '').trim(), left: Math.round(box.left), top: Math.round(box.top) };
    }),
  );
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
      cy.visit('/directory/e2e-kf-1');
      cy.contains('.kinfolk-profile__actions', 'Household data').should('exist');
      cy.contains('[role="status"]', 'Checking the portal').should('be.visible');
      spots('.kinfolk-profile__actions').then((before) => {
        cy.contains('Already on the portal.', { timeout: 8_000 }).should('be.visible');
        spots('.kinfolk-profile__actions').then((after) => expectSameSpots(before, after));
      });
    });
    it(`the members header holds its places at ${name} width`, () => {
      cy.viewport(width, height);
      cy.intercept('POST', CALLABLE('listInvites'), { statusCode: 200, body: { result: { invites: [] } } });
      cy.intercept('POST', CALLABLE('listMembers'), {
        delay: 2_500,
        statusCode: 200,
        body: { result: { members: [{ uid: 'p1', displayName: 'Primary', secondaryLabel: null, role: 'PRIMARY', status: 'ACTIVE', permissions: {}, invitedEmail: 'catch@hanasamku.com' }] } },
      });
      cy.signIn();
      cy.visit('/household-members/e2e-kf-1');
      cy.contains('.hmembers__actions button', 'Swap primary').should('be.disabled');
      spots('.hmembers__actions').then((before) => {
        cy.contains('.hmembers__where', 'primary', { timeout: 8_000 }).should('be.visible');
        cy.contains('.hmembers__actions button', 'Swap primary').should('be.enabled');
        spots('.hmembers__actions').then((after) => expectSameSpots(before, after));
      });
    });
  });
});
