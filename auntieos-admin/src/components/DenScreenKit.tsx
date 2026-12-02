import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, type LinkProps } from '@tanstack/react-router';
import { type ResolvedScalar } from '../lib/async';
import { bookingServiceName, type BookingCatalog } from '../lib/bookingFormat';
import { serviceTone as denServiceTone } from '../lib/denFormat';
import { sortServiceTypesByDuration } from '../lib/newBooking';
import './DenScreenKit.css';

/**
 * DenScreenKit, ported from the Compose commonMain kit of the same name.
 *
 * The Compose original is the shared Den vocabulary: mono kicker + serif
 * heading, brand-toned stat cards, glass panels, service pills, quiet hints.
 * Screens compose these instead of re-inventing layout, so the whole app reads
 * as one Den rather than 20 divergent pages. That intent carries over verbatim.
 *
 * What deliberately does NOT carry over is StatCard's `value: String`. See the
 * note on StatCard: the wasm signature is what let a permission-denied read
 * render as a confident "0" on production 2026-07-15.
 */

// ── tone ────────────────────────────────────────────────────────────────────

/** Mirrors Compose `AuntieStatusTone`. Resolved to a token in the CSS, never here. */
export type DenTone = 'neutral' | 'success' | 'warning' | 'error' | 'teal' | 'purple' | 'orange' | 'pink' | 'muted';

/**
 * Maps a free-text service type to a brand tone, per the Compose `serviceTone`.
 * One implementation, in `lib/denFormat`: this file kept its own copy and the
 * two drifted from the Kotlin together (#1736).
 */
export const serviceTone: (serviceType: string) => DenTone = denServiceTone;

/**
 * THE tone of a stored booking `serviceType`, for every mark that colours a
 * visit: the Schedule legend swatch, the agenda and row pills, the week and
 * month blocks (#1592).
 *
 * The key is the NAME `bookingServiceName` resolves, never the stored text. The
 * legend names each service against the catalog and dedupes on that name, so it
 * can only colour by the name; a block that coloured by the stored `visit_60`
 * while its legend row coloured by the KinCare it resolves to ("Dog walk") drew
 * two colours for one service, and renaming a KinCare moved the swatch without
 * the blocks. Everything colours through here, so both always move together.
 */
export function bookingServiceTone(rawServiceType: string | undefined, catalog: BookingCatalog): DenTone {
  return visitTypeTone(bookingServiceName(rawServiceType, catalog), catalog);
}

/**
 * #2026 ruling 2026-12-01 (option a): each visit type wears its own colour, the
 * Schedule mock's (`auntieos-schedule-2026-05-27.html` `.legend`): teal, orange,
 * pink, purple, in the mock's order (walk, drop-in, house sit, meet & greet).
 */
export const VISIT_TYPE_PALETTE: readonly DenTone[] = ['teal', 'orange', 'pink', 'purple'];

/** The mock's own colour for a type its name says it is, or null. */
function mockTypeTone(name: string): DenTone | null {
  const s = name.toLowerCase();
  if (s.includes('walk')) return 'teal';
  if (s.includes('drop')) return 'orange';
  if (/\bsit/.test(s) || s.includes('house') || s.includes('overnight')) return 'pink';
  if (s.includes('meet') || s.includes('greet')) return 'purple';
  return null;
}

const visitTypeTonesCache = new WeakMap<BookingCatalog, Map<string, DenTone>>();

/**
 * #2026: every KinCare in the catalog with its colour. A type whose name says
 * walk, drop-in, sit or meet keeps the mock's colour for it; every other type,
 * shortest first, takes the next palette colour nobody holds yet. Once all four
 * are taken the palette repeats, and the legend lists the types that share a
 * colour under one swatch (option b). Keyed on the catalog, never on the visits
 * in view, so a KinCare keeps its colour from week to week.
 */
export function visitTypeTones(catalog: BookingCatalog): Map<string, DenTone> {
  const cached = visitTypeTonesCache.get(catalog);
  if (cached !== undefined) return cached;
  // Ties on length go by name, so every client deals the colours in one order.
  const types = sortServiceTypesByDuration(
    Object.keys(catalog.serviceRates)
      .map((k) => k.trim())
      .filter((k) => k !== '')
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())),
    catalog.serviceDurations,
  );
  const tones = new Map<string, DenTone>();
  for (const type of types) {
    const own = mockTypeTone(type);
    if (own !== null) tones.set(type, own);
  }
  let overflow = 0;
  for (const type of types) {
    if (tones.has(type)) continue;
    const held = new Set(tones.values());
    const free = VISIT_TYPE_PALETTE.find((t) => !held.has(t));
    if (free !== undefined) {
      tones.set(type, free);
    } else {
      tones.set(type, VISIT_TYPE_PALETTE[overflow % VISIT_TYPE_PALETTE.length]!);
      overflow += 1;
    }
  }
  visitTypeTonesCache.set(catalog, tones);
  return tones;
}

/** #2026: the colour of one KinCare NAME. A name outside the catalog keeps its mock colour, or orange. */
export function visitTypeTone(name: string, catalog: BookingCatalog): DenTone {
  return visitTypeTones(catalog).get(name.trim()) ?? mockTypeTone(name) ?? 'orange';
}

// ── breadcrumbs ─────────────────────────────────────────────────────────────

/**
 * One step of a breadcrumb trail. Exactly one of three shapes, and which one it
 * is decides what gets rendered:
 *
 *   `link`      a real route. Renders an anchor, so it opens in a new tab, has a
 *               copyable address, and is a link to assistive technology.
 *   `onSelect`  a sibling VIEW of the screen you are on, which is what half of
 *               these destinations are: opening a household from the Directory
 *               list never changes the URL, so `<Link to="/directory">` there
 *               resolves to the page you are standing on and clicking it does
 *               nothing. Renders a button, which is what it actually is.
 *   neither     the page you are on. Text, and `aria-current="page"`.
 *
 * `link` is `LinkProps` rather than a bare `to: string` on purpose: the router
 * is typed through the `Register` declaration in `router.tsx`, so a made-up path
 * fails `npm run typecheck` instead of rendering a dead crumb. Build one with
 * `linkOptions({ to: '/directory' })`, the same way `AppShell` builds the rail.
 */
export interface Crumb {
  label: string;
  link?: LinkProps;
  onSelect?: () => void;
}

/**
 * The mocks' `.crumbs`: mono, 12px, .04em tracking, a slash between entries.
 *
 * The `<ol>` is not decoration. A trail is ordered, and its order is the
 * meaning; a screen reader announcing "list, 3 items" before "Directory" is
 * telling the operator how deep they are, which is the entire complaint this
 * answers.
 */
export function DenBreadcrumbs({ crumbs }: { crumbs: readonly Crumb[] }) {
  return (
    <nav className="den-crumbs" aria-label="Breadcrumb">
      <ol>
        {crumbs.map((crumb, i) => (
          // Keyed by position, not label: a trail legitimately repeats a word
          // ("Directory / Kinfolk / Directory" is not a bug), and two <li>s with
          // the same key silently drop one of them.
          <li key={`${i}-${crumb.label}`}>
            <CrumbStep crumb={crumb} />
            {i < crumbs.length - 1 && (
              <span className="den-crumbs-sep" aria-hidden="true">
                /
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function CrumbStep({ crumb }: { crumb: Crumb }) {
  if (crumb.link !== undefined) {
    return <Link {...crumb.link}>{crumb.label}</Link>;
  }
  if (crumb.onSelect !== undefined) {
    return (
      <button type="button" className="den-crumbs-step" onClick={crumb.onSelect}>
        {crumb.label}
      </button>
    );
  }
  return <span aria-current="page">{crumb.label}</span>;
}

// ── subtitle tooltip ────────────────────────────────────────────────────────

/** The gap a tooltip keeps from either edge of the window, in px. */
const TIP_EDGE_GUTTER_PX = 8;
/** The gap between the info button and the tip hanging under it, in px. */
const TIP_OFFSET_PX = 6;

/**
 * Where an open tip's left edge goes so the whole tip stays inside the window
 * (#1596). The tip hangs from its button's left edge, so a button near the
 * right edge (Schedule's "Today" panel) pushed it past the window and added a
 * horizontal scrollbar. A tip wider than the window keeps its left edge in view.
 */
export function tipLeftPx(anchorLeft: number, tipWidth: number, viewportWidth: number): number {
  const maxLeft = viewportWidth - TIP_EDGE_GUTTER_PX - tipWidth;
  return Math.round(Math.max(TIP_EDGE_GUTTER_PX, Math.min(anchorLeft, maxLeft)));
}

/** `showPopover` where the browser has it; jsdom and older engines do not. */
function canPopover(el: HTMLElement): el is HTMLElement & { showPopover(): void; hidePopover(): void } {
  return typeof (el as { showPopover?: unknown }).showPopover === 'function';
}

/**
 * Whether this engine has the popover API at all. The `popover` attribute is
 * only written where it does: an engine that knows the attribute but not the
 * call would hide the tip for good.
 */
function popoverSupported(): boolean {
  return typeof HTMLElement !== 'undefined' && typeof (HTMLElement.prototype as { showPopover?: unknown }).showPopover === 'function';
}

/**
 * The open state, placement and closing rules of one tip, for whatever opens
 * it: the "i" button below, and a held button that says why it is held
 * (`HeldButton`, #2199). One copy, so both tips sit in the top layer, stay
 * inside the window and close the same way.
 */
export function useKitTip() {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLSpanElement>(null);

  // Before paint: lift the tip into the top layer, measure it, place it.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const button = buttonRef.current;
    if (body === null || button === null || !canPopover(body)) return undefined;
    if (!open) {
      setPlace(null);
      return undefined;
    }
    try {
      body.showPopover();
    } catch {
      return undefined;
    }
    const anchor = button.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth || window.innerWidth;
    setPlace({
      top: Math.round(anchor.bottom + TIP_OFFSET_PX),
      left: tipLeftPx(anchor.left, body.getBoundingClientRect().width, viewport),
    });
    return () => {
      try {
        body.hidePopover();
      } catch {
        // Already closed.
      }
    };
  }, [open]);

  // A placed tip is fixed to the window, so a scroll would leave it behind.
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    // On the document, not the button: a tip opened by the POINTER has nothing
    // of ours focused, so a handler on the trigger would never see the key.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return { open, setOpen, place, buttonRef, bodyRef };
}

/** What the tip body's `popover` attribute takes. See `popoverSupported`. */
export function kitTipPopover(): 'manual' | undefined {
  return popoverSupported() ? 'manual' : undefined;
}

/**
 * The info affordance that replaced the subtitle line.
 *
 * 153 call sites across 75 files filled `subtitle`, so every panel and every
 * page heading in the admin carried a sentence of explanation and the screens
 * read as busy: "at most they can be tool tips, otherwise they are making the
 * ui too busy with unneccessary text" (operator, 2026-09-11). The sentence is
 * still worth having the first time you meet a screen, so it moves behind a
 * hairline "i": hover or focus the button and it appears, leaving, blurring or
 * Escape puts it away.
 *
 * The text is NEVER unmounted. `aria-describedby` on the title resolves only
 * against an element that exists, and the accessible-description computation
 * reads a hidden node when it is referenced directly, so a screen reader is
 * handed the sentence without anyone hovering anything. A tip that rendered
 * only while open would be a description that exists only for sighted mouse
 * users, which is how this change would have quietly cost more than it saved.
 *
 * `bodyClassName` carries `.den-panel-subtitle` / `.den-heading-subtitle`
 * through to the tip body: screen stylesheets target those names, and what
 * changed here is where the text sits, not what it is.
 *
 * #1596: an open tip is shown as a manual popover, in the browser's top layer.
 * Positioned in place it sat inside whatever stacking context its panel made
 * (the entrance animations leave a transform), so the next panel's text and
 * chips painted over it, and it could run off the right edge of the window.
 * In the top layer it is above everything, placed from the button's rect and
 * kept inside the window. It stays in the same DOM spot, so `aria-describedby`
 * and the tests that find it inside its panel are unchanged. Without popover
 * support it falls back to the old absolute placement.
 */
function KitTooltip({
  id,
  text,
  bodyClassName,
}: {
  id: string;
  text: string;
  bodyClassName: string;
}) {
  const { open, setOpen, place, buttonRef, bodyRef } = useKitTip();

  return (
    <span className="kit-tip">
      <button
        ref={buttonRef}
        type="button"
        className="kit-tip-button"
        aria-label="About this section"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        // Opens, never toggles. A click arrives after the pointer has already
        // opened the tip, so toggling here would shut it on the way in.
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">i</span>
      </button>
      <span
        ref={bodyRef}
        id={id}
        role="tooltip"
        className={`kit-tip-body ${bodyClassName}`}
        hidden={!open}
        popover={popoverSupported() ? 'manual' : undefined}
        style={place === null ? undefined : { top: `${place.top}px`, left: `${place.left}px` }}
      >
        {text}
      </span>
    </span>
  );
}

/**
 * The same info button, for a title that is not a DenPanel or a page heading
 * (a section inside a dialog). #829 review: every Emergency Contacts title
 * carries its sentence this way, beside the title, where a tap opens it.
 *
 * BESIDE, never inside (#1758). Placed inside an `<h3>` or a `<caption>`, the
 * button's label joins the element's accessible name ("Stripe About this
 * section") and the tip body joins its text ("Stripe iCard payments on..."),
 * which is what the nightly real-services run read off the Integrations cards.
 * A heading takes `TitleWithTip` below. `id` is for the rare element that must
 * hold the tip (a table caption) and points `aria-describedby` at it by hand.
 */
export function InfoTip({ text, id }: { text: string; id?: string }) {
  const ownId = useId();
  return <KitTooltip id={id ?? ownId} text={text} bodyClassName="kit-tip-inline" />;
}

/**
 * A title and its info tip side by side, the way DenPanel and DenScreenHeading
 * draw theirs (#1758): the title element holds the title alone, so its text
 * and its accessible name are the title, and the tip is its sibling, linked by
 * `aria-describedby` so a screen reader still hears the sentence. A blank
 * `tip` draws the title with no button.
 */
export function TitleWithTip({
  as: Tag,
  className,
  rowClassName,
  tip,
  children,
}: {
  as: 'h2' | 'h3' | 'h4';
  className: string;
  /** The row's own class, beside `kit-titlerow`, for a screen that spaces it. */
  rowClassName?: string;
  tip: string;
  children: ReactNode;
}) {
  const tipId = useId();
  const hasTip = tip.trim() !== '';
  return (
    <div className={rowClassName === undefined ? 'kit-titlerow' : `kit-titlerow ${rowClassName}`}>
      <Tag className={className} aria-describedby={hasTip ? tipId : undefined}>
        {children}
      </Tag>
      {hasTip ? <InfoTip id={tipId} text={tip} /> : null}
    </div>
  );
}

// ── page heading ────────────────────────────────────────────────────────────

interface DenScreenHeadingBase {
  title: string;
  /** Painted in primary and italic, the way the Den heading emphasises its last word. */
  accentTail?: string;
  /**
   * The EXPLANATION of the screen. Never rendered as copy: it becomes the info
   * button's tooltip. Write the sentence you would have written before.
   */
  subtitle?: string | undefined;
  /**
   * A VALUE that belongs on the screen: a count, a date, a range, a name. This
   * is the half of the old `subtitle` that survived the 2026-09-11 ruling,
   * because "Sep 1 - Sep 7" is the screen telling you what you are looking at,
   * where "Every Kin Care visit on the books" is telling you what a schedule is.
   */
  detail?: string | undefined;
  /**
   * What sits BEFORE the title block: the profile mocks' hero photo or avatar
   * tile (`.hero .photo`, `.hero .ava`), or a glyph tile on a list screen.
   * The caller sizes it (the kin detail mock draws 120px, the kinfolk profile
   * 84px, a list head 56px); the band only lays it out and keeps it from
   * shrinking. Until #780 the two profile screens composed their own hero
   * around the band because it had nowhere to put this.
   */
  leading?: ReactNode;
  /**
   * A second line of hero content under the detail line: the kin detail's
   * "belongs to the Wrens", the kinfolk profile's "the Wrens · Riverside".
   * Prose, not pills; pills go in `badges`.
   */
  children?: ReactNode;
  /**
   * The mocks' `.hero .tags`: a wrapping row of `StatusPill` under everything
   * else in the title block. A row, so the caller passes the pills (and at
   * most a small text control that edits them, the kin detail's "Edit tags")
   * and no wrapper of its own; the band draws the gap between them.
   */
  badges?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}

/**
 * A heading carries EITHER a section kicker or a breadcrumb trail, never both
 * and never neither.
 *
 * Not a style rule: the ten `.crumbs` mocks all put the trail exactly where a
 * list screen puts its kicker, and not one of them shows the two together.
 * "THE DEN · DIRECTORY" reads identically on the list and three levels down, so
 * on a nested screen it is the line that has nothing to say and the trail is the
 * line that does. Expressed as a union so a nested screen cannot keep the stale
 * kicker by accident.
 */
type DenScreenHeadingProps = DenScreenHeadingBase &
  (
    | { kicker: string; crumbs?: never }
    | { crumbs: readonly Crumb[]; kicker?: never }
  );

/**
 * A slot counts as filled only when there is something to draw. A screen that
 * writes `leading={loaded !== null && <Avatar />}` hands the slot `false` while
 * the read is in flight, and a wrapper around nothing would still draw its own
 * gap and top margin.
 */
function slotFilled(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

/**
 * The standard Den page heading: uppercase mono kicker (or a breadcrumb trail
 * in its place), serif title with an optional italic accent tail, an info
 * button carrying the explanation, an optional `detail` value line, optional
 * trailing slot.
 *
 * Since #780 it is also the whole of the profile mocks' hero: `leading` for
 * the photo, `children` for the line under the detail, `badges` for the tag
 * row. Every slot is optional and renders nothing at all when absent, so the
 * forty-odd list headings that pass none of them are unchanged.
 *
 * The explanation is a tooltip rather than a line of copy. See KitTooltip.
 */
export function DenScreenHeading({
  kicker,
  crumbs,
  title,
  accentTail,
  subtitle,
  detail,
  leading,
  children,
  badges,
  trailing,
  className,
}: DenScreenHeadingProps) {
  const tipId = useId();
  return (
    <header className={className ? `den-heading ${className}` : 'den-heading'}>
      {slotFilled(leading) && <div className="den-heading-leading">{leading}</div>}
      <div className="den-heading-main">
        {/* Uppercased in CSS, not here, so the accessible name keeps the author's
            casing instead of being read out as shouting by a screen reader. */}
        {crumbs === undefined ? (
          <p className="den-heading-kicker">{kicker}</p>
        ) : (
          <DenBreadcrumbs crumbs={crumbs} />
        )}
        {/* The button sits BESIDE the h1, never inside it: a button is phrasing
            content and would be legal there, but its label would join the
            heading's accessible name and every screen would announce itself as
            "Schedule About this section". */}
        <div className="den-heading-titlerow">
          <h1
            className="den-heading-title"
            aria-describedby={subtitle !== undefined ? tipId : undefined}
          >
            {accentTail ? `${title} ` : title}
            {accentTail !== undefined && <em className="den-heading-accent">{accentTail}</em>}
          </h1>
          {subtitle !== undefined && (
            <KitTooltip id={tipId} text={subtitle} bodyClassName="den-heading-subtitle" />
          )}
        </div>
        {detail !== undefined && <p className="den-heading-detail">{detail}</p>}
        {slotFilled(children) && <div className="den-heading-extra">{children}</div>}
        {slotFilled(badges) && <div className="den-heading-badges">{badges}</div>}
      </div>
      {trailing !== undefined && <div className="den-heading-trailing">{trailing}</div>}
    </header>
  );
}

// ── stat card ───────────────────────────────────────────────────────────────

interface StatCardProps {
  label: string;
  /**
   * NOT a string, and not a number. The load state itself.
   *
   * The Compose signature is `value: String`, and every call site fills it with
   * `(state as? Data)?.value?.size ?: 0`. That `?: 0` is a fabricated claim: on
   * 2026-07-15 an operator saw "Open bookings: 0 / needs a reply" while the read
   * was permission-denied, with no error anywhere on the screen. Home has no
   * bookings panel, so the card was the only surface that could have told the
   * truth, and it said zero instead.
   *
   * Taking `ResolvedScalar<number>` removes the place the fallback used to live.
   * A caller holding an `Async<T>` can only reach a number through `asyncScalar`,
   * whose `project` never runs on a failed read, so a number this card renders is
   * always a number someone actually read.
   */
  value: ResolvedScalar<number>;
  /** The subline under the value. Rendered ONLY beside a real number: it is a claim too. */
  trend: string;
  tone: DenTone;
  /** The hero variant: tone wash, tone-painted value, larger type. */
  feature?: boolean;
  onClick?: () => void;
  /** Formats a proven number (currency, "3 of 8"). Never runs on loading or error. */
  formatValue?: (value: number) => string;
  className?: string;
}

/**
 * A Den stat card: small label, big value, trend subline, tone accent.
 *
 * Three renderings, one per load state, and the card picks which:
 *   loading  an ellipsis, no trend      (nothing is known yet, so it claims nothing)
 *   error    a dash, and the failure    (unknown is not zero)
 *   value    the number, and the trend
 */
export function StatCard({
  label,
  value,
  trend,
  tone,
  feature = false,
  onClick,
  formatValue,
  className,
}: StatCardProps) {
  const classes = ['den-stat', feature ? 'den-stat--feature' : null, className]
    .filter(Boolean)
    .join(' ');

  const body = <StatBody label={label} value={value} trend={trend} formatValue={formatValue} />;

  // A real <button> when it acts like one. The wasm card is a clickable Box, which
  // is why the canvas exposes no role, no focus ring, and no keyboard path (AO-15).
  //
  // `lift` (styles/base.css) rides on THIS branch only. The lift is a promise
  // that clicking does something, so the plain <div> card below must not carry
  // it: not clickable, does not rise.
  if (onClick) {
    return (
      <button type="button" className={`${classes} den-stat--button lift`} data-tone={tone} onClick={onClick}>
        {body}
      </button>
    );
  }
  return (
    <div className={classes} data-tone={tone}>
      {body}
    </div>
  );
}

/**
 * Spread out of StatCard rather than Pick'd from its props: under
 * exactOptionalPropertyTypes an optional prop and an explicitly-undefined one are
 * different types, and forwarding the destructured `formatValue` is the latter.
 */
interface StatBodyProps {
  label: string;
  value: ResolvedScalar<number>;
  trend: string;
  formatValue: ((value: number) => string) | undefined;
}

/** Spans throughout: StatCard renders inside a <button> when clickable, and a button may only contain phrasing content. */
function StatBody({ label, value, trend, formatValue }: StatBodyProps) {
  return (
    <span className="den-stat-body">
      <span className="den-stat-label">{label}</span>

      {value.kind === 'loading' && (
        <>
          <span className="den-stat-value den-stat-value--pending" role="status" aria-label={`${label}, still loading`}>
            {'…'}
          </span>
          <span className="den-stat-trend">Counting{'…'}</span>
        </>
      )}

      {value.kind === 'error' && (
        <>
          {/* A hyphen, not a zero. The dash is the honest answer to "how many?"
              when the read failed, and the trend below says why. */}
          <span className="den-stat-value den-stat-value--unknown" aria-hidden="true">
            -
          </span>
          <span className="den-stat-trend den-stat-trend--error" role="alert">
            {/* #1592: a load error already reads "Could not load: ..."; said once. */}
            Couldn&rsquo;t load {label.toLowerCase()}: {value.message.replace(/^Could not load: /, '')}
          </span>
        </>
      )}

      {value.kind === 'value' && (
        <>
          <span className="den-stat-value">
            {formatValue ? formatValue(value.value) : String(value.value)}
          </span>
          {/* Only reachable here. "needs a reply" beside a dash would be the second
              half of the 2026-07-15 bug: a claim about data nobody could read. */}
          <span className="den-stat-trend">{trend}</span>
        </>
      )}
    </span>
  );
}

// ── section panel ───────────────────────────────────────────────────────────

interface DenPanelProps {
  title: string;
  /**
   * The EXPLANATION of the section. Never rendered as copy: it becomes the info
   * button's tooltip. Write the sentence you would have written before.
   */
  subtitle?: string | undefined;
  /**
   * A VALUE that belongs on the screen: a count, a date, a name, a status word.
   * Sits under the title in plain sight, where the old subtitle line used to.
   *
   * Distinct from `meta`, which is the mocks' right-aligned mono note on the
   * header rule. `detail` is the left-hand, full-width half of the same idea and
   * takes the longer strings ("3 of 8 on file", "5 days, Sep 1 to Sep 5").
   */
  detail?: string | undefined;
  /** Header becomes a disclosure button. Collapses tall stacks above the fold. */
  collapsible?: boolean;
  initiallyExpanded?: boolean;
  hoverLift?: boolean;
  /**
   * The mocks' `.ct`: a short, right-aligned mono note on the panel header, for
   * a count or a total ("2 pets", "12 total", "$0 outstanding").
   *
   * Distinct from `trailing`, which holds CONTROLS. This is a statement about
   * the panel's contents, so it is text and it is never interactive, and it
   * exists as its own prop because the alternative screens kept reaching for was
   * concatenating the number into `title` ("Kin · 2"), which puts a number
   * inside the heading a screen reader announces as the section's name.
   */
  meta?: string;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
  /**
   * Heading level for the panel title. A Den screen's own `DenScreenHeading`
   * owns the page `h1`, so a panel sitting directly on the screen is one level
   * under that: `2` is the sane default. A panel composed inside something that
   * already carries its own `h2` (the sheet/modal `Dialog` renders
   * `dialog__title` as an `h2`, e.g. `BookingDetailModal`) passes `3` so the
   * outline still nests correctly instead of jumping back up a level mid-document.
   */
  headingLevel?: 2 | 3 | 4;
}

/**
 * A glass section panel with a serif title, an info button carrying the
 * explanation, an optional `detail` value line and an optional trailing slot,
 * then arbitrary content. The workhorse container for Den dashboards.
 *
 * The explanation is a tooltip rather than a line of copy. See KitTooltip.
 */
export function DenPanel({
  title,
  subtitle,
  detail,
  collapsible = false,
  initiallyExpanded = true,
  hoverLift = false,
  meta,
  trailing,
  children,
  className,
  headingLevel = 2,
}: DenPanelProps) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const contentId = useId();
  const tipId = useId();
  const showContent = !collapsible || expanded;

  // `lift` is the shared utility in styles/base.css, and it replaces the old
  // `den-panel--lift` modifier: one class, one definition, one reduced-motion
  // guard for every card in the app that rises.
  const classes = ['den-panel', hoverLift ? 'lift' : null, className].filter(Boolean).join(' ');

  // An empty title must not become an empty heading: that reads to a screen
  // reader as a landmark with nothing to announce, worse than the span it
  // replaces. A real title gets the real heading element; a blank one falls
  // back to the plain span the whole app used to render, silent either way.
  const hasTitle = title.trim() !== '';
  const TitleTag = hasTitle ? (`h${headingLevel}` as 'h2' | 'h3' | 'h4') : 'span';

  const info =
    subtitle !== undefined ? (
      <KitTooltip id={tipId} text={subtitle} bodyClassName="den-panel-subtitle" />
    ) : null;

  const heading = (
    <span className="den-panel-heading">
      <span className="den-panel-titlerow">
        <TitleTag
          className="den-panel-title"
          aria-describedby={subtitle !== undefined ? tipId : undefined}
        >
          {title}
        </TitleTag>
        {/* A collapsible panel wraps this whole heading in the disclosure
            button, and a button inside a button is invalid markup the outer one
            swallows the clicks of. So the info button moves out to sit beside
            the toggle instead, after the chevron. Two panels in the app are
            both collapsible and explained (HouseholdData's dossier, Schedule's
            day list), which is a small enough price for valid markup. */}
        {!collapsible && info}
      </span>
      {detail !== undefined && <span className="den-panel-detail">{detail}</span>}
    </span>
  );

  return (
    <section className={classes}>
      <div className="den-panel-header">
        {collapsible ? (
          <>
            <button
              type="button"
              className="den-panel-toggle"
              aria-expanded={expanded}
              aria-controls={contentId}
              onClick={() => setExpanded((e) => !e)}
            >
              {heading}
              <Chevron expanded={expanded} />
            </button>
            {info}
          </>
        ) : (
          heading
        )}
        {meta !== undefined && meta.trim() !== '' && <span className="den-panel-meta">{meta}</span>}
        {trailing !== undefined && <div className="den-panel-trailing">{trailing}</div>}
      </div>
      {showContent && (
        <div className="den-panel-content" id={contentId}>
          {children}
        </div>
      )}
    </section>
  );
}

/** Inline, because no icon package is installed here and one glyph is not worth a dependency. */
function Chevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      className="den-panel-chevron"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-expanded={expanded}
    >
      <path d={expanded ? 'M6 9l6 6 6-6' : 'M9 18l6-6-6-6'} />
    </svg>
  );
}

// ── service pill ────────────────────────────────────────────────────────────

interface ServicePillProps {
  /** The stored `serviceType`, shown as written when no `label` is given. */
  serviceType: string;
  /**
   * What the pill says: the name the caller resolved for the stored
   * `serviceType` (#1592: `bookingServiceName`, so `visit_60` reads as the
   * operator's own KinCare name).
   */
  label?: string;
  tone?: DenTone;
}

/**
 * A small mono pill tinted to a service tone. The text is shown as written:
 * a KinCare name is the operator's own, and lowercasing it made "30Minute"
 * read as the key "30minute" (#1592).
 *
 * THE TONE FOLLOWS WHAT THE PILL SAYS. With a `label`, that is the resolved
 * name, the same key `bookingServiceTone` gives the Schedule legend and the
 * week and month blocks, so a pill, its legend swatch and its block are one
 * colour and a KinCare rename recolours all of them together. Without one, the
 * stored text is both what it says and what it is coloured by.
 */
export function ServicePill({ serviceType, label, tone }: ServicePillProps) {
  const named = label ?? serviceType;
  const shown = named.trim() === '' ? 'Visit' : named;
  return (
    <span className="den-pill" data-tone={tone ?? serviceTone(named)}>
      {shown}
    </span>
  );
}

// ── status pill ─────────────────────────────────────────────────────────────

interface StatusPillProps {
  /** Already in the words the operator reads. The CSS uppercases it. */
  label: string;
  /** Teal is the mocks' own capsule, and the state most of them draw. */
  tone?: DenTone;
  /** Strikes the label through, for a state that is the absence of a visit. */
  struck?: boolean;
  /**
   * `compact` is the mocks' `.badge` and `.pill`: the same capsule at 9.5px on
   * 4px 9px, for a card corner (Directory) or a card row (Auntie Time), where
   * the 11px capsule sat larger than the mock draws it. The default is the
   * `.statuspill` the detail screens and the hero band draw.
   */
  size?: 'default' | 'compact';
}

/**
 * The mocks' `.statuspill`: where a visit has got to, in one uppercase mono
 * capsule tinted to its tone.
 *
 * It lives in the kit rather than on a screen because it is the same object on
 * every screen that shows a session or a booking, and until now it was not:
 * SessionDetail, Sessions, Directory and HouseholdMembers each drew their own,
 * with four different sizes and three different shapes. This is the one they
 * all move onto; SessionDetail is the first, being the screen the mock draws.
 *
 * The label is the caller's, not a lookup here. The kit has no business knowing
 * the session lifecycle, and `sessionStateInfo` already names every state once.
 */
export function StatusPill({ label, tone, struck = false, size = 'default' }: StatusPillProps) {
  const classes = [
    'den-statuspill',
    struck ? 'den-statuspill--struck' : null,
    size === 'compact' ? 'den-statuspill--compact' : null,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} data-tone={tone ?? 'teal'}>
      {label}
    </span>
  );
}

// ── hints ───────────────────────────────────────────────────────────────────

/**
 * A quiet inline hint for a PROVEN-empty panel. "No visits today. Enjoy the quiet."
 *
 * The Compose original is `EmptyHint(text, error: Boolean)`, one component with
 * two moods, which is how "No Tribal Intel yet" ends up stacked under
 * "Couldn't load training documents": the boolean makes empty and error look
 * like the same thing wearing a different colour. They are not. Empty is a fact
 * about the data; an error means there IS no fact. So they are separate types
 * here, and neither can be talked into being the other.
 *
 * For a whole region, prefer AsyncRegion, which picks between these for you.
 */
export function EmptyHint({ children }: { children: ReactNode }) {
  return <p className="den-hint">{children}</p>;
}

/**
 * The failure counterpart: announced, tone-error, and never says "nothing here yet".
 *
 * role="alert" rather than colour alone. Red text is not an error message if
 * nothing can read it (the wasm canvas exposes no accessibility tree at all).
 */
export function ErrorHint({ children }: { children: ReactNode }) {
  return (
    <p className="den-hint den-hint--error" role="alert">
      {children}
    </p>
  );
}
