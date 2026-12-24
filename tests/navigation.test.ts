import { describe, expect, it } from "vitest";

import { navItems } from "@/lib/navigation";

describe("sidebar navigation", () => {
  it("includes Growth and routes Trading Activity to /activity", () => {
    expect(navItems.find(item => item.label === "Growth")?.href).toBe("/growth");
    expect(navItems.find(item => item.label === "Trading Activity")?.href).toBe("/activity");
  });

  it("includes Entropy between Trading Activity and About", () => {
    const entropyIndex = navItems.findIndex((item) => item.href === "/entropy");
    const activityIndex = navItems.findIndex((item) => item.href === "/activity");
    const aboutIndex = navItems.findIndex((item) => item.href === "/about");

    expect(entropyIndex).toBeGreaterThan(-1);
    expect(navItems[entropyIndex]?.label).toBe("Entropy");
    expect(navItems[entropyIndex]?.badge).toBe("Beta");
    expect(entropyIndex).toBe(activityIndex + 1);
    expect(entropyIndex).toBe(aboutIndex - 1);
  });
  it("routes the Protocol Revenue item to the Revenue page", () => {
    expect(
      navItems.find((item) => item.label === "Protocol Revenue")?.href
    ).toBe("/revenue");
  });

  it("routes the About item to the About page", () => {
    expect(navItems.find((item) => item.label === "About")?.href).toBe(
      "/about"
    );
  });

  it("does not include removed /pythenians route in primary navigation", () => {
    expect(navItems.some((item) => item.href === "/pythenians")).toBe(false);
    expect(navItems.some((item) => item.label === "Pythenians")).toBe(false);
  });

  it("does not include removed /news route in primary navigation", () => {
    expect(navItems.some((item) => item.href === "/news")).toBe(false);
    expect(navItems.some((item) => item.label === "News")).toBe(false);
  });
});
