import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useReloadOrStop } from "./reload-or-stop";

const onReload = vi.fn();
const onStop = vi.fn();

function ReloadOrStop({ isLoading }: { isLoading: boolean }) {
  const { icon, isStop, press } = useReloadOrStop({
    isLoading,
    onReload,
    onStop,
  });
  return (
    <button aria-label={isStop ? "Stop" : "Reload"} onClick={press}>
      {icon}
    </button>
  );
}

const label = () => screen.getByRole("button").getAttribute("aria-label");
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("stays Reload through a quick load, so a second press reloads", () => {
  const { rerender } = render(<ReloadOrStop isLoading={false} />);
  fireEvent.click(screen.getByRole("button"));
  rerender(<ReloadOrStop isLoading />);
  wait(100);
  fireEvent.click(screen.getByRole("button"));
  rerender(<ReloadOrStop isLoading={false} />);
  wait(1000);
  expect(label()).toBe("Reload");
  expect(onReload).toHaveBeenCalledTimes(2);
  expect(onStop).not.toHaveBeenCalled();
});

it("becomes Stop for a slow load, and stays a moment once it has", () => {
  const { rerender } = render(<ReloadOrStop isLoading />);
  wait(300);
  expect(label()).toBe("Stop");
  fireEvent.click(screen.getByRole("button"));
  expect(onStop).toHaveBeenCalledOnce();
  expect(onReload).not.toHaveBeenCalled();

  rerender(<ReloadOrStop isLoading={false} />);
  wait(100);
  expect(label()).toBe("Stop");
  wait(400);
  expect(label()).toBe("Reload");
});
