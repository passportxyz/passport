import { vi, describe, it, expect, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const toast = Object.assign(vi.fn(), { isActive: vi.fn() });
vi.mock("@chakra-ui/react", () => ({ useToast: () => toast }));
vi.mock("../../hooks/useBreakpoint", () => ({ useBreakpoint: () => true }));
vi.mock("../../components/DoneToastContent", () => ({ DoneToastContent: () => null }));

import { useMessage } from "../../hooks/useMessage";

// #4305: the same sign-in error showed twice, stacked.
describe("useMessage", () => {
  beforeEach(() => {
    toast.mockReset();
    toast.isActive.mockReset();
  });

  it("doesn't show a message again while one with the same id is still showing", () => {
    toast.isActive.mockReturnValue(true);
    const { result } = renderHook(() => useMessage());

    result.current.failure({ title: "Connection Error", message: "Same", id: "connection-error" });

    expect(toast).not.toHaveBeenCalled();
  });

  it("shows a message with an id when none is showing, and passes the id on", () => {
    toast.isActive.mockReturnValue(false);
    const { result } = renderHook(() => useMessage());

    result.current.failure({ title: "Connection Error", message: "Same", id: "connection-error" });

    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ id: "connection-error" }));
  });

  it("always shows a message without an id", () => {
    toast.isActive.mockReturnValue(true);
    const { result } = renderHook(() => useMessage());

    result.current.failure({ title: "Error", message: "Any" });

    expect(toast).toHaveBeenCalledTimes(1);
  });
});
