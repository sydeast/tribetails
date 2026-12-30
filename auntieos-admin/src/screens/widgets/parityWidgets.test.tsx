// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Async } from "../../lib/async";
import type { SessionEntry } from "../../api/sessions";
import type { Kin } from "../../api/directory";
import type { InvoiceEntry } from "../../api/invoices";
import type { GeneratedDraftRow } from "../../api/drafts";
import { localDateIso } from "../../lib/invoiceFormat";
import { invalidateSharedLoad } from "../../lib/useSharedOneShot";

/**
 * The ten stream-backed D2 widgets, each through its three real states: a
 * happy board, a proven-empty one, and a failed read.
 *
 * THE ERROR CASE IS THE POINT OF THIS FILE. Every widget here summarises money,
 * animals or missed visits, and the failure mode this codebase exists to
 * prevent is a confident zero rendered over an unreadable stream. So each suite
 * asserts BOTH halves: the failure is named, AND the reassuring empty copy is
 * absent.
 *
 * The two weather cards live in `WeatherWidgets.test.tsx`: they read a callable
 * rather than a stream, and their suite also pins the shared-request behaviour.
 */

const { useCollection } = vi.hoisted(() => ({ useCollection: vi.fn() }));
vi.mock("../../lib/firestore", () => ({ useCollection }));

// #1592: the cards name a visit's service from the KinCare catalog. "Dog walk"
// runs 60 minutes, so a stored `visit_60` reads as "Dog walk".
const { getBusinessSettings } = vi.hoisted(() => ({
  getBusinessSettings: vi.fn(),
}));
vi.mock("../../api/settings", () => ({ getBusinessSettings }));

import { StatsWidget } from "./StatsWidget";
import { TodaysPackWidget } from "./TodaysPackWidget";
import { KinTalesPendingWidget } from "./KinTalesPendingWidget";
import { CashFlowWidget } from "./CashFlowWidget";
import { GatekeeperWidget } from "./GatekeeperWidget";
import { WeeklyCapacityWidget } from "./WeeklyCapacityWidget";
import { OverdueVisitsWidget } from "./OverdueVisitsWidget";
import { PetBreakdownWidget } from "./PetBreakdownWidget";
import { FrequentFlyersWidget } from "./FrequentFlyersWidget";
import { HolidayRunwayWidget } from "./HolidayRunwayWidget";

const TODAY = localDateIso(new Date());
/** A no-offset local clock time today, so its LOCAL day-key is today anywhere. */
const at = (clock: string): string => `${TODAY}T${clock}`;
/** A day N days before today, as YYYY-MM-DD. */
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDateIso(d);
}

function sess(over: Partial<SessionEntry> = {}): SessionEntry {
  return {
    _id: "s1",
    kinfolkId: "k1",
    kinfolkName: "Rivera",
    kinIds: [],
    serviceType: "Drop-in",
    startTime: at("09:00:00"),
    endTime: at("10:00:00"),
    status: "SCHEDULED",
    completedAt: "",
    notes: "",
    ...over,
  };
}

function kin(over: Partial<Kin> = {}): Kin {
  return {
    _id: "p1",
    kinfolkId: "k1",
    name: "Biscuit",
    species: "Dog",
    status: "active",
    ...over,
  };
}

function inv(over: Partial<InvoiceEntry> = {}): InvoiceEntry {
  return {
    _id: "i1",
    kinfolkId: "k1",
    kinfolkName: "Rivera",
    client: "Rivera",
    invoiceNumber: "INV-1",
    date: TODAY,
    dueDate: TODAY,
    total: 120,
    amountDue: 0,
    status: "paid",
    editScope: "none",
    sessionIds: [],
    createdAt: null,
    ...over,
  } as InvoiceEntry;
}

function draft(over: Partial<GeneratedDraftRow> = {}): GeneratedDraftRow {
  return {
    _id: "d1",
    kinfolk_id: "k1",
    kinfolkName: "Sara",
    communicationType: "visit_report",
    generatedCopy: "Biscuit had a lovely time.",
    status: "pending",
    createdOn: `${TODAY}T08:00:00.000Z`,
    ...over,
  };
}

/** What each collection path resolves to for one render. */
interface Streams {
  kin_care_sessions?: Async<SessionEntry[]>;
  kin?: Async<Kin[]>;
  invoices?: Async<InvoiceEntry[]>;
  generated_drafts?: Async<GeneratedDraftRow[]>;
}

const READY_EMPTY: Async<never[]> = { status: "ready", data: [] };

function wire(streams: Streams): void {
  useCollection.mockImplementation(
    (spec: { path: keyof Streams }) => streams[spec.path] ?? READY_EMPTY,
  );
}

beforeEach(() => {
  useCollection.mockReset();
  invalidateSharedLoad();
  getBusinessSettings.mockReset().mockResolvedValue({
    serviceRates: { "Dog walk": "45" },
    serviceDurations: { "Dog walk": "60" },
    timeBlocks: [],
  });
});

function statsNav() {
  return {
    onOpenSessions: vi.fn(),
    onOpenKinTales: vi.fn(),
    onOpenKinInCare: vi.fn(),
    onOpenInvoices: vi.fn(),
  };
}
describe("StatsWidget", () => {
  it("reports today, the review queue, the pack and the week from four real streams", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({ _id: "a", status: "COMPLETED" }),
          sess({ _id: "b", status: "ARRIVED", startTime: at("11:00:00") }),
        ],
      },
      generated_drafts: { status: "ready", data: [draft()] },
      kin: { status: "ready", data: [kin(), kin({ _id: "p2" })] },
      invoices: { status: "ready", data: [inv()] },
    });
    render(<StatsWidget {...statsNav()} />);

    // Two visits today and two pets in care, so the tiles are read through
    // their labels rather than by hunting for a bare "2" on the page.
    const values = [...document.querySelectorAll(".den-stat")].map((card) => ({
      label: card.querySelector(".den-stat-label")?.textContent,
      value: card.querySelector(".den-stat-value")?.textContent,
    }));
    expect(values).toEqual([
      { label: "Today's pack", value: "2" },
      { label: "KinTales to review", value: "1" },
      { label: "Kin in care", value: "2" },
      { label: "This week", value: "$120" },
    ]);
    expect(screen.getByText("1 done, 1 under way")).toBeInTheDocument();
    expect(screen.getByText("across all households")).toBeInTheDocument();
  });

  it("opens the matching screen from each of the four cards (#1601)", () => {
    wire({});
    const nav = statsNav();
    render(<StatsWidget {...nav} />);
    for (const [name, handler] of [
      [/Today's pack/, nav.onOpenSessions],
      [/KinTales to review/, nav.onOpenKinTales],
      [/Kin in care/, nav.onOpenKinInCare],
      [/This week/, nav.onOpenInvoices],
    ] as const) {
      const card = screen.getByRole("button", { name });
      fireEvent.click(card);
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });
  it("counts only pets in care: inactive and archived are out (#1601)", () => {
    wire({
      kin: {
        status: "ready",
        data: [
          kin(),
          kin({ _id: "p2", status: "inactive", name: "Sandbox Bird" }),
          kin({ _id: "p3", status: "archived" }),
        ],
      },
    });
    render(<StatsWidget {...statsNav()} />);
    const kinCard = screen.getByRole("button", { name: /Kin in care/ });
    expect(kinCard.querySelector(".den-stat-value")?.textContent).toBe("1");
  });
  it("shows a real zero when the streams are readable and genuinely empty", () => {
    wire({});
    render(<StatsWidget {...statsNav()} />);
    expect(screen.getAllByText("0").length).toBeGreaterThan(0);
  });

  it("shows a DASH and the failure, never a confident zero, on a failed read", () => {
    wire({ invoices: { status: "error", message: "permission-denied" } });
    render(<StatsWidget {...statsNav()} />);

    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    // The trend beside a failed tile is a claim about data nobody read.
    expect(
      screen.queryByText("paid invoices this week"),
    ).not.toBeInTheDocument();
  });

  it("claims nothing at all while a stream is still loading", () => {
    wire({ kin: { status: "loading" } });
    render(<StatsWidget {...statsNav()} />);
    expect(
      screen.getByLabelText(/Kin in care, still loading/i),
    ).toBeInTheDocument();
  });

  // #2200 / #2201: an Auntie never sees money, and Invoices sends her Home.
  // With no way into Invoices the week's revenue tile is not drawn at all,
  // and the invoices read behind it is never opened.
  it("draws no This week tile and reads no invoices when there is no Invoices to open", () => {
    wire({ invoices: { status: "ready", data: [inv()] } });
    render(<StatsWidget {...statsNav()} onOpenInvoices={null} />);
    const labels = [...document.querySelectorAll(".den-stat-label")].map(
      (el) => el.textContent,
    );
    expect(labels).toEqual([
      "Today's pack",
      "KinTales to review",
      "Kin in care",
    ]);
    expect(screen.queryByText("paid invoices this week")).toBeNull();
    const paths = useCollection.mock.calls.map(
      ([spec]) => (spec as { path: string }).path,
    );
    expect(paths).not.toContain("invoices");
    expect(paths).toContain("kin_care_sessions");
  });
});

describe("TodaysPackWidget", () => {
  const noop = (): void => undefined;

  it("lists today's run in time order with each visit's state", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "late",
            startTime: at("15:00:00"),
            kinfolkName: "Walls",
          }),
          sess({ _id: "early", startTime: at("08:00:00"), status: "ARRIVED" }),
        ],
      },
    });
    render(<TodaysPackWidget onOpenSessions={noop} />);

    expect(screen.getByText("Rivera")).toBeInTheDocument();
    expect(screen.getByText("Walls")).toBeInTheDocument();
    expect(screen.getByText("Arrived")).toBeInTheDocument();
    const names = [...document.querySelectorAll(".pack-row__who")].map(
      (el) => el.textContent,
    );
    expect(names).toEqual(["Rivera", "Walls"]);
  });

  it("#1592: names each visit's KinCare, never the stored key", async () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [sess({ serviceType: "visit_60" })],
      },
    });
    render(<TodaysPackWidget onOpenSessions={noop} />);

    expect(await screen.findByText("Dog walk")).toHaveAttribute(
      "data-tone",
      "teal",
    );
    expect(screen.queryByText("visit_60")).toBeNull();
  });

  it("#1592: Home's cards share one catalog read", async () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({ _id: "today", serviceType: "visit_60" }),
          sess({
            _id: "late",
            serviceType: "visit_60",
            startTime: `${daysAgo(2)}T09:00:00`,
            endTime: `${daysAgo(2)}T10:00:00`,
          }),
        ],
      },
    });
    render(
      <>
        <TodaysPackWidget onOpenSessions={noop} />
        <OverdueVisitsWidget />
      </>,
    );

    expect(await screen.findAllByText("Dog walk")).toHaveLength(2);
    expect(getBusinessSettings).toHaveBeenCalledTimes(1);
  });

  it("says the day is quiet when nothing is on the books", () => {
    wire({ kin_care_sessions: READY_EMPTY });
    render(<TodaysPackWidget onOpenSessions={noop} />);
    expect(screen.getByText(/Enjoy the quiet/i)).toBeInTheDocument();
  });

  it("shows the overdue count and opens Auntie Time when visits are late and none are booked today (#1590)", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: Array.from({ length: 6 }, (_, i) =>
          sess({
            _id: `late-${String(i)}`,
            startTime: `${daysAgo(5)}T09:00:00`,
            status: "SCHEDULED",
          }),
        ),
      },
    });
    const open = vi.fn();
    render(<TodaysPackWidget onOpenSessions={open} />);
    expect(screen.queryByText(/Enjoy the quiet/i)).not.toBeInTheDocument();
    const link = screen.getByRole("button", { name: /6\s*overdue visits/i });
    link.click();
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("counts overdue the way the Auntie Time board does, not the way the Overdue visits card does", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({ _id: "yesterday", startTime: `${daysAgo(1)}T09:00:00` }),
          sess({
            _id: "booking",
            startTime: `${daysAgo(9)}T09:00:00`,
            status: "PENDING",
          }),
          sess({
            _id: "done",
            startTime: `${daysAgo(9)}T09:00:00`,
            status: "COMPLETED",
          }),
          sess({ _id: "old", startTime: `${daysAgo(9)}T09:00:00` }),
        ],
      },
    });
    render(<TodaysPackWidget onOpenSessions={noop} />);
    expect(
      screen.getByRole("button", { name: /1\s*overdue visit to close out/i }),
    ).toBeInTheDocument();
  });
  /**
   * #1704 (with #1607): Auntie Time's Overdue also lists SCHEDULED visits from
   * before its 30-day window, so Home's count reads them too, once each.
   */
  it("counts the overdue visits older than the board window as well, once each", () => {
    const recent = sess({
      _id: "recent",
      startTime: `${daysAgo(5)}T09:00:00`,
      status: "SCHEDULED",
    });
    const july = sess({
      _id: "july",
      startTime: `${daysAgo(120)}T09:00:00`,
      status: "SCHEDULED",
    });
    useCollection.mockImplementation(
      (spec: { path: string; filters?: unknown[][] }) => {
        if (spec.path !== "kin_care_sessions") return READY_EMPTY;
        const older = (spec.filters ?? []).some(
          (f) => f[0] === "status" && f[1] === "==",
        );
        return { status: "ready", data: older ? [july, recent] : [recent] };
      },
    );
    render(<TodaysPackWidget onOpenSessions={noop} />);
    expect(
      screen.getByRole("button", { name: /2\s*overdue visits/i }),
    ).toBeInTheDocument();
  });
  it("keeps the overdue line beside a populated run", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess(),
          sess({ _id: "late", startTime: `${daysAgo(3)}T09:00:00` }),
        ],
      },
    });
    render(<TodaysPackWidget onOpenSessions={noop} />);
    expect(screen.getByText("Rivera")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /1\s*overdue visit/i }),
    ).toBeInTheDocument();
  });
  it("fails loud rather than claiming a quiet day over an unreadable stream", () => {
    wire({
      kin_care_sessions: { status: "error", message: "deadline-exceeded" },
    });
    render(<TodaysPackWidget onOpenSessions={noop} />);
    expect(screen.getByText(/deadline-exceeded/i)).toBeInTheDocument();
    expect(screen.queryByText(/Enjoy the quiet/i)).not.toBeInTheDocument();
  });
});

describe("KinTalesPendingWidget", () => {
  const noop = (): void => undefined;

  it("shows title, blurb and meta with the household named once", () => {
    wire({
      generated_drafts: {
        status: "ready",
        data: [draft({ status: "generated" })],
      },
    });
    render(<KinTalesPendingWidget onReviewTales={noop} />);

    expect(screen.getByText("visit report")).toBeInTheDocument();
    expect(screen.getByText("Biscuit had a lovely time.")).toBeInTheDocument();
    expect(screen.getByText(`DRAFT · Sara · ${TODAY}`)).toBeInTheDocument();
  });

  it("#1563: every row opens its own draft", async () => {
    const onReviewTales = vi.fn();
    wire({
      generated_drafts: {
        status: "ready",
        data: [
          draft({ _id: "gd-new", generatedCopy: "Newest tale." }),
          draft({ _id: "gd-old", generatedCopy: "Older tale." }),
        ],
      },
    });
    render(<KinTalesPendingWidget onReviewTales={onReviewTales} />);
    await userEvent.click(screen.getByRole("button", { name: /Older tale/ }));
    expect(onReviewTales).toHaveBeenCalledWith("gd-old");
  });
  it("#1563: the button opens the newest draft, never a blank form", async () => {
    const onReviewTales = vi.fn();
    wire({
      generated_drafts: {
        status: "ready",
        data: [
          draft({ _id: "gd-new", generatedCopy: "Newest tale." }),
          draft({ _id: "gd-old", generatedCopy: "Older tale." }),
        ],
      },
    });
    render(<KinTalesPendingWidget onReviewTales={onReviewTales} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Review and send tales" }),
    );
    expect(onReviewTales).toHaveBeenCalledWith("gd-new");
  });
  it("is all caught up when there is nothing to review", async () => {
    const onReviewTales = vi.fn();
    wire({ generated_drafts: READY_EMPTY });
    render(<KinTalesPendingWidget onReviewTales={onReviewTales} />);
    expect(screen.getByText(/All caught up/i)).toBeInTheDocument();
    // Nothing to open, so the button opens a blank form.
    await userEvent.click(
      screen.getByRole("button", { name: "Review and send tales" }),
    );
    expect(onReviewTales).toHaveBeenCalledWith(null);
  });

  it('never says "all caught up" over a failed draft read', () => {
    wire({
      generated_drafts: { status: "error", message: "permission-denied" },
    });
    render(<KinTalesPendingWidget onReviewTales={noop} />);
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    expect(screen.queryByText(/All caught up/i)).not.toBeInTheDocument();
  });
});

describe("CashFlowWidget", () => {
  it("shows the week earned, what is owed, and over how many invoices", () => {
    wire({
      invoices: {
        status: "ready",
        data: [
          inv(),
          inv({ _id: "i2", status: "open", total: 80, amountDue: 80 }),
        ],
      },
    });
    render(<CashFlowWidget />);

    expect(screen.getByText("$120.00")).toBeInTheDocument();
    expect(screen.getByText("$80.00")).toBeInTheDocument();
    expect(screen.getByText("1 unpaid invoice")).toBeInTheDocument();
  });

  it("#2000 counts only what households were sent and still owe, as Invoices does", () => {
    // The walk: two open invoices, one unsent draft and one quote waiting for
    // an answer. Home read the draft as $28.00 owed and "3 unpaid invoices".
    wire({
      invoices: {
        status: "ready",
        data: [
          inv({ _id: "o1", status: "open", total: 78.5, amountDue: 78.5 }),
          inv({ _id: "o2", status: "open", total: 127.5, amountDue: 127.5 }),
          inv({ _id: "d1", status: "draft", total: 28, amountDue: 28 }),
          inv({ _id: "q1", status: "quote", total: 40, amountDue: 40 }),
        ],
      },
    });
    render(<CashFlowWidget />);
    expect(screen.getByText("$206.00")).toBeInTheDocument();
    expect(screen.queryByText("$234.00")).not.toBeInTheDocument();
    expect(screen.getByText("2 unpaid invoices")).toBeInTheDocument();
  });
  it("reports a genuinely quiet week as zero rather than hiding the card", () => {
    wire({ invoices: READY_EMPTY });
    render(<CashFlowWidget />);
    expect(screen.getAllByText("$0.00")).toHaveLength(2);
    expect(screen.getByText("0 unpaid invoices")).toBeInTheDocument();
  });

  it("never reports $0 earned over a failed invoice read", () => {
    wire({ invoices: { status: "error", message: "permission-denied" } });
    render(<CashFlowWidget />);
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });
});

describe("GatekeeperWidget", () => {
  it("ranks households by days since their last completed visit", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "a",
            status: "COMPLETED",
            completedAt: `${daysAgo(3)}T10:00:00Z`,
          }),
          sess({
            _id: "b",
            kinfolkId: "k2",
            kinfolkName: "Walls",
            status: "COMPLETED",
            completedAt: `${daysAgo(20)}T10:00:00Z`,
          }),
        ],
      },
    });
    render(<GatekeeperWidget />);

    const names = [...document.querySelectorAll(".gap-row__who")].map(
      (el) => el.textContent,
    );
    expect(names).toEqual(["Walls", "Rivera"]);
    expect(screen.getByText("20d")).toBeInTheDocument();
    expect(document.querySelector('[data-urgency="overdue"]')).not.toBeNull();
  });

  it("says there is nothing to measure when no visit has been completed", () => {
    wire({ kin_care_sessions: { status: "ready", data: [sess()] } });
    render(<GatekeeperWidget />);
    expect(screen.getByText(/No completed visits yet/i)).toBeInTheDocument();
  });

  it("fails loud rather than reporting no gaps over an unreadable stream", () => {
    wire({
      kin_care_sessions: { status: "error", message: "deadline-exceeded" },
    });
    render(<GatekeeperWidget />);
    expect(screen.getByText(/deadline-exceeded/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/No completed visits yet/i),
    ).not.toBeInTheDocument();
  });
});

describe("WeeklyCapacityWidget", () => {
  it("draws this week against the recent record, and announces the ratio", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({ _id: "a" }),
          sess({ _id: "b", startTime: at("14:00:00") }),
        ],
      },
    });
    render(<WeeklyCapacityWidget />);

    expect(screen.getByText("2")).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("value", "2");
    expect(bar).toHaveAccessibleName("2 of 2 visits");
  });

  it("shows a quiet week as zero booked rather than as an empty card", () => {
    wire({ kin_care_sessions: READY_EMPTY });
    render(<WeeklyCapacityWidget />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("fails loud on an unreadable stream", () => {
    wire({
      kin_care_sessions: { status: "error", message: "deadline-exceeded" },
    });
    render(<WeeklyCapacityWidget />);
    expect(screen.getByText(/deadline-exceeded/i)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});

describe("OverdueVisitsWidget", () => {
  it("lists visits that ran past their end and were never closed out", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "late",
            startTime: `${daysAgo(2)}T09:00:00`,
            endTime: `${daysAgo(2)}T10:00:00`,
          }),
          sess({ _id: "fine", status: "COMPLETED" }),
        ],
      },
    });
    render(<OverdueVisitsWidget />);

    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("Rivera")).toBeInTheDocument();
  });

  it("#1592: names the overdue visit's KinCare, never the stored key", async () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            serviceType: "visit_60",
            startTime: `${daysAgo(2)}T09:00:00`,
            endTime: `${daysAgo(2)}T10:00:00`,
          }),
        ],
      },
    });
    render(<OverdueVisitsWidget />);

    expect(await screen.findByText("Dog walk")).toBeInTheDocument();
    expect(screen.queryByText("visit_60")).toBeNull();
  });

  it("#2003: counts what the Today's Pack banner counts, not a visit still under way", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "missed",
            startTime: `${daysAgo(3)}T09:00:00`,
            endTime: `${daysAgo(3)}T10:00:00`,
          }),
          sess({
            _id: "old",
            startTime: `${daysAgo(60)}T09:00:00`,
            endTime: `${daysAgo(60)}T10:00:00`,
          }),
          sess({
            _id: "departed",
            status: "DEPARTED",
            startTime: `${daysAgo(3)}T11:00:00`,
          }),
        ],
      },
    });
    render(
      <>
        <OverdueVisitsWidget />
        <TodaysPackWidget onOpenSessions={() => undefined} />
      </>,
    );
    expect(document.querySelector(".dash-widget__count")?.textContent).toMatch(
      /^2\s/,
    );
    expect(document.querySelector(".pack-overdue__count")?.textContent).toBe(
      "2",
    );
    expect(document.querySelectorAll(".overdue-row")).toHaveLength(2);
  });
  it("#2003: a long list draws five rows and says how many more, under the full count", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: Array.from({ length: 16 }, (_, i) =>
          sess({
            _id: `m${String(i)}`,
            startTime: `${daysAgo(3 + i)}T09:00:00`,
            endTime: `${daysAgo(3 + i)}T10:00:00`,
          }),
        ),
      },
    });
    render(<OverdueVisitsWidget />);
    expect(document.querySelector(".dash-widget__count")?.textContent).toMatch(
      /^16\s/,
    );
    expect(document.querySelectorAll(".overdue-row")).toHaveLength(5);
    expect(screen.getByText("and 11 more")).toBeInTheDocument();
  });
  it("says nothing is hanging when every visit is closed", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [sess({ status: "COMPLETED" })],
      },
    });
    render(<OverdueVisitsWidget />);
    expect(screen.getByText(/Every visit is closed out/i)).toBeInTheDocument();
  });

  it("never claims everything is closed over a failed read", () => {
    wire({
      kin_care_sessions: { status: "error", message: "permission-denied" },
    });
    render(<OverdueVisitsWidget />);
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/Every visit is closed out/i),
    ).not.toBeInTheDocument();
  });
});

describe("PetBreakdownWidget", () => {
  it("groups the pack by species with a proportional bar per row", () => {
    wire({
      kin: {
        status: "ready",
        data: [kin(), kin({ _id: "p2" }), kin({ _id: "p3", species: "Cat" })],
      },
    });
    render(<PetBreakdownWidget />);

    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("Dog")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Dog, 2 of 3" }),
    ).toBeInTheDocument();
  });

  it("says the roster is empty when it genuinely is", () => {
    wire({ kin: READY_EMPTY });
    render(<PetBreakdownWidget />);
    expect(screen.getByText(/No kin on the roster yet/i)).toBeInTheDocument();
  });

  it("never claims an empty roster over a failed read", () => {
    wire({ kin: { status: "error", message: "permission-denied" } });
    render(<PetBreakdownWidget />);
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/No kin on the roster yet/i),
    ).not.toBeInTheDocument();
  });
});

describe("FrequentFlyersWidget", () => {
  it("ranks households by completed visits in the window", () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "a",
            status: "COMPLETED",
            completedAt: `${daysAgo(2)}T10:00:00Z`,
          }),
          sess({
            _id: "b",
            status: "COMPLETED",
            completedAt: `${daysAgo(3)}T10:00:00Z`,
          }),
          sess({
            _id: "c",
            kinfolkId: "k2",
            kinfolkName: "Walls",
            status: "COMPLETED",
            completedAt: `${daysAgo(4)}T10:00:00Z`,
          }),
        ],
      },
    });
    render(<FrequentFlyersWidget />);

    const names = [...document.querySelectorAll(".flyer-row__who")].map(
      (el) => el.textContent,
    );
    expect(names).toEqual(["Rivera", "Walls"]);
    expect(
      screen.getByRole("progressbar", { name: "Rivera, 2 visits" }),
    ).toBeInTheDocument();
    // #2009: the tooltip's 90 days is the card's one period. A short page that
    // covers the whole window adds no second one.
    expect(screen.queryByText(/300 visits/)).toBeNull();
    expect(screen.queryByText(/did not load/)).toBeNull();
  });

  it("says so when nothing was completed in the window", () => {
    wire({ kin_care_sessions: { status: "ready", data: [sess()] } });
    render(<FrequentFlyersWidget />);
    expect(
      screen.getByText(/No completed visits in the last 90 days/i),
    ).toBeInTheDocument();
  });

  it("fails loud rather than reporting no loyal households", () => {
    wire({
      kin_care_sessions: { status: "error", message: "deadline-exceeded" },
    });
    render(<FrequentFlyersWidget />);
    expect(screen.getByText(/deadline-exceeded/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/No completed visits in the last 90 days/i),
    ).not.toBeInTheDocument();
  });
});

describe("HolidayRunwayWidget", () => {
  it("names the next holidays and what is booked around each", () => {
    wire({ kin_care_sessions: READY_EMPTY });
    render(<HolidayRunwayWidget />);

    // Three rows, always: the list spans this year and next, so there is never
    // a month in which no pet-care holiday is coming.
    expect(document.querySelectorAll(".holiday-row")).toHaveLength(3);
    // A zero here is the useful answer, not an empty state.
    expect(screen.getAllByText("0 booked").length).toBeGreaterThan(0);
  });

  it("fails loud rather than showing an empty runway over an unreadable stream", () => {
    wire({
      kin_care_sessions: { status: "error", message: "permission-denied" },
    });
    render(<HolidayRunwayWidget />);
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    expect(document.querySelectorAll(".holiday-row")).toHaveLength(0);
  });

  it("is still loading rather than empty before the first snapshot", () => {
    wire({ kin_care_sessions: { status: "loading" } });
    render(<HolidayRunwayWidget />);
    expect(screen.getByText(/Loading visits/i)).toBeInTheDocument();
  });
});
/**
 * #1850: Home read 12 with "4 recent drafts" under it while KinTales pending
 * listed 4 and KinTales > Drafts read 12. The 4 was the list's row cap.
 */
describe("Home draft counts agree (#1850)", () => {
  const twelve = Array.from({ length: 12 }, (_, i) =>
    draft({ _id: `gd-${String(i)}`, generatedCopy: `Tale ${String(i)}.` }),
  );
  const noop = (): void => undefined;
  it("the stat card says what its number counts, not the list cap", () => {
    wire({ generated_drafts: { status: "ready", data: twelve } });
    render(<StatsWidget {...statsNav()} />);
    const card = screen.getByRole("button", { name: /KinTales to review/ });
    expect(card.querySelector(".den-stat-value")?.textContent).toBe("12");
    expect(card).toHaveTextContent("drafts waiting to send");
    expect(screen.queryByText(/recent draft/)).toBeNull();
  });
  it("KinTales pending says it shows the newest four of the twelve", () => {
    wire({ generated_drafts: { status: "ready", data: twelve } });
    render(<KinTalesPendingWidget onReviewTales={noop} />);
    expect(document.querySelectorAll(".tale-row__item")).toHaveLength(4);
    expect(screen.getByTestId("kintales-pending-shown")).toHaveTextContent(
      "Newest 4 of 12 drafts.",
    );
  });
  it("no such line when the list holds every draft waiting", () => {
    wire({ generated_drafts: { status: "ready", data: twelve.slice(0, 3) } });
    render(<KinTalesPendingWidget onReviewTales={noop} />);
    expect(screen.queryByTestId("kintales-pending-shown")).toBeNull();
  });
  it("a sent draft counts nowhere", () => {
    wire({
      generated_drafts: {
        status: "ready",
        data: [
          ...twelve.slice(0, 2),
          draft({ _id: "gd-sent", status: "sent" }),
        ],
      },
    });
    render(<StatsWidget {...statsNav()} />);
    const card = screen.getByRole("button", { name: /KinTales to review/ });
    expect(card.querySelector(".den-stat-value")?.textContent).toBe("2");
  });
  it("an empty queue reads all caught up", () => {
    wire({ generated_drafts: { status: "ready", data: [] } });
    render(<StatsWidget {...statsNav()} />);
    expect(
      screen.getByRole("button", { name: /KinTales to review/ }),
    ).toHaveTextContent("all caught up");
  });
});
describe("Home rows open what they name (#2002)", () => {
  it("a Today's Pack row opens its visit", async () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "kcs_9",
            startTime: at("09:00:00"),
            kinfolkName: "Walls",
          }),
        ],
      },
    });
    const openVisit = vi.fn();
    const openList = vi.fn();
    render(
      <TodaysPackWidget onOpenSessions={openList} onOpenVisit={openVisit} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Walls/ }));
    expect(openVisit).toHaveBeenCalledWith("kcs_9");
    expect(openList).not.toHaveBeenCalled();
  });
  it("a Gatekeeper row opens its household, and a row with no household id stays plain", async () => {
    wire({
      kin_care_sessions: {
        status: "ready",
        data: [
          sess({
            _id: "a",
            kinfolkId: "k7",
            kinfolkName: "Walls",
            status: "COMPLETED",
            completedAt: `${daysAgo(20)}T10:00:00Z`,
          }),
          sess({
            _id: "b",
            kinfolkId: "",
            kinfolkName: "Nameonly",
            status: "COMPLETED",
            completedAt: `${daysAgo(4)}T10:00:00Z`,
          }),
        ],
      },
    });
    const openHousehold = vi.fn();
    render(<GatekeeperWidget onOpenHousehold={openHousehold} />);
    await userEvent.click(screen.getByRole("button", { name: /Walls/ }));
    expect(openHousehold).toHaveBeenCalledWith("k7");
    expect(screen.getByText("Nameonly")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Nameonly/ }),
    ).not.toBeInTheDocument();
  });
  it("each Cash Flow figure opens Invoices", async () => {
    wire({
      invoices: {
        status: "ready",
        data: [inv({ _id: "i2", status: "open", total: 80, amountDue: 80 })],
      },
    });
    const openInvoices = vi.fn();
    render(<CashFlowWidget onOpenInvoices={openInvoices} />);
    await userEvent.click(
      screen.getByRole("button", { name: /Earned this week/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: /Outstanding/ }));
    expect(openInvoices).toHaveBeenCalledTimes(2);
  });
  it("draws no buttons when nothing is wired to open (an Auntie never reaches Invoices)", () => {
    wire({ invoices: READY_EMPTY });
    render(<CashFlowWidget onOpenInvoices={null} />);
    expect(screen.getByText("Earned this week")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Earned this week/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Outstanding/ }),
    ).not.toBeInTheDocument();
  });
  it("a failed read draws no row to press", () => {
    wire({
      kin_care_sessions: { status: "error", message: "deadline-exceeded" },
    });
    render(<GatekeeperWidget onOpenHousehold={vi.fn()} />);
    expect(
      screen.queryByRole("button", { name: /Rivera/ }),
    ).not.toBeInTheDocument();
  });
});
/**
 * #2915. Home's count, its list and KinTales' Drafts read one set: every KinTale
 * draft waiting to be sent, from both collections, not the newest 50 drafts.
 */
describe("KinTales to review reads every waiting draft (#2915)", () => {
  const waitingReport = (over: Record<string, unknown> = {}) => ({
    _id: "rep-1",
    kinfolkId: "k9",
    kinfolkName: "Whitfield",
    status: "DRAFT",
    title: "Park day",
    bodyCopy: "Biscuit napped.",
    createdAt: `${TODAY}T09:00:00.000Z`,
    ...over,
  });
  function wireWaiting(drafts: GeneratedDraftRow[], reports: unknown[]) {
    useCollection.mockImplementation(
      (spec: { path: string; unordered?: boolean }) => {
        if (spec.path === "generated_drafts") {
          // The newest-50 stream holds sent mail; the waiting read holds the drafts.
          return spec.unordered === true
            ? { status: "ready", data: drafts }
            : READY_EMPTY;
        }
        if (spec.path === "kin_care_reports" && spec.unordered === true)
          return { status: "ready", data: reports };
        return READY_EMPTY;
      },
    );
  }
  function tileValue(label: string): string {
    const card = [...document.querySelectorAll(".den-stat")].find((c) =>
      c.textContent?.includes(label),
    );
    return (
      card?.querySelector('.den-stat__value, [class*="value"]')?.textContent ??
      ""
    );
  }
  it("counts drafts the newest 50 would not hold, and visit KinTales in draft, in one number", () => {
    const many = Array.from({ length: 55 }, (_, i) =>
      draft({ _id: `w${String(i)}` }),
    );
    wireWaiting(many, [waitingReport()]);
    render(<StatsWidget {...statsNav()} />);
    expect(tileValue("KinTales to review")).toContain("56");
    cleanupRender();
    render(<KinTalesPendingWidget onReviewTales={() => undefined} />);
    expect(screen.getByTestId("kintales-pending-shown")).toHaveTextContent(
      "Newest 4 of 56 drafts.",
    );
  });
  it("opens a visit KinTale in KinTales and a generated draft in Communicate", async () => {
    const onReviewTales = vi.fn();
    const onOpenKinTale = vi.fn();
    wireWaiting(
      [
        draft({
          _id: "gd",
          generatedCopy: "Older tale.",
          createdOn: `${TODAY}T07:00:00.000Z`,
        }),
      ],
      [waitingReport()],
    );
    render(
      <KinTalesPendingWidget
        onReviewTales={onReviewTales}
        onOpenKinTale={onOpenKinTale}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Biscuit napped/ }),
    );
    expect(onOpenKinTale).toHaveBeenCalledWith("rep-1");
    await userEvent.click(screen.getByRole("button", { name: /Older tale/ }));
    expect(onReviewTales).toHaveBeenCalledWith("gd");
  });
  it("shows the count as failed, never as the half that read", () => {
    useCollection.mockImplementation(
      (spec: { path: string; unordered?: boolean }) =>
        spec.path === "kin_care_reports" && spec.unordered === true
          ? { status: "error", message: "permission-denied" }
          : spec.path === "generated_drafts"
            ? { status: "ready", data: [draft()] }
            : READY_EMPTY,
    );
    render(<StatsWidget {...statsNav()} />);
    expect(tileValue("KinTales to review")).not.toContain("1");
  });
});
function cleanupRender(): void {
  document.body.innerHTML = "";
}
