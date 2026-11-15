import { isPushForViewedChat, setViewedChat } from "./viewed-chat";

describe("isPushForViewedChat", () => {
  afterEach(() => setViewedChat(null));

  it("is quiet only for a chat push about the chat on screen", () => {
    const push = { type: "messenger_chat", sessionId: "s1" };
    expect(isPushForViewedChat(push)).toBe(false);
    setViewedChat("s1");
    expect(isPushForViewedChat(push)).toBe(true);
    expect(isPushForViewedChat({ type: "messenger_chat", sessionId: "s2" })).toBe(false);
    expect(isPushForViewedChat({ type: "new_order", sessionId: "s1" })).toBe(false);
    expect(isPushForViewedChat(null)).toBe(false);
    setViewedChat(null);
    expect(isPushForViewedChat(push)).toBe(false);
  });
});
