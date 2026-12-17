/**
 * "Where it's sold" as the merchant meets it: a checklist with "All branches"
 * on top. What a test can see here and a pure one cannot: that each box is a
 * checkbox named by its branch and says whether it is ticked, that a tap hands
 * the screen the right draft, and that a branch price opens one tap away and
 * shows what the customer will actually pay.
 */
import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

import { WhereSoldCard, LockedWhereSoldCard } from "./WhereSoldCard";
import {
  desiredBranches,
  draftFromOverrides,
  type ProductBranchDraft,
} from "../../lib/product-branches";
import { buildOutletMenuIndex } from "../../lib/outlet-menu-overrides";

const BRANCHES = [
  { id: "pasig", name: "Pasig" },
  { id: "makati", name: "Makati" },
];
const DISH = { id: "adobo", price: 150, discounted_price: null, is_available: true };

function Harness({ onDraft }: { onDraft: (draft: ProductBranchDraft) => void }) {
  const [draft, setDraft] = useState(() => draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([])));
  return (
    <WhereSoldCard
      branches={BRANCHES}
      draft={draft}
      onChange={(next) => {
        setDraft(next);
        onDraft(next);
      }}
      errors={{}}
      dish={DISH}
      currentRow={() => null}
    />
  );
}

describe("WhereSoldCard", () => {
  it("opens with every branch ticked", () => {
    render(<Harness onDraft={() => {}} />);
    expect(screen.getByText("Both branches")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "All branches", checked: true })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Pasig", checked: true })).toBeTruthy();
  });

  it("unticking a branch sells it only at the others", () => {
    const onDraft = jest.fn();
    render(<Harness onDraft={onDraft} />);

    fireEvent.press(screen.getByRole("checkbox", { name: "Makati" }));

    const draft = onDraft.mock.calls.at(-1)?.[0] as ProductBranchDraft;
    expect(desiredBranches(draft, BRANCHES).map((b) => [b.outletId, b.isListed])).toEqual([
      ["pasig", true],
      ["makati", false],
    ]);
    expect(screen.getByText("Only Pasig")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "All branches", checked: false })).toBeTruthy();
  });

  it("opens a branch price from its price and says what customers pay", () => {
    render(<Harness onDraft={() => {}} />);

    fireEvent.press(screen.getByRole("button", { name: "Set a different price at Pasig" }));
    fireEvent.changeText(screen.getByLabelText("Price at Pasig"), "175");

    expect(screen.getByText(/Customers pay .*175/)).toBeTruthy();
  });

  it("offers a retry when the dish saved but its branches did not", () => {
    const onRetry = jest.fn();
    render(
      <WhereSoldCard
        branches={BRANCHES}
        draft={draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([]))}
        onChange={() => {}}
        errors={{}}
        dish={DISH}
        currentRow={() => null}
        problem={{ message: "No connection.", onRetry, isRetrying: false }}
      />,
    );
    fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByText(/may be on every branch/)).toBeTruthy();
  });
});

describe("LockedWhereSoldCard", () => {
  it("lets a branch account choose only between its branch and every branch", () => {
    const onChange = jest.fn();
    render(<LockedWhereSoldCard myBranchName="Pasig" onlyMine onChange={onChange} />);
    expect(screen.getByRole("radio", { name: "Only Pasig", checked: true })).toBeTruthy();
    fireEvent.press(screen.getByRole("radio", { name: "Every branch" }));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("is read-only on an existing dish", () => {
    render(<LockedWhereSoldCard myBranchName="Pasig" onlyMine={null} summary="Not on the menu at Makati." />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/The owner chooses/)).toBeTruthy();
  });
});
