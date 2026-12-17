import {
  CHAT_PANE_LINES,
  CHAT_PANE_PEEK_LINES,
  CHAT_SPLIT_SIZES,
  chatPaneLineLimit,
  chatPeekLines,
  chatSplitFlex,
} from "./chat-split";

describe("chat split on a phone", () => {
  it("gives the chat more, less, then only a peek, and the menu the rest", () => {
    const shares = CHAT_SPLIT_SIZES.map((size) => {
      const flex = chatSplitFlex(size);
      return flex ? flex.chat / (flex.chat + flex.menu) : 0;
    });
    expect(shares[0]).toBeGreaterThan(shares[1]);
    expect(shares[1]).toBeGreaterThan(shares[2]);
    expect(chatSplitFlex("menu")).toBeNull();
  });

  it("leans Half towards the menu, where the order is rung up", () => {
    const half = chatSplitFlex("half")!;
    expect(half.menu).toBeGreaterThan(half.chat);
  });

  it("shows only the newest lines when the menu has the screen", () => {
    expect(chatPaneLineLimit("menu")).toBe(CHAT_PANE_PEEK_LINES);
    expect(chatPaneLineLimit("half")).toBe(CHAT_PANE_LINES);
    expect(chatPaneLineLimit("chat")).toBe(CHAT_PANE_LINES);
  });

  it("gives the tablet column the full count whatever size was picked on a phone", () => {
    expect(chatPaneLineLimit("column")).toBe(CHAT_PANE_LINES);
  });

  it("peeks at what people said, not the bot's summaries", () => {
    const lines = [
      { id: "1", direction: "in" },
      { id: "2", direction: "bot" },
      { id: "3", direction: "staff" },
      { id: "4", direction: "bot" },
      { id: "5", direction: "in" },
      { id: "6", direction: "bot" },
    ];
    expect(chatPeekLines(lines).map((line) => line.id)).toEqual(["3", "5"]);
  });

  it("still shows the newest line of a chat the bot alone wrote", () => {
    const lines = [
      { id: "1", direction: "bot" },
      { id: "2", direction: "bot" },
      { id: "3", direction: "bot" },
    ];
    expect(chatPeekLines(lines).map((line) => line.id)).toEqual(["2", "3"]);
  });
});
