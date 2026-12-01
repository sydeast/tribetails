// @vitest-environment jsdom
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WizardModal, type WizardStep } from './WizardModal';

/**
 * NOTHING HERE ASSERTS `toBeVisible()` ON A STEP. jsdom ships no user-agent
 * stylesheet, so `toBeVisible` passes on content a real browser hides, and four
 * tests elsewhere in this repo were silently proving nothing for exactly that
 * reason. A step that is not current is asserted by its ABSENCE FROM THE DOM
 * (the modal renders one step body, not all of them behind CSS) and by
 * `aria-current="step"` on the rail, which is a real state carrier a screen
 * reader reads too.
 */

function threeSteps(over: Partial<Record<string, string[]>> = {}): WizardStep[] {
  return [
    {
      key: 'schema',
      label: 'Schema',
      errors: over['schema'] ?? [],
      body: <input aria-label="Name" defaultValue="" />,
    },
    {
      key: 'fields',
      label: 'Fields',
      errors: over['fields'] ?? [],
      body: <input aria-label="Label" defaultValue="" />,
    },
    {
      key: 'review',
      label: 'Review',
      errors: over['review'] ?? [],
      body: <p>Everything looks right.</p>,
    },
  ];
}

/** Drives the controlled `currentStepKey` the way a real caller does. */
function Harness(props: {
  steps?: WizardStep[];
  dirty?: boolean;
  onClose?: () => void;
  onFinish?: () => void;
  onRevealErrors?: () => void;
  initial?: string;
}) {
  const [step, setStep] = useState(props.initial ?? 'schema');
  return (
    <WizardModal
      title="Edit Form Schema"
      steps={props.steps ?? threeSteps()}
      currentStepKey={step}
      onStepChange={setStep}
      onClose={props.onClose ?? (() => {})}
      onFinish={props.onFinish ?? (() => {})}
      {...(props.onRevealErrors ? { onRevealErrors: props.onRevealErrors } : {})}
      finishLabel="Save schema"
      dirty={props.dirty ?? false}
    />
  );
}

describe('WizardModal: the modal itself', () => {
  it('is the shared labelled modal, so it inherits the focus trap and restore', () => {
    render(<Harness />);
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(dlg).toHaveAccessibleName('Edit Form Schema');
  });
});

describe('WizardModal: the rail', () => {
  it('is real navigation with an accessible name', () => {
    render(<Harness />);
    expect(screen.getByRole('navigation', { name: 'Edit Form Schema steps' })).toBeTruthy();
  });

  it('marks the current step with aria-current and no other step', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: /^1 Schema/ })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('button', { name: /^2 Fields/ })).not.toHaveAttribute('aria-current');
  });

  it('renders only the current step body, so the others are absent from the DOM', () => {
    render(<Harness />);
    expect(screen.getByLabelText('Name')).toBeTruthy();
    expect(screen.queryByLabelText('Label')).toBeNull();
    expect(screen.queryByText('Everything looks right.')).toBeNull();
  });

  it('jumps straight to any step, not only forward and back', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: /^3 Review/ }));
    expect(screen.getByText('Everything looks right.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^3 Review/ })).toHaveAttribute('aria-current', 'step');
    // And back to the first, without walking through step 2.
    await userEvent.click(screen.getByRole('button', { name: /^1 Schema/ }));
    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('says where you are and how far is left, which is all a phone rail can show', () => {
    render(<Harness initial="fields" />);
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
  });
});

describe('WizardModal: validation belongs to the step that owns the field', () => {
  // #2078: the list sat above the fields and changed height as they were
  // filled, moving the field and the button under the pointer.
  it('draws the step problems below its fields, so filling them moves nothing above', () => {
    render(<Harness steps={threeSteps({ schema: ['Schema id is required.'] })} />);
    const field = screen.getByLabelText('Name');
    const problem = screen.getByText('Schema id is required.');
    expect(field.compareDocumentPosition(problem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('names a step with problems from the rail, in its accessible name', () => {
    render(<Harness steps={threeSteps({ fields: ['Label is required.'] })} />);
    const flagged = screen.getByRole('button', { name: /^2 Fields/ });
    expect(flagged).toHaveAccessibleName('2 Fields 1 thing to fix');
    expect(screen.getByRole('button', { name: /^1 Schema/ })).toHaveAccessibleName('1 Schema');
  });

  it('pluralises the count so two problems do not read as one', () => {
    render(<Harness steps={threeSteps({ fields: ['a', 'b'] })} />);
    expect(screen.getByRole('button', { name: /^2 Fields/ })).toHaveAccessibleName('2 Fields 2 things to fix');
  });

  it("lists a step's own problems on that step, not on a global banner", async () => {
    render(<Harness steps={threeSteps({ fields: ['Label is required.'] })} />);
    expect(screen.queryByText('Label is required.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^2 Fields/ }));
    expect(screen.getByText('Label is required.')).toBeTruthy();
  });

  it('disables finish while anything anywhere is unfixed, and says how much', async () => {
    render(<Harness steps={threeSteps({ schema: ['Schema id is required.'] })} initial="review" />);
    const finish = screen.getByRole('button', { name: 'Save schema' });
    expect(finish).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /1 thing to fix/ }));
    expect(screen.getByText('Schema id is required.')).toBeTruthy();
  });

  it('enables finish and calls it once every step is clean', async () => {
    const onFinish = vi.fn();
    render(<Harness onFinish={onFinish} initial="review" />);
    await userEvent.click(screen.getByRole('button', { name: 'Save schema' }));
    expect(onFinish).toHaveBeenCalledOnce();
  });
});

/**
 * The screenshot review of 2026-08-09 caught the form schema wizard greeting a
 * BRAND NEW schema with "Fix on this step: Schema id is required. Schema name is
 * required." and "3 things left to fix", before the operator had typed anything.
 * An error describes something the operator did; an empty form they just opened
 * is not that.
 *
 * `pristine` is how a caller says "nothing has happened here yet". The errors
 * are still passed in full, so the save stays blocked and the rail can still
 * find them: what changes is only when the operator is TOLD.
 */
describe('WizardModal: a pristine step is not accused of being empty', () => {
  function pristineSteps(): WizardStep[] {
    const steps = threeSteps({
      schema: ['Schema id is required.', 'Schema name is required.'],
      fields: ['At least one field is required.'],
    });
    steps[0]!.pristine = true;
    steps[1]!.pristine = true;
    return steps;
  }

  it('says nothing on the step, nothing on the rail, and nothing beside Next', () => {
    render(<Harness steps={pristineSteps()} />);
    expect(screen.queryByText('Fix on this step')).toBeNull();
    expect(screen.queryByText('Schema id is required.')).toBeNull();
    expect(screen.getByRole('button', { name: /^1 Schema/ })).toHaveAccessibleName('1 Schema');
    expect(screen.getByRole('button', { name: /^2 Fields/ })).toHaveAccessibleName('2 Fields');
    expect(screen.queryByRole('button', { name: /left to fix/ })).toBeNull();
  });

  it('speaks up for the step the operator has touched while the untouched one stays quiet', () => {
    const steps = pristineSteps();
    steps[0]!.pristine = false;
    render(<Harness steps={steps} />);
    expect(screen.getByText('Schema id is required.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^1 Schema/ })).toHaveAccessibleName('1 Schema 2 things to fix');
    // The count beside Next is what the operator has been shown, not the truth
    // it is still hiding: claiming 3 while naming 2 is its own bug report.
    expect(screen.getByRole('button', { name: /left to fix/ })).toHaveTextContent('2 things left to fix');
    expect(screen.getByRole('button', { name: /^2 Fields/ })).toHaveAccessibleName('2 Fields');
  });

  it('reveals everything on the first finish attempt, lands on the first problem, and does not finish', async () => {
    const onFinish = vi.fn();
    render(<Harness steps={pristineSteps()} initial="review" onFinish={onFinish} />);

    // Enabled, because a disabled button with no stated reason is the other way
    // to strand an operator: the click is what earns the explanation.
    const finish = screen.getByRole('button', { name: 'Save schema' });
    expect(finish).toBeEnabled();
    await userEvent.click(finish);

    expect(onFinish).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Schema', level: 3 })).toBeTruthy();
    expect(screen.getByText('Schema id is required.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^2 Fields/ })).toHaveAccessibleName('2 Fields 1 thing to fix');
    expect(screen.getByRole('button', { name: /left to fix/ })).toHaveTextContent('3 things left to fix');
  });

  it('tells the caller when a finish press revealed problems, so its fields can show them too (#1593)', async () => {
    const onFinish = vi.fn();
    const onRevealErrors = vi.fn();
    render(
      <Harness steps={pristineSteps()} initial="review" onFinish={onFinish} onRevealErrors={onRevealErrors} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save schema' }));
    expect(onRevealErrors).toHaveBeenCalledOnce();
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('does not report a reveal when the press commits', async () => {
    const onFinish = vi.fn();
    const onRevealErrors = vi.fn();
    render(<Harness initial="review" onFinish={onFinish} onRevealErrors={onRevealErrors} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save schema' }));
    expect(onFinish).toHaveBeenCalledOnce();
    expect(onRevealErrors).not.toHaveBeenCalled();
  });

  it('blocks finish the old way once the problems are on screen', async () => {
    render(<Harness steps={pristineSteps()} initial="review" />);
    await userEvent.click(screen.getByRole('button', { name: 'Save schema' }));
    await userEvent.click(screen.getByRole('button', { name: /^3 Review/ }));
    expect(screen.getByRole('button', { name: 'Save schema' })).toBeDisabled();
  });

  it('finishes normally when a pristine step has nothing wrong with it', async () => {
    const onFinish = vi.fn();
    const steps = threeSteps();
    steps[0]!.pristine = true;
    render(<Harness steps={steps} initial="review" onFinish={onFinish} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save schema' }));
    expect(onFinish).toHaveBeenCalledOnce();
  });
});

describe('WizardModal: notes are flagged but never stop a finish (#1783)', () => {
  it('flags the step and lists the note, and Finish stays on', async () => {
    const onFinish = vi.fn();
    const steps = threeSteps();
    steps[0]!.notes = ['That item is blank.'];
    render(<Harness steps={steps} initial="review" onFinish={onFinish} />);
    expect(screen.getByRole('button', { name: /^1 Schema/ })).toHaveAccessibleName('1 Schema 1 thing to check');
    expect(screen.queryByText(/things? left to fix/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save schema' }));
    expect(onFinish).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: /^1 Schema/ }));
    expect(screen.getByText('That item is blank.')).toBeInTheDocument();
  });
});
describe('WizardModal: flow-level notices', () => {
  it('shows a notice above the rail, on every step, because it belongs to the flow not a step', async () => {
    function WithNotice() {
      const [step, setStep] = useState('schema');
      return (
        <WizardModal
          title="Edit Form Schema"
          steps={threeSteps()}
          currentStepKey={step}
          onStepChange={setStep}
          onClose={() => {}}
          onFinish={() => {}}
          finishLabel="Save schema"
          notice={<p>Could not save: nope</p>}
        />
      );
    }
    render(<WithNotice />);
    expect(screen.getByText('Could not save: nope')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^3 Review/ }));
    expect(screen.getByText('Could not save: nope')).toBeTruthy();
  });
});

describe('WizardModal: the persistent aside', () => {
  it('stays beside the body on every step, because it is context and not a step', async () => {
    function WithAside() {
      const [step, setStep] = useState('schema');
      return (
        <WizardModal
          title="Edit Form Schema"
          steps={threeSteps()}
          currentStepKey={step}
          onStepChange={setStep}
          onClose={() => {}}
          onFinish={() => {}}
          finishLabel="Save schema"
          aside={<section aria-label="Live preview">preview</section>}
        />
      );
    }
    render(<WithAside />);
    expect(screen.getByRole('region', { name: 'Live preview' })).toBeTruthy();
    // It is NOT a fourth step: the rail still offers exactly three.
    expect(
      screen.getByRole('navigation', { name: 'Edit Form Schema steps' }).querySelectorAll('button'),
    ).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: /^2 Fields/ }));
    expect(screen.getByRole('region', { name: 'Live preview' })).toBeTruthy();
  });

  it('is absent, not empty, when the caller passes none', () => {
    render(<Harness />);
    expect(document.querySelector('.wiz__aside')).toBeNull();
  });
});

describe('WizardModal: moving between steps', () => {
  it('moves focus to the new step heading, so a keyboard operator lands in the content', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: /^2 Fields/ }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Fields', level: 3 }));
  });

  it('offers Back and Next only where they lead somewhere', async () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Fields', level: 3 })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Fields', level: 3 })).toBeTruthy();
  });

  /**
   * The KinTale case, and the reason `steps` is data rather than a registration:
   * a caller whose sections switch on and off just passes a shorter array.
   */
  it('lands on the step that took its place when the current step disappears', () => {
    const { rerender } = render(<Harness initial="fields" />);
    expect(screen.getByRole('heading', { name: 'Fields', level: 3 })).toBeTruthy();
    const shrunk = threeSteps().filter((s) => s.key !== 'fields');
    rerender(<Harness initial="fields" steps={shrunk} />);
    expect(screen.getByRole('heading', { name: 'Review', level: 3 })).toBeTruthy();
  });
});

describe('WizardModal: nothing is lost', () => {
  it('closes straight away when there is no unsaved work', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('warns before discarding unsaved work rather than closing', async () => {
    const onClose = vi.fn();
    render(<Harness dirty onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/unsaved changes/i)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps editing, on the same step, when the warning is declined', async () => {
    const onClose = vi.fn();
    render(<Harness dirty onClose={onClose} initial="fields" />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Fields', level: 3 })).toBeTruthy();
  });

  it('routes Escape through the same warning, so no exit skips the guard', async () => {
    const onClose = vi.fn();
    render(<Harness dirty onClose={onClose} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/unsaved changes/i)).toBeTruthy();
  });

  it('routes the close X through the same warning', async () => {
    const onClose = vi.fn();
    render(<Harness dirty onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/unsaved changes/i)).toBeTruthy();
  });
});
