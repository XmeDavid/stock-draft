// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import AdminPlayers from "@/components/AdminPlayers";

afterEach(() => vi.unstubAllGlobals());

const roster = [1, 2].map((id) => ({ id, name: "Ana", username: `ana${id}`, strategy: "", color: "" }));

it("confirms, keeps the temporary password through polls and phase changes, and forgets it on dismiss", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
  const onResetPassword = vi.fn().mockResolvedValue("abcdefghjkmnpqr");
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (onRemove?: () => void) => act(() => root.render(createElement(AdminPlayers,
    { roster: roster.map((player) => ({ ...player })), busy: false, onRemove, onResetPassword })));
  const buttons = (label: string) => [...container.querySelectorAll("button")].filter((button) => button.textContent === label);
  const press = (label: string, index = 0) => act(async () => { buttons(label)[index].click(); });
  const shown = () => container.textContent!.split("abcdefghjkmnpqr").length - 1;
  try {
    await render(() => {});
    expect(buttons("Remove")).toHaveLength(2);
    await press("Reset password", 1);
    expect(onResetPassword).not.toHaveBeenCalled();
    await press("Reset password", 1);
    expect(onResetPassword).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 2 }));
    expect(shown()).toBe(1);
    await render();
    await render();
    expect(buttons("Remove")).toHaveLength(0);
    expect(shown()).toBe(1);
    await press("Dismiss");
    await render();
    expect(shown()).toBe(0);
    expect(onResetPassword).toHaveBeenCalledOnce();

    onResetPassword.mockRejectedValueOnce(new Error("Player was not found"));
    await press("Reset password");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Player was not found");
  } finally { await act(() => root.unmount()); }
});
