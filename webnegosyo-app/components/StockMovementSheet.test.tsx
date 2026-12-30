/**
 * Uncle Drei's, 2026-11-13: "4000" typed on a kilogram shelf (meant grams),
 * saved without a question, then fixed with a count the report read as
 * ₱1.45M lost. The sheet now asks ONCE about a figure that looks like a unit
 * slip; its fix fills the box, and a second tap on the same figure saves it.
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

const mockSubmitStockMovement = jest.fn();
jest.mock("../lib/inventory-movement-service", () => ({
  submitPrepBatch: (...args: unknown[]) => mockSubmitStockMovement(...args),
  submitStockMovement: (...args: unknown[]) => mockSubmitStockMovement(...args),
}));
jest.mock("../lib/use-has-permission", () => ({ useHasPermission: () => true }));
jest.mock("../lib/offline/local-id", () => ({ newLocalOrderId: () => "req-1" }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { StockMovementSheet } from "./StockMovementSheet";

const POWDER = {
  id: "i1",
  name: "Salted Caramel Powder",
  quantity: 1.717,
  reorderLevel: 0,
  stockUnitId: "kg",
  unitAbbreviation: "kg",
  level: "ok" as const,
};

function renderSheet() {
  const onRecorded = jest.fn();
  render(<StockMovementSheet tenantId="t1" item={POWDER} onClose={jest.fn()} onRecorded={onRecorded} />);
  return { onRecorded };
}

beforeEach(() => {
  mockSubmitStockMovement.mockReset();
  mockSubmitStockMovement.mockResolvedValue(undefined);
});

describe("StockMovementSheet: did you mean…?", () => {
  it("asks before adding 4000 kg; the fix fills 4 and saves 4", async () => {
    renderSheet();
    fireEvent.changeText(screen.getByPlaceholderText("0"), "4000");
    fireEvent.press(screen.getByText("Add to stock"));

    expect(screen.getByText("4,000 kg? That is 4 tonnes.")).toBeTruthy();
    expect(mockSubmitStockMovement).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText("Use 4 kg"));
    fireEvent.press(screen.getByText("Add to stock"));
    await waitFor(() => expect(mockSubmitStockMovement).toHaveBeenCalled());
    expect(mockSubmitStockMovement.mock.calls[0][1]).toMatchObject({ reason: "receive", quantity: 4 });
  });

  it("saves 4000 kg on the second, named tap", async () => {
    renderSheet();
    fireEvent.changeText(screen.getByPlaceholderText("0"), "4000");
    fireEvent.press(screen.getByText("Add to stock"));
    fireEvent.press(screen.getByText("Yes, add 4,000 kg"));
    await waitFor(() => expect(mockSubmitStockMovement).toHaveBeenCalled());
    expect(mockSubmitStockMovement.mock.calls[0][1]).toMatchObject({ quantity: 4000 });
  });

  it("an ordinary delivery with an ordinary kg price saves at once", async () => {
    renderSheet();
    fireEvent.changeText(screen.getByPlaceholderText("0"), "2");
    fireEvent.changeText(screen.getByPlaceholderText("Keeps the current cost if blank"), "256");
    fireEvent.press(screen.getByText("Add to stock"));
    await waitFor(() => expect(mockSubmitStockMovement).toHaveBeenCalled());
  });
});

it("reviews and confirms a batch at the selected branch", async () => {
  const onRecorded = jest.fn();
  const plan = { outlet: "north", inputs: [{ id: "grounds", name: "Ground Coffee", quantity: 120, unit: "g" }], quantity: 800, unit: "g", unitId: "grams" };
  mockSubmitStockMovement.mockResolvedValueOnce({ plan }).mockResolvedValueOnce({ balances: { i1: 800 } });
  render(<StockMovementSheet tenantId="t1" outletId="north" item={{ ...POWDER, name: "Brewed Coffee", isPrep: true, stockUnitId: "grams", unitAbbreviation: "g" }} onClose={jest.fn()} onRecorded={onRecorded} />);
  fireEvent.press(screen.getByText("Make a batch"));
  fireEvent.changeText(screen.getByLabelText("Quantity made"), "800");
  fireEvent.press(screen.getByText("Review batch"));
  expect(await screen.findByText(/120 g.*Ground Coffee/)).toBeTruthy();
  expect(onRecorded).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText("Record batch"));
  await waitFor(() => expect(onRecorded).toHaveBeenCalledWith(expect.objectContaining({ reason: "prep_in" })));
  expect(mockSubmitStockMovement.mock.calls[1][1]).toMatchObject({ expected: plan, requestId: "req-1" });
  expect(mockSubmitStockMovement.mock.calls[1][2]).toBe("north");
});

it("requires an explicit location when the owner has several branches", () => {
  render(<StockMovementSheet tenantId="t1" outlets={[{ id: "n", name: "North" }, { id: "s", name: "South" }]}
    item={{ ...POWDER, isPrep: true }} onClose={jest.fn()} onRecorded={jest.fn()} />);
  fireEvent.press(screen.getByText("Make a batch"));
  fireEvent.changeText(screen.getByLabelText("Quantity made"), "1");
  fireEvent.press(screen.getByText("Review batch"));
  expect(mockSubmitStockMovement).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText("South"));
  mockSubmitStockMovement.mockReturnValueOnce(new Promise(() => {}));
  fireEvent.press(screen.getByText("Review batch"));
  expect(mockSubmitStockMovement.mock.calls[0][2]).toBe("s");
});

it("does not default to the store pool when branches are unavailable", () => {
  render(<StockMovementSheet tenantId="t1" outlets={[]} locationStatus="Could not load your branches"
    item={{ ...POWDER, isPrep: true }} onClose={jest.fn()} onRecorded={jest.fn()} />);
  fireEvent.press(screen.getByText("Make a batch"));
  expect(screen.getByText("Could not load your branches")).toBeTruthy();
  expect(screen.queryByText("Store pool")).toBeNull();
  expect(screen.queryByText("Review batch")).toBeNull();
});
